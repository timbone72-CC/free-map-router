import copy
import unittest
from release_identity_adapter import normalize_identity, REPO, PROJECT, WORKFLOW_ID

HEAD = 'a933731a97156512aaa18798912f9184f3dd506f'
MERGED = 'e8103e0afdc6ef2251b32eda190d2e86697e4b6f'


def captured():
    # Selected fields from actual PR #299 connector and historical Cloud Build records.
    return (
        dict(head_sha=HEAD, merge_commit_sha=MERGED, merged=True, state='closed',
             base='main', head_repo_full_name=REPO, number=299,
             merged_at='2026-12-08T05:08:50Z'),
        dict(repository=REPO, queriedHead=HEAD,
             workflow_runs=[dict(workflow_id=WORKFLOW_ID, id=47990911673,
                                 status='completed', conclusion='success')],
             statuses=[dict(context='frn/feature-preservation', state='success')]),
        dict(project=PROJECT, commit=MERGED, status='SUCCESS',
             id='6cd6eedc-75ee-49b3-8dee-8cd58b6578a6',
             createTime='2026-12-08T05:08:54.099540Z',
             finishTime='2026-12-08T05:11:09.450817Z'))


class IdentityTests(unittest.TestCase):
    def test_historical_capture(self):
        result = normalize_identity(*captured())
        self.assertEqual(result['testedHead'], HEAD)
        self.assertEqual(result['mergedCommit'], MERGED)
        self.assertFalse(result['liveExecutionAuthorized'])
        self.assertTrue(result['missing'])

    def test_fail_closed(self):
        cases = [(0, 'merged', False), (0, 'base', 'other'),
                 (1, 'queriedHead', MERGED), (1, 'statuses', []),
                 (1, 'workflow_runs', []), (2, 'commit', HEAD),
                 (2, 'status', 'FAILURE'), (2, 'project', 'wrong'),
                 (2, 'createTime', '2026-12-08T05:00:00Z')]
        for index, key, value in cases:
            with self.subTest(key=key):
                args = copy.deepcopy(captured())
                args[index][key] = value
                with self.assertRaises(ValueError):
                    normalize_identity(*args)
