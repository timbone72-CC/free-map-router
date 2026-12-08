"""Locked candidate transaction coordinator; no live Cloud adapter or CLI.

Backend must provide fresh authenticated evidence and separately authorized
mutations. A matching read is not an atomic Cloud precondition.
"""
from copy import deepcopy

from release_lock import release_lock


class ExecutionStopped(RuntimeError):
    """Stop; never retry an uncertain mutation automatically."""


def _check(condition, message):
    if not condition:
        raise ExecutionStopped(message)


def _prepare(bundle, expected_hash):
    from release_procedure import prepare
    return prepare(bundle, expected_hash)['plan']


def _unchanged(backend, snapshot):
    # Includes backend's opaque version token; compare full sampled evidence.
    _check(backend.capture() == snapshot, 'State changed before mutation')


def execute_release(bundle, expected_hash, backend, *, lock=release_lock):
    """Coordinate a staged release and bounded health-failure rollback.

    Backend contract: capture() returns {'version': ..., 'snapshot': ...};
    verify_authority(bundle) independently checks fresh identity and approval;
    create(action, expected) and move(action, expected) return only after
    reconciliation. Ambiguous outcomes raise; there are no mutation retries.
    capture includes exact-revision health and immutable revision evidence.
    Backend is not implemented here; caller must not use untrusted evidence.
    """
    with lock():
        b = deepcopy(bundle)
        e = b['plannerEvidence']
        _check(e.get('phase', 'preflight') == 'preflight', 'Expected preflight')
        backend.verify_authority(b)
        before = backend.capture()
        e['before'] = deepcopy(before['snapshot'])
        p = _prepare(b, expected_hash)
        create, _, activate, _ = p['releasePlan']
        _unchanged(backend, before)
        backend.create(create, before)
        staged = backend.capture()
        e['staged'] = deepcopy(staged['snapshot'])
        e['phase'] = 'staged'
        _prepare(b, expected_hash)
        _unchanged(backend, staged)
        backend.move(activate, staged)
        active = backend.capture()
        e['activated'] = deepcopy(active['snapshot'])
        e['phase'] = 'rollbackNeeded'
        # Check all protected identities and configuration BEFORE treating
        # a candidate health failure as a recoverable condition.
        p = _prepare(b, expected_hash)
        candidate = e['activated']['revisions'][e['candidateRevision']]
        if (candidate.get('ready') is True and candidate.get('health') ==
                {'revision': e['candidateRevision'], 'ok': True}):
            e['phase'] = 'activated'
            return _prepare(b, expected_hash)
        old = p['previousCandidate']
        previous = e['activated']['revisions'][old]
        _check(previous.get('ready') is True and previous.get('health') ==
               {'revision': old, 'ok': True}, 'Previous candidate health not established')
        _unchanged(backend, active)
        backend.move(p['rollbackPlan'][1], active)
        restored = backend.capture()
        e['rolledBack'] = deepcopy(restored['snapshot'])
        e['phase'] = 'rolledBack'
        return _prepare(b, expected_hash)


def execute_rollback(bundle, expected_hash, backend, *, lock=release_lock):
    """Restore the recorded previous candidate after separately authorized review.

    The original before/staged snapshots must be authenticated by the backend;
    the active and restored snapshots are collected inside the same lock.
    """
    with lock():
        b = deepcopy(bundle)
        e = b['plannerEvidence']
        _check(e.get('phase') == 'rollbackNeeded', 'Expected rollbackNeeded')
        backend.verify_authority(b)
        active = backend.capture()
        e['activated'] = deepcopy(active['snapshot'])
        p = _prepare(b, expected_hash)
        old = p['previousCandidate']
        previous = e['activated']['revisions'][old]
        _check(previous.get('ready') is True and previous.get('health') ==
               {'revision': old, 'ok': True}, 'Previous candidate health not established')
        _unchanged(backend, active)
        backend.move(p['rollbackPlan'][1], active)
        e['rolledBack'] = deepcopy(backend.capture()['snapshot'])
        e['phase'] = 'rolledBack'
        return _prepare(b, expected_hash)
