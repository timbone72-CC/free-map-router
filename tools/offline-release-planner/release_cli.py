"""Owner-operated candidate release entry point. Default: read-only preflight.
Live execution is separately authorized, never part of consistency cleanup.
"""
import argparse
import json
import re
import subprocess
import sys

from candidate_release_plan import PROJECT, REGION, SERVICE, REPOSITORY, require, revision_name
from cloud_release_backend import CloudBackend
from cloud_release_transport import CloudTransport
from collect_cloud_evidence import gcloud_read, named_traffic, registry_digest, strict_json
from release_execution import execute_release
from release_identity_adapter import REPO, WORKFLOW_ID, normalize_identity
from release_lock import release_lock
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
    require(len({scope[k] for k in ('production', 'previous', 'candidate')}) == 3,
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


def run(args, *, gh=github_read, cloud_read=gcloud_read, ask=input, lock=release_lock):
    require(args.pr > 0 and (args.build_id is None or BUILD_ID.fullmatch(args.build_id)),
            'Exact PR and optional build ID required')
    require(re.fullmatch(r'[^\s@]+@[^\s@]+', args.account), 'Designated account required')
    read = lambda fields: cloud_read([*fields, '--account='+args.account])
    identity = fresh_identity(args.pr, args.build_id, read, gh)
    # Discovery is read-only. Freeze the selected identities for all later
    # exact checks; never discover again during an authorized transaction.
    from copy import copy
    args = copy(args)
    args.build_id = identity['build']['id']
    if args.previous is None:
        args.previous = discover_previous(revision_name(args.production), read)
    scope, bundle = scope_and_bundle(args, identity, read)
    fingerprint = approved_hash()
    if getattr(args, 'restoration_receipt', None):
        from isolated_cloud import load_restoration
        scope['restoration'] = load_restoration(args.restoration_receipt,scope['production'],scope['previous'],fingerprint)
    def authorize(requested):
        require(requested == scope, 'Unexpected approval scope')
        current = fresh_identity(args.pr, args.build_id, read, gh)
        require(current == identity, 'GitHub or build evidence changed')
        if args.execute:
            require(sys.stdin.isatty(), 'Interactive owner terminal required')
            confirm(scope, ask)
        return dict(scope=scope, identity=current)
    backend = CloudBackend(scope=scope, expected_hash=fingerprint, authorize=authorize,
                           transport=CloudTransport(args.account), read=read)
    if args.execute:
        result = execute_release(bundle, fingerprint, backend, lock=lock)
        return dict(mode='candidate-transaction', phase=result['phase'], scope=scope,
                    productionPercent=result['productionPercent'])
    with lock():
        backend.verify_authority(bundle)
        bundle['plannerEvidence']['before'] = backend.capture()['snapshot']
        plan = prepare(bundle, fingerprint)['plan']
    return dict(mode='read-only-preflight', scope=scope, plan=plan, liveExecutionAuthorized=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pr', required=True, type=int)
    parser.add_argument('--build-id', help='Exact successful build ID; omit for unique merged-commit lookup')
    parser.add_argument('--previous', help='Exact tagged candidate; omit to read current verified routing')
    for field in ('production', 'account'):
        parser.add_argument('--'+field, required=True)
    parser.add_argument('--restoration-receipt', help='Explicit reviewed isolated restoration completion receipt')
    parser.add_argument('--execute', action='store_true', help='Separately authorized candidate release; interactive confirmation required')
    args = parser.parse_args()
    try:
        result = run(args)
        print(json.dumps(result, indent=2))
        return 1 if result.get('phase') == 'rolledBack' else 0
    except (Exception, KeyboardInterrupt):
        # Cloud responses may contain configuration values; never print them.
        print('STOP: release checks failed or outcome uncertain. Do not rerun a mutation without inspecting current state.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
