# Shared write confirmation and offline authorization diagnostics

Level 3; candidate only. Baseline 7b4f02792219c44c68e65fe6c637e61501689f1e.
Operator authorized diagnosis and correction of synchronization and offline
authorization blockers. Explicit Level 3 pre-merge approval remains pending.

## Evidence and scope

On candidate revision 00123-jh5, the shared-sync GET succeeded at 16:44:11
Central on December 2. A POST starting at 16:44:16 returned HTTP 503 after
approximately seven seconds. A workspace-scoped manual-work/shared-data
reservation held the shared file target from 16:44:17; subsequent shared GET
and POST requests returned 503. Drive metadata from the exact pinned file
confirmed its SHA-256 matched the intended target, not the original base.
After the original request had completed and the reservation was verified
unchanged, the operator-authorized recovery conditionally released that
reservation at 17:09:54 Central. No Drive contents were rewritten. Subsequent
POST and multiple GET requests returned HTTP 200 on the same candidate.
The precise initial confirmation failure was not exposed by existing logs.
Earlier 429 responses were observed but are not diagnosed by this change.

The offline signing configuration is enabled with a 24-hour maximum, but
the primary phone displayed online-only authorization. The specific lease
failure is unknown. Do not change clock tolerance, device registration,
signing keys, license/role enforcement or scope.

## Changes and constraints

- In fmr-shared-sync-storage.js, while holding the original reservation,
  a failed update response or first readback permits at most one additional
  read of the same pinned and validated file. Confirm only an exact target
  digest with a changed provider version; the unique operation receipt is
  included in the digest. Never issue another PATCH, release an earlier
  writer's reservation, or recover on elapsed time. A missing, inconsistent
  or unverifiable target still holds the reservation and returns 503.
  Original final authorization and conditional release remain mandatory.
  Logs record only fixed confirmation stages, never tokens, file IDs or
  business data. This narrows the earlier storage rule: a write is no longer
  ambiguous if this same request verifies the exact committed target.
- In fmr-workspace-offline.js and fmr-workspace-routing.js, surface fixed
  offline validation failure codes and useful user guidance while keeping
  the same denial, expiry, clock rollback, signature, device and storage
  checks. Verified online-only access remains available as before. No
  diagnostic contains credentials or user data. Map shared recovery and
  record-changed codes to actionable messages. No offline capability is
  claimed until a valid lease is actually saved and tested.
- Update workspace asset pins and corresponding manifest tests. No new
  schema, file, service, permission, polling, migration or data write path.
  Existing operation/receipt bounds and 24-hour maximum remain unchanged.
  No workbook/router integration impact: no inbox, import merge, job
  identity, route-return or gig handoff logic or artifact is changed.

## Verification and rollback

Focused synthetic coverage: confirmed lost-response/stale-metadata target
without another PATCH, unresolved readback retains reservation, unchanged
base and concurrent-writer protections, replay, authorization denial,
offline clock/signature/device/expiry errors, online-only recovery, shared
recovery message and exact served offline manifest. Focused runs 35/35 and
6/6 passed; changed runtime syntax checks and diff check passed. The final
exact-head full CI suite and syntax checks must pass before merge.

Candidate live smoke after publication: verify shared GET and POST succeed,
no duplicate operation, saved properties remain intact on each device,
and existing route/workbook state is preserved. Check the primary phone
online status, obtain its exact offline error if any, then prove offline
open and reconnect only after a valid lease is present. If the new build
fails, revert this PR and repoint the candidate to its prior revision after
preserving any pending operations. Do not reset registrations, clear site
data or take over an unresolved reservation. Reconcile only after pinned
file/target verification and proof prior writers are quiescent. No live
deployment is part of this branch.
