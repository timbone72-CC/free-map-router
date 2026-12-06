# Phase 2K — Verified display-only shared-address projection

## Change classification and authorization

Level 3: shared storage projection and route-protection boundary. Approved
implementation scope: roadmap Step 2 under the adopted
SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md, sections 4, 5, 8 and 9.
Explicit pre-merge operator approval and the existing independent
preservation gate remain required. This record does not authorize a
production cutover or any change to verification.

## Problem and approved behavior

The previous incoming projection guard treats every changed local stop ID
as route-sensitive. A verified remote notes/label-only edit to an address
referenced by a saved route or Day could therefore produce
SYNC_ROUTE_REVIEW and offer to clear the entire local plan. Preserve the
route and apply only verified display metadata when no existing busy or
conflict safeguard prevents projection.

The shared-address owner derives the classification from the exact
normalized, validated before/target stops, including on journal recovery.
Both stops must exist; all fields except label and notes must be equal,
and at least one of those two fields must differ. Missing classification
defaults to the original conservative route guard. No caller-provided
flag, address guessing, new persistence or bypass of server validation.

## Owners, protected behavior and file inventory

- fmr-shared-address-sync.js: classify changes at the existing validated
  projection and journal-recovery boundary; forward metadata-only IDs to
  the existing local projection guard.
- app.js: exclude those IDs only from the saved-route reference block.
  Keep active editing, route action, Home, preference, and confirmed
  deletion gates unchanged. Keep existing local projection and rendering
  owners; no new route/history writer.
- index.html and fmr-public-assets.js: update the two changed script
  cache pins together, retaining existing offline asset delivery.
- tests/fmr-shared-address-sync.test.js: prove phone-to-laptop/A16 metadata
  sync, exact stored route preservation, active edit deferral, recovery,
  and mixed identity/source/pin rejection. Keep previous route-block and
  deletion tests using explicitly route-sensitive pin edits, not metadata
  alone.
- tests/fmr-shared-sync-ui.test.js,
  tests/phase-2i-c-day-management.test.js,
  tests/phase-2j-active-day-route-order.test.js: update exact cache-pin
  assertions only.
- This change record.

Preserve same-generation mapping, revision/proof checks, durable queue
and journal, tombstones, replay handling, approved-device authorization,
both route orders, all Days, exact work identities, Home, preferences,
pins, manual gigs, permanent corrections and Manual Work Library.
No storage schema, permissions, dependency, cloud resource, migration,
active-route synchronization, backup or route retention changes.

## Integration impact and acceptance

No workbook payload, source, Order ID, route-order return, import
selection/merge/replace logic, or handoff owner is changed. No workbook
companion change or shared Drive write. The common address preflight
can benefit from removal of this false display-only block. Do not
represent that benefit as live workbook integration acceptance.
The existing consumer regression still exercises a route-sensitive
mixed notes/pin update and preserves the required review/recovery path.

Real operator sequence for affected address sync: on one approved phone
edit a saved address's notes/label and save; on the other approved
devices refresh shared data through the existing synchronization path;
verify the exact address metadata updates without clearing the current
route or changing order, assignments, completion, timing or gigs.
Verify that a route-sensitive pin/identity/source change still takes the
existing protected review path. Use a controlled disposable address and
route, not actual work that the owner needs to preserve. Current live
device acceptance is outstanding.

## Verification and rollback

Focused test command:
node --test tests/fmr-shared-address-sync.test.js tests/fmr-shared-sync-ui.test.js tests/phase-2i-c-day-management.test.js tests/phase-2j-active-day-route-order.test.js tests/route-work-clear.test.js

105/105 passed on the local candidate; three changed JavaScript files
passed node --check and git diff --check passed. Final complete exact-head
CI and independent preservation verification are required before merge.
Focused fixtures are not real-device proof. No live change made.

Baseline main: e13420bda9ff899b55a18583aeb84911a004cbde.
Before activation, reject the PR if its scope changes or checks fail.
If deployed and acceptance fails, restore the prior verified candidate
image through the existing release procedure, or revert this PR through
normal required checks. No data migration or schema rollback is needed.
