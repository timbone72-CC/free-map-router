"""Full offline component integration with fake external Cloud/approval I/O."""
from copy import deepcopy
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from candidate_release_plan import config_hash, SERVICE, TAG, REPOSITORY
from cloud_release_backend import CloudBackend, correlated_health
from cloud_release_transport import CloudTransport, NAME, TYPE
from collect_cloud_evidence import normalized_service
from release_execution import execute_release
from release_lock import _locked_home
from test_candidate_release_plan import fixture, PROD, OLD, NEW, IMAGE, COMMIT


def identity():
    head = 'a933731a97156512aaa18798912f9184f3dd506f'
    e = fixture()
    return {'pr': dict(head_sha=head, merge_commit_sha=COMMIT, merged=True, state='closed',
                       base='main', head_repo_full_name='timbone72-CC/free-map-router',
                       number=299, merged_at='2026-12-08T05:08:50Z'),
            'checks': dict(repository='timbone72-CC/free-map-router', queriedHead=head,
                workflow_runs=[dict(workflow_id=324498563, id=1, status='completed',
                    conclusion='success', head_sha=head, event='pull_request',
                    created_at='2026-12-08T05:00:55Z', updated_at='2026-12-08T05:01:21Z')],
                statuses=[dict(context='frn/feature-preservation', state='success',
                    creator=dict(login='frn-preservation-verifier[bot]', id=364872243),
                    created_at='2026-12-08T05:04:41Z', updated_at='2026-12-08T05:04:41Z')],
                verify_check=dict(head_sha=head, name='verify', status='completed', conclusion='success',
                    started_at='2026-12-08T05:00:58Z', completed_at='2026-12-08T05:01:20Z',
                    app=dict(id=15368, slug='github-actions'))),
            'build': dict(e['build'], createTime='2026-12-08T05:08:54Z', finishTime='2026-12-08T05:11:09Z')}


class FakeCloud:
    def __init__(self, *, bad_new=False, drift=False, wrong_authority=False):
        self.e = fixture()
        self.scope = dict(account='owner@example.com', commit=COMMIT, buildId=self.e['build']['id'],
                          production=PROD, previous=OLD, candidate=NEW, image=IMAGE)
        self.bad_new, self.drift, self.wrong_authority = bad_new, drift, wrong_authority
        self.active, self.template, self.version = OLD, OLD, 1
        self.images = {PROD: REPOSITORY+'@sha256:'+'1'*64, OLD: REPOSITORY+'@sha256:'+'2'*64}
        self.writes = []
        self.probes = []
        self.transport = CloudTransport(self.scope['account'], run=self.run, open_url=self.open, sleep=lambda n: None)

    def authorize(self, scope):
        return {'scope': dict(scope, image='wrong') if self.wrong_authority else scope, 'identity': identity()}

    def v2(self):
        traffic = [dict(revision=self.scope['production'], percent=100, type=TYPE), dict(revision=self.active, tag=TAG, type=TYPE)]
        observed = deepcopy(traffic)
        observed[1]['uri'] = 'https://auth-candidate---test-uc.a.run.app'
        if self.active == self.scope['production']:
            observed = [dict(observed[1], percent=100)]
        return dict(name=NAME, uid='service-uid', etag=str(self.version), generation=str(self.version),
                    observedGeneration=str(self.version), traffic=traffic, trafficStatuses=observed)

    def v1(self):
        t = [dict(revisionName=self.scope['production'], percent=100), dict(revisionName=self.active, tag=TAG)]
        return dict(metadata=dict(name=SERVICE), spec=dict(traffic=t,
                    template=dict(metadata=dict(name=self.template), spec=dict(containers=[dict(image=self.images[self.template])],
                        serviceAccountName='runtime'))), status=dict(traffic=[dict(t[1], percent=100)] if self.active == self.scope['production'] else deepcopy(t)))

    def read(self, args):
        if args[:3] == ['run', 'services', 'describe']:
            return self.v1()
        if args[:3] == ['run', 'revisions', 'list']:
            return [dict(metadata=dict(name=n)) for n in self.images]
        if args[:3] == ['run', 'revisions', 'describe']:
            n = args[3]
            return dict(metadata=dict(name=n), spec=dict(containers=[dict(image=self.images[n])],
                        revisionSetting='drift' if self.drift and n == NEW else ('production' if n == PROD else 'candidate')),
                        status=dict(imageDigest=self.images[n], conditions=[dict(type='Ready', status='True')]))
        if args[:2] == ['builds', 'describe']:
            return dict(id=self.scope['buildId'], projectId='free-map-router', status='SUCCESS', substitutions={'COMMIT_SHA': COMMIT})
        if args[:4] == ['artifacts', 'docker', 'images', 'describe']:
            return dict(image_summary=dict(fully_qualified_digest=IMAGE if args[4].endswith(COMMIT) else args[4]))
        raise AssertionError(args)

    def probe(self, raw, name, read):
        self.probes.append(name)
        return dict(revision=name, ok=not (self.bad_new and name == NEW))

    def open(self, request, timeout):
        if request.get_method() == 'PATCH':
            body = json.loads(request.data)
            self.active = next(x['revision'] for x in body['traffic'] if x.get('tag') == TAG)
            self.writes.append(self.active)
            self.version += 1
            result = dict(name=NAME.rsplit('/services/', 1)[0]+'/operations/test', done=True)
        else:
            result = self.v2()
        return io.BytesIO(json.dumps(result).encode())

    def run(self, args, **kwargs):
        if args[1:3] == ['auth', 'print-access-token']:
            return SimpleNamespace(stdout='test-token')
        self.assert_stage(args)
        self.template = NEW
        self.images[NEW] = IMAGE
        self.version += 1
        self.writes.append('create')
        return SimpleNamespace(stdout='')

    def assert_stage(self, args):
        assert '--no-traffic' in args and '--image='+IMAGE in args


