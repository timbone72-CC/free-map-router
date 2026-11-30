# Persistent workspace metadata — stage 1B

Date: 2026-11-30. Level 3. Baseline 7b92f127fa3949e267eaa858d5b456d494333f49.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Workspace access foundation](2026-11-30_WORKSPACE_ACCESS_FOUNDATION.md).

## Scope

Add fmr-workspace-store.js and seven focused tests. Implement the trusted
readAccessSnapshot adapter for stage 1A and a create-only initial owner
workspace operation, disabled by default. The adapter is not imported by an
entry point, and no live enrollment or data write is authorized. This is
persistent server metadata, not a new authentication system.

## Storage and safety

Reuse server ADC with datastore scope and the fixed existing fmr-auth database
in free-map-router. No new permissions, dependencies, database or business
payloads. One document per environment/workspace stores workspace metadata,
membership list and the six existing governed file mappings. A single document
read supplies a consistent membership/resource snapshot; unknown membership
returns null; revoked/suspended state remains non-authorizing. Strict schema,
100-member technical bound (not subscription allowance), 128 KiB serialized
metadata limit, workspace ID max 128 and file/folder ID max 256. No token,
address, route or other business contents. No implicit membership creation.
Future membership mutation requires a separately authorized CAS operation;
none is included here.

Initial provisioning takes an exact workspace ID, independently verified
owner subject and separately verified folder and six distinct file IDs,
from a future trusted enrollment caller only. No client input or HTTP
exposure. Creates one workspace and seven global resource claim documents
in a single Firestore commit with exists:false for each write. Claims are
keyed by hash of physical Drive ID, not environment or workspace; a
collision fails the entire commit. This protects allocations by this
adapter, not external IAM/Drive writes or arbitrary privileged database
edits. Claims are immutable in this batch. No release, overwrite, transfer,
automatic retry or reuse of a previously allocated resource. Candidate
and production cannot provision the same real files independently. Before
using real resources in either environment, specify the explicit verified
transfer/adoption procedure (or use isolated fixture resources in candidate).
Do not create real candidate claims that obstruct production migration.
Existing globally configured legacy writers are unaffected and must be
isolated separately before runtime enrollment or shared writes.

Return success only for a complete commit receipt, conflict as false
without claiming enrollment, other/ambiguous failures as sanitized errors.
On ambiguity, inspect the exact workspace and all claims before deciding
whether it committed; no blind retry. Reads trust the atomic allocation
invariant and must not be used for live authorization until controlled
provisioning, claim integrity, actual grant/file identity, device/entitlement
checks and server binding have been verified. Google Firestore API reference:
https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/commit
and https://docs.cloud.google.com/firestore/docs/reference/rest/v1/Write.

## Protected behavior and rollout

No HTTP/session/grant wiring, new device registration, policy enablement,
cloud deployment, permission or existing data changes. No workbook/router
integration impact. Commercial onboarding remains disabled. Actual owner
proof, recovery mechanism, subscription limits, device binding, offline
authorization, field permissions and cross-environment adoption remain
release gates. The new shared-data file is not yet allocated. No claim
of actual Firestore write or customer isolation in live service.

## Verification and rollback

Seven focused fixtures cover default-disabled enrollment, exact atomic
commit and read reconstruction, global collision and concurrency, malformed
and revoked state, invalid input and ambiguous commit response. They
simulate Firestore behavior; actual service access and atomicity acceptance
are pending safe runtime composition. Prior CI baseline 758/758; expected
765 tests. Final exact-head CI and syntax required. No local execution
claimed. No live smoke for unconnected module. Revert this PR to roll back;
no deployed resources/data need rollback. Explicit Level 3 merge approval
pending.
