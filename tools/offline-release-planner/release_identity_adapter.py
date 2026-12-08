"""Offline normalization of captured GitHub and Cloud Build identity records.
Never authenticates captures or authorizes a release. No network or writes.
"""
from datetime import datetime
import re

REPO = 'timbone72-CC/free-map-router'
PROJECT = 'free-map-router'
WORKFLOW_ID = 324498563


def require(ok, message):
    if not ok:
        raise ValueError(message)


def instant(value):
    t = datetime.fromisoformat(value.replace('Z', '+00:00'))
    require(t.tzinfo is not None, 'Missing timestamp timezone')
    return t


def normalize_identity(pr, checks, build):
    head, merged = pr['head_sha'], pr['merge_commit_sha']
    require(all(isinstance(x, str) and re.fullmatch(r'[0-9a-f]{40}', x)
                for x in (head, merged)), 'Invalid commit identity')
    require(pr['merged'] is True and pr['state'] == 'closed' and
            pr['base'] == 'main' and pr['head_repo_full_name'] == REPO,
            'Not a merged FRN main pull request')
    require(checks['repository'] == REPO and checks['queriedHead'] == head,
            'Checks queried against wrong target')
    ci = [r for r in checks['workflow_runs'] if r['workflow_id'] == WORKFLOW_ID]
    require(len(ci) == 1 and ci[0]['status'] == 'completed' and
            ci[0]['conclusion'] == 'success', 'Missing unambiguous successful CI')
    status = [s for s in checks['statuses'] if s['context'] == 'frn/feature-preservation']
    require(len(status) == 1 and status[0]['state'] == 'success',
            'Missing unambiguous preservation success')
    require(build['project'] == PROJECT and build['commit'] == merged and
            build['status'] == 'SUCCESS', 'Build does not match successful merged commit')
    require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', build['id']),
            'Invalid build ID')
    require(instant(pr['merged_at']) <= instant(build['createTime']) <=
            instant(build['finishTime']), 'Build chronology mismatch')
    return {'repository': REPO, 'pr': pr['number'], 'testedHead': head,
            'mergedCommit': merged, 'buildId': build['id'],
            'ciRunId': ci[0]['id'], 'captureConsistencyPassed': True,
            'missing': ['independent source authentication and check chronology',
                        'fresh registry tag digest', 'approved canonical configuration',
                        'named revision health and traffic evidence'],
            'liveExecutionAuthorized': False}
