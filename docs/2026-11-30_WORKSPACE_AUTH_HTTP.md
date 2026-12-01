# Stage 2G-L — workspace identity and session HTTP integration

Date: 2026-11-30. Level 3.
Baseline: dab2a913ec9f4bd88ed3aa1585afbac1fadb6431.
Previous: [Security notification delivery](2026-11-30_SECURITY_NOTIFICATION_DELIVERY.md).

Compose the existing identity, device-bound session and durable rate
limiter services at the private HTTP handler boundary. Exact routes:
POST /workspace-auth/start, GET /workspace-auth/callback,
POST /workspace-auth/session, GET /workspace-auth/status and
POST /workspace-auth/sign-out. No legacy auth path edits or fallback.
No Drive grant access or workbook/router integration impact.
Do not mount on the live server yet.

Pinned environment origin/host, exact raw path and method, same-origin
POSTs, fetch-site checks outside OAuth callback, bounded empty JSON bodies,
no query except callback, fixed error responses and no-store/no-referrer
headers. Callback uses existing one-use browser/PKCE/nonce login transaction
and verified membership. New trusted actor admission hook runs before
identity proof creation; failure consumes the OAuth transaction but creates
no proof. Callback success uses a fixed fragment redirect and HttpOnly
proof cookie; failures return sanitized JSON without clearing a potentially
newer login cookie. Browser failure handling still needs integration.

Source admission uses required trusted ingress sourceKey callback; no
client IP or header fallback. Actor admission follows verified identity or
session and precedes session issuance/status/sign-out. Session renewal is
part of authentication and occurs before actor admission. Ordinary
business operations are not routed through this handler. Device ID/secret
are exact dedicated request headers, separate from HttpOnly session/proof
cookies; browser storage and secure delivery remain unimplemented.
Session issue consumes proof and sends no raw token in JSON; revoke previous
session if supplied and bound to the same approved device. Sign-out requires
current device-bound session, exact origin and session CSRF. Invalid status
does not clear cookies or revoke another device. No new credentials or
environment configuration.

Before activation: establish actual trusted proxy/source derivation, rate
TTL and thresholds; mount environment-gated handler and provider composition,
register exact OAuth callback, implement secure browser/device enrollment
and identity-proof delivery, remaining privileged/recovery/enrollment
routes and session/proof revocation fences. No live sign-in change.
Seven focused tests (six HTTP boundary fixtures and one real identity
service admission hook test). Prior CI 895/895; expected 902.
Exact-head CI and syntax required; mocked HTTP dependencies and identity
provider, no independent local run or browser/cloud acceptance claimed.
Revert PR before activation; no live data rollback required.
Explicit Level 3 pre-merge approval pending.
