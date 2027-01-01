"""Connect the read-only Cloud collector, planner and mutation transport.

No CLI. An independently authenticated, exact-scope approval provider is
required; a supplied evidence file alone is never execution authority.
"""
from copy import deepcopy
import re
import time
import urllib.error
import urllib.request
import uuid

from candidate_release_plan import (PROJECT, REGION, SERVICE, REPOSITORY, TAG,
                                    DIGEST, config_hash, require, revision_name)
from cloud_release_transport import NAME, CloudTransport, check_service
from collect_cloud_evidence import (gcloud_read, named_traffic, normalized_service,
                                    registry_digest, without_image, strict_json)
from release_identity_adapter import normalize_identity


def correlated_health(service, revision, read, *, open_url=urllib.request.urlopen,
                      sleep=time.sleep):
    """Only the tagged revision is reachable. Uncertain evidence stops."""
    uri = next(x['uri'] for x in service['trafficStatuses'] if x.get('tag') == TAG)
    require(re.fullmatch(r'https://[a-z0-9-]+\.a\.run\.app', uri), 'Unexpected health URL')
    probe = 'frn-release-' + uuid.uuid4().hex
    url = uri + '/health?release_probe=' + probe
    try:
        with open_url(url, timeout=30) as response:
            status = response.status
            require(response.geturl() == url, 'Health redirect')
            body = strict_json(response.read())
            ok = status == 200 and body.get('ok') is True and body.get('service') == SERVICE
    except urllib.error.HTTPError as exc:
        status, ok = exc.code, False
    query = ('resource.type="cloud_run_revision" AND resource.labels.service_name="'+SERVICE+
             '" AND resource.labels.location="'+REGION+'" AND httpRequest.requestUrl:"'+probe+'"')
    for attempt in range(6):
        rows = read(['logging', 'read', query, '--freshness=10m', '--limit=10'])
        if rows:
            require(len(rows) == 1 and rows[0]['resource']['labels']['revision_name'] == revision and
                    rows[0]['httpRequest']['status'] == status and
                    rows[0]['httpRequest']['requestUrl'] == url, 'Health log identity mismatch')
            return {'revision': revision, 'ok': ok}
        if attempt < 5:
            sleep(2)
    raise ValueError('Exact revision health log unavailable')


