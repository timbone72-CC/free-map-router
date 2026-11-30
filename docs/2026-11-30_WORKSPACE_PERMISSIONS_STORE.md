# Persistent workspace sharing policy — stage 2B

Date: 2026-11-30. Level 3.
Baseline: a8e76c6f323b0593a00a0f92a95cfaa79e6eb3c4.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Workspace role policy](2026-11-30_WORKSPACE_ROLE_POLICY.md).

## Scope and storage

Extend fmr-workspace-store.js, add eight focused tests and this record.
Persist explicit grants and owner-defined delegation ceilings in the existing
workspace metadata document. Each optional permissions row contains only
subject, grants and ceiling; subject must match an existing membership, no
duplicates. Grant values come from the stage 2A allowlist. Existing documents
without permissions remain readable and imply no explicit grants or delegation.
New owner workspace creation starts with an empty permission list. Before
actual enrollment the operator must seed approved owner grants for existing
restricted records, workbook and export; no silent permissions expansion.
Keep schemaVersion 1 for the backward-compatible optional field; older
unconnected store code would reject the new field, so any runtime rollback
after provisioning needs a compatible reader. Existing 100-member and 128 KiB
metadata bounds remain. No business payloads, credentials or new cloud services.

## Authorization and mutation

readPolicySnapshot supplies the stage 2A resolver with workspace, actor and
target membership, explicit actor grants and target ceiling from one read.
readPermissionSettings is a restricted internal read of the target's grants,
ceiling and exact Firestore updateTime. Owner may configure active members;
admins only active regular users. Identity must be established by the server.

updatePermissionSettings accepts an exact named action, target subject, grant
list and observed version. Only owner may set regular-user delegation ceilings.
The ceiling governs admin delegation, not revocation of owner-granted access.
The existing policy checks all requested grants; an admin cannot remove a grant
outside its own authority or ceiling. For initial rollout a full replacement
containing any owner-protected grant is owner-only; no implicit grant stripping.
Ordinary category sharing and ceiling updates do not change roles, membership,
license limits, private records or devices. Membership invitations, role
assignment/revocation and user lifecycle remain separate implementation work.

Writes disabled unless a trusted independent privileged-proof verifier is
supplied. It must consume fresh proof bound to exact actor, intended action,
target, sorted grants and observed version; a client confirmation or constant
true is never an acceptable production verifier. No production verifier,
HTTP caller or credential issuance is included. Tests inject a fixture verifier.
Recheck complete role policy against the versioned snapshot before invoking
proof, then conditionally commit the workspace change and one create-only
audit event together. Audit records only actor/target subjects, environment,
workspace, action, previous/new grants and server time; no business data or
secrets. Audit retention policy must be decided before live rollout. No-op
returns the observed version without a write. Concurrent edits fail with
WORKSPACE_POLICY_STALE; no automatic retry or stale role decision applied.
Ambiguous commit fails without claiming success; inspect authoritative state
and audit before retrying. No new version or audit is fabricated by the client.
No generic full-state write or direct permission editing outside this path.

## Protected behavior and release gates

No HTTP/session/production wiring, membership mutation, new permissions,
deployment or real Firestore write. Existing user data, authentication,
workbook contracts, routing and recovery files untouched. No workbook/router
integration impact in this unconnected batch. Device authorization, license
and secure owner recovery remain outstanding. Before any live mutation,
compose fresh independent privileged proof, entitlement and approved-device
checks with the same transaction/precondition boundary, including revocation
races. Explicitly bind authorization to the current server session and target
operation; never treat this metadata helper as complete authorization.
Verify actual Firestore access and audit retention before enabling it.
No commercial registration or additional customer access.

## Verification and rollback

Eight focused fixtures: persisted policy and legacy reads, owner writes and
atomic audit, admin ceiling and removal protection, owner ceiling changes,
missing/failed proof, stale/concurrent writes, no-op and ambiguous outcomes,
revocation and malformed settings. Prior CI 781/781; expected 789.
Exact-head CI and syntax required. No independent local run claimed.
Fixtures simulate Firestore and proof; not proof of live service behavior.
No live smoke for unconnected module. Revert PR before deployment to roll
back; no data rollback needed. Explicit Level 3 pre-merge approval pending.
