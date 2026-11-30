# Workspace access foundation — stage 1A

Date: 2026-11-30. Level 3, preparatory server module.
Parent: [Shared Data and Access Contract v3](2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md).
Baseline: 716fdbe6c43aafe3bc1fe3e875c5b24684ac717e.

## Scope and decision

The current session service authenticates the one configured Google email,
verified subject and grant generation. The current grant coordinator uses one
grant record per environment; named Drive operation factories use global
configured file pins and an existing folder. A valid current session is not
evidence of workspace membership or approved device access. There is no
tenant-bound business-resource resolution yet.

Proposed initial rollout: one explicitly enrolled owner workspace for the
existing account and three devices. Keep commercial onboarding disabled until
tenant-specific grants/storage and access policies are verified. Do not make
existing global configuration a fallback for unknown workspaces. No new
account, grant, Drive file, Firestore record or IAM binding in this batch.

This batch adds the reusable server-only resolver fmr-workspace-access.js and
its tests, with a trusted readAccessSnapshot adapter boundary. It is not
loaded from HTTP, browser, startup or admin tooling. No change to deployed
session/auth behavior, workspace enrollment, device controls or sync. This is
a permanent building block, not a parallel live authentication path.

## Data and authorization boundary

Required trusted input: environment (candidate/production), workspaceId and
verified Google subject bound to an authenticated server session. The caller
must supply these from trusted server-side session state, never from a request
body, header, query string or browser storage. Existing sessions do not yet
carry workspace/device binding. The injected adapter must read one consistent
snapshot for the requested environment/workspace/subject, without creation or
fallback. No production adapter yet.

Version 1 workspace metadata: schemaVersion, environment, workspaceId,
ownerSubject, status. Membership: workspaceId, subject, role, status. Owner
role must be exactly equivalent to ownerSubject; only active workspace and
active membership resolve. Admin and user roles resolve membership only;
platform roles are not accepted. No membership role itself authorizes access
to business records. Resources for the initial owner-only path: environment,
workspaceId, grantSubject (must equal ownerSubject), folderId, and the six
existing named distinct fileIds (corrections, manualWork, workbookInbox,
routeOrder, gigHandoff, backup). These are server-side metadata, not secrets
or business payloads. Shared-data file is not yet allocated. IDs are
restricted to ASCII letters/digits/underscore/hyphen; workspace IDs max 128,
file IDs max 256, subjects max 255 without spaces/control characters. No
caller-provided resource overrides, unknown keys or implicit defaults.

The resolver returns immutable internal context, never OAuth tokens. Unknown
or revoked memberships, mismatched environments/subjects/owners, invalid
resource mapping and unavailable storage fail closed with fixed diagnostic
messages. No cache of grants or decisions. No mutation, automatic registration,
retries, or license counters. Resource allocation must later be exclusive
across workspaces and checked transactionally; one snapshot cannot prove that.
The folder/file metadata and renewable owner grant must be separately
verified, including compatibility with the existing fixed-folder transport.

## Protected behavior and risk

No runtime entry point imports this module; no app assets, existing auth
services, storage formats, endpoint permissions, workbook handoff or
deployment files change. No workbook/router integration impact. Neither
candidate nor production is redeployed. No cross-tenant claims based solely
on these fixtures; actual service is still single-account. No unauthorized
route optimization or data operations are enabled by this module. Existing
production remains on its previously verified revision, not independently
requeried here.

Next implementation must design and verify durable metadata adapter,
controlled bootstrap, device registration/session binding, role/field
permissions, entitlements and recovery. Only compose endpoint authorization
after all required checks exist. At that point require actual tenant-bound
grant/storage resolution, collision prevention, revocation/reconciliation
semantics, and integration gate where affected. Single-workspace rollout
decision is recommended, not permission to open commercial registration.
Exact bootstrap, subscription limits, offline period and recovery factors
remain operator decisions before runtime rollout.

## Verification and rollback

Focused fixtures exercise exact owner identity/resource mapping, member
role isolation, cross-workspace/environment rejection, revocation and
missing/malformed resources, duplicated file pins, unknown members and
storage failures. These tests exercise the resolver, not deployed endpoints,
Firestore or Drive. Full CI on exact final head required; prior recorded
runtime baseline 752 passing tests, six additional focused tests expected.
No live smoke check required for this unconnected module; runtime acceptance
is deferred to its actual composition. No independent local execution
claimed. Stop if CI fails; repair focused failures before final verification.

Roll back by reverting this PR; no runtime deployment or data rollback is
needed. Existing recovery files, authoritative Drive data and production
configuration are untouched. Explicit Level 3 pre-merge approval pending.
