"""Owner-operated candidate release entry point. Default: read-only preflight.
Live execution is separately authorized, never part of consistency cleanup.
"""
import argparse
import json
import re
import subprocess
import sys

from candidate_release_plan import PROJECT, REGION, SERVICE, REPOSITORY, config_hash, require, revision_name
from cloud_release_backend import CloudBackend
from cloud_release_transport import CloudTransport
from collect_cloud_evidence import gcloud_read, named_traffic, normalized_service, registry_digest, strict_json
from release_execution import ExecutionStopped, execute_release
from release_identity_adapter import REPO, WORKFLOW_ID, normalize_identity
from release_lock import ReleaseLockError, release_lock
from release_procedure import approved_hash, prepare


def github_read(path):
    result = subprocess.run(['gh', 'api', '--hostname', 'github.com', '--method', 'GET',
                             'repos/'+REPO+'/'+path], capture_output=True, text=True,
                            check=True, timeout=30)
    return strict_json(result.stdout)


def verify_protection(p):
    checks = p['required_status_checks']
    require(checks['strict'] is True and p['enforce_admins']['enabled'] is True and
            p['allow_force_pushes']['enabled'] is False and p['allow_deletions']['enabled'] is False,
            'Required main protection missing')
    require(any(x['context'] == 'frn/feature-preservation' and x.get('app_id') == 6059437
                for x in checks['checks']), 'Trusted preservation app not required')
    require('verify' in {x['context'] for x in checks['checks']} | set(checks.get('contexts', [])),
            'Required CI check missing')


def bounded_rows(response, key):
    require(response['total_count'] == len(response[key]) <= 100, 'Incomplete GitHub result')
    return response[key]


BUILD_ID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')


def discover_build(pr, read):
    # Exact merge identity, not the newest build or the current main head.
    # Refuse ambiguous evidence rather than choose a build for the owner.
    commit = pr['merge_commit_sha']
    require(pr['merged'] is True and pr['state'] == 'closed' and
            pr['base'] == 'main' and pr['head_repo_full_name'] == REPO and
            isinstance(commit, str) and re.fullmatch(r'[0-9a-f]{40}', commit),
            'Cannot discover build for unmerged or foreign pull request')
    rows = read(['builds', 'list', '--region=global',
                 '--filter=substitutions.COMMIT_SHA='+commit+' AND status=SUCCESS',
                 '--limit=2'])
    require(isinstance(rows, list) and len(rows) == 1,
            'No unique successful build; supply exact build ID after review')
    row = rows[0]
    require(row.get('projectId') == PROJECT and row.get('status') == 'SUCCESS' and
            row.get('substitutions', {}).get('COMMIT_SHA') == commit and
            isinstance(row.get('id'), str) and BUILD_ID.fullmatch(row['id']),
            'Discovered build identity mismatch')
    return row['id']


def discover_previous(production, read):
    # The explicit production pin is never inferred or replaced.
    service = read(['run', 'services', 'describe', SERVICE, '--region='+REGION])
    require(service['metadata']['name'] == SERVICE, 'Wrong service')
    desired, observed = named_traffic(service, 'spec'), named_traffic(service, 'status')
    require(desired == observed and desired[0] == production,
            'Production pin or observed routing differs; inspect before release')
    return revision_name(desired[1])


