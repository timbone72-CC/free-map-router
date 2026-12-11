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


class ApprovedReferenceTests(unittest.TestCase):
    def test_exact_reference_and_synthetic_bundle_rejected(self):
        from release_procedure import approved_hash, historical_approved_hash
        self.assertEqual(approved_hash(),
                         'b8a23924b36c82448e3b8ff11c1c185148b8c10ef37fd7be8abb70d7c7114bcb')
        self.assertEqual(historical_approved_hash(),
                         '325beff4fb1358c1c582efb0b8871532e1538e4ce859d92983f6d454dcfb3820')
        self.assertNotEqual(approved_hash(), historical_approved_hash())
        with self.assertRaises(ValueError):
            prepare(bundle(), approved_hash())

    def test_altered_or_missing_reference_rejected(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from release_procedure import approved_hash, REFERENCE_PATH
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'reference.json'
            with patch('release_procedure.REFERENCE_PATH', path):
                with self.assertRaises(FileNotFoundError):
                    approved_hash()
                path.write_bytes(REFERENCE_PATH.read_bytes() + b' ')
                with self.assertRaises(ValueError):
                    approved_hash()

    def test_historical_reference_integrity_remains_required(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from release_procedure import historical_approved_hash, HISTORICAL_REFERENCE_PATH
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'reference.json'
            with patch('release_procedure.HISTORICAL_REFERENCE_PATH', path):
                with self.assertRaises(FileNotFoundError):
                    historical_approved_hash()
                path.write_bytes(HISTORICAL_REFERENCE_PATH.read_bytes() + b' ')
                with self.assertRaises(ValueError):
                    historical_approved_hash()
