# Stage 2G-F — recovery-code delivery acknowledgment

Date: 2026-11-30. Level 3.
Baseline: 9292017be27110c6a9474113a25cb7dae7a3c144.
Previous: [Verified workspace Google identity](2026-11-30_WORKSPACE_GOOGLE_IDENTITY.md).
Related: [Owner recovery](2026-11-30_OWNER_RECOVERY.md).

## Scope and safety boundary

Add an atomic owner-delivery restriction to both initial enrollment and
recovery. The newly installed device reserves its licensed approved slot,
but the current workspace snapshot blocks owner device authentication,
session issuance/renewal, licensed business operations, administrative
device/member actions and permission settings until delivery acknowledgment.
The restriction is bound to the installed owner device and a randomly
generated delivery generation. Other members' access is unchanged.
Identity-only membership resolution remains available for completing
delivery. Existing pre-enrollment workspace records without this optional
field retain their prior behavior; no live workspace is migrated here.

Recovery codes continue to be generated in memory and returned only after
a confirmed conditional commit. They are not persisted in plaintext.
The future HTTP response must be same-origin, authenticated, non-cacheable,
excluded from logs and delivered directly to the restricted device. Do not
send codes through email, URLs, shared files, or notifications. The UI must
display the codes once, instruct the owner to save them offline and require
explicit confirmation. This batch implements the server gate and ceremony,
not the browser delivery interface or HTTP endpoint.

## Acknowledgment and interrupted delivery

Require the exact restricted device credential, fresh verified owner Google
identity and a fresh installed-passkey assertion. Bind a five-minute
one-use challenge to environment, workspace, owner, device, workspace
version, delivery generation, action and installed public credential.
The acknowledgment additionally requires a code from the current set;
this proves receipt of a code, not physical storage of every code.
Do not consume the acknowledged code. A successful transaction removes the
delivery restriction, advances the passkey counter, verifies the unchanged
recovery record version and records a security audit event.

If the initial or recovery response was lost, the same restricted device
with its installed passkey and verified owner identity can explicitly
request replacement of the still-unacknowledged set. Atomically rotate
all eight hashes and delivery generation, advance the passkey counter
and audit the replacement. Return new codes only after a confirmed commit.
Never replay an old response or restore old passkeys, devices or codes.
No automatic retry or generic administrator override. Once acknowledged,
this restricted replacement path is closed. If the owner loses the new
device and passkey without receiving the new codes, no bypass is provided.

Concurrent requests are fenced by workspace, factor and recovery document
preconditions. A transport error after a commit is not proof of failure;
inspect current state, and initiate a fresh authorized ceremony only if
the restriction still exists. Rate limits, actual HTTP/cookie binding and
secure UI delivery remain required before public exposure.

## Verification and rollback

Four new focused tests exercise the real signed passkey assertion,
restricted business access, exact owner/device/action/code binding,
interrupted-delivery replacement and concurrent rotation. Existing
bootstrap/recovery tests now expect denied business authentication
until acknowledgment. The recovery fixture represents a previously
acknowledged enrollment; database and identity providers remain fixtures.
Previous full CI: 865/865. Expected new total: 869. No independent local
test run claimed. Exact-head CI and syntax verification required.
No workbook/router integration impact. No production credentials or
notifications issued, no deployment or configuration change. Revert this
PR before activation; no live state rollback needed.
Explicit Level 3 pre-merge approval pending.

Remaining: actual notification delivery, request rate limits,
administrator factor lifecycle, device-bound permission mutations,
HTTP/session/identity/enrollment/recovery composition, secure browser
delivery and isolated acceptance. No live activation in this batch.
