# Stage 2G-D — owner recovery and durable attempt limits

Date: 2026-11-30. Level 3.
Baseline: 4591dae020d9f3cd8b42939a3f45dc244cbab046.
Parent: [Approved security and recovery design](2026-11-30_ADMIN_VERIFICATION_AND_OWNER_RECOVERY.md).
Previous: [Controlled initial owner device enrollment](2026-11-30_CONTROLLED_OWNER_BOOTSTRAP.md).

## Scope

Add fmr-owner-recovery.js, recoverOwnerDevice to the workspace store,
six additional tests in the existing passkey fixture suite, and this
impact record. No HTTP endpoint, production credential, live notification,
configuration, data migration, or deployment. The new mutation is disabled
without a trusted recovery verifier and device-registration enablement.
No workbook/router integration impact.

## Recovery ceremony

Require an active named owner, the exact current workspace version,
a distinct current pending installation and its secret, previous owner
device history, active entitlement, and fresh verified owner Google identity.
The identity verifier is a trusted server-side adapter, not browser
identity data; actual provider and secure proof delivery remain unwired.
The owner can declare loss even when a lost installation remains marked
approved. Revoke all previous owner device authorizations and pending
registrations during successful recovery, rather than trusting that old
devices really are unavailable. Preserve all other members, devices,
business records, and resource bindings. Replacement does not add a slot.

Reuse the real WebAuthn registration and new-key possession checks. Two
random challenges, a domain-separated exact identity/device/version
binding, a persistent conditional consume and five-minute server expiry
prevent replay and substitution. No reusable recovery or elevated session
token. New passkey ID and public key must differ from the old factor.
The new passkey is not installed until the final recovery commit.

## Durable recovery-code attempt budget

Use the existing identity-scoped recovery document with eight unique
domain-separated SHA-256 hashes. Reserve one attempt by conditional
Firestore commit (including the workspace version verify precondition)
BEFORE comparing a code. Compare all eight hashes, never persist raw
codes. Malformed codes count as unsuccessful attempts after reservation.
Five attempts without a completed recovery produce a 15-minute cooldown;
expired cooldown starts a fresh attempt budget. The fifth reserved attempt
may complete successfully if its code and other proof are valid.
Abandoned or failed ceremonies count conservatively as unsuccessful,
not just incorrect codes. The verified owner identity and pending device
must be checked before reserving. Counters persist across services and
concurrent requests cannot bypass reservation; conflict or ambiguous
receipt stops, with no blind retries. An overlapping reservation can
invalidate a prior otherwise valid attempt: fail closed and require a
fresh attempt if allowed. Actual public challenge/identity/request rate
limits and denial-of-service handling remain activation gates.

## Atomic recovery and notification intent

Following a successful reservation and proof, read the exact existing
passkey document. Conditionally commit five writes together: workspace
device states, replacement factor with old factor-version precondition,
rotated recovery set with reservation-version precondition, security
audit, and create-only pending notification intent. Recheck license and
expiry immediately before dispatch. Revoke all owner's prior approved
and pending devices; the existing device-bound session checks deny their
subsequent authentication. Old action challenges bind the old workspace
version and fail future verification. Revoked device records remain
tombstones; other users and their sessions are unaffected. Neither
revocation nor a conditional commit can recall an already dispatched
operation. Actual session/endpoint integration and dispatch fencing remain
required. No expired or suspended entitlement bypass.

Rotate all eight codes at once; the old code and every unused old code
are invalid after commit. Return raw new codes only with a confirmed
commit, never store them, or return them after an ambiguous result.
Notification intent is durable and atomically tied to the security event,
with status pending, no recipient address or credential material. A
trusted delivery worker and independently verified destination remain to
be implemented. This batch does NOT send any notification.

As in bootstrap, an ambiguous committed response can leave new credentials
installed without the owner receiving the new recovery set. Secure
delivery, acknowledgment, reconciliation and fail-closed business-access
gating are mandatory before activation. No automatic reissue, support
bypass, or rollback to compromised factors. A failed uncommitted
transaction retains old access and the reserved attempt count.

## Verification and rollout

Six new tests exercise real registration and signed possession, licensed
replacement at capacity, unchanged employee device, rotation and pending
notification, persisted cooldown after reconstruction, unverified identity,
invalid assertion, concurrent recovery, and conditional/ambiguous commit.
Firestore, browser/authenticator and identity provider are simulated;
no actual device, cloud database or notification delivery tested.
Previous full CI 852/852; expected 858 tests. No independent local run
claimed; exact-head CI and syntax required before merge. Revert this PR
before activation; no live state rollback necessary.

Remaining: verified login/identity proof, actual notification delivery and
rate limits, secure first-device/recovery-code acknowledgment and
reconciliation, administrator factor lifecycle, device-bound permission
mutations, secure HTTP integration and offline authorization. Explicit
Level 3 pre-merge approval pending.
