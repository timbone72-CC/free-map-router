# Workspace roles and permissions — stage 2A

Date: 2026-11-30. Level 3 preparatory server module.
Baseline: 0c65bf44c332cf10d74ac4791d99a15dea5d3b32.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).

## Scope and policy decisions

Add fmr-workspace-role-policy.js and nine focused tests. Reuse the existing
workspace membership resolver. The server-only policy evaluates a named
action against a consistent trusted snapshot of workspace, actor membership,
target membership, actor grants and owner-defined target delegation ceiling.
It does not change any membership, grant, device, subscription or business
record. No entry point imports it. The persistent policy snapshot adapter,
device authorization and transactional enforcement are subsequent work.

Owner: manages subscription (not platform license limits), appoints/removes
administrators, manages users/devices, sharing and sync. Only owner may
permanently delete individual or all shared records in the initial rollout;
bulk deletion additionally needs explicit impact confirmation at execution.
Admin: manages regular users, their devices and sharing within the owner's
delegation ceiling; cannot change owner/peer-admin membership, set license
limits or self-promote. Owner and admin can manage their own device lifecycle
only after independent fresh administrator proof on a trusted device.
Regular user: routing eligibility and own private data, no administrative
actions. Platform roles are not workspace membership roles.
Invitations are for new regular users; administrator appointment is separate.
Existing revoked memberships are not new invite targets. Recovery/reinstatement
requires a separate controlled operation.

Shared addresses, pins, corrections and street rules are workspace data;
owner can read/edit these. Admins and users require explicit read/write
grants, allowing the owner to restrict any shared category. Seed ordinary
shared reads in future approved onboarding, never infer them from missing
policy. Property notes, manual work, recurring schedules and expected pay
require explicit read/write grants even for owner. Read is required before
write. Owner may configure own restricted category access. Admin can set
regular user's grants only within both its own explicit grants and the
owner's target ceiling. Admin cannot grant to itself or peer admins.
Private Home/preferences are same-subject only, including owner/admin.
No GPS, credentials, API keys, active routes, work progress or other
device-local categories are accepted by this shared policy.

Export requires an explicit export grant. Actual export must also filter
every record/category against read permissions; this action is not a raw
file or whole-app backup grant. Workbook read/send require explicit grants;
send additionally requires read. Neither grants access to raw Drive file
IDs, owner credentials, arbitrary files or other workspaces. Backup/restore
and route transfer require separate scoped authorization before exposure.
No automatic workbook sends. Route-build/optimize role eligibility alone
is not a paid service authorization. These are conservative initial policy
choices, not a change to existing live defaults.

## Security boundary and release gates

Exact action/selector allowlist; no role, permission or confirmation assertion
from an untrusted caller can authorize an action. Identity must originate
from a verified server session. Adapter must obtain a consistent snapshot of
trusted metadata, including exact target membership. Unknown workspace,
actor, malformed or revoked membership, foreign environment/target,
unknown grant, missing policy, or unavailable storage fails closed.
No cached decisions, token, credentials or business contents in the result.
Grant list bounded by fixed allowlist, no duplicates. Identity limits match
stage 1A. The decision is an internal role check, not a bearer credential
or final authorization. At execution enforce current workspace membership,
approved device, entitlement, operation-specific permissions, target record
ownership, fresh independent step-up for privileged operations, and explicit
confirmation for destructive operations. Bind authorization and metadata
mutation to the same CAS/transaction; no stale role decision may grant new
rights. Device registration/revocation, actual slot enforcement, recovery,
owner proof and audit events remain implementation gates. Do not connect
business endpoints until the complete guard is available. Verify category
filtering in reads/writes, caches, backups and exports before multi-user
rollout. Commercial registration remains disabled.

## Verification and rollback

Nine focused fixtures cover owner-only actions, admin scope, device lifecycle
role eligibility, explicit category grants, delegation, same-subject private
data, routing/workbook role eligibility, malformed/revoked actors and
unavailable storage. Prior CI 772/772; expected 781 tests. Exact-head CI and
syntax required. Fixtures test policy only, not device, database, live
endpoint or field-level enforcement. No independent local execution claimed.
No workbook/router integration impact from this unconnected module. No
existing application code, cloud configuration, permissions, runtime storage
or deployment changes. Revert this PR to roll back; no data rollback needed.
Explicit Level 3 pre-merge approval pending.
