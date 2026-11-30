# Workspace licensing and entitlement enforcement — stage 2D

Date: 2026-11-30. Level 3.
Baseline: 3dd5286acbdd2747581de1c11001d282683c983a.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Previous: [Device lifecycle](2026-11-30_WORKSPACE_DEVICE_LIFECYCLE.md).

## Scope

Add fmr-workspace-entitlements.js and integrate the checks into the existing
server-only workspace store. Update the device lifecycle fixtures for the
explicit entitlement contract; add nine focused entitlement tests.
No payment, billing, pricing, subscription purchase, new cloud service,
new dependencies, UI, HTTP or live endpoint wiring. No actual subscription
allowance or feature assignment is approved by this batch.

## Metadata and configuration

Optional entitlements object: schemaVersion 1, status active/suspended,
userAllowance (0–100), deviceAllowance (0–256), expiresAt (positive epoch
milliseconds), and distinct features from a fixed allowlist. Active
configuration requires positive user and device allowances and a future
expiration at configuration time. The maximum counts are technical storage
bounds, not recommended subscription plans. No implicit trial, free tier,
automatic renewal, grace period or unlimited access. Legacy deviceAllowance
remains readable for compatibility but cannot authorize licensed operations.
No license means no protected business operation or new device registration.
Existing workspace and business data remain intact.

A restricted internal updateEntitlements operation requires a separately
trusted platform-operator verifier. It binds independent approval to exact
environment, workspace ID, version and sorted configuration; returns only
verified operator identity. Owner/admin membership or client-supplied
confirmation is not platform authority. No verifier is configured by default.
No platform operation grants business access or returns business data.
Reject active downgrade below current usage rather than silently removing
people or devices. Suspension can retain records even with zero allowances.
An update uses the same workspace version precondition as device and policy
mutations, commits a license audit event atomically, and does not retry
conflicts or ambiguous outcomes. No-op changes avoid writes. Audit includes
verified operator, workspace, before/after license metadata and timestamp,
not credentials or business contents. Retention and private operator
execution are release gates.

## Enforcement boundary

The existing workspace document owns active-member and approved-device counts.
Owner counts as a user; every active named membership consumes one user slot,
and approved installations count even if their membership was separately
revoked until the lifecycle transition releases the slot. Pending devices do
not consume an approved slot. Device approval/replacement validates active
unexpired entitlement and resulting counts, including after independent
proof. Pending registration requires active entitlement and existing usage
within limits, but may occur at the device limit for replacement. Revocation
remains available under the existing independent proof and role checks when
a license expires or is suspended. Existing device authentication alone
is identity eligibility, not license or business authorization.

The new authorizeLicensedAction method reads one versioned snapshot and
checks device credential, active membership, role/category permission,
active unexpired license, current usage and server-mapped feature.
Feature mapping: routing (route.build), googleOptimize (route.optimize,
also requires routing), permanentSync (shared/private read/write and
shared deletion), workbook (read/send), sharedExport (also requires
permanentSync). Unknown actions deny. The client does not choose a feature
key. These are initial feature boundaries, not approved pricing tiers.
The result is internal versioned evidence, not a bearer token. Fresh
independent verification and impact confirmation still apply to privileged
or destructive actions. Raw file access, backup and route-transfer policies
are not authorized by this gate; those must be explicitly composed later.
Actual endpoint integration and dispatch/write fencing are required before
claiming live enforcement. Existing local/offline routing remains unchanged.

readUserCapacity is a role/device-restricted informational read only.
Prospective user capacity helper can reject an extra membership; there is
not yet an invitation/activation mutation. Future activation must enforce
that prospective count inside the same versioned atomic update. Do not
treat a read as a seat reservation. Membership revocation must revoke all
devices atomically in its own lifecycle implementation.

## Remaining gates and rollback

No live data, auth, workbook handoff or deployment change. No workbook/router
integration impact. Before activating: approve exact initial owner license,
expiry/renewal behavior, private platform verification, first-device
bootstrap and recovery, secure device/session binding, rate limits and
retention, member lifecycle, and complete endpoint guards. No commercial
onboarding. Offline authorization duration and tamper limitations remain
separate. Older metadata readers cannot parse newly added optional
entitlements; ensure compatible rollback before provisioning. Revert this
PR before runtime activation; no data rollback required.

Prior CI 799/799; nine additional tests expected (808). Fixtures exercise
schema, device/role/feature intersection, missing/expired/suspended license,
user/device counts, base features, independent platform approval, downgrade
and suspension, version conflicts/no-op/uncertain writes, malformed metadata.
Existing device fixtures now use explicit test entitlements; they test
concurrent last slot, replacement and proof/expiration protection. No actual
cloud service or independent local execution claimed. Exact-head CI and
syntax required; no live smoke for unconnected code. Explicit Level 3
pre-merge approval pending.
