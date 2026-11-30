# Stage 2G-G — durable authentication request throttling

Date: 2026-11-30. Level 3.
Baseline: f806860db6901380041fdaf9b2cf175fdf565030.
Previous: [Recovery-code delivery acknowledgment](2026-11-30_OWNER_CODE_DELIVERY.md).

## Scope
Add a private admission service and Firestore conditional store for source and
verified actor limits, separately scoped by environment and operation lane.
No changes to existing login, session, recovery, browser, notification,
permission, route, workbook or deployment behavior. No public endpoint.
The existing five-attempt fifteen-minute owner recovery cooldown is unchanged;
the new request limit is an independent abuse guard, not a recovery credential.

Initial bounded policy (requests per window, source / actor):
- Login: 30 / 10 per five minutes.
- Session: 120 / 60 per five minutes.
- Privileged: 40 / 12 per five minutes.
- Enrollment: 30 / 10 per five minutes.
- Recovery: 30 / 12 per fifteen minutes.
- Delivery: 30 / 10 per five minutes.

These are proposed initial source defaults, not measured production limits.
A window starts at first admission and resets at expiry. This is not a sliding
window or global volumetric DDoS defense. Fixed-window boundary bursts and
shared network source contention are acknowledged. Review real operator usage
and trusted ingress protections before enabling, without weakening the separate
recovery failure cooldown.

## Security boundary
The future HTTP composition must charge a trusted stable source digest before
expensive work or identity checks, and charge the verified actor after identity
verification but before protected work. Never trust browser-supplied IP headers,
actor subjects, workspace selectors or bucket keys. The source digest must be
keyed by a trusted ingress adapter; canonical source derivation and trusted
proxy configuration remain explicit activation gates. Unauthenticated callers
must not be able to consume another user's actor allowance. The actor bucket
does not replace source admission. Every relevant issuance and verification
route must use the corresponding lane. Do not charge internal read-only
session validation on each ordinary business operation.

Persist only a domain-separated hashed bucket ID, start, expiration and count.
Use distinct candidate/production collections in fmr-auth, versioned CAS
create/update, and no blind provider retry. At most five confirmed contention
retries; unavailable or ambiguous results deny admission. Source reservations
are not refunded if the later actor admission fails. No raw account, IP,
session token, recovery code or business payload is stored. Firestore TTL on
expiresAt and bounded source-key cardinality at ingress are activation
requirements, not configured here. No live Firestore reads or writes.

## Verification and rollback
Seven new focused tests exercise reconstruction, expiry, source/actor isolation,
environment/operation separation, concurrency, malformed inputs, storage
uncertainty, clock rollback and conditional Firestore requests. Previous exact
CI 869/869; expected 876. Fixtures only; exact-head CI and syntax are required.
No independent local test run claimed. Revert this source PR before activation;
there is no live state to roll back. No workbook/router integration impact.
Explicit Level 3 pre-merge approval pending.

Remaining: administrator factor lifecycle, device-bound permission mutations,
notification delivery, trusted HTTP ingress and endpoint composition, secure
browser code delivery, TTL configuration and isolated acceptance. No live
activation in this batch.
