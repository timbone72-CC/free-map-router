#!/usr/bin/env python3
"""FRN offline candidate-release planner. No network, shell, or cloud writes.
Input: normalized evidence JSON. Output: plan JSON, never executable commands.
Evidence authenticity and normalization are responsibilities of a future adapter.
"""
import argparse
import hashlib
import json
import re
import sys

PROJECT = 'free-map-router'
REGION = 'us-central1'
SERVICE = 'fmr-route-optimizer'
REPOSITORY = f'{REGION}-docker.pkg.dev/{PROJECT}/cloud-run-source-deploy/{SERVICE}'
TAG = 'auth-candidate'
SHA = re.compile(r'[0-9a-f]{40}')
DIGEST = re.compile(re.escape(REPOSITORY) + r'@sha256:[0-9a-f]{64}')
REVISION = re.compile(re.escape(SERVICE) + r'-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def config_hash(config):
    # The adapter must supply the complete canonical configuration, not a subset.
    require(isinstance(config, dict) and bool(config), 'Missing normalized configuration')
    return hashlib.sha256(json.dumps(config, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def revision_name(name):
    require(isinstance(name, str) and len(name) <= 63 and REVISION.fullmatch(name), 'Invalid named revision')
    return name


def traffic(snapshot):
    # This utility intentionally supports only the observed FRN topology.
    t = snapshot['traffic']
    require(isinstance(t, list) and len(t) in (1, 2), 'Unsupported traffic topology')
    require(all(not x.get('latestRevision') for x in t), 'Floating latest-revision traffic is not allowed')
    # Cloud Run may combine observed allocations when the candidate tag
    # points to the named 100% production revision after promotion.
    if len(t) == 1:
        require(t[0].get('tag') == TAG and t[0].get('percent') == 100,
                'Expected named production and candidate tag')
        name = revision_name(t[0]['revision'])
        return name, name
    prod = [x for x in t if x.get('percent') == 100 and not x.get('tag')]
    cand = [x for x in t if x.get('tag') == TAG and x.get('percent', 0) == 0]
    require(len(prod) == len(cand) == 1, 'Expected one 100% production revision and one zero-traffic candidate')
    return revision_name(prod[0]['revision']), revision_name(cand[0]['revision'])


def revision(snapshot, name, image=None, fingerprint=None, health=False, ready=True):
    item = snapshot['revisions'][name]
    require(item['name'] == name, 'Named revision identity mismatch')
    if ready:
        require(item['ready'] is True, 'Named revision not ready')
    require(isinstance(item['image'], str) and DIGEST.fullmatch(item['image']), 'Revision image is not an immutable FRN digest')
    if image is not None:
        require(item['image'] == image, 'Revision image mismatch')
    if fingerprint is not None:
        require(config_hash(item['configuration']) == fingerprint, 'Revision configuration drift')
    if health:
        require(item.get('health') == {'revision': name, 'ok': True}, 'Missing successful health evidence for exact revision')
    return item


def plan(e):
    require(e['schemaVersion'] == 1, 'Unsupported evidence schema')
    require(e['target'] == {'project': PROJECT, 'region': REGION, 'service': SERVICE}, 'Wrong service target')
    commit = e['commit']
    require(isinstance(commit, str) and SHA.fullmatch(commit), 'Full commit SHA required')
    build = e['build']
    require(build['status'] == 'SUCCESS' and build['commit'] == commit and build['project'] == PROJECT, 'Build identity or result mismatch')
    require(isinstance(build['id'], str) and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', build['id']), 'Missing exact build ID')
    require(e['mergeEvidence'] == {'commit': commit, 'protectedMerge': True, 'ciPassed': True, 'preservationPassed': True}, 'Missing exact protected-merge evidence')
    image = e['registry']['image']
    require(e['registry']['tag'] == f'{REPOSITORY}:{commit}' and isinstance(image, str) and DIGEST.fullmatch(image), 'Exact commit-tag digest required')
    new = revision_name(e['candidateRevision'])
    require(new.endswith('-' + commit[:7]), 'Candidate name does not match commit')
    before = e['before']
    prod, old = traffic(before)
    require(new not in (prod, old) and new not in before['revisions'], 'Candidate revision already exists')
    approved = config_hash(e['approvedConfiguration'])
    require(config_hash(before['serviceConfiguration']) == approved, 'Current service template differs from approved configuration')
    # Service and revision specs differ. A verified adapter may supply a
    # separate approved-template revision baseline; legacy fixtures use the
    # service configuration for both. Neither baseline authenticates itself.
    prior_configuration = config_hash(e.get('approvedRevisionConfiguration', e['approvedConfiguration']))
    prior = revision(before, old, fingerprint=prior_configuration, health=True)
    production = revision(before, prod)
    production_image = production['image']
    production_config = config_hash(production['configuration'])
    def check_snapshot(s, expected_tag):
        require(traffic(s) == (prod, expected_tag), 'Production traffic or candidate tag changed unexpectedly')
        require(config_hash(s['serviceConfiguration']) == approved, 'Service configuration drift')
        revision(s, prod, production_image, production_config)
        revision(s, old, prior['image'], prior_configuration)
    actions = [{'action':'create_named_revision_without_traffic', 'revision':new,'image':image}, {'action':'verify_named_revision_ready_image_configuration','revision':new}, {'action':'move_candidate_tag_only','tag':TAG,'from':old,'to':new}, {'action':'verify_exact_candidate_health_and_unchanged_production','revision':new}]
    rollback = [{'action':'verify_previous_candidate_and_unchanged_production','revision':old,'image':prior['image']}, {'action':'restore_candidate_tag_only','tag':TAG,'from':new,'to':old}, {'action':'verify_previous_candidate_health_and_unchanged_production','revision':old}]
    phase = e.get('phase','preflight')
    require(phase in ('preflight','staged','activated','rollbackNeeded','rolledBack'), 'Unsupported phase')
    if phase != 'preflight':
        staged = e['staged']
        check_snapshot(staged, old)
        # Never infer readiness from service-level latestReadyRevision.
        revision(staged, new, image, prior_configuration)
    if phase in ('activated','rollbackNeeded','rolledBack'):
        activated = e['activated']
        check_snapshot(activated, new)
        revision(activated, new, image, prior_configuration, health=phase == 'activated', ready=phase == 'activated')
    if phase == 'rolledBack':
        restored = e['rolledBack']
        check_snapshot(restored, old)
        revision(restored, old, prior['image'], prior_configuration, health=True)
    return {'mode':'offline-evidence-only','phase':phase,'target':e['target'],'commit':commit,'buildId':build['id'],'candidateImage':image,'productionRevision':prod,'productionPercent':100,'previousCandidate':old,'configurationFingerprint':approved,'releasePlan':actions,'rollbackPlan':rollback,'liveExecutionAuthorized':False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', help='normalized evidence JSON file')
    args = parser.parse_args()
    try:
        with open(args.evidence, encoding='utf-8') as f:
            result = plan(json.load(f))
        print(json.dumps(result, indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OSError) as exc:
        print(f'STOP: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
