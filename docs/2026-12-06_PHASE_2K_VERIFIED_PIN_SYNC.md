# Phase 2K — Targeted verified-pin synchronization

## Scope and risk

Level 3: shared address projection now has a narrowly scoped route-history
write. Owner authorized Step 2B implementation after accepting PR #290.
Baseline main: 9685d2aa60c539d977902e6ca1b39f1db61c0774.
Explicit pre-merge approval remains required; no production cutover.

The previous projection guard blocked even an authorized newer pin on a
routed address. Google request freshness also omitted stop locations.
Allow valid, same-generation pin-only updates (optionally with notes or
label changes) whose canonical identity and source are unchanged. Use
existing snapshot, revision, mapping, conflict, proof and authorization
checks. A manual pin is not downgraded. Unverified/cleared pins, changed
identity/source, conflicting offline intent, deletion/re-add, Home and
preference changes retain their existing review paths.

## Owners, data and limits

- fmr-shared-address-sync.js: derive qualifying pin IDs from validated
  before/target stops at both initial and journal-recovery projection.
- app.js: allow only those IDs through the route-reference guard, retain
  all existing busy checks, and invalidate affected route facts using the
  existing shared local write owner for incoming projections and local
  queued intents. Refresh existing route rendering after incoming pins.
- route-history.js: clear schedule and mark Not Optimized only in slots
  whose exact stop IDs intersect the changed pins. Preserve order, work
  references, completion, all unaffected Days and pending route. Existing
  plan revision and exact-plan write guards apply. Persist and verify
  invalidation before changing the saved coordinates. If the pin write
  fails, conservative invalidation may remain; replay is idempotent.
- google-route-browser.js: include exact stop identity/address and pin
  inputs in the existing request freshness check; reject stale full
  optimization/insertion results. Display-only edits do not change that
  request basis. No extra Google requests.
- index.html and fmr-public-assets.js: bump four changed runtime script
  cache pins together.
- Tests: update exact cache pin assertions only in affected existing
  tests; preserve genuine route-sensitive review cases with source
  changes rather than treating verified pins as inherently blocked.
  Add realistic shared pin, conflict, interruption, targeted Day/slot,
  completion, pending-work and stale-request checks.

No schema, new storage, dependency, permission, identity, route owner,
cloud service, workbook write or retention changes. No automatic paid
reoptimization; operator can reoptimize when needed. No change to
workbook export, import selection, Order ID or handoff file contract.
The existing consumer preflight is covered; no live cross-system
acceptance is claimed. This is shared saved-address sync, not active
route or completion sync. Legacy/non-shared local pin paths, Home,
identity corrections and generation-transition reconciliation are
outside this batch.

## Validation, failure behavior and rollback

Prior exact full CI: 1242/1242. Initial local focused run: 223 passing,
one test-file startup failure due to absent installed locked dependency.
Installed unchanged lockfile with npm ci and reran the failing toll
test file: 9/9 passed. Added conflict and interrupted-write checks,
then ran final focused shared-address, route-history and stale-context
tests. Full exact-head CI, syntax and independent preservation remain
required before merge. No fixture writes to a real account or Drive.
Do not claim real-device acceptance until the operator tests the new
candidate.

Device smoke: on two approved devices with a disposable routed address,
move its verified pin on one device; save, then sync on the second.
Check pin updates, both saved route orders and progress remain, affected
optimization status becomes Not Optimized, and an unaffected Day is
unchanged. Restore the test pin explicitly. No actual work needs to
be deleted or automatically reoptimized.

If invalidation fails, do not write the changed pin; retain original
queued intent or projection journal for safe retry. If pin write fails
after invalidation, leave timing withheld until retry, not old timing
marked current. If deployment/acceptance fails, restore previous
verified candidate image (pr290-9685d2a), or revert the PR through
existing required checks. No data migration or schema rollback.
