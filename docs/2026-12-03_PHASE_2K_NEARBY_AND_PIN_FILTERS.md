# Phase 2K-G — nearby starting addresses and saved map-pin filters

**Class:** Level 2 — operator-requested address search controls.
**Baseline:** 3a6655d6845a73f7485a90056d525e71288ff60e.
**Candidate baseline:** fmr-route-optimizer-00131-ghm.

## Approved scope and evidence

The operator reported that the always-visible address list takes up too
much space and that its empty-query count of 129 "matching" addresses is
misleading. Approved compact expandable starting-address picker, nearby
saved-address search with a five-mile default, and a saved-address map-pin
indicator and filter.

The starting-address picker stays collapsed until opened. Selecting an
address collapses it and displays the selected address in the summary.
Find nearby explicitly requests one GPS fix through the existing accuracy
gate. Radius choices are 1, 5, 10, 25 miles and All. The existing distance
helper sorts eligible saved origins nearest first and applies the selected
straight-line radius; search combines with the radius. All shows all pinned
addresses. Before a GPS fix, or after denied/inaccurate GPS, all pinned
addresses remain searchable and the status explicitly describes this.
A valid GPS fix is held only in the current dialog, never persisted. The
radius option alone is remembered per device under fmr.replanRadiusMiles.v1.
Changing search/radius or location invalidates a prior route preview;
selection and explicit Use this address/Apply are retained.

Saved Addresses gets a small status line above each address and an
All/Has pin/Needs pin filter. Both surfaces use the same valid-coordinate
and manual/geocoded status check. Needs pin includes missing, invalid and
unverified locations. The filter combines with existing source, town,
county and search filters, and Select All retains its existing visible-row
semantics.

## Boundaries and verification

app.js owns the existing list/dialog rendering; address-filters.js owns
pin eligibility/filtering; remaining-replan.js owns distance filtering and
the local radius preference; index.html owns markup. Asset versions and
strict cache-pin assertions are updated. The new preference is a validated
UI-only option, not a route/address schema or synchronization change.
No additional geocoding or Google routing calls, tracking, background GPS,
changes to stored addresses or route membership, authorization, work
completion, or handoff contract. The origin remains singular. The later
request about adding multiple addresses is separate and not implemented
until the intended route-add workflow is clear. No workbook/router
integration impact.

Targeted tests 29/29 pass; final focused suite 131/131 passes; changed
runtime syntax and diff checks pass. A first test used an ambiguous
single-letter substring and was corrected to realistic unique house
numbers; the failed focused suite was rerun before broader verification.
Full exact-head CI and actual device smoke checks remain required.

Smoke: Update App, open replan picker; verify 5 mi default, Find nearby,
nearest-first distances, expanding radius and All, typing a partial
address, selecting and collapsing, preview/Cancel, and laptop GPS fallback.
In Saved Addresses, switch pin filters, combine with search and check
existing selection/edit controls. Verify radius is remembered on reopening.
No actual route calculation or saved-address modification was performed.

Rollback: revert this PR and deploy the previous compatible candidate;
the independent radius preference is harmless to the previous build.