def fresh_identity(pr_number, build_id, read, gh=github_read):
    verify_protection(gh('branches/main/protection'))
    raw = gh('pulls/'+str(pr_number))
    require(raw['number'] == pr_number and raw['base']['repo']['full_name'] == REPO,
            'Wrong pull request')
    pr = dict(head_sha=raw['head']['sha'], merge_commit_sha=raw['merge_commit_sha'],
              merged=raw['merged'], state=raw['state'], base=raw['base']['ref'],
              head_repo_full_name=raw['head']['repo']['full_name'], number=raw['number'],
              merged_at=raw['merged_at'])
    head = pr['head_sha']
    require(re.fullmatch(r'[0-9a-f]{40}', head), 'Invalid PR head')
    runs = bounded_rows(gh(f'actions/workflows/{WORKFLOW_ID}/runs?head_sha={head}&event=pull_request&per_page=100'), 'workflow_runs')
    checks = bounded_rows(gh(f'commits/{head}/check-runs?filter=latest&per_page=100'), 'check_runs')
    statuses = gh(f'commits/{head}/status?per_page=100')
    require(statuses['sha'] == head, 'Wrong status target')
    verify = [x for x in checks if x['name'] == 'verify']
    require(len(verify) == 1, 'Ambiguous CI check')
    # The combined status API omits creator. Match its current status IDs
    # to the detailed commit-status records, which include publisher identity.
    current = bounded_rows(statuses, 'statuses')
    detailed = gh(f'commits/{head}/statuses?per_page=100')
    require(isinstance(detailed, list) and len(detailed) < 100,
            'Incomplete detailed status result')
    selected = []
    for entry in current:
        matches = [s for s in detailed if s['id'] == entry['id']]
        require(len(matches) == 1, 'Current status identity missing or ambiguous')
        match = matches[0]
        require(all(match[k] == entry[k] for k in
                    ('context', 'state', 'created_at', 'updated_at')),
                'Current and detailed status disagree')
        selected.append(match)
    evidence = dict(repository=REPO, queriedHead=head, workflow_runs=runs,
                    statuses=selected, verify_check=verify[0])
    if build_id is None:
        build_id = discover_build(pr, read)
    raw_build = read(['builds', 'describe', build_id])
    require(raw_build['id'] == build_id, 'Wrong build ID')
    build = dict(id=raw_build['id'], project=raw_build['projectId'], status=raw_build['status'],
                 commit=raw_build['substitutions']['COMMIT_SHA'], createTime=raw_build['createTime'],
                 finishTime=raw_build['finishTime'])
    normalize_identity(pr, evidence, build)
    # Main may contain subsequent documentation commits; the selected merge
    # must still be an ancestor. Exact release selection remains owner-approved.
    relation = gh('compare/'+pr['merge_commit_sha']+'...main')
    require(relation['status'] in ('ahead', 'identical') and
            relation['merge_base_commit']['sha'] == pr['merge_commit_sha'], 'Merge not on main')
    return dict(pr=pr, checks=evidence, build=build)


def scope_and_bundle(args, identity, read):
    build = identity['build']
    commit = build['commit']
    image = registry_digest(read(['artifacts', 'docker', 'images', 'describe', REPOSITORY+':'+commit]))
    candidate = revision_name(f'{SERVICE}-pr{args.pr}-{commit[:7]}')
    scope = dict(account=args.account, commit=commit, buildId=build['id'],
                 production=revision_name(args.production), previous=revision_name(args.previous),
                 candidate=candidate, image=image)
    require(candidate not in (scope['production'], scope['previous']) and
            (not getattr(args, 'restoration_receipt', None) or scope['production'] != scope['previous']),
            'Release revisions overlap')
    evidence = dict(schemaVersion=1, target=dict(project=PROJECT, region=REGION, service=SERVICE),
                    commit=commit, build={k: build[k] for k in ('id', 'status', 'commit', 'project')},
                    mergeEvidence=dict(commit=commit, protectedMerge=True, ciPassed=True, preservationPassed=True),
                    registry=dict(tag=REPOSITORY+':'+commit, image=image), candidateRevision=candidate,
                    phase='preflight')
    return scope, dict(identity=identity, plannerEvidence=evidence)


def confirm(scope, ask=input):
    phrase = 'RELEASE '+scope['candidate']
    print(json.dumps(scope, indent=2))
    print('Only proceed with separately authorized release work. Production remains pinned.')
    require(ask('Type '+phrase+' to authorize this exact scope: ') == phrase, 'Release not approved')


