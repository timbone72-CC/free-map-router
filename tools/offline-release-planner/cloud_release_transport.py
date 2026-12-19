"""Narrow Cloud Run mutation transport; no CLI or independent release authority.

Call only inside the authorized, locked coordinator. Read-back validation and
revision-specific health remain the caller's responsibility. No automatic retry.
"""
import copy
import json
import re
import subprocess
import time
import urllib.request

PROJECT = 'free-map-router'
REGION = 'us-central1'
SERVICE = 'fmr-route-optimizer'
NAME = f'projects/{PROJECT}/locations/{REGION}/services/{SERVICE}'
BASE = 'https://run.googleapis.com/v2/'
TAG = 'auth-candidate'
TYPE = 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION'
REPO = f'{REGION}-docker.pkg.dev/{PROJECT}/cloud-run-source-deploy/{SERVICE}'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def revision(name):
    require(isinstance(name, str) and len(name) <= 63 and
            re.fullmatch(SERVICE + r'-[a-z0-9]+(?:-[a-z0-9]+)*', name),
            'Invalid revision name')
    return name


def topology(entries):
    from candidate_release_plan import traffic
    require(isinstance(entries, list) and all(x.get('type') == TYPE for x in entries),
            'Unexpected traffic allocations')
    p, c = traffic({'traffic': entries})
    return revision(p), revision(c)


def check_service(service):
    require(service.get('name') == NAME and bool(service.get('etag')) and
            not service.get('reconciling') and service.get('generation') is not None and
            service['generation'] == service.get('observedGeneration'), 'Service not reconciled')
    expected = topology(service['traffic'])
    require(topology(service['trafficStatuses']) == expected, 'Observed routing differs')
    return expected


def move_request(service, action):
    p, c = check_service(service)
    require(action['action'] in ('move_candidate_tag_only', 'restore_candidate_tag_only') and
            action.get('tag') == TAG and action['from'] == c, 'Wrong candidate transition')
    target = revision(action['to'])
    require(target != c and (target != p or action['action'] == 'restore_candidate_tag_only'),
            'Invalid candidate target')
    traffic = copy.deepcopy(service['traffic'])
    if len(traffic) == 1:
        # Split the combined named allocation; production stays pinned.
        traffic = [dict(revision=p, percent=100, type=TYPE),
                   dict(revision=target, tag=TAG, type=TYPE)]
    else:
        next(x for x in traffic if x.get('tag') == TAG)['revision'] = target
    require(topology(traffic) == (p, target), 'Production traffic changed')
    return {'name': NAME, 'etag': service['etag'], 'traffic': traffic}


def stage_command(service, action, account):
    p, c = check_service(service)
    name = revision(action['revision'])
    image = action['image']
    require(action['action'] == 'create_named_revision_without_traffic' and name not in (p, c) and
            re.fullmatch(re.escape(REPO) + r'@sha256:[0-9a-f]{64}', image), 'Invalid stage action')
    require(isinstance(account, str) and re.fullmatch(r'[^\s@]+@[^\s@]+', account), 'Explicit release account required')
    return ['gcloud', 'run', 'deploy', SERVICE, '--project='+PROJECT,
            '--region='+REGION, '--account='+account, '--image='+image,
            '--revision-suffix='+name[len(SERVICE)+1:], '--no-traffic', '--quiet']


class CloudTransport:
    def __init__(self, account, *, run=subprocess.run, open_url=urllib.request.urlopen, sleep=time.sleep):
        require(isinstance(account, str) and re.fullmatch(r'[^\s@]+@[^\s@]+', account), 'Explicit release account required')
        self.account, self.run, self.open_url, self.sleep = account, run, open_url, sleep

    def _token(self):
        result = self.run(['gcloud', 'auth', 'print-access-token', '--account='+self.account],
                          capture_output=True, text=True, timeout=30, check=True)
        return result.stdout.strip()

    def _api(self, path, token, body=None):
        request = urllib.request.Request(BASE + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'},
            method='GET' if body is None else 'PATCH')
        with self.open_url(request, timeout=30) as response:
            return json.load(response)

    def _fresh(self, expected, token):
        actual = self._api(NAME, token)
        check_service(actual)
        require(actual == expected, 'Cloud service changed before mutation')
        return actual

    def move(self, action, expected_service):
        token = self._token()
        fresh = self._fresh(expected_service, token)
        body = move_request(fresh, action)
        op = self._api(NAME+'?updateMask=traffic&allowMissing=false', token, body)
        path = op.get('name', '')
        require(re.fullmatch(r'projects/'+PROJECT+'/locations/'+REGION+r'/operations/[a-zA-Z0-9-]+', path), 'Unknown operation identity; inspect before retry')
        for _ in range(60):
            if op.get('done'):
                require('error' not in op, 'Cloud operation failed; inspect before retry')
                return path
            self.sleep(3)
            op = self._api(path, token)
        raise RuntimeError('Operation outcome uncertain; inspect before retry')

    def create(self, action, expected_service):
        token = self._token()
        command = stage_command(self._fresh(expected_service, token), action, self.account)
        # Never retry a timed-out or unsuccessful deployment.
        self.run(command, capture_output=True, text=True, timeout=600, check=True)
