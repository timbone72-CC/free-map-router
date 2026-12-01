# Stage 2G-T — candidate server and account startup composition

Date: 2026-11-30. Level 3.
Baseline: c5bfa3db3be7986d153dcc1eaae0c6010c4b8221.

Compose actual existing Firestore stores, identity-only Google provider,
device sessions, passkeys, proof challenges, rate admission, invitation
mailbox, management and enrollment HTTP services. Explicit trusted
FMR_WORKSPACE_AUTH_MODE=candidate plus FMR_AUTH_MODE=candidate and
FMR_WORKSPACE_AUTH_READY=confirmed, pinned workspace and exact credential
version, operator-provided 64-hex candidate source bucket. No production
mode accepted. Optional pinned bootstrap approval JSON contains hash only,
must match candidate workspace; no provisioning or external calls on
startup. Existing legacy modes unchanged when workspace mode disabled.
No fallback to legacy endpoints on candidate workspace mode.

Permanent account entry HTML and exact allowlisted assets with no-store
and CSP. Explicit startup mounts connection controls and server-authorized
management; existing valid session opens without Google prompt. Fixed
callback marker cleared; approved devices can resume session issuance
without an extra button after verified OAuth. Signout disposes management;
pagehide clears sensitive UI and BFCache return reloads. Old controlling
service worker blocks new startup rather than silently clearing a writing
tab. Candidate account entry does not load business scripts or permit
business endpoints until their actual workspace authorization is wired.
No offline worker registration here. Full router startup and business
integration remain necessary before replacing the live app.

Admission deliberately uses one operator-pinned candidate-wide source
bucket rather than trusting request headers. Shared bucket may be
exhausted by another caller; not suitable for public production. Trusted
ingress/per-source admission, writer isolation, TTL, OAuth callback
registration, actual workspace provisioning, pinned owner approval and
security notification provider remain activation requirements. No
production deployment or configuration change, no business or workbook
writes. Harden HTTP errors to private boundary error class; arbitrary
dependency status/code no longer leaks.

Six focused fixtures: config, exact assets, exclusive server dispatch,
startup role/lifecycle and sanitized errors. Prior CI 940/940; expected
946. Actual provider, browser and Cloud Run acceptance pending. No
independent local test claimed. Exact-head CI and syntax required.
Revert before activation; no live state rollback required. Level 3
explicit pre-merge approval pending.
