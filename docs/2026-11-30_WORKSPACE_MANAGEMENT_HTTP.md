# Stage 2G-M — administrator management HTTP integration

Date: 2026-11-30. Level 3.
Baseline: fb59d75b79e62ce8862ab4c22c66a83848ec08fb.
Previous: [Workspace identity/session HTTP](2026-11-30_WORKSPACE_AUTH_HTTP.md).

Reuse the existing unmounted HTTP handler's host, method, origin, source
and verified actor admission, current device/session and no-store protections.
Optional management service remains disabled by default. GET members/devices;
POST permissions read, challenge, change under /workspace-auth/manage.
All POST requests require session CSRF; only management JSON may be up to
64 KiB for signed assertions. No changes to legacy auth or business routes.
No workbook/router integration impact.

Compose existing real privileged proof service, passkey provider and
Firestore workspace policy store. No standalone verification route or
elevated-session token. Exact supported mutations: device approve/revoke/
replace, member role assignment/revoke, sharing grants/delegation ceiling.
Challenge issuance binds current actor, device, session, intent and version;
actual target/role/entitlement checks run in the owning mutation. Mutation
constructs its own store with one request-local verifier closure; proof is
consumed in the existing mutation before its version-fenced commit.
Concurrent requests cannot swap proof context. Explicit trusted configuration
still controls device/membership mutation. Reads return existing scoped
metadata. No browser authority selectors or generic dispatch.

Member activation, admin enrollment and recovery need separate secure
identity/credential delivery; bulk deletion stays excluded. No live
mounting, credentials, cloud configuration or deployment. Current session
renewal and proof scope checks are separate reads; in-flight business
dispatch fencing remains a release gate. No new policy or storage schema.
Six focused tests: two HTTP boundary and four real service/store composition
with simulated Firestore, session and passkey provider. Prior CI 902/902,
expected 908. Exact-head CI and syntax required. No independent local run,
live cloud or browser verification claimed. Revert before activation; no
live data rollback needed. Explicit Level 3 pre-merge approval pending.
