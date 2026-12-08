#!/usr/bin/env python3
"""Single offline release/rollback entry point; never executes cloud actions.

The expected normalized configuration hash must come from outside the evidence
bundle. The real approved private snapshot has not yet been bound to a hash.
This entry point checks consistency, not authenticity or release authorization.
"""
import argparse
import json
import re
import sys

from candidate_release_plan import config_hash, plan, require
from release_identity_adapter import normalize_identity


def prepare(bundle, expected_config_hash):
    require(isinstance(expected_config_hash, str) and
            re.fullmatch(r'[0-9a-f]{64}', expected_config_hash),
            'Independent expected configuration fingerprint required')
    capture = bundle['identity']
    evidence = bundle['plannerEvidence']
    identity = normalize_identity(capture['pr'], capture['checks'], capture['build'])
    require(evidence['commit'] == identity['mergedCommit'], 'Planner commit mismatch')
    require(all(evidence['build'][key] == capture['build'][key]
                for key in ('id', 'commit', 'project', 'status')), 'Planner build mismatch')
    require(config_hash(evidence['approvedConfiguration']) == expected_config_hash,
            'Approved configuration fingerprint mismatch')
    result = plan(evidence)
    require(result['configurationFingerprint'] == expected_config_hash and
            result['commit'] == identity['mergedCommit'] and
            result['buildId'] == identity['buildId'], 'Inconsistent planner output')
    return {'mode': 'offline-consistency-only', 'identity': identity,
            'plan': result, 'liveExecutionAuthorized': False,
            'limitations': ['Captured inputs are not authenticated',
                            'Expected hash is not an approval credential',
                            'No Cloud commands or rollback are executed']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', help='Offline identity and planner evidence JSON')
    parser.add_argument('--expected-config-sha256', required=True,
                        help='Expected normalized configuration hash from outside bundle')
    args = parser.parse_args()
    try:
        with open(args.bundle, encoding='utf-8') as f:
            result = prepare(json.load(f), args.expected_config_sha256)
        print(json.dumps(result, indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        # Do not echo potentially private values from malformed evidence.
        print('STOP: missing, invalid or inconsistent offline evidence', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
