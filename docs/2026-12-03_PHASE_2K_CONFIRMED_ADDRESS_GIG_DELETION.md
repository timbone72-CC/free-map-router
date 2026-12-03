# Phase 2K — Confirmed address and attached gig deletion

Level 3. Operator explicitly approved removing the last candidate address
deletion blocker and including affected gigs in the existing confirmation.
Base 79759dfff3b1e199df057208d6c7142e423a7c3e, candidate rollback 00136-l6h.
No live records read or changed by development. No new pages, storage
schema, archive rules, server protocol, or workbook handoff changes.

## Impact and behavior

The deployed candidate classifies every address with attached manual gigs
as protected, even after an operator selects it for deliberate deletion.
The screenshot has four selected addresses with seven gig occurrences.
Replace that classification with the existing eligible ready/route path.
List exact attached local gig source/work order, status/date, and count
alongside route effects before the one confirmation. Completed occurrences
are included when attached to the selected address. No address aliases,
company labels or fuzzy matching select gig rows; use exact stop IDs.

Snapshot the full attached gig records, not just labels or counts.
Revalidate selected snapshots, local route basis and the gig owner's
in-memory and durable records before local removal. A changed row is kept;
other eligible rows continue. The existing manual-gig owner removes only
reviewed attached gig IDs and verifies persisted records; no archive,
property/template updates, or workbook Gig_Log modifications. Exact
selected route references in all Days use the existing selected-stop
detachment path. Local route and gig removals precede shared address
dispatch, so no orphan gig is introduced. Report confirmed local removals
even if a later shared write or its receipt is uncertain. Never claim
address deletion until verified absent. Keep other-device projection guards:
remote/local gigs not shown in the confirmation cannot be silently deleted.
Legacy non-shared address guards remain unchanged; this correction targets
the shared candidate's existing confirmed deletion flow.

Async gig creation/edit/due-work insertion must finish before destructive
confirmation applies to attached gigs. Do not block ordinary cleanup for
an unrelated library sync. Cancel makes no writes. Preserve all recurring
properties/templates and unrelated gig/work/route identities.

## Validation and rollback

Use actual app dialog handlers, actual gig owner and contracts, actual
shared queue and server engine fixtures. Reproduce four addresses / seven
gigs, including completed and non-routed occurrences, preserve unrelated
gig and recurring schedule, check cancel, changed/new gig snapshot,
in-flight mutation, lost shared receipt and exact local removal counts.
Retain full previous deletion regressions. Update cache pins only for
changed scripts; full exact-head CI and explicit operator merge approval.
Candidate smoke: update/reopen, select unwanted addresses with gigs,
verify count and named affected occurrences, confirm once, verify absence
and unaffected work/library. No actual deletion during deployment.
Rollback: revert PR and retag 00136-l6h. Does not undo confirmed local gig
or route removals or shared tombstones. Pre-merge approval outstanding.

## Implementation verification

Expanded focused regression: 260/260 passed; runtime syntax and diff checks passed.
Four selected addresses / seven attached gigs delete in one confirmation
and one shared batch. Cancel, changed/new gig snapshots, unrelated work,
recurrence, in-flight gig save, durable local gig removal and lost receipt
verified using actual app dialog handlers and actual gig owner. Full CI
and live candidate acceptance still outstanding.
