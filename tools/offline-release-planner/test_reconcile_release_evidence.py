import unittest

from reconcile_release_evidence import reconcile
from test_release_identity_adapter import captured, HEAD, MERGED
from test_candidate_release_plan import NEW, OLD, PROD, IMAGE


def records():
    pr, checks, build = captured()
    # Selected fields of the successful authenticated Cloud collector result.
    cloud = dict(mode='authenticated-gcloud-read-only',
                 capturedAt='2026-12-08T19:14:05.023268+00:00',
                 commit=MERGED, buildId=build['id'], candidate=NEW, previous=OLD,
                 production=PROD, candidateDigest=IMAGE, productionPercent=100,
                 configurationFingerprint='325beff4fb1358c1c582efb0b8871532e1538e4ce859d92983f6d454dcfb3820',
                 previousImageAvailable=True, revisionNonImageSpecsEqual=True,
                 applicationHealthVerified=False, githubProvenanceVerified=False,
                 liveExecutionAuthorized=False)
    return dict(pr=pr, checks=checks, build=build), cloud


class ReconciliationTests(unittest.TestCase):
    def test_recorded_evidence(self):
        result = reconcile(*records())
        self.assertEqual(result['testedHead'], HEAD)
        self.assertEqual(result['mergedCommit'], MERGED)
        self.assertEqual(result['productionPercent'], 100)
        self.assertFalse(result['liveExecutionAuthorized'])
        self.assertTrue(result['remainingStops'])

    def test_current_approved_reference_reconciles_offline_only(self):
        from release_procedure import approved_hash
        identity, cloud = records()
        cloud['configurationFingerprint'] = approved_hash()
        result = reconcile(identity, cloud)
        self.assertEqual(result['configurationFingerprint'], approved_hash())
        self.assertFalse(result['liveExecutionAuthorized'])

    def test_inconsistent_cloud_evidence_stops(self):
        cases = {'mode': 'other', 'commit': HEAD, 'buildId': 'other',
                 'capturedAt': '2026-12-08T05:00:00Z', 'candidate': OLD,
                 'previous': PROD, 'candidateDigest': 'latest',
                 'configurationFingerprint': '0'*64, 'productionPercent': 99,
                 'previousImageAvailable': False, 'revisionNonImageSpecsEqual': False,
                 'applicationHealthVerified': True, 'githubProvenanceVerified': True,
                 'liveExecutionAuthorized': True}
        for key, value in cases.items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                identity, cloud = records()
                cloud[key] = value
                reconcile(identity, cloud)

    def test_missing_evidence_stops(self):
        identity, cloud = records()
        del cloud['previousImageAvailable']
        with self.assertRaises(KeyError):
            reconcile(identity, cloud)
        identity, cloud = records()
        identity['checks']['statuses'] = []
        with self.assertRaises(ValueError):
            reconcile(identity, cloud)
