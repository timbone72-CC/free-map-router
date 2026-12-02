# Shared synchronization storage — Level 3 candidate transport

Baseline: 4a2c58e340ad43c613b9694ca35bc0e72e7cad42.
Scope: fixed-file candidate Drive transport, workspace-scoped durable
reservation, and internal shared-record read/save/reconciliation service.
Reuse fmr-drive-records.js transport and Firestore reservation CAS rather
than introduce a second provider. Existing six file identities, formats,
permissions, and operations remain unchanged. The new reservation kind
is accepted only in an isolated candidate workspace scope.

The seventh file must already exist, have the exact approved name,
distinct pinned identity, verified folder and valid v1 owner/workspace
record. No create, search fallback, production file, browser file ID,
raw snapshot upload or automatic repair. The file itself stores the
business record plus operation receipts; Firestore stores only reservation
metadata and digests. The read result excludes the internal receipt ledger.
Only a full-scope owner may receive the combined record in this initial
owner-only design. Named-user category partitioning remains a separate gate.

The internal service requires a trusted server closure on every gate call.
It must derive the decision from actual approved device/session, workspace,
entitlement, owner/category policy, pinned resource claim and matching
renewable grant, with verified observed baselines and protected-reference
checks for mutations. The service checks the decision, binds its scope and
rechecks policy/grant/device before dispatch and before receipt disclosure.
This commit does NOT implement that closure, HTTP routes, baseline proof
issuance, or actual reference checks; fixture booleans are not live
authorization evidence. Those must be implemented before exposing any
endpoint. No browser may supply these decision values. Recovery requires
separate trusted authorization and proof all prior possible writers are
quiescent. No new IAM, OAuth scopes, cloud config or provisioning.

Writes acquire a workspace-specific CAS reservation before dispatch and
re-read the base version/digest under it. Verify returned provider version
and exact readback digest before releasing. A dispatched write with
ambiguous outcome keeps the reservation; do not retry or take over on
elapsed time. Recovery accepts only the exact target or unchanged base
version/digest, never performs a repair write. Receipts persist in the same
file write as the change. Replays verify current authorization and return
the previous receipt without another PATCH. Revocation after dispatch may
deny disclosure but cannot undo a verified write. Drive serialization is
cooperative, not native CAS; actual exclusive writer isolation remains
an activation gate.

No route, active navigation, backup, correction or library mutation is
wired to this module. Existing correction/library baseline-aware deltas,
workspace resource registration/authorization and HTTP transport remain
next gates. No workbook/router integration impact.

Focused verification: 37/37 passed across new storage (10 tests), existing
Drive record transport and shared merge engine; syntax checks on changed
runtime files passed. Synthetic provider and reservation fixtures exercise
identity, scope, conflict, concurrent dispatch, uncertain response,
reconciliation, policy changes and workspace CAS path. No real provider
or device test performed. Full exact-head CI and explicit Level 3
pre-merge approval required. Rollback: revert PR; no live data or deployment
changes to undo. No candidate deployment needed for an unreferenced
internal service; deploy and verify when connected to the actual app.
