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
    def invoke(self, cloud, answer=''):
        from cloud_release_backend import CloudBackend as RealBackend
        def backend(**kwargs):
            return RealBackend(**kwargs, probe=cloud.probe)
        with TemporaryDirectory() as home, redirect_stdout(io.StringIO()), \
             patch('release_cli.CloudTransport', return_value=cloud.transport), \
             patch('release_cli.CloudBackend', side_effect=backend), \
             patch('release_cli.approved_hash', return_value=config_hash(normalized_service(cloud.v1()))), \
             patch('release_cli.sys.stdin.isatty', return_value=True):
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
