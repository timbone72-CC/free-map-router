# Independent administrator verification and owner recovery — stage 2G

Date: 2026-11-30. Level 3 implementation batch.
Baseline: 6dd98196ef16c476edae84a05868978c8618adbb.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Device-bound sessions](2026-11-30_WORKSPACE_DEVICE_SESSIONS.md).

## Operator-approved design

The operator explicitly approved Stage 2G's security and recovery design.
Normal routing, navigation and synchronization use the existing authorized
session, without additional administrator verification. Sensitive operations
require an independent administrator passkey: device approval/replacement/
revocation, membership enrollment/revocation, sharing changes, owner-only
role assignment and owner delegation-ceiling changes. Owner-only bulk
deletion additionally requires explicit confirmation of the actual impact.
An administrative verification is valid for five minutes and one exact
operation, not a reusable elevated session.

Initial owner enrollment is privately authorized, single-use, tied to the
previously verified owner and exact workspace and first installation.
Ordinary Google login cannot bootstrap a trusted device. Establish the
owner passkey and eight high-entropy single-use recovery codes during
controlled enrollment. Codes are shown once and kept securely off-device;
store only hashes, never raw codes in logs, backups, URLs or synced records.
Recovery requires the original owner's verified Google subject and a valid
unused code, independently of ordinary Google sign-in. Five failed
recovery attempts trigger a fifteen-minute cooldown. Counters and cooldown
must be durable and concurrency-safe across instances, scoped to the
verified owner/workspace; protect against request flooding as well.

Recovery must atomically invalidate old owner device credentials, pending
approvals and previous recovery-code set, authorize a distinct replacement
device under the workspace entitlement, establish a new administrator
passkey, and issue a new set of eight recovery codes through a secure
one-time delivery path. Do not release business access before the completed
recovery transaction and verified new factor are in effect. Invalidate
old sessions/privileged proofs at the authorization boundary and record
a security event, notify the owner through an independently verified
channel, and preserve company data. Pending offline work is not guaranteed
recoverable. Recovery must not be a way to increase licensed capacity,
take over another workspace, or create a second owner. Email-only recovery,
support override, first-login-wins and ordinary Google-login-only recovery
are prohibited. If all recovery factors are lost, there is no automatic
bypass. Exact recovery transaction, factor delivery, notification and
operational failure handling must pass review before activation.

This approval authorizes implementation of the design, not creation of
production recovery credentials, live configuration, or commercial
onboarding.

## Stage 2G-A — implemented scope

Add fmr-privileged-proof.js and ten focused fixtures. Persist five-minute
random 256-bit challenges in separate candidate/production collections of
the existing fmr-auth database. Each challenge is hash-keyed and binds
the current verified workspace, subject, approved installation, hashed
session token, exact normalized action/target and observed workspace
version. The service authenticates the session, verifies current
owner/admin eligibility and version, and rejects unknown or extra intent
fields. Owner-only role and ceiling operations require owner eligibility.
The eventual mutation must still enforce its full role/target/grant policy
and same-version conditional write; a challenge is not authority.

Consume an exact matching challenge with a conditional Firestore delete
before calling the signature verifier, so concurrent requests cannot
verify it twice. Expiry, revoked access, version changes and changed
action parameters fail closed. Failed signature checks require a fresh
challenge. Recheck session and workspace version after verification.
No reusable privileged bearer token, no raw session/device secret or
challenge in storage, no business payloads, no retries after uncertain
consumption. The expiration field is a timestamp; actual TTL cleanup
and issuance/request rate limits must be configured before exposure.

The WebAuthn assertion verification provider is deliberately not
implemented in this batch: npm registry access from the implementation
environment failed with DNS EAI_AGAIN, preventing installation and lockfile
verification of a standard passkey library. No homegrown cryptographic
substitute or permissive production verifier is added. The service denies
challenge issuance/verification without a configured trusted verifier.
Fixtures use injected verification solely to test the challenge boundary.
A future vetted verifier must use the enrolled public key, exact challenge,
origin/RP ID, user verification and authenticator checks, and safely handle
credential lifecycle/counter behavior. Do not accept a browser boolean.
The proof must be consumed inside the exact privileged mutation call, not
obtained once and reused. No public routes or existing verifyPrivileged
callbacks are wired. Permission mutation currently lacks an explicit
approved actor-device argument; correct that boundary before wiring.
Bulk deletion is not included until the exact impact-confirmation
representation is established.

## Protected behavior and rollout gates

No live auth changes, new credentials, cloud configuration, user records,
data migration, UI, workbook handoff or deployment. No workbook/router
integration impact. Remaining work: vetted WebAuthn dependency and real
registration/assertion verification, factor storage and atomic lifecycle,
private first-device enrollment, recovery-code generation/consumption,
durable throttling/notification, secure credential delivery and endpoint
composition. Actual device/passkey compatibility and recovery must be
verified on isolated fixtures before production activation. Rate limits
must also cover challenge issuance/verification, not only recovery.
Existing session and workspace reads remain distinct; final mutation
preconditions and in-flight operation fencing are required.

## Verification and rollback

Ten focused tests cover hash-only persistence, one-time consumption,
exact binding, missing verifier, role/session changes, expiry before/during
verification, concurrency, failed verifier, normalized grants and rejected
selectors, ambiguous consumption and isolated conditional Firestore
storage. Previous full CI 827/827; expected 837 tests. Simulated providers,
not real passkey verification. No independent local run or live smoke
claimed. Exact-head CI and syntax required before merge. Revert this PR
before runtime exposure; no live state rollback necessary.
Explicit Level 3 pre-merge approval pending.
