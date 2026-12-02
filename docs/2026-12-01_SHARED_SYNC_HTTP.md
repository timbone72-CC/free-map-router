# Shared synchronization HTTP and observed revision proofs — Level 3

Baseline: 4e928a3fea9e70ab7ae9940f3c02fcb866adaf90.
Scope: compose the actual candidate workspace HTTP/session owner with
the shared record service, existing role/device/entitlement and grant
checks, and server-issued revision proofs. No new login, browser route,
local database, provider or OAuth permission. Existing business paths
and six file identities remain unchanged.

GET /workspace-auth/business/shared-sync returns {record,proofs}; record
is the owner-only projection without internal receipt history. Proofs
include root, home, and stops keyed by canonical ID then field group.
POST on the same path accepts exactly {operation,proof}, where operation
is the approved v1 operation and proof is {root,changes}. Proof changes
are in operation order: empty object for create, {home} for private
Home, or exactly the edited field-group tokens for edit. Request cap is
128 KiB including proof overhead; engine still limits operation to
64 KiB and 100 changes. Receipt and replay result come from verified
storage. Conflicts return safe codes; client must read the latest
authorized projection for review, not silently rebase pending work.

HMAC-SHA256 tokens bind environment, workspace, subject, physical file,
device, epoch, snapshot revision, ID/generation and observed field
revision. A proof attests to server issuance, not a human reading a
field. Tokens survive process restart and session renewal for the same
approved device; current authorization is always required. The stable
dedicated 256-bit random key must be injected through Secret Manager
at future activation. Do not reuse OAuth, device or offline-lease keys.
No plaintext real key in source, chat or command history. Key rotation
invalidates outstanding proofs; preserve pending changes and require
explicit review rather than automatically assigning a new baseline.
No expiry independent of epoch/device and no new proof-history database.

Reuse exact-origin, device credential, HttpOnly session, actor/source
admission and POST CSRF checks. The internal access gate reauthenticates
the current session before and after workspace/grant resolution. It
checks the observed proofs for every write. The storage layer retains
its guarded dispatch, readback and receipt/reconciliation behavior.
Authorization changes cannot undo a dispatched write; no receipt
disclosure after failed reauthorization. Session, workspace policy,
grant and Drive are not one cross-provider atomic transaction.

Create, field edits and private Home writes are supported in the
candidate service. Delete and readd are rejected at both the proof and
authorization boundaries, even for an owner: actual local route/gig
reference checks and shared active-library protection are not yet
connected. Device-local references cannot be independently proved by
the server. Do not fabricate clearance or accept browser policy flags.
No client integration or live data mutation in this PR. The final
delete/restore path must preserve existing route and work references.

Configuration remains disabled unless explicitly configured candidate
owner-sync mode, separate isolation confirmation, exclusive writer
confirmation, owner subject, seventh file pin, existing six pins and
dedicated proof key are supplied. Actual resource claim, file and grant
are rechecked. No provisioning, key creation, configuration, deployment
or real write performed. Activation remains blocked until client queue,
reference checks, recovery data validation and baseline migration are
ready. No workbook/router integration impact.
Rollback before activation: revert PR; no persisted changes. After
activation, stop new dispatch, preserve pending work, reconcile any
reservation, then use approved compatible revision. Never remove
workspace resource metadata by rolling back to an incompatible binary.

Focused fixtures: proof issuance/tampering, actual HTTP to guarded
storage, exact origin/session/CSRF, denied writes/deletes, stale field
conflicts, lost session receipt replay, existing access and storage
regressions. Full exact-head CI and explicit Level 3 pre-merge approval
required. No real provider/device acceptance claimed.
