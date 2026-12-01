# Stage 2G-U — workspace business operation integration

Date: 2026-11-30. Level 3.
Baseline: fcd2546455b5239bbc76aab0dcad094bcdd7007a.

Connect existing Google optimizer, workbook inbox, correction and manual work
read/save, route-order/gig handoff, rolling backup read/save/clear through
fixed workspace HTTP operations, approved device session, CSRF, source/actor
session admission, and consistent membership/category/feature decision.
No browser-selected file or workspace. Current workspace revision and exact
server-pinned existing folder/all six file identities checked before provider
dispatch; existing renewable owner grant must match workspace owner subject.
Recheck policy before dispatch and after read/optimization. Writes already
dispatched cannot be undone by revocation; existing durable reservation and
receipt/reconciliation remain authoritative; no automatic retry.
Keep existing legacy endpoint implementations and response shapes, no route
order, workbook JSON format, file name or producer/consumer changes. Browser
fixed-name transport added; actual existing UI wiring and offline lease
remain next. No automatic workbook sends, no new Drive file or backup adoption.
Owner-migration only: whole correction and manual-work files, legacy handoffs,
and rolling backup owner-only with required category grants, because these
whole files cannot enforce partial disclosure. Google optimization available
with routing/optimize entitlement; workbook inbox requires explicit workbook
grant. Owner-only migration is not commercial or multiuser sync release.
Candidate business mode disabled by default. Existing explicit provider
flags still apply; all file operations additionally require operator-confirmed
single-workspace resource isolation and pins. Existing exclusive-writer gate
remains. Candidate shared bucket not production-ready. No live provider
access or configuration/deployment. Integration contract read; no change to
workbook format/logic, but actual candidate handoff artifacts and shared
resource isolation must be verified before activation. Candidate mode must
not be pointed at shared live write resources without explicit approval.
Six focused fixtures (HTTP, store and provider-boundary tests), prior
946/946 expected 952. No independent local or live acceptance claimed.
Rollback before activation: revert PR. Level 3 exact-head CI and explicit
operator approval pending.