class BackendTests(unittest.TestCase):
    def execute(self, cloud):
        digest = config_hash(normalized_service(cloud.v1()))
        backend = CloudBackend(scope=cloud.scope, expected_hash=digest, authorize=cloud.authorize,
                               transport=cloud.transport, read=cloud.read, probe=cloud.probe)
        with TemporaryDirectory() as home:
            return execute_release({'identity': identity(), 'plannerEvidence': deepcopy(cloud.e)},
                                   digest, backend, lock=lambda: _locked_home(Path(home)))

    def test_real_components_success(self):
        cloud = FakeCloud()
        self.assertEqual(self.execute(cloud)['phase'], 'activated')
        self.assertEqual(cloud.writes, ['create', NEW])
        self.assertEqual(cloud.v2()['traffic'][0]['revision'], PROD)

    def test_real_components_health_failure_restores(self):
        cloud = FakeCloud(bad_new=True)
        self.assertEqual(self.execute(cloud)['phase'], 'rolledBack')
        self.assertEqual(cloud.writes, ['create', NEW, OLD])
        self.assertEqual(cloud.probes[-1], OLD)

    def test_distinct_revision_config_drift_stops_activation(self):
        cloud = FakeCloud(drift=True)
        with self.assertRaisesRegex(ValueError, 'configuration drift'):
            self.execute(cloud)
        self.assertEqual(cloud.writes, ['create'])

    def test_wrong_authority_no_writes(self):
        cloud = FakeCloud(wrong_authority=True)
        with self.assertRaisesRegex(ValueError, 'approval scope'):
            self.execute(cloud)
        self.assertEqual(cloud.writes, [])

    def test_health_log_wrong_revision_is_not_healthy(self):
        cloud = FakeCloud()
        class Response(io.BytesIO):
            status = 200
            def geturl(self):
                return self.url
        def open_url(url, timeout):
            response = Response(json.dumps({'ok': True, 'service': SERVICE}).encode())
            response.url = url
            return response
        def read(args):
            return [{'resource': {'labels': {'revision_name': NEW}},
                     'httpRequest': {'status': 200, 'requestUrl': 'wrong'}}]
        with self.assertRaisesRegex(ValueError, 'Health log identity'):
            correlated_health(cloud.v2(), OLD, read, open_url=open_url, sleep=lambda n: None)
