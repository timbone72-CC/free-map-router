import copy
import unittest

from candidate_release_plan import config_hash
from release_procedure import prepare
from test_candidate_release_plan import fixture, CFG, OLD
from test_release_identity_adapter import captured, HEAD


def bundle():
    pr, checks, build = captured()
    return {'identity': {'pr': pr, 'checks': checks, 'build': build},
            'plannerEvidence': fixture()}


class ProcedureTests(unittest.TestCase):
    def test_combined_phases(self):
        for phase in ('preflight', 'staged', 'activated', 'rollbackNeeded', 'rolledBack'):
            with self.subTest(phase=phase):
                b = bundle()
                b['plannerEvidence']['phase'] = phase
                r = prepare(b, config_hash(CFG))
                self.assertEqual(r['identity']['testedHead'], HEAD)
                self.assertEqual(r['plan']['phase'], phase)
                self.assertEqual(r['plan']['productionPercent'], 100)
                self.assertEqual(r['plan']['rollbackPlan'][1]['to'], OLD)
                self.assertFalse(r['liveExecutionAuthorized'])
                self.assertFalse(r['plan']['liveExecutionAuthorized'])

    def test_failed_activation_rollback_model(self):
        b = bundle()
        e = b['plannerEvidence']
        e['phase'] = 'rolledBack'
        item = e['activated']['revisions'][e['candidateRevision']]
        item['ready'] = False
        item['health']['ok'] = False
        self.assertEqual(prepare(b, config_hash(CFG))['plan']['phase'], 'rolledBack')
        e['rolledBack']['revisions'][OLD]['health']['ok'] = False
        with self.assertRaises(ValueError):
            prepare(b, config_hash(CFG))

    def test_cross_component_mismatches(self):
        cases = [
            lambda b: b['plannerEvidence'].update(commit='a'*40),
            lambda b: b['plannerEvidence']['build'].update(id='00000000-0000-0000-0000-000000000000'),
            lambda b: b['identity']['checks'].update(statuses=[]),
            lambda b: b['plannerEvidence']['mergeEvidence'].update(ciPassed=False),
            lambda b: b['plannerEvidence']['before']['traffic'][0].update(percent=99),
        ]
        for i, mutate in enumerate(cases):
            with self.subTest(case=i):
                b = bundle()
                mutate(b)
                with self.assertRaises(ValueError):
                    prepare(b, config_hash(CFG))

    def test_caller_hash_cannot_be_replaced_by_bundle(self):
        b = bundle()
        e = b['plannerEvidence']
        changed = copy.deepcopy(CFG)
        changed['settings']['mode'] = 'changed'
        e['approvedConfiguration'] = changed
        b['expectedConfigHash'] = config_hash(changed)
        with self.assertRaises(ValueError):
            prepare(b, config_hash(CFG))
        for missing in ('', None, 'not-a-hash'):
            with self.subTest(expected=missing), self.assertRaises(ValueError):
                prepare(bundle(), missing)
