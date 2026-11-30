# Stage 2G-C — controlled initial owner device enrollment

Date: 2026-11-30. Level 3.
Baseline: 2a433cf0655f0818a7d567e419a99f6894dc1f1b.
Parent: [Approved administrator verification and recovery design](2026-11-30_ADMIN_VERIFICATION_AND_OWNER_RECOVERY.md).
Previous: [Administrator passkeys](2026-11-30_WORKSPACE_PASSKEYS.md).

## Scope and authorization

Implement first-device authorization for an already provisioned, licensed
owner workspace. No public endpoint, actual private approval, production
owner enrollment, recovery credential issuance or deployment. No changes
to existing authentication flow, business records, Drive, workbook handoff
or OAuth permissions. No workbook/router integration impact.

The new workspace-store operation is disabled unless device registration
and an independently configured owner-bootstrap proof verifier are both
enabled. Ordinary verified Google identity is not enough. The trusted
private operator must pin exactly the verified owner identity, environment,
workspace, pending installation ID, current workspace version, a hash of
a random 256-bit out-of-band approval secret and its expiration. Null
approval disables the proof service. No automatic first-login approval.
The Google identity-proof adapter must validate a current server-issued
verified identity proof; the actual provider and delivery channel remain
release gates. It must not accept an identity supplied by a browser.
Only the verified owner may request enrollment; the mutation also checks
the exact pending installation secret, first-use state and active license.

## Ceremony and one-use semantics

The proof service generates two independent random 256-bit challenges:
one for passkey registration and one for a fresh signed assertion proving
possession of the newly registered private key. Use the existing persistent
challenge-store contract, hash-keyed with a domain-separated binding
covering both challenges and the exact private approval. The server
enforces the earlier of five minutes or private approval expiry.
Consume the challenge conditionally before performing cryptographic
verification; failed verification requires a new ceremony. A successful
first-device transaction cannot be repeated, even with a newly created
challenge and the old private approval. The pinned workspace version,
absence of previous approved/revoked devices, and create-only factor and
recovery documents enforce that property. The initial owner must be the
only membership. Existing trusted-device history belongs to recovery,
not bootstrap. Other pending devices are revoked on successful enrollment.

Use the existing SimpleWebAuthn registration and signature verification
implementation, including the pinned origin/RP ID and user verification.
Refactor the assertion verifier to share the same cryptographic checks for
an uninstalled public credential, returning the updated factor only to the
trusted enrollment service. No independent factor installation setter,
no reusable elevated token and no client-confirmation shortcut. The
browser will use the returned registration options and then the distinct
possession challenge with the new credential ID. The server verifies the
assertion against the registered public key, not a client-provided factor.

## Atomic mutation and recovery set

One conditional Firestore commit changes the workspace version and device
states, creates the scoped passkey document, creates the initial recovery
metadata document and records a security audit event. Recheck expiry and
licensed capacity before dispatch. All writes succeed or none do.
The stored factor includes the counter from the verified possession
assertion. Eight independently random 256-bit recovery codes are generated
in the gated mutation; only domain-separated hashes are stored. The
recovery document is scoped by the hash of environment/workspace/owner
subject, with schema version, identity, eight hashes, initial failed-attempt
counter, cooldown timestamp and creation timestamp. Recovery consumption,
rotation and throttling are not implemented in this batch.

Return the raw eight codes only after a confirmed commit, once; never
persist or log them. No receipt on uncertain outcome and no automatic
retry. An ambiguous commit can have installed credentials without delivering
the recovery codes; a private operational reconciliation and secure
delivery/acknowledgment plan is mandatory before activation. Do not
enable business access in the actual rollout until the owner has securely
received and confirmed their recovery set and the recovery path is ready.
A dispatched transaction cannot be recalled if authorization expires
while the database processes it. No claim of hardware attestation.

## Verification and rollout gates

Seven additional tests exercise the real cryptographic registration and
possession flow, private approval/identity/device/version substitution,
disabled and expired enrollment, prior device history, invalid assertion,
license expiration, concurrent enrollment, conditional failures and
ambiguous commit. The database, verified identity proof, challenge store
and browser/authenticator are fixtures; no actual live enrollment or
physical authenticator tested. Previous CI 845/845; expected 852 tests.
No separate local run claimed; exact-head CI and syntax verification
required before merge.

Next implement owner recovery and durable throttling, secure factor and
recovery-code delivery, notification, verified login adapter, invitation
and administrator factor lifecycle, rate limits and HTTP/CSRF integration.
Real enrollment/recovery acceptance and entitlement configuration remain
release gates. Roll back by reverting this PR before runtime activation;
no live state rollback necessary. Explicit Level 3 pre-merge approval
pending.
