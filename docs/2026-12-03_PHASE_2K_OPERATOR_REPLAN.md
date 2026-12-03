# Phase 2K-C — operator-facing remaining route replan

**Status:** Implemented on feature branch; exact-head CI, merge approval,
matching candidate deployment and live operator acceptance outstanding.
**Class:** Level 3 (route mutation, optional persisted route metadata, GPS
and authenticated optimizer request, candidate/offline assets).
**Rollback baseline:** 26cb35d7544e8aea89b5288fb8f2168d1c1768d3

## Workflow and scope

Build Route exposes Replan Remaining From Here for the selected Basic or
Google route. Choose a one-shot current GPS fix or an already confirmed
Heading Here saved pin. The modal lists the proposed complete remaining
stop order and available estimates. Cancel (including during calculation)
makes no route write. Apply re-reads exact plan revision, active Day/slot,
saved Home/stops, selected assumption and service/timing settings, then
calls the existing guarded single-write commit. No stop is completed by
replanning. Other Days, other slot, exact Order/Gig IDs, assignments,
completion and pending workbook export stay intact.

Basic uses existing verified pins and the local two-endpoint optimizer,
without paid requests; no road ETA claim. Missing coordinates require
verifying the relevant saved pin. Google uses existing authenticated
single-flight optimize operation and existing service-duration inputs,
departure now, today's saved Home By limit when enabled, and preview
finish/Home estimates when the provider supplies a validated schedule.
Home By off returns road metrics without a guaranteed timed schedule.
No automatic retry, background GPS or route calculation. Prior persisted
Home-based schedule is invalidated; field timing is a preview, not a
persisted ETA schedule. The response must acknowledge exact origin so an
older backend cannot silently return a Home-based result. Existing
100-stop Google ceiling, rate limits and all authorization remain.

## Ownership, data and lifecycle

- remaining-replan.js owns pure location validation, one-shot GPS request,
  calculation and map origin selection; app.js owns the modal and render.
- google-route-browser.js reuses its existing managed or legacy session
  and calculation gate. google-route-contract.js and provider confirm
  origin on a field response; ordinary requests retain previous shape.
- route-plan.js / route-history.js retain optional fieldStart:true on the
  selected nonempty snapshot, no new schema version. Older snapshots
  without the flag retain Home-to-Home behavior. This non-coordinate marker
  survives canonical backup/restore, completion and ordinary manual reorder.
  GPS coordinates are held only in current tab memory, not persisted or
  synced. Explicit Google calculation sends the point to the existing
  backend/Google; external Maps links use it while current. The GPS accuracy
  limit is 1000 m, request timeout 15 seconds, cache age zero. A rejected fix
  offers Heading Here instead of guessing.
- A reload, completion, plan/address edit or restore invalidates the
  temporary origin. Field-marked map links omit the first origin so Google
  Maps uses its current location; later section origins remain connected.
  No origin is a completion target. Normal full-route optimization
  explicitly resets to Home; explicit plan rebuilds create new unoptimized
  routes. End is always Home.
- Existing order-locked Google insertion and Garmin GPX assume Home, so
  field-mode Google insertion is unavailable (select additional saved
  addresses through Addresses and replan) and field-mode Garmin export
  refuses rather than generating a misleading Home-start route. Ordinary
  Home-based operations are unchanged. No new GPS export.
- index.html and fmr-public-assets.js load the new module through the exact
  candidate allowlist and derived offline cache manifest; changed assets
  have fresh pins and workspace app.js has a distinct cache pin. No new
  external origins, auth, permissions, persistent observer or timer.

## Verification and integration gate

Focused final run: 332/332 across 40 test files, all changed runtime module
syntax checks and diff checks passed. Includes 11 new operator-flow tests:
actual app handlers, one write only on Apply, Cancel/late GPS, stale edits,
actual managed Google adapter single-flight and auth, exact origin response,
Home By, route return and backup, map completion/fallback, legacy behavior,
and refusal of misleading Home-only export. Fixtures only; no paid calls or
live route changes. Intermediate insertion-filter fixture failure exposed a
renderer dependency; corrected to use one canonical history read and reran
the affected tests (10/10) before the final focused run.

The workbook/gig handoff format and destination are not changed, but the
operator producer now creates a new order. The local integration fixture
runs actual replan Apply through canonical history and the existing
active-Day route-return serializer. No workbook runtime change. Live
candidate gate must use the actual active-Day workflow: verify existing
Home-based routing, replan Basic and Google, preview/cancel and Apply,
verify exact displayed remaining stop IDs and map links, complete a stop,
verify backup/reopen, then inspect real authorized workbook route-return
artifact and its receiving print path when operator elects to send. Do not
send test data or overwrite live work without operator consent.

Baseline full CI: 1125/1125; expected final suite adds 11 tests. Final
exact-head CI and explicit Level 3 pre-merge operator approval required.
No live smoke, deployment, or merge performed in this implementation turn.

## Rollback

Revert this PR to baseline and deploy matching browser/backend release,
not a mixed cached version. Preserve a current private backup first if
operators have applied a field route. Older code ignores fieldStart; the
reordered IDs remain but old clients may use Home for full-map links, so
do not use those links until explicitly replanned or normal Home route
optimization is chosen. No GPS coordinate migration or data repair.
If any required test fails, stop before commit/push/merge or deployment.
