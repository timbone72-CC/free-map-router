# Workspace membership lifecycle — stage 2E

Date: 2026-11-30. Level 3.
Baseline: 84871cc460197c54fa218a4a0d28438a69582429.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Workspace entitlements](2026-11-30_WORKSPACE_ENTITLEMENTS.md).

## Scope

Extend the existing server-only workspace store with scoped member listing,
verified initial membership activation, administrator appointment/removal,
and atomic membership/device revocation. Nine focused tests and this record.
No new storage field, cloud service, dependency, UI, HTTP route, mail delivery,
public invitation endpoint, or live account/configuration change.
Registration and membership mutation remain disabled by default.

## Enrollment and seat enforcement

An active owner or admin on an approved device may activate a new named
regular user only after two distinct trusted checks: independent privileged
approval of the exact actor/device/action/target/version and verified
acceptance by the target's Google subject for that workspace and version.
The internal action name member.invite denotes this completed activation,
not an email sender or pending invitation. The future invitation/identity
provider must verify acceptance and its binding; an arbitrary email,
browser-provided subject, Google login alone or constant true is insufficient.
No provider is implemented or enabled here. New memberships are regular
users, with no automatic category grants or approved devices. Activation
requires active unexpired entitlement and prospective user capacity before
and after verification; the workspace version precondition binds the actual
write to the checked counts. No seat is reserved by a read. No first-login
enrollment, self-invitation, duplicate activation or revoked-subject
reactivation. Reinstatement needs a separate approved recovery path.
Existing technical bound of 100 membership records includes revoked rows;
safe retention/compaction must be addressed before commercial onboarding.

## Administration and departure

The list requires a current approved device and owner/admin role. Owner
can view all membership metadata; admin sees regular users and self only.
No business records, credential hashes, or file mappings in the result.
Only the owner can promote/demote an active non-owner. Existing explicit
category grants survive a role change, but delegation ceiling resets;
admin powers come from the current role, not a remembered session role.
Role changes require active entitlement; revocation remains available
during license suspension or expiration. No-op role changes do not write.
Owner role cannot be assigned, changed or revoked here. Admin can revoke
regular users but not owner, peers or self.

Departure marks the membership revoked, removes its grants/ceiling, and
revokes every approved and pending device in one atomic workspace commit.
Already revoked credentials stay revoked. User/device slots are released
without deleting or transferring business records, private data or routes.
Retain revoked identity and device records to prevent automatic reactivation.
Role and device checks must be performed on every subsequent protected
request; actual existing session-cookie invalidation, stale grants and
in-flight dispatch fencing remain required before activation. Offline copies
cannot be immediately revoked or remotely erased by this operation.

The same exact updateTime precondition covers membership, permissions,
device states and entitlement counts. Each successful mutation commits one
create-only audit event atomically, recording actor, actor device, target,
old/new membership, revoked device IDs, reason (for departure) and time.
No secrets or business payloads in audit. Conflicts stop without retry;
ambiguous writes require inspection of the authoritative state and audit
before retry. Audit retention remains a release gate.

## Protected behavior and remaining gates

No changes to existing live authentication, workbook handoff, saved addresses,
routes, customer records, or production configuration. No workbook/router
integration impact. The server store remains unconnected to runtime entry
points. Before activation: implement the real independent privileged proof,
verified target acceptance/invitation delivery, secure session/device binding,
controlled owner bootstrap and recovery, trusted licensing configuration,
rate limits/retention, and complete protected endpoint authorization and
revocation fencing. Commercial registration remains disabled. Existing
128 KiB workspace metadata bound remains.

## Verification and rollback

Nine focused fixtures cover explicit verified activation, no automatic rights,
missing/mismatched proof and device, concurrent last seat, owner-only role
changes, atomic departure/released slots, suspension and admin limits,
scoped member list, expiration/stale/uncertain outcomes, and foreign/revoked
actors. Previous full CI 808/808; expected 817 tests. Fixtures simulate
Firestore and identity/proof verification. No live account or identity
verification, independent local run, or live smoke claimed. Exact-head CI
and syntax required. Revert this PR before deployment to roll back; no
data rollback needed. Explicit Level 3 pre-merge approval pending.
