# Device registration and lifecycle — stage 2C

Date: 2026-11-30. Level 3.
Baseline: 0ee1b42f70743b664ffe4360eba4ac5e846064cc.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Persistent workspace permissions](2026-11-30_WORKSPACE_PERMISSIONS_STORE.md).

## Scope

Extend the existing server-only workspace metadata store; ten focused
tests and this record. Add pending device registration, credential checks,
role-scoped device list and atomic approve/revoke/replace operations.
No live enrollment, session changes, public routes, UI, deployment or
permission changes. No first-device bootstrap, independent proof issuer,
license-setting operation or owner recovery method in this batch.

## Device identity and authorization

An authenticated active member in the correct workspace can request a
pending installation only when server registration is enabled (default
false). Each installation receives a random UUID and separate 256-bit
random credential. Persist the credential hash only. Return the credential
once to the future protected caller, never in audit, device list or
authorization result. Device label is display-only (1–80 characters).
An installation is not hardware attestation; credential copying remains
possible on a compromised device. Pending, revoked, unknown or mismatched
credentials cannot authenticate; active membership and workspace state
are checked again on every lookup. Server session binding and secure
credential transport/storage are mandatory before exposure. No device
secret may appear in URL, application logs, sync records or browser exports.

Owners and admins can list authorized device metadata within their role
scope (admin: own installations and regular users only). Current device is
identified by authenticated credential. The existing role policy gates
mutations. Approve/revoke/replace require a different approved device with
the actor's own valid credential and a fresh independent proof bound to
the actor, approving device, exact action/target/replacement/reason and
observed workspace version. Google login, pending installation, guessed
ID, caller role or confirmation is not approval. Current approving device
cannot revoke/replace itself in this path. Owner recovery and controlled
initial bootstrap must handle loss of the last approved device separately.

The normal registration path creates only pending records. Pending requests
expire for approval after 24 hours, including expiration during proof.
At most five unexpired pending registrations per subject and 256 total
records per workspace are technical storage limits, not licensed seats.
These conservative limits are implementation choices; expired/revoked
IDs remain non-authorizing and are never reused. Before public exposure,
add rate limiting and a safe retention/compaction policy so stale records
cannot indefinitely exhaust registration capacity. Expired pending records
can be revoked by authorized administrators. No deletion or reuse here.

Device allowance is optional trusted workspace metadata; absent allowance
blocks approval and replacement. It is not set by these APIs; actual
subscription entitlement configuration is a subsequent stage. Count all
approved registrations, including those whose membership was revoked,
until an authorized lifecycle operation releases them; membership
termination must eventually revoke all devices in the same transaction.
Pending registration consumes no licensed approved slot. Approval checks
the resulting count; replacement requires an existing approved device and
distinct pending device of the same active member, revokes old and approves
new atomically without increasing count. Revocation alone does not require
spare capacity. Every mutation uses the exact workspace updateTime
precondition and commits a create-only audit event together with state.
Concurrent approvals cannot claim the same last slot. No automatic retry
after conflict or ambiguous commit. Audit includes actor, target subject,
device IDs, action, reason and time, never credentials or business payloads.
Actual audit retention and recovery of ambiguous outcomes remain release
gates.

## Protected behavior and remaining work

The new optional devices/deviceAllowance fields are compatible with existing
workspace records when read by this version. Old readers reject the new
fields; ensure compatible rollback before runtime provisioning. Existing
128 KiB metadata and 100-member technical bounds remain. No existing
business data, routes, workbook handoff, public authentication or cloud
configuration changed. No integration impact in this batch.

Before connecting protected endpoints: implement trusted entitlement
configuration, active feature/user/device checks, session binding and
renewal, independent step-up and secure initial owner enrollment/recovery,
atomic membership termination, operation-bound authorization including
in-flight revocation races, and safe device credential delivery. Do not
enable registration until rate limits and retention policy are verified.
Offline leases and sync of permanent data remain separate; offline copies
cannot be remotely erased or immediately revoked. Current device checks
are not proof of live revocation or hardware enforcement.

## Verification and rollback

Ten focused tests cover distinct credentials, hash-only storage, pending
self-approval rejection, replacement at capacity, role scope, revoked
membership, list filtering, absent proof/allowance, pending expiry before
and during proof, concurrent last slot and cross-subject/workspace rejection.
Prior CI 789/789; expected 799. Exact-head CI and syntax required.
Simulated Firestore and proof fixtures only; no live execution claimed.
No live smoke for unconnected module. Revert PR before deployment to roll
back; no data rollback needed. Explicit Level 3 merge approval pending.
