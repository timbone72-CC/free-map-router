# Phase 2K-D — saved starting address fallback

**Class:** Level 2 — operator control and location fallback.
**Baseline:** fdeb9a18830d15816524292dfe9fbaa5f526fb5a
**Candidate baseline:** fmr-route-optimizer-00128-vjm.

## Problem and approved scope

Operator confirmed phone GPS replan preview works but laptop GPS is rejected
as too inaccurate and the instruction to go outside is unhelpful. Operator
approved retaining the accuracy gate and offering a saved starting address.

In the existing replan dialog, app.js presents a native alphabetically
sorted address selector and explicit Use this address button. The
remaining-replan.js module accepts existing saved coordinates with manual
or geocoded pin status only; unresolved or unverified pins are omitted.
The chosen address is explicitly an assumed location, not GPS, and can be
a completed stop or an address assigned to another Day. It is an origin
only and cannot add work to the selected route. No new address is created.
GPS failures direct the operator to the fallback; the 1000 m cutoff,
one-shot request, timeout and cache-age rules are unchanged.

## Ownership and protections

The existing dialog reads saved addresses and uses the existing calculation,
preview, exact-order validation and guarded Apply. Choosing or changing a
starting address invalidates the previous preview. The saved eligible-origin
list is part of the existing stale-context guard; a change in that list
requires a fresh preview. A changed or deleted chosen origin after Apply
invalidates the transient Maps starting point, falling back to current
location. GPS and Heading Here continue to work. Cancel writes nothing.

No new persistence fields, GPS tracking, network requests for address
selection, route-algorithm changes, authorization changes, workbook
serializer changes, or background processes. The origin remains in
session memory only. No workbook/router integration impact beyond the
already approved Phase 2K replan flow; no change to the handoff contract,
IDs, destination, or existing live acceptance gate.

index.html and fmr-public-assets.js use fresh app and replan module cache
pins, with a distinct workspace app pin. Existing strict cache assertions
are updated accordingly.

## Verification and rollback

15/15 operator tests and 144/144 final focused tests pass, including
inaccurate GPS fallback, completed/other-Day origin without changing
membership, Google request origin, stale address changes, no-preview writes,
pin eligibility, shared-address protection and offline asset checks.
Changed-module syntax and diff checks pass. Full exact-head CI is the
remaining merge gate. Live laptop smoke: Update App, choose a saved
starting address, preview and Cancel; then Apply on authorized work,
verify remaining stop identities and Maps origin. Phone GPS regression
and original Phase 2K live acceptance remain outstanding.

Revert the PR and redeploy the previous matching candidate build if needed.
No migration or data repair required. No live data or deployment in this
implementation turn.
