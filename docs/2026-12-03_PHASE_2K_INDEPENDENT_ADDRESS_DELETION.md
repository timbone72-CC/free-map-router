# Phase 2K — Independent saved-address deletion

Level 3, operator-approved deletion correction following audit. Baseline
bfd56ece483547c8bb15a3af0c007e850ae1ee4a, candidate 00135-4pq.
Unfinished pause/resume experiment is stashed, excluded. No workbook/router
integration impact: no workbook records, handoff or external work IDs edited.

Saved addresses and recurring property records are independent. Remove the
mandatory archive prerequisite in local UI, client removal/projection and
server. Keep the existing property archive control for optional library
management, not deletion. Shared library refresh must never recreate a
missing saved address automatically; a deliberate due-work action or
manual gig/address add may re-add the exact deleted address through the
existing proof/tombstone path. Preserve the saved property snapshot and
schedule. Automatic library restoration is removed from ordinary library sync in
both modes. No changes to library record shape.

Use one confirmation and one bounded all-delete operation for up to 100
explicit selected IDs, each exact observed revision and removal proof.
Do not allow mixed delete/edit or duplicate IDs. Larger selections run
successive bounded chunks after the same confirmation. Delete All uses the
same flow. Actual manual gig references remain separately identified; eligible rows
proceed without those blocked rows. The confirmation explicitly authorizes
detaching exact selected route references in both versions, all Days and
retained local plan work, preserving unrelated membership and workbook
records. Changed review snapshots are refused. Detachment precedes shared
submission; if the network write fails, the explicitly approved route
removal remains and is reported. Other devices retain their own existing
route/gig protection until references are resolved. No automatic gig
deletion, entire-route clearing or alias merging. Never assume Unassigned
means unused. An actual remote conflict/uncertain receipt stops further
dispatch rather than inventing success. Retain durable receipts, owner authorization, reservations, stale
generations, exact CAS and tombstones. A stale deletion can use the
existing pending-operation review to verify a definitive server rejection
and adopt the reviewed shared snapshot. A lost successful receipt instead
replays and confirms the original request. No automatic discard of an
uncertain operation.
Use core address synchronization for deletion, not unrelated permanent
record refresh after each operation.

Supersede prior archive-before-delete contract and tests. Test realistic
30-row batch, active library with recurring template, tombstone persistence,
explicit re-add, mixed protected rows, stale/duplicate/unauthorized inputs,
lost receipts and rejection. No live data accessed/deleted. Rollback:
revert PR and retag 00135-4pq; rollback does not resurrect committed
deletions. Exact-head CI and explicit approval required before merge.

## Implementation verification

Expanded focused regression: 255/255 passed. Runtime syntax and diff checks passed.
Real governed storage, exact proofs and durable client queue fixtures verify
30 removals in one write, more than 100 selected records across bounded
chunks, incoming removal projection, no automatic restoration, explicit
re-add, exact selected route detachment, unrelated work preservation,
stale conflict review and lost receipts. Actual attached gigs are kept.
Other devices with protected route/gig references and live candidate
behavior still require operator validation. Full exact-head CI before merge.
