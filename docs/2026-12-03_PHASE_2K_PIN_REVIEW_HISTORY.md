# Phase 2K-I — Remember attempted map-pin reviews

**Baseline:** d3e5fd6793edf4ecf6852f257bffa056039b0480
(PR #265); candidate fmr-route-optimizer-00133-z7z.
**Classification:** Level 3 (conservative: additional automatic device-local
history writes). Operator requested and authorized implementation; separate
merge authorization remains outstanding.

## Scope and boundaries

- Saved Addresses gains Needs review, separate from Has pin and Needs pin.
  Completed uncertain automatic matches are marked as review history; they
  are excluded from ordinary Find Missing Pins, including All addresses.
- Each review row has an explicit Retry lookup action. It opens the existing
  bounded dialog with that one address selected; actual lookup still requires
  confirmation. Manual Edit remains available.
- The history is one device-local key, fmr.pinReviewHistory.v1, containing
  pairs of exact saved stop ID and current normalized address key. No
  canonical stop fields, shared schema, server permissions, route membership
  or workbook work identities change. Review history is not synchronized
  or included in shared backups; actual saved pins still use existing sync.
- Existing historical failed matches cannot be reconstructed. The history
  begins recording when the updated app next completes an uncertain lookup.
- Address corrections and resolved pins invalidate review history; pruning
  follows successful address edits, shared projection, and completed pin
  batches. No review is recorded for an outage, cancellation, stale response,
  unattempted row, or failed shared save. Previously remembered reviews
  remain excluded unless explicitly retried or the identity changes.
- Successful matches retain the prior pin-only shared save. Review-only
  batches perform no shared mutation or resume. Storage failure is reported
  without claiming persistence; in that case a later lookup may repeat.
- No provider, credential, request-limit, confidence, or authorization
  changes. Existing 100-address batch limit and strict property matching
  remain. No additional network requests for review history.

## Verification and rollback

Targeted tests: 19/19. Expanded focused checks: 157/157.
Runtime syntax and diff checks passed. Tests exercise reopening, exact
address identity, filter separation, explicit successful retry, review-only
batches, provider outages, cancellation, stale responses and storage failure.
Full exact-head CI remains required; baseline 1155 tests, expected 1160
with five additional tests. No live address changes or provider requests
were made during implementation.

Live smoke after candidate publication: complete a small batch containing
an uncertain match, confirm Needs review and its Retry lookup action, reopen
FRN, confirm a new bulk batch excludes that address, and explicitly retry or
correct it. Confirm existing saved pins and route checkboxes are unchanged.
No requirement to repeat unrelated workflows.

Rollback: revert this PR and deploy the previous compatible candidate
00133-z7z. The prior runtime ignores the new local history key. Successful
pin saves are not undone by code rollback; no stale shared backup restore.

## CI correction

Initial CI run 47162250487 passed 1158/1160 tests. Two route-originated
address-edit tests failed because their isolated VM omitted the real
FMRAddressFilters dependency and did not provide persistent local storage.
The production startup already loads the dependency. Corrected the fixture
to use the actual module and seed review history for two addresses. Original
route-return and membership assertions are unchanged; successful local and
shared edits must prune only the changed review entry, reset/navigate as
appropriate, and produce no alert. Failed edits must leave both entries
intact. No runtime change. Combined targeted regression: 26/26 passed.
Fresh exact-head CI required before merge.