# Only fixed repository-owned diagnostics are exposed. Never print raw
# provider responses, stderr, configuration values or arbitrary exceptions.
DIAGNOSTIC_STAGES = {
    'inputs': 'release inputs',
    'identity': 'GitHub and exact Cloud Build evidence',
    'scope': 'registry digest and candidate routing',
    'configuration': 'approved configuration reference',
    'lock': 'release lock and initial preflight',
    'recheck': 'fresh approval-scope identity',
    'approval': 'interactive owner confirmation',
    'transaction': 'protected transaction or read-only validation',
}
DIAGNOSTIC_REASONS = {
    'Required main protection missing': 'Required main protection is missing.',
    'Missing unambiguous successful CI': 'Exact-head CI has not been proven successful.',
    'Missing unambiguous preservation success': 'Independent preservation has not been proven successful.',
    'Wrong preservation publisher': 'Preservation is not from the trusted publisher.',
    'No unique successful build; supply exact build ID after review': 'No unique successful build; inspect builds for this exact merge.',
    'Build does not match successful merged commit': 'Build does not match the successful protected merge.',
    'Production pin or observed routing differs; inspect before release': 'Production pin or observed routing differs.',
    'Configuration drift': 'Live service configuration differs from the approved reference.',
    'Installed SDK version differs from live metadata': 'The installed SDK would change the live version annotation; inspect before release.',
    'Candidate revision configuration drift': 'Candidate configuration differs from the approved baseline.',
    'Registry digest changed': 'The exact commit image digest changed.',
    'Previous candidate not healthy': 'Previous candidate health was not confirmed.',
    'Previous image unavailable': 'Previous immutable image is unavailable.',
    'Unexpected initial template revision': 'Service template does not match the expected previous revision.',
    'Another FRN release is running': 'Another release holds the existing host lock.',
    'Cannot safely acquire FRN release lock': 'The existing host lock could not be safely acquired.',
    'Interactive owner terminal required': 'An interactive owner terminal is required.',
    'Release not approved': 'The exact release scope was not confirmed.',
    'Invalid remote release approval': 'Remote approval must match the exact preflight scope.',
    'Remote approval not supported for restoration': 'Restoration still requires interactive owner confirmation.',
    'GitHub or build evidence changed': 'GitHub or build evidence changed during verification.',
    'State changed before mutation': 'The protected state changed before mutation.',
    'Cloud service changed before mutation': 'The service changed before mutation.',
    'Operation outcome uncertain; inspect before retry': 'The provider operation outcome is uncertain.',
    'Cloud read failed': 'An authenticated Cloud read failed.',
    'Exact revision health log unavailable': 'Exact revision health evidence is unavailable.',
}


def failure_notice(stage, error):
    label = DIAGNOSTIC_STAGES.get(stage, 'release verification')
    reason = 'Required evidence unavailable, inconsistent, or outcome uncertain.'
    if type(error) in (ValueError, RuntimeError, ExecutionStopped, ReleaseLockError):
        if len(error.args) == 1 and type(error.args[0]) is str:
            reason = DIAGNOSTIC_REASONS.get(error.args[0], reason)
    elif isinstance(error, KeyboardInterrupt):
        reason = 'Operation interrupted.'
    return ('STOP at '+label+': '+reason+
            ' Do not rerun a mutation without inspecting current state.')


# PR314 original approved service template; independently reconstructed
# against the unchanged pinned receipt on 2026-12-13. This is not a new
# configuration baseline and never authorizes ignoring other annotations.
SDK_ANNOTATION = 'run.googleapis.com/client-version'
SDK_REFERENCE_VERSION = '594.0.1'


def installed_sdk_version():
    result = subprocess.run(['gcloud', 'version', '--format=json'],
                            capture_output=True, text=True, check=True, timeout=30)
    return strict_json(result.stdout).get('Google Cloud SDK')


def release_fingerprint(approved, read):
    from copy import deepcopy
    cfg = normalized_service(read(['run', 'services', 'describe', SERVICE, '--region='+REGION]))
    exact = config_hash(cfg)
    annotations = cfg['template']['metadata'].get('annotations')
    # Exact-reference inputs without SDK metadata keep the original strict path.
    if exact == approved and not (isinstance(annotations, dict) and
                                  SDK_ANNOTATION in annotations):
        return exact, None
    require(isinstance(annotations, dict) and
            annotations.get('run.googleapis.com/client-name') == 'gcloud',
            'Configuration drift')
    current = annotations.get(SDK_ANNOTATION)
    require(isinstance(current, str) and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', current),
            'Configuration drift')
    rebuilt = deepcopy(cfg)
    rebuilt['template']['metadata']['annotations'][SDK_ANNOTATION] = SDK_REFERENCE_VERSION
    require(config_hash(rebuilt) == approved, 'Configuration drift')
    installed = installed_sdk_version()
    require(isinstance(installed, str) and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', installed),
            'Installed SDK version differs from live metadata')
    staged = deepcopy(cfg)
    staged['template']['metadata']['annotations'][SDK_ANNOTATION] = installed
    # Bind both exact hashes in advance. Only the named candidate's template
    # may have the frozen installed version, never a subsequently observed one.
    return exact, dict(approvedFingerprint=approved, exactLiveFingerprint=exact,
                       exactStagedFingerprint=config_hash(staged),
                       annotation=SDK_ANNOTATION, approvedVersion=SDK_REFERENCE_VERSION,
                       liveVersion=current, installedVersion=installed)


