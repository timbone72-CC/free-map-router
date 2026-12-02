# Durable shared synchronization queue — Level 3

Baseline: 17cbf70e866e5cc25ea68a2182c4ec40602d0641.
Scope: implement the browser queue owner and connect the fixed shared-sync
operation names to the existing workspace browser/routing bridge. No new
OAuth, login, workbook handoff, route transfer, background service, polling,
server configuration or cloud storage. Queue uses separate origin-local
IndexedDB business storage, not the installation credential vault.
Existing business operation names and behavior are unchanged.

The queue is keyed by candidate workspace, owner subject and approved
installation device ID. Only a trusted app composition may bind this scope
after verified session or offline authorization. No secrets, route snapshots
or arbitrary keys in queue envelopes. The client checks shape and bounds;
server validation and current session remain authoritative. Initial queue
limits: 100 entries, 8 MiB total; 64 KiB operation / 128 KiB envelope.
Storage failure preserves previous committed state and surfaces an error;
never evict pending work. No automatic discard or rebase.

Persist original operation/proof/digest before local intent application.
An idempotent application callback must durably save the intended local
change, then the queue marks intent applied. Crash recovery replays the
same local intent, not a replacement operation. Do not dispatch an unapplied
intent. An origin-wide scope-specific Web Lock serializes queue operations
across tabs. Hold through dispatch and durable local application; callbacks
must not reenter the queue. IndexedDB completion is required before
acknowledgment. A failed transaction cannot justify dispatch or removal.

On authorized reconnect/startup/foreground, the supplied lifecycle adapter
coalesces notification bursts and resumes the FIFO queue. The actual app
save owner must call resume after enqueue when connected. No timer retries.
Original operation IDs and proofs remain unchanged on network failure,
ambiguous save or conflict. The response digest must match canonical
operation SHA256, and receipt revision/outcome/remap shape must match the
request. Save the confirmed receipt locally before applying it; do not send
again when the receipt is already durable. Remove only after idempotent
local receipt application confirms persistence. Local application must
preserve all route/work IDs and reconcile canonical remaps. Stop at first
error; surface pending count/code. No automatic conflict resolution.

The queue and lifecycle adapter are implemented but not mounted to the
live page: the existing save/restore owners must implement durable,
idempotent intent/receipt callbacks, establish authenticated scope, and
coordinate canonical reference remaps before wiring them. Browser assets,
offline cache inclusion, initial projection and user conflict controls
remain integration work. No changes to the existing local data or save
behavior. Delete/readd remain unsupported until protected-reference
integration. Corrections/library baseline deltas, preference allowlist,
approved provisioning and three-device consolidation still pending.
No workbook/router integration impact.

Focused tests exercise the real merge/proof engine with in-memory durable
store/lock fixtures, offline/restart, ambiguous responses, receipt validation,
failed local application, scope denial, duplicate enqueue, lifecycle and
existing browser/routing regressions. Real IndexedDB and actual app callbacks
have not been tested on devices. Exact-head full CI and explicit Level 3
pre-merge approval required. Rollback before activation: revert PR; no live
changes. After future activation preserve and drain pending queue before
switching to an incompatible client. No deployment for this unmounted queue.
