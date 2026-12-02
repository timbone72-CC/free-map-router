# Bounded offline clock tolerance

Level 3 candidate-only security correction. Baseline a6dec041628702fcee86c372b48e151f852ad455; candidate revision 00124-jfz. Implementation authorized by the operator; explicit pre-merge approval remains pending.

## Evidence and scope

Primary phone on the deployed diagnostic build reports OFFLINE_CLOCK_BEHIND despite automatic date and time being enabled. The signed lease validation rejects a client clock even one millisecond before the signed issue time. The magnitude of the actual phone/server difference is not independently measured. This is not evidence of a registration failure. Shared-data review remains a separate issue.

The owning lease validator, fmr-workspace-offline.js, now accepts up to 60000 milliseconds of negative clock difference at issuance and subsequent validated reopen. It subtracts the same 60000 milliseconds from the signed expiration for the effective local deadline. Thus an accepted clock lag cannot increase the signed duration, and a synchronized clock may expire up to one minute earlier than before. Very short remaining authorization may deliberately be unavailable offline. Significant lag beyond the tolerance is still denied.

The signed claim, signature verification, exact device and origin checks, entitlement/session expiration cap, 24-hour maximum, persisted lastSeen rollback check and local/cloud authority separation remain unchanged. No new persisted fields, permissions, storage migration, credentials, services, or data paths. The shell asset pin changes to 1.1.2 so the offline worker manifest reflects the exact validator. No workbook/router integration impact.

## Validation and rollback

Focused coverage: negative lag of 1ms through exactly 60000ms; 60001ms denied; persisted reopen; exact effective cutoff; signed 24-hour ceiling; short remaining entitlement; backward clock movement within tolerance still rejected; wrong device and tampered signature denied; actual signed-lease browser bridge reopen while offline, no cloud dispatch, expiry; exact served worker manifest. Focused suite 32/32 passed, changed runtime syntax and diff checks passed. Expected full-suite count 1107 (previous 1102 plus five new tests); exact-head CI must confirm.

After approved candidate deployment, reopen the primary phone while online, verify the warning clears, then close/reopen offline and reconnect without signing out or clearing local data. If warning persists, measure actual clock difference or investigate another verified error. Do not increase tolerance speculatively. Shared data review is out of scope.

Rollback: preserve device storage and revert the PR or restore candidate revision 00124-jfz; do not move production traffic or reset devices. Previous asset version may require normal online app reload. No live deployment or data mutation in this branch.
