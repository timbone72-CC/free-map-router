# Phase 2K — Guided selected-address removal

Level 3, operator-approved implementation. Baseline c4ba4c5dbe96adc2de6d16491fc09cc3002e7c56,
candidate 00134-fbf. PR 267 is not part of this change; its editor controls
are superseded by the approved list workflow. Explicit merge approval required.

## Scope and protection

Existing checkboxes are persisted route selections, not deletion-only
selection. Add an explicit Select for deletion mode to Saved Addresses;
its independent, device-memory selection does not alter route membership.
Select All and Clear Selection affect only cleanup selection in that mode.
Existing per-address Delete and top Delete use the same guided modal in
shared mode. Existing legacy deletion and Delete All protections remain.
No automatic deletion or archive, no silent removal of route references,
no gig/work-order deletion. Route/Day references (including pending and
both route slots), attached gigs and ambiguous property identity are
protected. Archived library history and repeat templates remain; archive
suppresses the corresponding due work. Other devices may retain a protected
local reference until its operator resolves it.

Review a snapshot of at most 100 explicit stop IDs, classify ready,
archive-required and protected, show reasons and exact property identity.
Continue processes only ready rows; then review protected rows one by one
or select archive-only rows in a list. Archive requires a separate
confirmation. Archive through the existing governed permanent-record API
with exact observed and current library rows, no unrelated pending local
changes, a fresh digest and verified readback. Never delete an address
after an unconfirmed archive. Existing single-stop deletion queue, proofs,
protected reference checks, tombstones and confirmed projection are reused.
Recheck each exact stop and protections before dispatch; stale/changed
rows are not automatically retried. Stop all further writes on an
uncertain shared operation; report separately confirmed archives and
deletions, skipped/protected and unconfirmed. Closing is allowed only when
not writing. No bulk delete endpoint or bypass. No schema or permission
change, no new provider, no live data operation during development.
No workbook/router integration impact: no handoff, Order ID, Gig_ID or
route membership mutation. Existing route controls are preserved.

Owning files: app.js, index.html, manual-gigs.js, fmr-public-assets.js,
focused tests. Read saved stops, history, gigs, library property/template
rows, shared queue and observed proofs. Write only explicitly reviewed
archive flags (and existing timestamps), confirmed single-stop deletions
and review-history pruning; no hard deletion of library rows. Archive and
deletion are separate governed operations, not an atomic transaction.
If archive succeeds and deletion does not, keep archive and report the
partial result; do not silently restore or retry. Shared mode requires
connection, active controller and verified local/remote library identity.
Rollback: revert PR and retag candidate 00134-fbf; code rollback never
reverses confirmed archive/deletion, use existing explicit restore/re-add
review if needed.

Validation: isolated realistic fixtures, existing shared controller and
governed library tests, focused DOM/action tests, full exact-head CI,
syntax and diff checks. Baseline 1160 passing. Candidate smoke only after
merge/deploy: choose known disposable addresses in cleanup mode, cancel,
continue ready deletion, archive review and skip protected work; confirm
other devices synchronize without changing routes. Never test with a real
active job.

## Implementation verification

Focused shared-controller and guided cleanup tests: 36/36 passed.
Expanded focused regression: 234/234 passed, including route selection,
address editing, bulk pin lookup, manual library, shared storage/queue and
public assets. JavaScript syntax and diff checks passed. Eight added
regressions cover the actual guided UI actions, shared proof/queue/merge
engine, governed library delta planning, single and grouped archive,
route-selection isolation, cancel/skip/stale/offline refusal, archive
conflict and lost receipt, uncertain deletion and partial archive/delete
outcomes. A missing legacy Delete All callback in the new isolated DOM
fixture was corrected without weakening route-write assertions.
Expected full suite: 1168 tests. Full exact-head CI required before merge.

Operator workflow: enter Select for deletion, select up to 100 addresses
using normal list filters, then Delete and Continue. Existing route
checkboxes are intentionally not repurposed by default. Any already saved
route selections remain protected and must be resolved with existing route
controls before removal. Individual Delete enters the same guided review.
