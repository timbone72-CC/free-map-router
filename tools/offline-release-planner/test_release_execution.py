"""Offline coordinator/real local lock integration; planner is a test double."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from release_execution import ExecutionStopped, execute_release, execute_rollback
from release_lock import ReleaseLockError, _locked_home

OLD, NEW = 'old', 'new'


def item(name, healthy=True):
    return {'ready': True, 'health': {'revision': name, 'ok': healthy}}


def bundle(phase='preflight'):
    return {'plannerEvidence': {'phase': phase, 'candidateRevision': NEW}}


class Backend:
    def __init__(self, home, *, bad_health=False, bad_old=False, drift=False,
                 ambiguous=False, rollback=False):
        self.home = home
        self.bad_health = bad_health
        self.bad_old = bad_old
        self.drift = drift
        self.ambiguous = ambiguous
        self.version = 0
        self.writes = []
        self.calls = []
        self.snapshot = {'tag': OLD, 'revisions': {OLD: item(OLD, not bad_old)}}
        if rollback:
            self.snapshot['tag'] = NEW
            self.snapshot['revisions'][NEW] = item(NEW)

    def held(self, name):
        self.calls.append(name)
        try:
            with _locked_home(self.home):
                raise AssertionError('Coordinator did not hold lock')
        except ReleaseLockError as exc:
            if 'Another FRN release' not in str(exc):
                raise

    def verify_authority(self, bundle):
        self.held('authority')

    def capture(self):
        self.held('capture')
        if self.drift and self.calls.count('capture') == 2:
            self.version += 1
        return {'version': self.version, 'snapshot': deepcopy(self.snapshot)}

    def create(self, action, expected):
        self.held('create')
        self.writes.append('create')
        self.version += 1
        self.snapshot['revisions'][NEW] = item(NEW)
        if self.ambiguous:
            raise TimeoutError('Unknown outcome')

    def move(self, action, expected):
        self.held('move')
        target = action['to']
        self.writes.append(target)
        self.version += 1
        self.snapshot['tag'] = target
        if target == NEW:
            self.snapshot['revisions'][NEW] = item(NEW, not self.bad_health)

    def prepare(self, bundle, expected_hash):
        self.held('planner')
        e = bundle['plannerEvidence']
        phase = e['phase']
        fields = {'preflight': 'before', 'staged': 'staged',
                  'rollbackNeeded': 'activated', 'activated': 'activated',
                  'rolledBack': 'rolledBack'}
        expected_tag = NEW if phase in ('rollbackNeeded', 'activated') else OLD
        if e[fields[phase]]['tag'] != expected_tag:
            raise ValueError('Unexpected routing')
        return {'phase': phase, 'previousCandidate': OLD,
                'releasePlan': [{'revision': NEW}, {}, {'to': NEW}, {}],
                'rollbackPlan': [{}, {'to': OLD}, {}]}


class ExecutionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)

    def lock(self):
        return _locked_home(self.home)

    def run_release(self, backend):
        with patch('release_execution._prepare', backend.prepare):
            return execute_release(bundle(), 'hash', backend, lock=self.lock)

    def test_lock_spans_successful_release(self):
        backend = Backend(self.home)
        self.assertEqual(self.run_release(backend)['phase'], 'activated')
        self.assertEqual(backend.writes, ['create', NEW])
        with self.lock():
            pass

    def test_lock_spans_health_failure_rollback(self):
        backend = Backend(self.home, bad_health=True)
        self.assertEqual(self.run_release(backend)['phase'], 'rolledBack')
        self.assertEqual(backend.writes, ['create', NEW, OLD])

    def test_competing_execution_stops_before_authority(self):
        backend = Backend(self.home)
        with self.lock(), self.assertRaises(ReleaseLockError):
            self.run_release(backend)
        self.assertEqual(backend.calls, [])

    def test_changed_state_stops_before_write(self):
        backend = Backend(self.home, drift=True)
        with self.assertRaisesRegex(ExecutionStopped, 'State changed'):
            self.run_release(backend)
        self.assertEqual(backend.writes, [])

    def test_unknown_outcome_not_retried_and_releases_lock(self):
        backend = Backend(self.home, ambiguous=True)
        with self.assertRaises(TimeoutError):
            self.run_release(backend)
        self.assertEqual(backend.writes, ['create'])
        with self.lock():
            pass

    def test_unhealthy_previous_blocks_automatic_recovery(self):
        backend = Backend(self.home, bad_health=True, bad_old=True)
        with self.assertRaisesRegex(ExecutionStopped, 'Previous candidate health'):
            self.run_release(backend)
        self.assertEqual(backend.writes, ['create', NEW])

    def test_explicit_rollback_holds_lock(self):
        backend = Backend(self.home, rollback=True)
        with patch('release_execution._prepare', backend.prepare):
            result = execute_rollback(bundle('rollbackNeeded'), 'hash', backend,
                                      lock=self.lock)
        self.assertEqual(result['phase'], 'rolledBack')
        self.assertEqual(backend.writes, [OLD])

    def test_protected_state_failure_not_treated_as_health_failure(self):
        backend = Backend(self.home, bad_health=True)
        def rejected(bundle, expected_hash):
            if bundle['plannerEvidence']['phase'] == 'rollbackNeeded':
                raise ValueError('Configuration drift')
            return backend.prepare(bundle, expected_hash)
        with patch('release_execution._prepare', rejected):
            with self.assertRaisesRegex(ValueError, 'Configuration drift'):
                execute_release(bundle(), 'hash', backend, lock=self.lock)
        self.assertEqual(backend.writes, ['create', NEW])