class CloudBackend:
    def __init__(self, *, scope, expected_hash, authorize, transport, read=None,
                 probe=correlated_health, sdk_transition=None, sdk_version=None):
        require(isinstance(transport, CloudTransport), 'Cloud transport required')
        require(callable(authorize), 'Independent approval provider required')
        self.scope = deepcopy(scope)
        self.hash = expected_hash
        self.authorize, self.transport, self.probe = authorize, transport, probe
        self.read = read or (lambda args: gcloud_read([*args, '--account='+transport.account]))
        self.health = {}
        self.health_key = None
        self.baseline = None
        self.uid = None
        self.authorized = False
        self.sdk_transition = deepcopy(sdk_transition)
        self.sdk_version = sdk_version
        self.staged = False
        if self.sdk_transition is not None:
            require(callable(sdk_version) and
                    self.sdk_transition['exactLiveFingerprint'] == expected_hash and
                    self.sdk_transition['annotation'] == 'run.googleapis.com/client-version' and
                    'restoration' not in scope, 'Invalid SDK transition')

    def verify_authority(self, bundle):
        self.authorized = False
        self.staged = False
        e = bundle['plannerEvidence']
        s = self.scope
        require(e.get('phase', 'preflight') == 'preflight',
                'Historical standalone rollback receipt not supported')
        require(s['account'] == self.transport.account and s['commit'] == e['commit'] and
                s['buildId'] == e['build']['id'] and s['candidate'] == e['candidateRevision'] and
                s['image'] == e['registry']['image'], 'Approval scope mismatch')
        for key in ('production', 'previous', 'candidate'):
            revision_name(s[key])
        require(s['candidate'] not in (s['production'], s['previous']) and
                ('restoration' not in s or s['production'] != s['previous']),
                'Approval revisions overlap')
        # Provider must authenticate GitHub provenance and bind owner approval
        # to this exact scope; it is deliberately not a boolean from JSON.
        verified = self.authorize(deepcopy(s))
        require(verified['scope'] == s, 'Independent approval scope mismatch')
        identity = verified['identity']
        normalized = normalize_identity(identity['pr'], identity['checks'], identity['build'])
        require(normalized['mergedCommit'] == s['commit'] and normalized['buildId'] == s['buildId'],
                'Authenticated release identity mismatch')
        build = self.read(['builds', 'describe', s['buildId']])
        require(build['id'] == s['buildId'] and build['projectId'] == PROJECT and
                build['status'] == 'SUCCESS' and build['substitutions']['COMMIT_SHA'] == s['commit'],
                'Cloud Build identity mismatch')
        require(registry_digest(self.read(['artifacts', 'docker', 'images', 'describe',
                                          REPOSITORY+':'+s['commit']])) == s['image'], 'Registry digest changed')
        bundle['identity'] = deepcopy(identity)
        first = self._capture()
        snap = first['snapshot']
        require(check_service(first['version']) == (s['production'], s['previous']) and
                s['candidate'] not in snap['revisions'], 'Not the approved initial routing')
        expected_template = s.get('restoration', {}).get('template', s['previous'])
        require(first['templateRevision'] == expected_template, 'Unexpected initial template revision')
        old = snap['revisions'][s['previous']]
        require(old['ready'] and old.get('health') == {'revision': s['previous'], 'ok': True},
                'Previous candidate not healthy')
        require(registry_digest(self.read(['artifacts', 'docker', 'images', 'describe', old['image']])) ==
                old['image'], 'Previous image unavailable')
        self.baseline = deepcopy(old['configuration'])
        self.uid = first['version']['uid']
        e['approvedConfiguration'] = deepcopy(snap['serviceConfiguration'])
        e['approvedRevisionConfiguration'] = deepcopy(self.baseline)
        self.authorized = True

    def _capture(self):
        s = self.scope
        token = self.transport._token()
        raw = self.transport._api(NAME, token)
        production, active = check_service(raw)
        require(production == s['production'] and active in (s['previous'], s['candidate']),
                'Unexpected routing')
        require(bool(raw.get('uid')) and (self.uid is None or self.uid == raw['uid']), 'Service identity changed')
        service = self.read(['run', 'services', 'describe', SERVICE, '--region='+REGION])
        require(named_traffic(service, 'spec') == named_traffic(service, 'status') == (production, active),
                'Cloud API routing mismatch')
        cfg = normalized_service(service)
        template = service['spec']['template']['metadata']['name']
        transition = self.sdk_transition
        if transition is not None and self.staged:
            require(template == s['candidate'] and
                    config_hash(cfg) == transition['exactStagedFingerprint'],
                    'Configuration drift')
            # The offline planner still compares one exact baseline. Project
            # ONLY the already-verified SDK annotation back to its live value.
            cfg['template']['metadata']['annotations'][transition['annotation']] = transition['liveVersion']
        require(config_hash(cfg) == self.hash, 'Configuration drift')
        restoration = s.get('restoration')
        permitted = (s['previous'], s['candidate'])
        if restoration is not None:
            from isolated_cloud import RESTORE
            require(restoration['template'] == RESTORE and RESTORE not in permitted and RESTORE != production,
                    'Unexpected restored template identity')
            permitted += (RESTORE,)
        require(template in permitted, 'Unexpected template revision')
        rows = self.read(['run', 'revisions', 'list', '--service='+SERVICE, '--region='+REGION])
        available = {x['metadata']['name'] for x in rows}
        names = {production, s['previous'], template, active}
        if s['candidate'] in available:
            names.add(s['candidate'])
        revisions = {}
        for name in sorted(names):
            row = self.read(['run', 'revisions', 'describe', name, '--region='+REGION])
            require(row['metadata']['name'] == name, 'Revision identity mismatch')
            image = row['status']['imageDigest']
            require(DIGEST.fullmatch(image), 'Invalid revision digest')
            ready = any(x['type'] == 'Ready' and x['status'] == 'True' for x in row['status']['conditions'])
            revisions[name] = {'name': name, 'image': image, 'ready': ready,
                               'configuration': without_image(row)}
        if self.baseline is not None:
            for name in names - {production}:
                require(revisions[name]['configuration'] == self.baseline, 'Candidate revision configuration drift')
        require(revisions[template]['configuration'] == revisions[s['previous']]['configuration'],
                'Template and previous revision differ')
        if restoration is not None and template == restoration['template']:
            from isolated_cloud import validate_restoration
            validate_restoration(restoration, raw, cfg, revisions, production, active, s['previous'])
        # A prior exact-revision health sample remains historical when untagged.
        # Refresh it whenever that revision becomes active again.
        key = (raw['etag'], active)
        if key != self.health_key:
            proof = self.probe(raw, active, self.read)
            require(proof.get('revision') == active and type(proof.get('ok')) is bool,
                    'Invalid exact-revision health proof')
            self.health[active] = deepcopy(proof)
            self.health_key = key
        for name, proof in self.health.items():
            if name in revisions:
                revisions[name]['health'] = deepcopy(proof)
        require(self.transport._api(NAME, token) == raw, 'Cloud service changed during capture')
        snapshot = {'traffic': deepcopy(raw['traffic']), 'revisions': revisions,
                    'serviceConfiguration': cfg}
        return {'version': raw, 'snapshot': snapshot, 'templateRevision': template}

    def capture(self):
        require(self.authorized, 'No independent release approval')
        return self._capture()

    def create(self, action, expected):
        require(self.authorized and action['revision'] == self.scope['candidate'] and
                action['image'] == self.scope['image'], 'Unauthorized staging')
        if self.sdk_transition is not None:
            require(self.sdk_version() == self.sdk_transition['installedVersion'],
                    'Installed SDK version differs from live metadata')
        self.transport.create(action, expected['version'])
        self.staged = True

    def move(self, action, expected):
        require(self.authorized, 'No independent release approval')
        pair = (action['from'], action['to'])
        require(pair in ((self.scope['previous'], self.scope['candidate']),
                         (self.scope['candidate'], self.scope['previous'])), 'Unauthorized tag move')
        self.transport.move(action, expected['version'])
