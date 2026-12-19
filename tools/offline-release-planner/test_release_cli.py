"""Exercise the command line boundary with authenticating I/O simulated."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
import io
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from candidate_release_plan import config_hash
from collect_cloud_evidence import normalized_service
from release_cli import failure_notice, fresh_identity, main, run, verify_protection
from release_lock import _locked_home
from test_cloud_release_backend import FakeCloud, identity
from test_candidate_release_plan import PROD, OLD, NEW, COMMIT


def protection():
    return dict(required_status_checks=dict(strict=True, checks=[
        dict(context='frn/feature-preservation', app_id=6059437), dict(context='verify', app_id=15368)]),
        enforce_admins=dict(enabled=True), allow_force_pushes=dict(enabled=False),
        allow_deletions=dict(enabled=False))


class Inputs(FakeCloud):
    def __init__(self):
        super().__init__()
        self.i = identity()
        self.p = protection()
        self.args = SimpleNamespace(pr=299, build_id=self.scope['buildId'], account=self.scope['account'],
                                    production=PROD, previous=OLD, execute=False)

    def gh(self, path):
        pr, checks = self.i['pr'], self.i['checks']
        if path == 'branches/main/protection':
            return deepcopy(self.p)
        if path == 'pulls/299':
            return dict(number=299, base=dict(repo=dict(full_name=pr['head_repo_full_name']), ref='main'),
                        head=dict(repo=dict(full_name=pr['head_repo_full_name']), sha=pr['head_sha']),
                        merge_commit_sha=COMMIT, merged=True, state='closed', merged_at=pr['merged_at'])
        if path.startswith('actions/workflows/'):
            return dict(total_count=1, workflow_runs=deepcopy(checks['workflow_runs']))
        if '/check-runs?' in path:
            return dict(total_count=1, check_runs=[deepcopy(checks['verify_check'])])
        if '/status?' in path:
            rows = [dict(s, id=60939658450) for s in deepcopy(checks['statuses'])]
            for row in rows:
                del row['creator']
            return dict(total_count=len(rows), sha=pr['head_sha'], statuses=rows)
        if '/statuses?' in path:
            return [dict(s, id=60939658450) for s in deepcopy(checks['statuses'])]
        if path == 'compare/'+COMMIT+'...main':
            return dict(status='ahead', merge_base_commit=dict(sha=COMMIT))
        raise AssertionError(path)

    def read(self, args):
        record = super().read(args)
        if args[:2] == ['builds', 'describe']:
            record.update(createTime=self.i['build']['createTime'], finishTime=self.i['build']['finishTime'])
        return record


class CliTests(unittest.TestCase):
    def invoke(self, cloud, answer='', *, approved=None, sdk='595.0.0', tty=True):
        from cloud_release_backend import CloudBackend as RealBackend
        def backend(**kwargs):
            return RealBackend(**kwargs, probe=cloud.probe)
        with TemporaryDirectory() as home, redirect_stdout(io.StringIO()), \
             patch('release_cli.CloudTransport', return_value=cloud.transport), \
             patch('release_cli.CloudBackend', side_effect=backend), \
             patch('release_cli.approved_hash', return_value=approved if approved is not None else config_hash(normalized_service(cloud.v1()))), \
             patch('release_cli.installed_sdk_version', side_effect=sdk if callable(sdk) else None, return_value=sdk), \
             patch('release_cli.sys.stdin.isatty', return_value=tty):
            return run(cloud.args, gh=cloud.gh, cloud_read=cloud.read,
                       ask=lambda _: answer, lock=lambda: _locked_home(Path(home)))

    def test_read_only_discovery_reuses_exact_existing_gates(self):
        cloud = Inputs()
        cloud.args.build_id = cloud.args.previous = None
        original = cloud.read
        queries = []
        def read(args):
            if args[:2] == ['builds', 'list']:
                queries.append(args)
                self.assertIn('--filter=substitutions.COMMIT_SHA='+COMMIT+' AND status=SUCCESS', args)
                self.assertIn('--region=global', args)
                return [original(['builds', 'describe', cloud.scope['buildId']])]
            return original(args)
        cloud.read = read
        result = self.invoke(cloud)
        self.assertEqual(result['scope'], cloud.scope)
        self.assertEqual(len(queries), 1)
        self.assertEqual(cloud.writes, [])
        self.assertIsNone(cloud.args.build_id)
        self.assertIsNone(cloud.args.previous)

    def test_discovery_refuses_missing_ambiguous_or_wrong_build(self):
        for mode in ('empty', 'multiple', 'wrong-commit', 'wrong-project', 'failed'):
            cloud = Inputs()
            cloud.args.build_id = None
            original = cloud.read
            def read(args):
                if args[:2] != ['builds', 'list']:
                    return original(args)
                row = original(['builds', 'describe', cloud.scope['buildId']])
                if mode == 'empty':
                    return []
                if mode == 'multiple':
                    return [row, deepcopy(row)]
                if mode == 'wrong-commit':
                    row['substitutions']['COMMIT_SHA'] = 'a'*40
                if mode == 'wrong-project':
                    row['projectId'] = 'foreign'
                if mode == 'failed':
                    row['status'] = 'FAILURE'
                return [row]
            cloud.read = read
            with self.assertRaises(ValueError):
                self.invoke(cloud)
            self.assertEqual(cloud.writes, [])

    def test_discovery_does_not_adopt_changed_production_or_routing(self):
        for mode in ('wrong-production', 'observed-drift'):
            cloud = Inputs()
            cloud.args.previous = None
            original = cloud.read
            def read(args):
                row = original(args)
                if args[:3] == ['run', 'services', 'describe']:
                    if mode == 'wrong-production':
                        row['spec']['traffic'][0]['revisionName'] = NEW
                        row['status']['traffic'][0]['revisionName'] = NEW
                    else:
                        row['status']['traffic'][1]['revisionName'] = NEW
                return row
            cloud.read = read
            with self.assertRaises(ValueError):
                self.invoke(cloud)
            self.assertEqual(cloud.writes, [])

    def test_discovered_execution_still_requires_exact_owner_confirmation(self):
        cloud = Inputs()
        cloud.args.build_id = cloud.args.previous = None
        cloud.args.execute = True
        original = cloud.read
        def read(args):
            if args[:2] == ['builds', 'list']:
                return [original(['builds', 'describe', cloud.scope['buildId']])]
            return original(args)
        cloud.read = read
        with self.assertRaisesRegex(ValueError, 'not approved'):
            self.invoke(cloud, 'yes')
        self.assertEqual(cloud.writes, [])
        result = self.invoke(cloud, 'RELEASE '+NEW)
        self.assertEqual(result['scope'], cloud.scope)
        self.assertEqual(result['phase'], 'activated')
        self.assertEqual(cloud.writes, ['create', NEW])

    def test_safe_failure_notices_do_not_expose_provider_values(self):
        from release_execution import ExecutionStopped
        self.assertIn('Live service configuration differs', failure_notice('transaction', ValueError('Configuration drift')))
        self.assertIn('Operation interrupted', failure_notice('approval', KeyboardInterrupt()))
        self.assertIn('protected state changed', failure_notice('transaction', ExecutionStopped('State changed before mutation')))
        for error in (ValueError('SECRET_PAYLOAD'), RuntimeError('SECRET_PAYLOAD'),
                      KeyError('SECRET_PAYLOAD'), OSError('SECRET_PAYLOAD')):
            message = failure_notice('SECRET_STAGE', error)
            self.assertNotIn('SECRET', message)
            self.assertIn('Do not rerun a mutation', message)

    def test_cli_failure_reports_fixed_stage_and_safe_reason(self):
        def fail(args, report):
            report('identity')
            raise ValueError('Missing unambiguous preservation success')
        argv = ['release_cli.py','--pr','299','--production',PROD,'--account','owner@example.com']
        with patch('release_cli.sys.argv', argv), patch('release_cli.run', side_effect=fail), redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(main(), 1)
        self.assertIn('GitHub and exact Cloud Build evidence', stderr.getvalue())
        self.assertIn('Independent preservation has not been proven successful', stderr.getvalue())
        self.assertIn('Do not rerun a mutation', stderr.getvalue())

    def sdk_cloud(self):
        cloud = Inputs()
        original = cloud.v1
        annotations = {'run.googleapis.com/client-name': 'gcloud',
                       'run.googleapis.com/client-version': '594.0.1'}
        def v1():
            row = original()
            row['spec']['template']['metadata']['annotations'] = deepcopy(annotations)
            return row
        cloud.v1 = v1
        approved = config_hash(normalized_service(v1()))
        annotations['run.googleapis.com/client-version'] = '595.0.0'
        return cloud, approved, annotations

    def test_sdk_only_drift_reconstructs_pin_and_freezes_exact_live_hash(self):
        cloud, approved, annotations = self.sdk_cloud()
        exact = config_hash(normalized_service(cloud.v1()))
        result = self.invoke(cloud, approved=approved)
        self.assertEqual(result['plan']['configurationFingerprint'], exact)
        self.assertEqual(result['metadataEquivalence']['approvedFingerprint'], approved)
        self.assertEqual(result['metadataEquivalence']['exactLiveFingerprint'], exact)
        self.assertEqual(result['metadataEquivalence']['liveVersion'], '595.0.0')
        self.assertFalse(result['liveExecutionAuthorized'])
        self.assertEqual(cloud.writes, [])
        self.assertEqual(annotations['run.googleapis.com/client-version'], '595.0.0')
        # A future live SDK version with the same sole-field proof is allowed.
        annotations['run.googleapis.com/client-version'] = '596.1.2'
        result = self.invoke(cloud, approved=approved, sdk='596.1.2')
        self.assertEqual(result['plan']['configurationFingerprint'],
                         config_hash(normalized_service(cloud.v1())))

    def test_sdk_equivalence_rejects_all_other_drift_and_invalid_sdk(self):
        for mode in ('other-annotation', 'client-name', 'missing-version', 'invalid-version',
                     'runtime', 'invalid-sdk'):
            with self.subTest(mode=mode):
                cloud, approved, annotations = self.sdk_cloud()
                sdk = '595.0.0'
                if mode == 'other-annotation':
                    annotations['run.googleapis.com/cpu-throttling'] = 'false'
                elif mode == 'client-name':
                    annotations['run.googleapis.com/client-name'] = 'other'
                elif mode == 'missing-version':
                    del annotations['run.googleapis.com/client-version']
                elif mode == 'invalid-version':
                    annotations['run.googleapis.com/client-version'] = 'arbitrary'
                    sdk = 'arbitrary'
                elif mode == 'runtime':
                    old = cloud.v1
                    def changed():
                        row = old()
                        row['spec']['template']['spec']['serviceAccountName'] = 'other'
                        return row
                    cloud.v1 = changed
                else:
                    sdk = 'arbitrary'
                with self.assertRaisesRegex(ValueError, 'Configuration drift|Installed SDK version'):
                    self.invoke(cloud, approved=approved, sdk=sdk)
                self.assertEqual(cloud.writes, [])

    def test_sdk_version_change_inside_release_blocks_before_mutation(self):
        cloud, approved, _ = self.sdk_cloud()
        cloud.args.execute = True
        versions = iter(['595.0.0', '596.0.0'])
        with self.assertRaisesRegex(ValueError, 'Installed SDK version'):
            self.invoke(cloud, 'RELEASE '+NEW, approved=approved, sdk=lambda: next(versions))
        self.assertEqual(cloud.writes, [])

    def test_exact_live_fingerprint_drift_after_selection_blocks(self):
        cloud, approved, annotations = self.sdk_cloud()
        cloud.args.execute = True
        calls = 0
        def version():
            nonlocal calls
            calls += 1
            if calls == 2:
                annotations['run.googleapis.com/client-version'] = '596.0.0'
            return '595.0.0'
        with self.assertRaisesRegex(ValueError, 'Configuration drift'):
            self.invoke(cloud, 'RELEASE '+NEW, approved=approved, sdk=version)
        self.assertEqual(cloud.writes, [])

    def test_sdk_equivalent_transaction_preserves_confirmation_and_rollback(self):
        for bad in (False, True):
            cloud, approved, _ = self.sdk_cloud()
            cloud.args.execute = True
            cloud.bad_new = bad
            with self.assertRaisesRegex(ValueError, 'not approved'):
                self.invoke(cloud, 'yes', approved=approved)
            self.assertEqual(cloud.writes, [])
            result = self.invoke(cloud, 'RELEASE '+NEW, approved=approved)
            self.assertEqual(result['phase'], 'rolledBack' if bad else 'activated')
            self.assertEqual(cloud.writes, ['create', NEW, OLD] if bad else ['create', NEW])
            self.assertEqual(cloud.v2()['traffic'][0]['revision'], PROD)
            self.assertEqual(result['metadataEquivalence']['approvedFingerprint'], approved)

    def test_new_installed_sdk_transition_is_exact_and_preserves_rollback(self):
        for bad in (False, True):
            cloud, approved, annotations = self.sdk_cloud()
            cloud.args.execute = True
            cloud.bad_new = bad
            original = cloud.transport.run
            def stage(args, **kwargs):
                result = original(args, **kwargs)
                if args[1:3] == ['run', 'deploy']:
                    annotations['run.googleapis.com/client-version'] = '596.0.0'
                return result
            cloud.transport.run = stage
            result = self.invoke(cloud, 'RELEASE '+NEW, approved=approved, sdk='596.0.0')
            self.assertEqual(result['phase'], 'rolledBack' if bad else 'activated')
            self.assertEqual(cloud.writes, ['create', NEW, OLD] if bad else ['create', NEW])
            self.assertEqual(result['metadataEquivalence']['installedVersion'], '596.0.0')
            self.assertEqual(result['metadataEquivalence']['exactStagedFingerprint'],
                             config_hash(normalized_service(cloud.v1())))
            self.assertEqual(cloud.v2()['traffic'][0]['revision'], PROD)

    def test_new_sdk_transition_rejects_unexpected_version_or_other_configuration(self):
        for mode in ('unexpected', 'unchanged', 'other'):
            with self.subTest(mode=mode):
                cloud, approved, annotations = self.sdk_cloud()
                cloud.args.execute = True
                original = cloud.transport.run
                def stage(args, **kwargs):
                    result = original(args, **kwargs)
                    if args[1:3] == ['run', 'deploy']:
                        annotations['run.googleapis.com/client-version'] = {
                            'unexpected': '597.0.0', 'unchanged': '595.0.0',
                            'other': '596.0.0'}[mode]
                        if mode == 'other':
                            annotations['run.googleapis.com/cpu-throttling'] = 'false'
                    return result
                cloud.transport.run = stage
                with self.assertRaisesRegex(ValueError, 'Configuration drift'):
                    self.invoke(cloud, 'RELEASE '+NEW, approved=approved, sdk='596.0.0')
                self.assertEqual(cloud.writes, ['create'])
                self.assertEqual(cloud.active, OLD)

    def test_restoration_receipt_keeps_original_exact_reference(self):
        cloud, approved, _ = self.sdk_cloud()
        cloud.args.restoration_receipt = 'reviewed-receipt.json'
        with patch('isolated_cloud.load_restoration',
                   side_effect=ValueError('fixture restoration stop')) as load, \
             patch('release_cli.release_fingerprint') as equivalence:
            with self.assertRaisesRegex(ValueError, 'fixture restoration stop'):
                self.invoke(cloud, approved=approved)
            load.assert_called_once_with('reviewed-receipt.json', PROD, OLD, approved)
            equivalence.assert_not_called()
        self.assertEqual(cloud.writes, [])

    def test_sdk_change_after_staging_cannot_be_adopted(self):
        cloud, approved, annotations = self.sdk_cloud()
        cloud.args.execute = True
        old_run = cloud.transport.run
        def run_and_change(args, **kwargs):
            result = old_run(args, **kwargs)
            if args[1:3] == ['run', 'deploy']:
                annotations['run.googleapis.com/client-version'] = '596.0.0'
            return result
        cloud.transport.run = run_and_change
        with self.assertRaisesRegex(ValueError, 'Configuration drift'):
            self.invoke(cloud, 'RELEASE '+NEW, approved=approved)
        self.assertEqual(cloud.writes, ['create'])
        self.assertEqual(cloud.active, OLD)

    def test_default_preflight_never_mutates(self):
        cloud = Inputs()
        result = self.invoke(cloud)
        self.assertEqual(result['mode'], 'read-only-preflight')
        self.assertFalse(result['liveExecutionAuthorized'])
        self.assertEqual(cloud.writes, [])

    def test_explicit_scope_confirmation_required(self):
        cloud = Inputs()
        cloud.args.execute = True
        with self.assertRaisesRegex(ValueError, 'not approved'):
            self.invoke(cloud, 'yes')
        self.assertEqual(cloud.writes, [])

    def test_promoted_baseline_preflight_activation_and_rollback(self):
        for bad in (False, True):
            with self.subTest(unhealthy=bad):
                cloud = Inputs()
                cloud.args.production = cloud.scope['production'] = OLD
                cloud.args.previous = None
                preflight = self.invoke(cloud, tty=False)
                self.assertEqual(preflight['scope'], cloud.scope)
                self.assertEqual(preflight['plan']['productionRevision'], OLD)
                self.assertEqual(preflight['plan']['previousCandidate'], OLD)
                self.assertFalse(preflight['liveExecutionAuthorized'])
                self.assertEqual(cloud.writes, [])
                cloud.args.execute = True
                cloud.args.approved_scope = preflight['approvalScope']
                cloud.bad_new = bad
                result = self.invoke(cloud, tty=False)
                self.assertEqual(result['phase'], 'rolledBack' if bad else 'activated')
                self.assertEqual(cloud.writes, ['create', NEW, OLD] if bad else ['create', NEW])
                self.assertEqual(cloud.v2()['traffic'][0]['revision'], OLD)
                self.assertEqual(cloud.v2()['traffic'][0]['percent'], 100)
                self.assertEqual(cloud.active, OLD if bad else NEW)

    def test_remote_release_requires_exact_preflight_and_preserves_rollback(self):
        for bad in (False, True):
            with self.subTest(unhealthy=bad):
                cloud = Inputs()
                preflight = self.invoke(cloud, tty=False)
                self.assertFalse(preflight['liveExecutionAuthorized'])
                self.assertEqual(cloud.writes, [])
                cloud.args.execute = True
                with self.assertRaisesRegex(ValueError, 'Interactive owner terminal required'):
                    self.invoke(cloud, tty=False)
                self.assertEqual(cloud.writes, [])
                cloud.args.approved_scope = 'a' * 64
                with self.assertRaisesRegex(ValueError, 'Invalid remote release approval'):
                    self.invoke(cloud, tty=False)
                self.assertEqual(cloud.writes, [])
                cloud.args.approved_scope = preflight['approvalScope']
                cloud.bad_new = bad
                result = self.invoke(cloud, tty=False)
                self.assertEqual(result['phase'], 'rolledBack' if bad else 'activated')
                self.assertEqual(cloud.writes, ['create', NEW, OLD] if bad else ['create', NEW])
                self.assertEqual(cloud.v2()['traffic'][0]['revision'], PROD)

    def test_remote_approval_not_usable_for_preflight_or_restoration(self):
        cloud = Inputs()
        cloud.args.approved_scope = 'a' * 64
        with self.assertRaisesRegex(ValueError, 'Invalid remote release approval'):
            self.invoke(cloud, tty=False)
        cloud.args.execute = True
        cloud.args.restoration_receipt = 'reviewed-receipt.json'
        with self.assertRaisesRegex(ValueError, 'Remote approval not supported'):
            self.invoke(cloud, tty=False)
        self.assertEqual(cloud.writes, [])

    def test_remote_approval_rejects_changed_sdk_transition(self):
        cloud, approved, _ = self.sdk_cloud()
        preflight = self.invoke(cloud, approved=approved, sdk='596.0.0', tty=False)
        cloud.args.execute = True
        cloud.args.approved_scope = preflight['approvalScope']
        with self.assertRaisesRegex(ValueError, 'Invalid remote release approval'):
            self.invoke(cloud, approved=approved, sdk='597.0.0', tty=False)
        self.assertEqual(cloud.writes, [])

    def test_authorized_release_through_real_components(self):
        cloud = Inputs()
        cloud.args.execute = True
        result = self.invoke(cloud, 'RELEASE '+NEW)
        self.assertEqual(result['phase'], 'activated')
        self.assertEqual(cloud.writes, ['create', NEW])

    def test_authorized_release_recovers_on_unhealthy_candidate(self):
        cloud = Inputs()
        cloud.args.execute = cloud.bad_new = True
        result = self.invoke(cloud, 'RELEASE '+NEW)
        self.assertEqual(result['phase'], 'rolledBack')
        self.assertEqual(cloud.writes, ['create', NEW, OLD])

    def test_untrusted_verifier_stops(self):
        cloud = Inputs()
        cloud.p['required_status_checks']['checks'][0]['app_id'] = 123
        with self.assertRaisesRegex(ValueError, 'preservation app'):
            self.invoke(cloud)
        self.assertEqual(cloud.writes, [])

    def test_incomplete_evidence_stops(self):
        cloud = Inputs()
        def gh(path):
            r = cloud.gh(path)
            if '/check-runs?' in path:
                r['total_count'] = 101
            return r
        with self.assertRaisesRegex(ValueError, 'Incomplete'):
            fresh_identity(299, cloud.scope['buildId'], cloud.read, gh)

    def test_required_main_protection_stays_mandatory(self):
        for key in ('allow_force_pushes', 'allow_deletions', 'enforce_admins'):
            p = protection()
            p[key]['enabled'] = not p[key]['enabled']
            with self.assertRaises(ValueError):
                verify_protection(p)

    def test_current_status_requires_matching_detailed_publisher(self):
        cloud = Inputs()
        def gh(path):
            r = cloud.gh(path)
            if '/statuses?' in path:
                r[0]['id'] += 1
            return r
        with self.assertRaisesRegex(ValueError, 'status identity missing'):
            fresh_identity(299, cloud.scope['buildId'], cloud.read, gh)

    def test_detailed_status_publisher_cannot_be_substituted(self):
        cloud = Inputs()
        cloud.i['checks']['statuses'][0]['creator']['id'] = 1
        with self.assertRaisesRegex(ValueError, 'Wrong preservation publisher'):
            self.invoke(cloud)
        self.assertEqual(cloud.writes, [])
