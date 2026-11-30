# Stage 2G-B — library-backed administrator passkey verification

Date: 2026-11-30. Level 3.
Baseline: ec9dc09ddc7b5e39d72941c712863ac3f4b77b3f.
Parent: [Approved administrator verification and recovery design](2026-11-30_ADMIN_VERIFICATION_AND_OWNER_RECOVERY.md).

## Scope and dependency

The operator resolved the package registry/Node engine blocker on the
laptop and pushed 331534fd6c9860e1fd0ff12892ac0d7c7cab5c98 to this branch.
The package manifest and lock pin @simplewebauthn/server 14.1.0 with npm
registry integrity metadata; Node 22 is required and matches the existing
CI/Cloud Run runtime. The operator's install reported zero npm audit
vulnerabilities and successful library load; the transitive deprecated
node-domexception warning is not a failed install. This is not an
independent supply-chain security audit. CI now runs npm ci --ignore-scripts
--engine-strict before the regression suite, so verification exercises the
locked real library. No other dependency is intentionally upgraded.

Add fmr-workspace-passkeys.js, eight focused tests, and this impact
record. Use the actual SimpleWebAuthn registration and authentication
verification APIs (https://simplewebauthn.dev/docs/packages/server).
No custom production cryptography, permissive verifier, browser SDK,
HTTP route, live configuration, or automatic passkey enrollment.

## Ceremony and credential boundaries

Pinned RP ID and origin are derived from the existing environment-specific
ORIGINS constants, not request headers or caller-selected domain.
Candidate and production credentials are separate; candidate passkeys
are not migrated to production. Registration uses a deterministic
environment/workspace/subject-scoped user handle, explicit 256-bit
challenge, five-minute browser timeout, user verification required,
resident key preferred, none attestation, and ES256/RS256 algorithms.
The timeout is not a server-side expiration check by itself. The future
private bootstrap/recovery transaction must consume its own exact
identity/device/version-bound registration challenge before invoking the
registration verifier. Library verification checks challenge, origin,
RP ID, authenticator data, user presence, user verification and allowed
algorithm. None attestation does not establish hardware trust or prove
possession by itself; a fresh successful assertion from the new key
is required before committing bootstrap/recovery. Registration returns
only normalized verified public credential material for that future
transaction; it does not install a factor or grant administrative access.

Authentication options are restricted to the currently enrolled factor
for the verified subject. A real assertion is checked using its stored
public key, expected challenge, pinned origin/RP ID, user verification
and credential ID. Reject mismatched optional user handle, cross-origin
ceremony, malformed/oversize response, missing/revoked/foreign factor,
invalid signature, counter rollback, changed device type and failed
conditional counter write. Backed-up/synced passkeys are permitted;
they are not guaranteed hardware-bound or independent of the provider's
account recovery process. Google login alone is still insufficient for
the passkey assertion. Zero-counter authenticators are allowed under
the library semantics, with the independent persistent one-use action
challenge enforcing replay protection. Counter updates are conditional
even when the counter is zero. No raw private keys, credentials, browser
responses or passkey assertions in audit logs or backups.

## Storage and integration boundary

The read/counter-update adapter uses the existing fmr-auth database and
identity-hashed separate candidate/production administrator factor
documents. Initial scope is one active passkey per named administrator.
The factor schema contains environment/workspace/subject, public
credential ID/key, signature counter, device type/backup state and
active/revoked status. The store requires exact identity, document name
and version, validates payload, and uses updateTime precondition for
counter persistence. It is a trusted internal adapter, not a caller-facing
write API. No independent create/replace/delete registration method.
The future bootstrap/recovery/member lifecycle must install, replace
or revoke factor documents atomically with workspace metadata and its
version, including factor-version preconditions. Counter advancement
does not change the workspace version; otherwise the existing action
challenge could never complete. The assertion verifier is compatible
with createPrivilegedProofService's callback and the tests exercise that
composition. The live mutation callbacks are still not wired.
No approval is valid after the governed workspace version changes.
Do not expose a standalone verification result as a reusable elevated
session or allow passkey registration through ordinary Google login.

## Remaining release gates

Controlled first-device authorization and actual factor installation,
independent registration authorization and proof of possession, recovery
code issuance/rotation/consumption, durable throttling, notifications,
administrator factor enrollment after role appointment and removal on
departure, verified target identity, secure transport and HTTP/CSRF
integration, complete authorization fences and actual browser/passkey
compatibility checks. Fix the existing permission-store approved-device
argument before binding its proof callback. Bulk deletion requires the
explicit impact representation. No public registration, bypass, live
recovery credential or actual owner factor has been created. Offline
authorization is separate.

No workbook/router integration impact. No production or saved data
change. Revert this PR before activation to restore baseline; no data
rollback required. Existing owner login remains unchanged. Eight focused
tests use synthetic ES256 keypairs, WebAuthn registration data and real
signed assertions verified by the library; database/session fixtures
remain simulated. Previous CI 837/837; expected 845 tests. Independent
local cryptographic test execution has not been performed here; exact
head CI with the locked dependency must pass before merge. Real
authenticator and browser compatibility is not established by synthetic
fixtures. Explicit Level 3 pre-merge approval pending.
