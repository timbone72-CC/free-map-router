# Route retirement, optional multi-day planning, and synchronization review

Level 3; base 681a2f2. Candidate acceptance found that the ordinary one-day
route is internally a v7 Route Plan. Start New Route migrates the pending
workbook snapshot to both route versions and the internal work-item pool.
Clearing one version leaves plan work items, the other version and possibly
pending work intact. A protected address update is therefore deferred even
when the selected route is empty.

Approved scope: make multi-day planning an optional collapsed control; show
Day assignment editing only for an actual multi-day plan; keep the internal
one-day model and workbook exact identity/handoff contract. Keep existing
Clear Route selected-slot and guarded rolling-backup semantics (contract
sections 3.11, 5.17). Add a clearly separate confirmed Clear Entire Local
Plan action that retires both local route versions, plan work/standalone
references, temporary completion state, and pending workbook route. Preserve
the newest export watermark in an empty one-day route to prevent old export
replay. Keep saved addresses, pins, Home, separate gig records, planning
preferences, permanent records, shared backup, and workbook files unchanged.
No automatic disposal. Check current route before commit, and refuse active
edits/route operations. On route-protection pause, show exact affected
addresses or other blocking reason and offer explicit local plan disposal
followed by sync; do not relax projection/removed-address guards or resolve
pending operations by dropping them. No cloud data writes by disposal.

Tests: reproduce four exact work items remaining after both slots are
cleared; verify disposal removes references without changing original input,
preserves latest export watermark and persists canonical history. Review UI
tests verify affected address display, cancellation, and resume. Existing
route history, backup, workbook integration, offline and shared sync suites
remain required. Actual device smoke: update candidate, use Resolve sync
pause, review exact addresses, confirm only obsolete plan disposal, verify
509 addresses and shared data synced, check manual work and other devices.
No live modification in this PR. Rollback: revert code, retain existing
backups; no schema or authentication changes. After a user clears their plan,
do not automatically restore it. Keep production Cloud Run revision unchanged
during candidate deployment. Explicit premerge approval required.