def run(args, *, gh=github_read, cloud_read=gcloud_read, ask=input, lock=release_lock,
        report=lambda stage: None):
    report('inputs')
    remote_approval = getattr(args, 'approved_scope', None)
    if remote_approval is not None:
        require(args.execute and re.fullmatch(r'[0-9a-f]{64}', remote_approval),
                'Invalid remote release approval')
        require(not getattr(args, 'restoration_receipt', None),
                'Remote approval not supported for restoration')
    require(args.pr > 0 and (args.build_id is None or BUILD_ID.fullmatch(args.build_id)),
            'Exact PR and optional build ID required')
    require(re.fullmatch(r'[^\s@]+@[^\s@]+', args.account), 'Designated account required')
    read = lambda fields: cloud_read([*fields, '--account='+args.account])
    report('identity')
    identity = fresh_identity(args.pr, args.build_id, read, gh)
    report('scope')
    # Discovery is read-only. Freeze the selected identities for all later
    # exact checks; never discover again during an authorized transaction.
    from copy import copy
    args = copy(args)
    args.build_id = identity['build']['id']
    if args.previous is None:
        args.previous = discover_previous(revision_name(args.production), read)
    scope, bundle = scope_and_bundle(args, identity, read)
    report('configuration')
    approved = approved_hash()
    fingerprint, equivalence = approved, None
    if not getattr(args, 'restoration_receipt', None):
        fingerprint, equivalence = release_fingerprint(approved, read)
    if getattr(args, 'restoration_receipt', None):
        from isolated_cloud import load_restoration
        scope['restoration'] = load_restoration(args.restoration_receipt,scope['production'],scope['previous'],fingerprint)
    # The authenticated host operator may relay explicit owner authorization.
    # This fingerprint binds the exact preflight, not the owner's identity.
    approval_scope = config_hash(dict(scope=scope, configurationFingerprint=fingerprint,
                                      metadataEquivalence=equivalence))
    def authorize(requested):
        report('recheck')
        require(requested == scope, 'Unexpected approval scope')
        current = fresh_identity(args.pr, args.build_id, read, gh)
        require(current == identity, 'GitHub or build evidence changed')
        if args.execute:
            report('approval')
            if remote_approval is None:
                require(sys.stdin.isatty(), 'Interactive owner terminal required')
                if equivalence is not None:
                    print(json.dumps({'metadataEquivalence': equivalence}, indent=2))
                confirm(scope, ask)
            else:
                require(remote_approval == approval_scope, 'Invalid remote release approval')
        if equivalence is not None:
            require(installed_sdk_version() == equivalence['installedVersion'],
                    'Installed SDK version differs from live metadata')
        report('transaction')
        return dict(scope=scope, identity=current)
    backend = CloudBackend(scope=scope, expected_hash=fingerprint, authorize=authorize,
                           transport=CloudTransport(args.account), read=read,
                           sdk_transition=equivalence,
                           sdk_version=installed_sdk_version)
    report('lock')
    if args.execute:
        result = execute_release(bundle, fingerprint, backend, lock=lock)
        output = dict(mode='candidate-transaction', phase=result['phase'], scope=scope,
                      productionPercent=result['productionPercent'])
        if equivalence is not None:
            output['metadataEquivalence'] = equivalence
        return output
    with lock():
        backend.verify_authority(bundle)
        bundle['plannerEvidence']['before'] = backend.capture()['snapshot']
        plan = prepare(bundle, fingerprint)['plan']
    output = dict(mode='read-only-preflight', scope=scope, plan=plan, liveExecutionAuthorized=False)
    if not getattr(args, 'restoration_receipt', None):
        output['approvalScope'] = approval_scope
    if equivalence is not None:
        output['metadataEquivalence'] = equivalence
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pr', required=True, type=int)
    parser.add_argument('--build-id', help='Exact successful build ID; omit for unique merged-commit lookup')
    parser.add_argument('--previous', help='Exact tagged candidate; omit to read current verified routing')
    for field in ('production', 'account'):
        parser.add_argument('--'+field, required=True)
    parser.add_argument('--restoration-receipt', help='Explicit reviewed isolated restoration completion receipt')
    parser.add_argument('--execute', action='store_true', help='Separately authorized candidate release')
    parser.add_argument('--approved-scope', help='Exact approvalScope from read-only preflight; only for an explicitly owner-authorized remote candidate release')
    args = parser.parse_args()
    stage = 'inputs'
    def report(value):
        nonlocal stage
        stage = value
    try:
        result = run(args, report=report)
        print(json.dumps(result, indent=2))
        return 1 if result.get('phase') == 'rolledBack' else 0
    except (Exception, KeyboardInterrupt) as error:
        print(failure_notice(stage, error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
