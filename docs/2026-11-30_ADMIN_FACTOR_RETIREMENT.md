# Stage 2G-I — administrator factor retirement

Date: 2026-11-30. Level 3.
Baseline: 225ddca17746c92fbbd2b6d6a89697f0a0165f7c.
Previous: [Device-bound sharing permission settings](2026-11-30_DEVICE_BOUND_PERMISSIONS.md).
Related: [Membership lifecycle](2026-11-30_WORKSPACE_MEMBERSHIP_LIFECYCLE.md).

## Scope

Extend the existing membership mutation owner to retire the target's
administrator factor on every actual role transition or departure.
The same atomic commit includes workspace, audit and factor retirement.
The factor document uses its existing environment/subject/workspace path
and exact updateTime. If absent, the commit verifies nonexistence to fence
concurrent enrollment. If present, its status becomes revoked, retaining
public credential metadata and counter. No raw credentials in audit;
factorRetired records whether an active factor was retired.

Promotion is not enrollment, and a previous factor must never be reactivated
implicitly. No-op role assignments preserve the current factor; new regular
member activation is unchanged. Owner is not a valid target of these
membership operations. Existing approved-device, role, privileged proof and
entitlement rules remain in force; revocation remains possible when the
license is inactive. Recheck time and applicable capacity after the new
factor read and before commit. Version conflict stops without retry.
Ambiguous commit requires inspection; no success is inferred.

The separate owner-authorized administrator enrollment ceremony remains
required, including verified target identity, approved device, fresh signed
registration and possession, and conditional workspace/factor persistence.
No factor installation, public endpoint, notification or production activation
in this batch. No changes to owner recovery, code acknowledgment, routing,
workbook, existing browser or live storage. No workbook/router integration impact.

## Verification and rollback

Four new focused tests cover demotion/reappointment, departure under inactive
license, both existing-factor and absent-factor conflicts, no-op and unrelated
factor isolation. Updated membership fixture simulates Firestore atomic
preconditions and verify-only response. Previous CI 880/880; expected 884.
Exact-head CI and syntax required. No independent local or live Firestore test
claimed. Verify real Firestore absent-document precondition before activation.
Revert source PR before activation; no live data rollback required.
Explicit Level 3 pre-merge approval pending.
