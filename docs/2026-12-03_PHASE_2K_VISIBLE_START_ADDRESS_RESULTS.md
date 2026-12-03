# Phase 2K-F — visible starting-address results

**Class:** Level 2 — existing operator control correction.
**Baseline:** e74b7e3ba6198b0949a05c1369a2e54e0f1be5e1.
**Candidate baseline:** fmr-route-optimizer-00130-qzr.

Operator reports the native address dropdown opens and immediately closes,
and partial-address input does not visibly display matching addresses.
Inspection confirms the previous filter only repopulates a collapsed
native select; exact browser popup dismissal cause is not established.
Remove that popup interaction entirely. The existing dialog displays
a bounded scrollable list of ordinary selectable buttons directly below
the search field, with match count, no-match feedback, and visible selected
state. Search matches substrings within normalized address words, including
partial street numbers and city names. Retain the explicit Use this address
and Apply Route actions. Selection does not close the dialog.

Search and selection remain local and do not modify saved addresses or
route state. Keep valid-pin eligibility, no-match validation, stale preview
invalidation, cancellation, GPS accuracy and exact remaining-stop guards.
The search and list are disabled during calculation. No new API, storage,
authorization or workbook handoff changes. No workbook/router integration
impact.

app.js owns dialog rendering and selection; remaining-replan.js owns
matching; index.html owns markup. Fresh asset pins and associated assertions
protect the offline release. All 17 existing operator-flow tests updated
for visible list interactions and substring matching. Final focused suite
119/119 passed; changed runtime syntax and diff checks passed. A real
Chrome smoke check could not be executed via the available remote tool;
full CI and operator browser verification remain required. Live smoke:
type a partial address, observe matches without opening a dropdown, tap
one result, verify selected state and open dialog, then use the address
and preview/cancel. Revert this PR and deploy the previous candidate if
needed; no migration required.
