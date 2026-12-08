import copy
import io
import json
import unittest
from types import SimpleNamespace
from cloud_release_transport import (CloudTransport, NAME, SERVICE, TYPE, REPO,
                                     move_request, stage_command)

PROD, OLD, NEW = [SERVICE+'-'+x for x in ('prod', 'old', 'new')]
ACCOUNT = 'owner@example.com'
MOVE = {'action': 'move_candidate_tag_only', 'tag': 'auth-candidate', 'from': OLD, 'to': NEW}
CREATE = {'action': 'create_named_revision_without_traffic', 'revision': NEW,
          'image': REPO+'@sha256:'+'a'*64}


def state():
    t = [{'revision': PROD, 'percent': 100, 'type': TYPE},
         {'revision': OLD, 'tag': 'auth-candidate', 'type': TYPE}]
    return {'name': NAME, 'etag': 'fresh', 'generation': '1', 'observedGeneration': '1',
            'traffic': t, 'trafficStatuses': copy.deepcopy(t)}


class TransportTests(unittest.TestCase):
    def test_move_preserves_production(self):
        s = state()
        body = move_request(s, MOVE)
        self.assertEqual(body['traffic'][0], s['traffic'][0])
        self.assertEqual(body['traffic'][1]['revision'], NEW)
        self.assertEqual(s['traffic'][1]['revision'], OLD)
        self.assertEqual(set(body), {'name', 'etag', 'traffic'})

    def test_reject_wrong_source_and_production_target(self):
        for action in (dict(MOVE, **{'from': NEW}), dict(MOVE, to=PROD)):
            with self.assertRaises(ValueError):
                move_request(state(), action)

    def test_reject_observed_drift(self):
        s = state()
        s['trafficStatuses'][1]['revision'] = NEW
        with self.assertRaises(ValueError):
            move_request(s, MOVE)

    def test_stage_digest_only_no_traffic(self):
        cmd = stage_command(state(), CREATE, ACCOUNT)
        self.assertIn('--no-traffic', cmd)
        self.assertIn('--image='+CREATE['image'], cmd)
        self.assertIn('--revision-suffix=new', cmd)
        with self.assertRaises(ValueError):
            stage_command(state(), dict(CREATE, image=REPO+':latest'), ACCOUNT)

    def test_patch_only_and_poll(self):
        calls = []
        path = NAME.rsplit('/services/', 1)[0]+'/operations/test'
        answers = iter([state(), {'name': path}, {'name': path, 'done': True}])
        def open_url(req, timeout):
            calls.append(req)
            return io.BytesIO(json.dumps(next(answers)).encode())
        t = CloudTransport(ACCOUNT, run=lambda *a, **k: SimpleNamespace(stdout='token'),
                           open_url=open_url, sleep=lambda n: None)
        self.assertEqual(t.move(MOVE, state()), path)
        self.assertEqual([x.get_method() for x in calls], ['GET', 'PATCH', 'GET'])
        self.assertTrue(calls[1].full_url.endswith('?updateMask=traffic&allowMissing=false'))
        self.assertEqual(json.loads(calls[1].data), move_request(state(), MOVE))

    def test_changed_state_stops_before_mutation(self):
        changed = state()
        changed['etag'] = 'other'
        calls = []
        def open_url(req, timeout):
            calls.append(req.get_method())
            return io.BytesIO(json.dumps(changed).encode())
        t = CloudTransport(ACCOUNT, run=lambda *a, **k: SimpleNamespace(stdout='token'), open_url=open_url)
        with self.assertRaisesRegex(ValueError, 'changed before mutation'):
            t.move(MOVE, state())
        self.assertEqual(calls, ['GET'])
