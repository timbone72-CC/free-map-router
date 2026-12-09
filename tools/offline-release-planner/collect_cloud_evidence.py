"""Authenticated gcloud read-only candidate evidence collector; no release executor."""
import argparse
import copy
import json
import re
import subprocess
import sys
from datetime import datetime, timezone

from candidate_release_plan import PROJECT, REGION, SERVICE, REPOSITORY, TAG, SHA, DIGEST, config_hash, require, revision_name, traffic
from release_procedure import approved_hash


def strict_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Duplicate JSON key')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs)


def gcloud_read(args):
    result = subprocess.run(['gcloud', *args, '--project='+PROJECT,
                             '--format=json', '--quiet'],
                            capture_output=True, text=True, timeout=30)
    require(result.returncode == 0, 'Cloud read failed')
    return strict_json(result.stdout)


def normalized_service(service):
    require(service['metadata']['name'] == SERVICE, 'Wrong service')
    cfg = copy.deepcopy(service['spec'])
    del cfg['traffic']
    del cfg['template']['metadata']['name']
    require(len(cfg['template']['spec']['containers']) == 1, 'Unexpected containers')
    del cfg['template']['spec']['containers'][0]['image']
    return cfg


def named_traffic(service, section):
    entries = service[section]['traffic']
    return traffic({'traffic': [
        {'revision': x['revisionName'], 'percent': x.get('percent', 0),
         'tag': x.get('tag'), 'latestRevision': x.get('latestRevision', False)}
        for x in entries]})


def immutable_revision(rev, name):
    require(rev['metadata']['name'] == name, 'Wrong revision')
    require(any(c['type'] == 'Ready' and c['status'] == 'True'
                for c in rev['status']['conditions']), 'Revision is not ready')
    image = rev['status']['imageDigest']
    require(isinstance(image, str) and DIGEST.fullmatch(image), 'Invalid resolved revision digest')
    return image


def registry_digest(record):
    digest = record['image_summary']['fully_qualified_digest']
    require(isinstance(digest, str) and DIGEST.fullmatch(digest), 'Invalid registry digest')
    return digest


def without_image(rev):
    cfg = copy.deepcopy(rev['spec'])
    require(len(cfg['containers']) == 1, 'Unexpected revision containers')
    del cfg['containers'][0]['image']
    return cfg


def collect(commit, build_id, candidate, previous, production, read=gcloud_read):
    require(SHA.fullmatch(commit), 'Invalid commit')
    require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', build_id), 'Invalid build ID')
    for name in (candidate, previous, production):
        revision_name(name)
    require(len({candidate, previous, production}) == 3 and candidate.endswith('-'+commit[:7]), 'Invalid revision identities')
    service_args = ['run', 'services', 'describe', SERVICE, '--region='+REGION]
    before = read(service_args)
    require(named_traffic(before, 'spec') == named_traffic(before, 'status') == (production, candidate), 'Unexpected traffic')
    require(before['spec']['template']['metadata']['name'] == candidate, 'Unexpected template revision')
    fingerprint = config_hash(normalized_service(before))
    require(fingerprint == approved_hash(), 'Configuration drift')
    build = read(['builds', 'describe', build_id])
    require(build['id'] == build_id and build['projectId'] == PROJECT and build['status'] == 'SUCCESS', 'Wrong or unsuccessful build')
    require(build['substitutions']['COMMIT_SHA'] == commit, 'Wrong build commit')
    image = registry_digest(read(['artifacts', 'docker', 'images', 'describe', REPOSITORY+':'+commit]))
    rev_args = ['run', 'revisions', 'describe']
    current = read([*rev_args, candidate, '--region='+REGION])
    old = read([*rev_args, previous, '--region='+REGION])
    prod = read([*rev_args, production, '--region='+REGION])
    require(immutable_revision(current, candidate) == image, 'Candidate digest mismatch')
    old_image = immutable_revision(old, previous)
    immutable_revision(prod, production)
    require(registry_digest(read(['artifacts', 'docker', 'images', 'describe', old_image])) == old_image, 'Previous image unavailable')
    require(without_image(old) == without_image(current), 'Candidate revision configuration changed')
    after = read(service_args)
    require(before['metadata']['resourceVersion'] == after['metadata']['resourceVersion'] and
            before['spec'] == after['spec'] and
            named_traffic(after, 'status') == (production, candidate), 'Service changed during collection')
    return {'mode':'authenticated-gcloud-read-only', 'capturedAt':datetime.now(timezone.utc).isoformat(),
            'commit':commit, 'buildId':build_id, 'candidate':candidate, 'previous':previous,
            'candidateDigest':image, 'configurationFingerprint':fingerprint,
            'production':production, 'productionPercent':100,
            'previousImageAvailable':True, 'revisionNonImageSpecsEqual':True,
            'applicationHealthVerified':False, 'githubProvenanceVerified':False,
            'liveExecutionAuthorized':False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for key in ('commit','build-id','candidate','previous','production'):
        p.add_argument('--'+key, required=True)
    a = p.parse_args()
    try:
        print(json.dumps(collect(a.commit,a.build_id,a.candidate,a.previous,a.production),indent=2))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.SubprocessError):
        print('STOP: read-only evidence missing, inconsistent, or unavailable', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
