"""Offline reconciliation of an identity capture and the Cloud collector receipt.
Never treats a saved receipt as fresh authenticated evidence or executes a release.
"""
import argparse
import json
import sys

from candidate_release_plan import DIGEST, require, revision_name
from release_identity_adapter import instant, normalize_identity
from release_procedure import approved_hash, historical_approved_hash


def reconcile(capture, cloud):
    identity = normalize_identity(capture['pr'], capture['checks'], capture['build'])
    require(cloud['mode'] == 'authenticated-gcloud-read-only', 'Unexpected collector mode')
    require(cloud['commit'] == identity['mergedCommit'] and
            cloud['buildId'] == identity['buildId'], 'Cloud and GitHub identities disagree')
    require(instant(cloud['capturedAt']) >= instant(capture['build']['finishTime']),
            'Cloud capture predates build completion')
    require(cloud['configurationFingerprint'] in (approved_hash(), historical_approved_hash()),
            'Configuration drift')
    candidate, previous, production = (revision_name(cloud[key])
                                       for key in ('candidate', 'previous', 'production'))
    require(len({candidate, previous, production}) == 3 and
            candidate.endswith('-' + identity['mergedCommit'][:7]), 'Wrong revision identities')
    require(isinstance(cloud['candidateDigest'], str) and
            DIGEST.fullmatch(cloud['candidateDigest']), 'Invalid immutable image')
    require(type(cloud['productionPercent']) is int and cloud['productionPercent'] == 100,
            'Production traffic changed')
    require(cloud['previousImageAvailable'] is True and
            cloud['revisionNonImageSpecsEqual'] is True, 'Rollback prerequisites missing')
    require(all(cloud[key] is False for key in ('applicationHealthVerified',
                'githubProvenanceVerified', 'liveExecutionAuthorized')),
            'Unexpected collector authority or schema')
    return {'mode': 'offline-historical-reconciliation', 'captureConsistencyPassed': True,
            'testedHead': identity['testedHead'], 'mergedCommit': identity['mergedCommit'],
            'buildId': identity['buildId'], 'capturedAt': cloud['capturedAt'],
            'candidate': candidate, 'previous': previous, 'production': production,
            'productionPercent': 100, 'candidateDigest': cloud['candidateDigest'],
            'configurationFingerprint': cloud['configurationFingerprint'],
            'liveExecutionAuthorized': False,
            'remainingStops': ['Fresh authenticated GitHub provenance and check chronology',
                               'Fresh Cloud evidence and revision-specific application health',
                               'Separate approval and verification of controlled execution and rollback']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('identity_capture')
    parser.add_argument('cloud_receipt')
    args = parser.parse_args()
    try:
        with open(args.identity_capture, encoding='utf-8') as a, open(args.cloud_receipt, encoding='utf-8') as b:
            result = reconcile(json.load(a), json.load(b))
        print(json.dumps(result, indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        print('STOP: missing or inconsistent evidence', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
