# Stage 2G-H — device-bound sharing permission settings

Date: 2026-11-30. Level 3.
Baseline: 9e506222de910dc8298287df4f6d2cbb89385d51.
Previous: [Authentication request throttling](2026-11-30_AUTH_RATE_LIMITS.md).
Related: [Workspace permissions](2026-11-30_WORKSPACE_PERMISSIONS_STORE.md).

## Scope and security boundary

Close the known identity-only sharing settings gap before binding the
privileged proof service to HTTP. Both settings reads and writes now require
the exact approved actor device secret, active membership and current licensed
capacity on the same workspace snapshot used for role/grant decisions.
Owner delivery restriction is enforced through the existing device matcher.
Missing, foreign, pending, revoked, restricted or forged device credentials
are denied. Legacy workspace state without approved devices or entitlements
cannot use the settings helpers. Identity-only membership/policy resolution
remains an internal read, not authority to expose business records.

The independent verifier receives the actorDeviceId in the existing exact
intent/version contract, matching device and membership mutation callbacks.
No raw device credential in the proof context or audit. Callers must still
compose the verifier with the exact authenticated session, credential and
one-use passkey proof; no reusable elevated permission or public endpoint.
The owner and admin sharing/delegation restrictions are unchanged.
Capacity is checked before and after proof and immediately before conditional
commit, with backward clock rejection. All permission changes and the
device ID audit commit together using the original workspace updateTime;
concurrent revocation or permission edits invalidate that write. No-op
behavior remains nonmutating and does not confer authority.

This batch conservatively requires active capacity for all sharing settings
operations, including grant reductions. Membership/device revocation paths
are unchanged and remain available as previously governed. Whether to permit
a narrowly separate emergency grant-removal operation under inactive license
is a future policy decision, not a hidden bypass in this implementation.

## Verification and rollback

Update the existing permission fixture to include licensed approved devices.
Four additional tests cover exact credential and status, owner delivery
restriction, missing/inactive/exceeded capacity, and expiry during proof.
Existing tests protect role ceilings, stale writes, no-op, audit, malformed
inputs and ambiguous commits. Previous CI 876/876; expected 880.
Exact-head CI and syntax required. Fixtures only; no independent local run
or live service verification claimed. Revert this PR before activation; no
live data rollback required. No workbook/router integration impact.
Explicit Level 3 pre-merge approval pending.

No HTTP, live credentials, membership/factor lifecycle, notifications,
deployment or existing browser behavior change. Remaining: administrator
factor lifecycle, notification delivery, trusted ingress and HTTP/session
composition, secure browser delivery and isolated acceptance.
