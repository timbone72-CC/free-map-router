# Controlled owner enrollment — stage 1C

Date: 2026-11-30. Level 3. Baseline 5026c85a1e7b0e86916a044cb0973351f823d386.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Persistent workspace metadata](2026-11-30_WORKSPACE_METADATA_STORE.md).

## Scope

Add the server-only owner enrollment service and read-only exact resource
verifier in fmr-owner-enrollment.js, seven focused tests and this record.
Reuse the stage 1A validator, stage 1B create-only atomic store, existing
verified grant coordinator and existing fixed-folder/file-name constants.
No browser exposure, HTTP endpoint, public account creation, login behavior,
deployment, new secrets, permissions, data writes or workbook changes.
The new module is not yet wired into a runtime entry point.

## Enrollment boundary

The existing business owner is the first planned workspace. A trusted
operator must independently establish the correct verified Google subject
and explicitly approve the exact workspace ID, owner subject/email, existing
folder ID and six existing distinct file IDs before enrollment. The
approval is trusted server-side configuration, not a login response,
browser payload or user self-attestation. Null approval disables enrollment.
The live-resource path accepts production only, preventing candidate from
claiming the existing files and blocking canonical cutover. Candidate tests
use synthetic providers and do not provision live resources.

Enrollment accepts no caller-selected input; immutable pinned approval is
validated with the existing workspace validator before credential access.
Exact current verified owner subject, email and grant generation must match
the renewable access grant. Recheck binding after resource verification.
The verifier performs bounded read-only exact-ID Google Drive metadata
requests, checks existing folder name/type, all six exact file names,
JSON MIME type, sole parent, non-trashed state and edit capability for the
five app-owned writable records. The inbox is read-only in this workflow.
No token or resource identifiers in returned enrollment receipt or error
messages. Metadata verification is not proof of successful content
read/write, visible uniqueness or exclusive access. Existing governed
record parsers, uniqueness checks and writer isolation gates remain required.

The existing workbook inbox reader uses its own service identity. This
conservative verifier also requires owner-grant metadata access to that
pinned inbox. If that access is absent under drive.file, stop; evaluate a
separately verified narrow service-reader proof for that file. Do not widen
OAuth or Drive permissions just to satisfy enrollment. No workbook inbox
or other business file is changed.

Only after successful checks does the service invoke the existing atomic
create-only workspace/claims commit. Collision is not success; uncertain
commit outcomes fail closed and must be inspected before retrying. No
automatic retries. The final grant check is not a cross-service transaction
or an in-flight writer fence. Before actual enrollment, private operator
execution must establish quiescence and verified account binding and
reconcile all pending operations. Actual production readiness and trusted
bootstrap sequence must avoid circular dependence on a promoted service.
Do not simply set the production readiness flag to bypass its release gate.

## Remaining release gates

A restricted administrative caller and configuration, actual independent
owner verification and private job IAM, secure recovery factors, device
registration/session binding, licensing and role/field policy, resource
claim inspection/reconciliation and endpoint composition are not implemented
here. No ordinary Google login or other public route may invoke provisioning.
Before deployment verify actual authorized grant access for each resource
without broader permissions; no live provisioning is authorized by this PR.
Commercial registration remains disabled. No workbook/router integration
impact from this unconnected module.

## Verification and rollback

Seven focused fixtures cover explicit pinned owner approval, disabled
and candidate enrollment, subject/email mismatch and malformed pins,
grant generation changes, failed resource verification, collisions and
uncertain commits, and exact metadata/permission checks with synthetic
responses. Prior full CI 765/765, expected 772 tests. Required final
exact-head full CI and syntax; no independent local run claimed.
Actual Firestore/Drive enrollment is not proven by these fixtures. No
live smoke for an unconnected module. Revert this PR to roll back;
no runtime data or configuration changed. Explicit Level 3 merge approval
pending.
