# Phase 2K — Delete Address in saved-address editor

Level 3: explicit deletion. Baseline c4ba4c5dbe96adc2de6d16491fc09cc3002e7c56
(candidate 00134-fbf). Operator authorized implementation; explicit merge
approval still required. Revert PR and redeploy 00134-fbf if needed. Code
rollback does not resurrect tombstoned records.

## Impact
User needs to remove duplicate/test addresses while reviewing an existing
saved property. Add an explicit button in the owning editor and a Cancel Edit
control so the operator can leave an unfinished edit without a write. Button
hidden for unsaved addresses. Confirmation names the persisted address, not
unsaved draft text. A deletion discards the draft only when queued or removed.
Cancel and blocked/rejected pre-queue deletions retain the draft and records.

Shared deletion goes through the existing observed-revision queue, protected
reference checks, online authorization, receipt, server tombstone and
projection. A single-target editor-deletion window permits only that address's
projection, with no Home/preference or unrelated stop changes. All other busy
and reference checks remain active. No forced route clearing, gig deletion,
library archive, shared file edits, new authorization, schema or provider
changes. Queued but unconfirmed deletion is reported as pending, not successful;
close the editor so normal synchronization can finish, without local forced
removal. Shared tombstones prevent stale resurrection; other devices project
when unblocked. Explicit re-add is still possible under existing rules.
Legacy mode uses local write only after the same reference checks; no route
mutation is needed for an unreferenced address. Existing list deletion behavior
is preserved. Review history is pruned only after confirmed local removal.
Permanent address-correction rules, historical backups, workbook records and
manual-work history are not erased by deleting a saved stop.

Read: exact saved stop, local route/Day references, gig occurrences, active
library properties, existing shared proofs/queue. Write: one saved stop
deletion via current owner, local review history and editor UI. No
workbook/router integration impact: protected work stays unchanged; no
handoff, Order ID, Gig_ID, route membership or receiving-system change.
No live data mutations during implementation.

## Verification
Use isolated editor VM with actual protected-reference controls, realistic
stops/history and fake shared transport; exercise visibility, cancel,
confirmation of persisted identity, stale/blocked/failed/pending states,
single-target projection, confirmed deletion, legacy mode and review pruning.
Existing real shared-controller tests must continue to prove tombstone and
protected-reference behavior. Full exact-head CI and syntax checks required
before merge (baseline 1160 passing). Live smoke: after publication select one
known disposable address, cancel once, then confirm, verify it disappears
from Saved Addresses and Needs review and syncs to other devices. Do not
delete a real job to test. If a protected record blocks, keep it intact.

## Implementation evidence

Targeted tests: 40/40. Expanded focused suite: 183/183. Runtime syntax
and diff checks passed. Five new tests use the actual editor functions,
shared controller, revision proofs and merge engine with isolated records;
they prove single-stop deletion/tombstone, review pruning, no unrelated
projection, saved-route and work protection, unavailable shared startup,
cancel, stale identity, offline refusal, ambiguous receipt recovery and
legacy unreferenced deletion. Expected full-suite count: 1165. No live
property deletion or production change was performed.
