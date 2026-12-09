"""Rehearse actual state transitions in memory; no cloud client or credentials."""
import copy
import unittest

from candidate_release_plan import config_hash
from release_procedure import prepare
from test_candidate_release_plan import CFG, NEW, OLD, PROD, IMAGE
from test_release_procedure import bundle


class SimulatedService:
    def __init__(self, initial):
        self.state = copy.deepcopy(initial)
        self.generation = 0
        self.writes = []

    def capture(self):
        return self.generation, copy.deepcopy(self.state)

    def mutate(self, generation, action, target, image=None):
        if generation != self.generation:
            raise ValueError('Stale service generation')
        if action == 'create':
            if target in self.state['revisions']:
                raise ValueError('Revision already exists')
            self.state['revisions'][target] = {
                'name': target, 'image': image, 'configuration': copy.deepcopy(CFG),
                'ready': True, 'health': {'revision': target, 'ok': True}}
        elif action == 'tag':
            self.state['traffic'][1]['revision'] = target
        else:
            raise ValueError('Unknown simulated action')
        self.generation += 1
        self.writes.append((action, target))

    def change(self, change):
        change(self.state)
        self.generation += 1


def rehearse(service, hook=lambda stage, service: None):
    b = bundle()
    e = b['plannerEvidence']
    for key in ('staged', 'activated', 'rolledBack'):
        del e[key]
    generation, e['before'] = service.capture()
    checked = prepare(b, config_hash(CFG))['plan']
    create, _, move, _ = checked['releasePlan']
    hook('beforeCreate', service)
    service.mutate(generation, 'create', create['revision'], create['image'])
    hook('afterCreate', service)
    generation, e['staged'] = service.capture()
    e['phase'] = 'staged'
    prepare(b, config_hash(CFG))
    hook('beforeTag', service)
    service.mutate(generation, 'tag', move['to'])
    hook('afterTag', service)
    generation, e['activated'] = service.capture()
    e['phase'] = 'activated'
    try:
        return prepare(b, config_hash(CFG))['plan']['phase']
    except ValueError:
        # Only proceed when the separately validated rollback state is safe.
        e['phase'] = 'rollbackNeeded'
        checked = prepare(b, config_hash(CFG))['plan']
        old = e['activated']['revisions'][checked['previousCandidate']]
        if old.get('health') != {'revision': OLD, 'ok': True}:
            raise ValueError('Previous candidate health not established')
        hook('beforeRollback', service)
        service.mutate(generation, 'tag', checked['rollbackPlan'][1]['to'])
        hook('afterRollback', service)
        _, e['rolledBack'] = service.capture()
        e['phase'] = 'rolledBack'
        return prepare(b, config_hash(CFG))['plan']['phase']


class RehearsalTests(unittest.TestCase):
    def setUp(self):
        self.service = SimulatedService(bundle()['plannerEvidence']['before'])

    def assert_production(self):
        self.assertEqual(self.service.state['traffic'][0],
                         {'revision': PROD, 'percent': 100})

    def test_successful_release(self):
        self.assertEqual(rehearse(self.service), 'activated')
        self.assertEqual(self.service.writes, [('create', NEW), ('tag', NEW)])
        self.assertEqual(self.service.state['revisions'][NEW]['image'], IMAGE)
        self.assert_production()

    def test_health_failure_rolls_back(self):
        def hook(stage, service):
            if stage == 'afterTag':
                service.change(lambda s: s['revisions'][NEW]['health'].update(ok=False))
        self.assertEqual(rehearse(self.service, hook), 'rolledBack')
        self.assertEqual(self.service.writes, [('create', NEW), ('tag', NEW), ('tag', OLD)])
        self.assert_production()

    def test_staging_failure_does_not_move_tag(self):
        def hook(stage, service):
            if stage == 'afterCreate':
                service.change(lambda s: s['revisions'][NEW].update(ready=False))
        with self.assertRaises(ValueError):
            rehearse(self.service, hook)
        self.assertEqual(self.service.writes, [('create', NEW)])
        self.assert_production()

    def test_concurrent_change_prevents_tag_write(self):
        def hook(stage, service):
            if stage == 'beforeTag':
                service.change(lambda s: s['serviceConfiguration'].update(drift=True))
        with self.assertRaisesRegex(ValueError, 'Stale'):
            rehearse(self.service, hook)
        self.assertEqual(self.service.writes, [('create', NEW)])
        self.assert_production()

    def test_unhealthy_old_revision_blocks_rollback(self):
        def hook(stage, service):
            if stage == 'afterTag':
                for name in (NEW, OLD):
                    service.change(lambda s: s['revisions'][name]['health'].update(ok=False))
        with self.assertRaisesRegex(ValueError, 'Previous candidate health'):
            rehearse(self.service, hook)
        self.assertEqual(self.service.writes, [('create', NEW), ('tag', NEW)])
        self.assert_production()

    def test_concurrent_change_prevents_rollback_write(self):
        def hook(stage, service):
            if stage == 'afterTag':
                service.change(lambda s: s['revisions'][NEW]['health'].update(ok=False))
            if stage == 'beforeRollback':
                service.change(lambda s: s['serviceConfiguration'].update(drift=True))
        with self.assertRaisesRegex(ValueError, 'Stale'):
            rehearse(self.service, hook)
        self.assertEqual(self.service.writes, [('create', NEW), ('tag', NEW)])
        self.assert_production()

    def test_failed_restored_health_is_not_success(self):
        def hook(stage, service):
            if stage == 'afterTag':
                service.change(lambda s: s['revisions'][NEW]['health'].update(ok=False))
            if stage == 'afterRollback':
                service.change(lambda s: s['revisions'][OLD]['health'].update(ok=False))
        with self.assertRaises(ValueError):
            rehearse(self.service, hook)
        self.assertEqual(self.service.writes, [('create', NEW), ('tag', NEW), ('tag', OLD)])
        self.assert_production()
