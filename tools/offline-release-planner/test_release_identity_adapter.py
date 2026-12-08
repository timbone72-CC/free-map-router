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
                                 status='completed', conclusion='success',
                                 head_sha=HEAD, event='pull_request',
                                 created_at='2026-12-08T05:00:55Z',
                                 updated_at='2026-12-08T05:01:21Z')],
             statuses=[dict(context='frn/feature-preservation', state='success',
                            creator=dict(login='frn-preservation-verifier[bot]', id=364872243),
                            created_at='2026-12-08T05:04:41Z',
                            updated_at='2026-12-08T05:04:41Z')],
             verify_check=dict(name='verify', head_sha=HEAD, status='completed',
                               conclusion='success', started_at='2026-12-08T05:00:58Z',
                               completed_at='2026-12-08T05:01:20Z',
                               app=dict(id=15368, slug='github-actions'))),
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
            with self.subTest(key=key), self.assertRaises(ValueError):
                args = copy.deepcopy(captured())
                args[index][key] = value
                normalize_identity(*args)

    def test_wrong_provenance_or_chronology(self):
        cases = [
            lambda c: c['workflow_runs'][0].update(head_sha=MERGED),
            lambda c: c['workflow_runs'][0].update(event='push'),
            lambda c: c['workflow_runs'][0].update(updated_at='2026-12-08T05:09:00Z'),
            lambda c: c['verify_check'].update(head_sha=MERGED),
            lambda c: c['verify_check'].update(conclusion='failure'),
            lambda c: c['verify_check']['app'].update(id=1),
            lambda c: c['verify_check'].update(completed_at='2026-12-08T05:09:00Z'),
            lambda c: c['statuses'][0]['creator'].update(login='other[bot]'),
            lambda c: c['statuses'][0]['creator'].update(id=1),
            lambda c: c['statuses'][0].update(updated_at='2026-12-08T05:09:00Z'),
            lambda c: c['statuses'][0].update(created_at='2026-12-08T04:00:00Z'),
        ]
        for i, mutate in enumerate(cases):
            with self.subTest(case=i), self.assertRaises(ValueError):
                pr, checks, build = captured()
                mutate(checks)
                normalize_identity(pr, checks, build)

    def test_missing_provenance(self):
        for key in ('verify_check', 'workflow_runs', 'statuses'):
            with self.subTest(key=key), self.assertRaises(KeyError):
                pr, checks, build = captured()
                del checks[key]
                normalize_identity(pr, checks, build)
