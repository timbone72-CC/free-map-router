# Stage 2G-E — verified workspace Google identity

Date: 2026-11-30. Level 3.
Baseline: 0800c67aa28cac1201f18596f129896a9d9d8ba1.
Parent: [Approved administrator verification and recovery design](2026-11-30_ADMIN_VERIFICATION_AND_OWNER_RECOVERY.md).
Previous: [Owner recovery](2026-11-30_OWNER_RECOVERY.md).

## Scope

Implement the actual Google identity-only exchange and server-side identity
proof adapter for workspace session creation, enrollment and recovery.
Add fmr-workspace-identity.js and seven focused tests. Extend the existing
login transaction cookie/collection selection without changing legacy
defaults. No HTTP route, live OAuth configuration, owner grant change,
new permissions, credential issuance, deployment, or data migration.
No workbook/router integration impact.

## Identity flow

Use the existing pinned Google client ID and environment-specific origins,
with a distinct /workspace-auth/callback redirect. Request only openid
and email, online access, no incremental grant, no Drive scope, no
offline refresh grant. Reuse browser-bound state, nonce, PKCE S256 and
conditional transaction consumption from the existing login service,
with a separate __Host-fmr-workspace-login cookie and candidate/production
collections. The exchange validates the actual ID token using the existing
Google OAuth2Client verification library and exact client audience,
nonce, verified email, subject and optional access-token hash. Reject
unexpected scopes; actual Google scope response and redirect
configuration must be checked before activation. Do not store or return
Google access, ID or refresh tokens. The exchange is fresh but does not
force Google to prompt for credentials if a Google session already exists.
Passkey and recovery-code proofs remain independent requirements.

The server selects one configured workspace for the initial rollout.
Resolve active membership by verified immutable Google subject using the
existing workspace access resolver; no account discovery by email,
self-enrollment, caller-selected workspace or owner grant inheritance.
An unregistered subject cannot obtain a workspace proof. A future
invitation acceptance flow must independently verify the invited subject
before creating a membership; that flow is not implemented here.

## Identity proof and composition

After verified exchange and membership resolution, issue a random
256-bit opaque proof via a separate host-only Secure HttpOnly SameSite=Lax
cookie with five-minute server expiry. Persist only its hash, scoped
identity, issuance and expiration timestamps in a separate identity-proof
collection. No Google tokens or provider secrets in proof storage.
Reject duplicate cookies and invalid, expired or cross-workspace proofs.
Check active membership again on each verification; no cached role or
grant. A proof is not a workspace session or device approval.

The service's verifyIdentity callback resolves the proof for bootstrap
and recovery ceremonies, which already require separate exact device
credentials and one-use challenge consumption. Its verifyLogin callback
conditionally consumes the proof for existing device-bound session issue.
These are compatible server-only callbacks; no live runtime composition
or endpoints are enabled. Read-only identity verification is not atomic
with concurrent consumption/revocation; final version checks, exact
device/challenge binding, and protected action authorization remain
mandatory. A valid identity proof by itself must never approve a device
or release business data. Future HTTP composition must obtain the proof
only from the protected cookie, use same-origin request/CSRF validation,
clear it on completion, and implement persistent request rate limits and
TTL cleanup. No routine Google reauthentication is required by the
existing workspace session renewal service.

## Verification and rollback

Seven focused tests cover the real exchange request construction, PKCE
and browser binding, nonce and scope rejection, verified subject
membership, proof expiry and concurrency, session integration and
environment-separated Firestore adapter. Google token verification,
Firestore and HTTP responses are fixtures; the real provider signature
verification and actual callback have not been exercised against Google.
Previous full CI 858/858; expected 865 tests. No independent local test
run claimed. Exact-head CI and syntax checks required before merge.
Revert this PR before runtime activation; no live state rollback needed.
Explicit Level 3 pre-merge approval pending.

Remaining: secure recovery-set acknowledgment and reconciliation,
notification delivery, rate limits, administrator lifecycle and
permission-device binding, actual identity-proof/HTTP/session
composition, offline authorization, and isolated browser acceptance.
The additional Google redirect URI(s) must be approved and registered
before activation. The existing owner Drive flow is untouched.
