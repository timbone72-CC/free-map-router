# Workspace device-bound sessions — stage 2F

Date: 2026-11-30. Level 3.
Baseline: 9b50a67a81f79c24d3a942f95ca3e1e07548b099.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Workspace membership lifecycle](2026-11-30_WORKSPACE_MEMBERSHIP_LIFECYCLE.md).

## Scope

Add fmr-workspace-session.js, reuse the existing Firestore session adapter
with an explicitly separate workspace schema and namespace, and add ten
focused tests. The legacy service, cookie, schema and collections are
unchanged in behavior. No new HTTP endpoints, cookie delivery, Google
authorization changes, session migration, UI, device enrollment, offline
lease, business data writes or deployment in this batch.

## Identity, persistence and renewal

The server-only workspace session service requires an injected trusted
verifyLogin adapter. At issuance that adapter must independently verify
and consume the Google identity proof and resolve the correct authorized
workspace. It must not echo browser claims or use the owner's global
Drive grant as an employee identity provider. No live adapter is included.
Only an exact environment/workspaceId/subject receipt and a separate
current approved installation credential can issue a session. No pending
device, mismatched user or Google-login-only issuance.

Session token is random 256-bit, hash-keyed in Firestore. The workspace
record contains exactly environment, workspaceId, subject, deviceId,
createdAt, lastActivityAt and expiresAt. No raw device credential, session
token, role, grant generation, email, Google token or business payload.
Collections fmr_workspace_candidate_sessions and fmr_workspace_sessions
are separate from the existing owner-grant session collections, in the
existing fmr-auth database. The adapter checks exact workspace session
document name, timestamp and field count, and preserves the existing
conditional update semantics. expiresAt is encoded as a Firestore
timestamp; actual TTL configuration/cleanup remains a release gate.

Cookie __Host-fmr-workspace-session is distinct from the legacy cookie,
host-only Secure HttpOnly SameSite=Lax Path=/; duplicate or malformed
cookie values deny. Existing 30-day idle and 90-day absolute lifetime
are retained for this new service, not extended. Each successful online
authentication renews idle activity within the absolute cap without
requiring fresh Google login. Every request also requires the exact
separate installation credential; a session cookie alone, another
approved device, revoked membership/device or wrong workspace fails.
Device and membership are checked before and after conditional renewal;
role and entitlement are not cached in the session. No authority to use
protected data is conveyed by the session receipt alone. CSRF token
derivation is namespaced separately. Future HTTP handlers must enforce
same-origin and CSRF checks and secure delivery/storage of both cookies;
no device credential in URL, logs, localStorage or backups.

Sign-out removes only the matching authorized session and returns a
clearing cookie; no local business data is deleted. Conditional renewal
cannot recreate a removed session. Revocation denies subsequent session
authentication by the live device/member check, even if the session
record remains until expiry/cleanup. A session store or device lookup
outage returns a sanitized unavailable error, not a normal sign-in
denial. No promise that a stolen session plus stolen device credential
is impossible to replay. Independent administrator verification remains
required for privileged actions.

## Remaining release gates

Session and workspace reads are not one atomic transaction. Rechecking
device eligibility around renewal narrows races, but cannot undo
already-authorized/dispatched work or guarantee an operation remains
authorized after its check. Compose current workspace/device/session,
role, feature, scoped record and operation-specific authorization before
protected dispatch, with appropriate mutation preconditions and
revocation fencing. Existing owner grant/access refresh must still be
verified separately for authorized storage calls.

The future HTTP integration must distinguish expired or revoked access
from temporary outage, preserve unsynced local work and routes without
silent uploads, use protected installation credential transport and
never fall back to legacy session authority on a protected endpoint.
Do not enable before controlled owner bootstrap/recovery, independent
step-up, verified enrollment/identity provider, actual entitlement
configuration, offline leases, rate limits, retention and all endpoint
checks are ready. No actual browser renewal or offline behavior is
proven by this server-only module. No new commercial access.
No workbook/router integration impact.

## Verification and rollback

Ten focused fixtures cover verified issuance, cookie isolation, hash-only
persistence, pending/revoked/mismatched identities, copied session denial,
workspace binding, membership departure, bounded renewal, concurrent
revocation/sign-out, store outages and isolated Firestore persistence.
Previous full CI 817/817; expected 827 tests. Tests use simulated device
and database providers, not actual Google authentication or cloud service.
Exact-head CI and syntax required; no independent local run or live smoke
claimed for the unconnected service. Revert this PR before activation;
no data rollback necessary. Explicit Level 3 pre-merge approval pending.
