# Stage 2G-J — controlled administrator passkey enrollment

Date: 2026-11-30. Level 3.
Baseline: 638b87bc51501f01e80b2befcc38aaf3cdc4c017.
Previous: [Administrator factor retirement](2026-11-30_ADMIN_FACTOR_RETIREMENT.md).

Owner alone on an approved device consumes independent verification for the
exact named active administrator, approved target device and workspace version.
The private enrollment ceremony issues a five-minute registration and separate
possession challenge bound to environment, workspace, subject, both devices,
workspace version and prior factor version. Persist only hashed binding and
expiry using the existing conditional challenge store. Target completes on
its approved device with fresh verified Google identity, verified registration
and signed possession. Consume challenge once before cryptographic checks.
No ordinary-login-only installation; no active factor overwrite. A revoked
credential's ID or public key cannot be immediately reused. Historical
credential reuse beyond the retained last factor is not separately indexed.
No automatic owner recovery or changes to regular member enrollment.

Atomic workspace/factor/audit commit uses exact workspace and factor
preconditions (create-only if absent), checks license before and after proof
and before commit. Optional adminFactorGeneration UUID advances workspace
version to invalidate prior challenges. No authorizing meaning; old
unconnected readers reject the field, so revert before activation only.
No secrets or public keys in audit. Demotion, device revocation and factor
races fail closed; ambiguous commit requires inspection. Owner approval is
a short-lived delegated enrollment authorization, not a continuing owner
session; ordinary owner logout alone does not cancel it. Owner device
revocation, role/workspace changes or expiration invalidate it. This is a
chosen bounded ceremony; future secure target delivery must not use URLs,
logs or public notification payloads. No standalone challenge issuance
or verification endpoint. Rate-limit and session/identity composition,
notification delivery and secure browser ceremony remain activation gates.

Five new integrated fixtures exercise the actual store/ceremony boundary with
simulated cryptographic and identity providers, conditional writes, owner
proof, identity/device/expiry/replay, role change, revoked key and concurrency.
Existing library-backed tests cover signed WebAuthn verification separately.
Prior CI 884/884; expected 889. Exact-head CI and syntax required; no local
independent run or live Firestore/browser verification claimed.
No workbook/router integration impact. No deployment or live credentials.
Revert PR before activation; no live data rollback required.
Explicit Level 3 pre-merge approval pending.
