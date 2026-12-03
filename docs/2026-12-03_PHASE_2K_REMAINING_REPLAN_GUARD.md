# Phase 2K-B — guarded active-Day remaining-stop commit

**Status:** Guarded persistence implemented. Operator controls not yet exposed.
**Class:** Level 3 — route-plan mutation and stale-state protection.
**Rollback baseline:** ee92d3d59ee53bb12ad5c71d12fdab72a77ab47b

## Scope and ownership

- route-history.js owns prepareRemainingReplan and commitRemainingReplan.
  Preparation is read-only. The commit accepts an exact permutation of the
  selected active Day's remaining stop IDs, after rechecking the plan identity,
  plan revision, Day identity/revision, and exact normalized plan content.
  A final stored-plan check rejects intervening replacement or edits before
  the existing canonical writer runs. The commit writes once and increments
  the active Day and plan revisions. It does not enrich or reassign work.
- The selected route's previous Google schedule is invalidated even if
  Google returned the original order. Other slot, other Days, exact Order
  IDs and Gig IDs, completed identity, pay and assignments stay unchanged.
  A newly staged pending inbox is preserved at the final read; it is not
  part of the replan write authority.
- index.html advances the route-history cache pin; existing exact-version
  assertions are aligned. Tests cover the canonical storage path.

## Boundaries

No new persisted fields, API calls, permissions, GPS storage, paid routing,
workbook writes, new timers or temporary UI. Only the selected snapshot is
reordered, and only existing remaining physical stop IDs are accepted. An
empty route or missing saved address refuses the operation. Existing local
storage revisions protect against observable stale state, not a distributed
compare-and-swap protocol; no claim of simultaneous multi-device route editing.

The operator-facing feature remains gated. A field-start origin needs coherent
lifecycle handling for map links, completion, ordinary route changes and timing
confidence. Do not wire the action or persist a GPS point until that boundary
is implemented. The next integration should validate its location, capture
the active route/address/service context, calculate using the existing
optimizer, preview, and apply through this writer. Cancel must not write.

No workbook/router integration impact from this dormant entry point: existing
UI cannot invoke it. Fixture verification uses the existing active-Day
serializer and backup parser without changing their contracts. The actual
operator-to-workbook acceptance gate is required when the control is connected.

## Verification and rollback

Focused tests: 66/66 across the new replan guard, workday, Day management,
completion, Google insertion and Day-aware route order tests. Includes
same-revision replacement, a final-read race fixture, late pending inbox
updates, exact identities at a shared address, backup round trip, and
equal-order stale schedule removal. Fixture only; no live records touched.

Full exact-head CI and explicit Level 3 pre-merge approval remain required.
No new live operator smoke is possible until the control exists. Regression
smoke of existing route planning remains applicable to candidate deployment.

Revert this PR to the baseline to remove the dormant entry point and its
private writer flags. No schema migration or data repair is required.
