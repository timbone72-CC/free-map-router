"""Offline normalization of captured GitHub and Cloud Build identity records.
Never authenticates captures or authorizes a release. No network or writes.
"""
from datetime import datetime
import re

REPO = 'timbone72-CC/free-map-router'
PROJECT = 'free-map-router'
WORKFLOW_ID = 324498563
VERIFIER_LOGIN = 'frn-preservation-verifier[bot]'
VERIFIER_ID = 364872243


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
    run, preservation = ci[0], status[0]
    check = checks['verify_check']
    merge_time = instant(pr['merged_at'])
    require(run['head_sha'] == head and run['event'] == 'pull_request' and
            check['head_sha'] == head and check['name'] == 'verify' and
            check['status'] == 'completed' and check['conclusion'] == 'success' and
            check['app']['id'] == 15368 and check['app']['slug'] == 'github-actions',
            'Wrong CI head, check or publisher')
    require(preservation['creator']['login'] == VERIFIER_LOGIN and
            preservation['creator']['id'] == VERIFIER_ID,
            'Wrong preservation publisher')
    require(instant(run['created_at']) <= instant(check['started_at']) <=
            instant(check['completed_at']) <= instant(run['updated_at']) <= merge_time,
            'CI chronology mismatch')
    require(instant(run['created_at']) <= instant(preservation['created_at']) <=
            instant(preservation['updated_at']) <= merge_time,
            'Preservation chronology mismatch')
    require(build['project'] == PROJECT and build['commit'] == merged and
            build['status'] == 'SUCCESS', 'Build does not match successful merged commit')
    require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', build['id']),
            'Invalid build ID')
    require(instant(pr['merged_at']) <= instant(build['createTime']) <=
            instant(build['finishTime']), 'Build chronology mismatch')
    return {'repository': REPO, 'pr': pr['number'], 'testedHead': head,
            'mergedCommit': merged, 'buildId': build['id'],
            'ciRunId': run['id'], 'captureConsistencyPassed': True,
            'missing': ['independent source authentication and installation binding',
                        'fresh registry tag digest', 'approved canonical configuration',
                        'named revision health and traffic evidence'],
            'liveExecutionAuthorized': False}
