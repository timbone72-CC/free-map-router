# Entire local plan clear and sync repair

Level 3; baseline fe08a9ecb4967291fec2fcbe48d93282ecd66992.
Owner requested the repair; explicit pre-merge approval required.

Observed on A16: reviewed shared route restore still refuses identity; workbook
route preflight waits for sync; the shared review names a saved address with a
protected route/Day reference. Explicit clear-and-sync did not release it.

Proven defects: clearEntireLocalPlan constructs legacy v6 compatibility input.
The normal writer rebases this onto the existing plan, retaining other Days and
completed references. The UI can also reuse a pre-clear in-flight sync result.
Both defects reproduced with failing focused tests on baseline before fixes.

Use existing explicit whole-plan replacement marker at the clear owner, retain
latest workbook export watermark and active day context, and verify durable
readback contains no protected references before reporting success. After the
confirmed clear wait for any earlier pass, then invoke the existing full-sync
owner. Existing post-import fresh pass aliases that same function. No changes
to shared address authorization, identity/generation checks, pin or pending
operation protection, deletion semantics, rolling backup schema or retention,
route algorithms, permanent gigs or library, workbook data, or infrastructure.

Operator path: on A16 review pending changes -> explicitly Clear entire local
plan and sync -> saved v7 route state contains no route work or other Day
references -> shared sync owner applies authorized updates -> Check Workbook
Route consumes existing Address Inbox and stages a newer export with exact
Order IDs; alternatively Restore Now verifies and restores the latest backup.
Real app owner regression uses two Days, affected address on non-active Day,
interrupted projection recovery, then a newer inbox and exact pending Order
ID. Existing restore regression and new tests protect saved data. No change
to workbook/router integration contract or handoff format/producer; only
app-local prerequisite repair. No live workbook write or backup mutation.
Exact A16 state and revision 5 recovery remain to be verified after deployment.

Rollback: retag prior candidate fmr-route-optimizer-pr285-fe08a9e and revert
this PR if required. Keep existing shared backup and permanent data; do not
perform migrations or delete saved addresses. Live acceptance: Update App,
resolve outstanding local-plan pause if present, verify shared sync, restore
the existing laptop backup or receive the newer workbook route. Do not
overwrite the shared backup. Focused 78/78 passed after both fixes and after
adding actual multi-day clear/import and completion coverage. Full exact-head
CI and independent preservation gate required.
