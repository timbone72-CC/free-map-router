# Phase 2K-E — searchable starting address

**Class:** Level 2 — existing operator control.
**Baseline:** 46e8a3f9caafd6129438d5073c522f47d20be8f3.
**Candidate baseline:** fmr-route-optimizer-00129-spz.

Operator confirmed the laptop starting-address fallback works and requested
searchability. Add a local search field above the existing saved-address
selector. Filter eligible origins by case-insensitive partial address words,
including street number, street name, city and ZIP. Multiple words narrow
the same list; punctuation and whitespace are normalized. Empty search
restores the full alphabetically sorted list. No matches disables selection.
A previous selection is retained only if still visible; editing the query
invalidates the previous route preview, requiring explicit selection/use and
Apply. New dialog sessions start with an empty query. Search is disabled
during calculation.

No new address records, geocoding, location permissions, persisted search
state, paid requests, background work or storage changes. Existing valid-pin
eligibility, GPS accuracy gate, assumed-location wording, stale context
guard, exact remaining-stop order, completed work and other Days are
preserved. No workbook/router integration impact.

app.js owns dialog behavior; remaining-replan.js owns local matching;
index.html adds the search input. fmr-public-assets.js and strict test pins
are updated for compatible offline assets. Focused operator tests 17/17;
final focused suite 119/119; changed-module syntax and diff checks pass.
Exact-head CI remains the merge gate. Live smoke: Update App, type a
partial street/city, select a result, preview, cancel; clear search and
confirm all eligible addresses return. Revert this PR and redeploy the
prior candidate if needed; no migration or repair required.
