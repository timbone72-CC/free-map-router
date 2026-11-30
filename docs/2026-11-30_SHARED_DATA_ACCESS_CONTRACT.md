# Field Route Navigator — Shared Data and Access Contract v3

Status: proposed consolidated requirements for operator review; no runtime authorization.
Date: 2026-11-30.
Companion: [Authentication Replacement Plan](2026-11-28_AUTHENTICATION_REPLACEMENT_PLAN.md).
The existing CONTRACT.md remains the runtime contract until explicitly approved
implementation changes amend it. This document governs the proposed sync phase
before production cutover; it is not evidence that these features exist.

## 1. Scope and non-goals

Automatically synchronize permanent information among authorized devices,
with administrator-managed access, data isolation and safe recovery. Preserve
offline routing, existing workbook integration, one rolling route backup and
explicit route transfer. No payment processing, employee tracking, route archive,
new cloud provider, separate admin app or expanded Google OAuth scope. No
commercial release while the server still assumes one global approved identity
or one global set of Drive file IDs. The initial owner workspace has three
existing device recovery copies. Current production remains unchanged.

## 2. Identity, tenancy and entitlements

- Bind each workspace membership to a verified Google subject, not an email
  string, client-supplied workspace ID, or a shared Google password alone.
  Future employees use named memberships, not the owner's Google credentials.
- Resolve workspace, role, grant, device, and record locations on the server.
  Every protected read/write, backup, handoff and paid service endpoint checks
  membership, device and entitlement; reject missing, revoked or mismatched
  state. No caller-selected Drive ID or fallback to the current owner's files.
- Workspace owner controls subscription and administrator assignment. Owners
  and authorized admins manage user invitations, devices and category sharing
  within their workspace. Admin cannot self-promote, raise licensed limits or
  bypass owner restrictions. Users may edit only permitted fields and records.
  Owner-only bulk shared-library deletion requires explicit impact confirmation.
  Export requires explicit permission; platform licensing admins have no
  automatic business-data access.
- Enforce configurable user/device allowances and feature entitlements on the
  server. Device allocation, approval, revocation and replacement must be
  atomic under concurrent requests. Billing integration is out of scope;
  actual limits, entitlement lifecycle and recovery policy are separate
  configuration decisions before runtime rollout.
- An installation is an authorized browser/profile registration, not proof of
  physical hardware identity. Bind server sessions to approved device
  registration with unguessable credentials; a display label, fingerprint or
  localStorage flag alone is not authorization. Reinstall/reset creates an
  unapproved registration. Do not promise prevention of deliberate credential
  copying or local data extraction.
- New device approval requires fresh independent administrator verification;
  Google login alone, a pending device or a copied session cannot approve
  itself. Initial owner bootstrap uses a controlled verified enrollment,
  not an open first-login-wins rule. Require explicit approval before setting
  production bootstrap credentials or account recovery factors.

## 3. Device lifecycle and owner recovery

- Authorized owners/admins list active registrations, distinguish current
  device, revoke access and replace lost, stolen, broken, reset or uninstalled
  devices without purchasing another slot. Record lifecycle actions with
  actor, target, time and reason, excluding business contents and secrets.
- Revocation denies future protected requests and invalidates sessions for
  that registration. Releasing the slot and reserving it for a replacement
  must not exceed the entitlement, including concurrent replacement attempts.
  In-flight operations already authorized need bounded completion/reconciliation;
  do not claim revocation undoes a dispatched write.
- Replacement is a new approval, never reactivation of the revoked credential.
  A verified replacement downloads authorized permanent data automatically.
  Work not synchronized before loss may be unrecoverable. Preserve pending
  local work when access expires; do not send it to an unauthorized workspace
  or silently erase it. A recovered device can submit pending work only after
  explicit authorized recovery and conflict review.
- Departing employee: revoke membership and all its device sessions, not just
  one installation. Do not delete company records or transfer private data
  automatically.
- Owner with no remaining trusted device: establish a separate secure recovery
  method during enrollment, with independent proof beyond the Google login
  (e.g. high-entropy single-use recovery codes stored securely off-device).
  Exact method, storage, rate limits, notification and support escalation
  require an approved security design before implementation. No self-approval,
  email-only reset, public bypass or support access to customer data.
  Recovery revokes compromised credentials and outstanding approvals and
  re-establishes verified ownership; audit and notify appropriate owner.
- Offline authorization uses a bounded configurable validity period.
  Honest app clients restrict access after expiration and require online
  renewal; revoked devices receive no new data or lease. Offline revocation
  cannot be immediate, previously downloaded data cannot be guaranteed
  remotely erased, and a hostile browser can bypass local UI/clock checks.
  Never describe offline licensing as tamper-proof.

## 4. Data ownership and disclosure

Workspace: saved business addresses, verified pins, corrections and street
rules. Property notes, Manual Work Library, recurring schedules and expected
pay require explicit category permission. User-private: Home and applicable
general preferences may synchronize only among that user's approved devices.
Device-local: active routes, selected jobs, current gigs/progress, active day
context, GPS, UI state. Credentials and API keys never enter sync payloads.
Clear Route never deletes shared permanent records.

Retain existing governed correction and manual-work Drive records and their
purpose, existing workbook file contracts and separate rolling backup. Proposed
one additional shared permanent record for the current owner workspace:
Field Route Navigator Shared Data.json. Its exact schema, pinned identity and
grant access remain implementation gates. Preserve Firestore's approved role
as metadata/coordination only; do not put business payloads there without new
approval. Before multi-user rollout, prove storage-level isolation: category
restrictions must apply to responses, exports, caches and backups as well as
direct Drive access. A raw file shared with users cannot enforce field-level
permissions; partition private/restricted data or use a verified server-only
storage boundary. One global shared file or globally configured owner grant is
not a multi-customer design. Separate per-workspace/user records as required;
no automatic permission widening. Actual storage allocation and retention
must be approved before runtime provisioning.

## 5. Permanent record sync

- Preserve existing stop schema semantics, exact normalized address matching,
  stable IDs, explicit aliases, and manual pin precedence. Never fuzzy-merge
  distinct properties. Canonical identity remapping must preserve route
  membership, exact workbook Order IDs, manual Gig IDs, and existing schedules.
- Versioned records, server-controlled revisions, explicit changed fields,
  durable unique operation IDs and deletion tombstones. No timestamp-only
  overwrite, full-device snapshot overwrite or treating absence as deletion.
  Capture the baseline actually seen by the user. Accept disjoint edits,
  preserve conflicting same-field edits for review, and protect manual pins
  from automatic geocodes. Conflicting manual pins require review.
- Prevent deleted addresses from being resurrected by stale devices, old
  recovery files, ordinary backup restore or automatic library hydration.
  Keep existing manual-work deletion protection, distinguish archive from
  delete, and require explicit authorized re-add. Tombstone and operation
  retention must be justified against offline duration and stale clients;
  do not discard protective metadata without a safe resnapshot protocol.
- Reuse existing digest/conditional reservation and verified write/reconcile
  mechanisms. Existing correction and library merges are not by themselves
  sufficient for concurrent same-field edits; use observed baselines and
  explicit deltas for both. No blind retry after ambiguous Drive writes.
  Keep durable pending state until verified acknowledgement. No lease expiry
  takeover of a possibly dispatched Drive write.
- Sync on authorized startup, relevant save, reconnect and foreground return;
  bounded coalescing, no unbounded polling, no repeated consent prompts.
  Persist pending changes before success indication; in-flight replies must
  not replace newer local work. Keep active navigation and local edits stable
  during remote updates; stage changes requiring route reconciliation.
  Show small status: synced, pending, offline, needs attention.
- Never automatically send workbook routes or gigs; explicit send and gig-first
  ordering remain intact. Do not publish or retain completed-route history.
  Rolling backup stays distinct from sync. Full backup/restore and exports
  must not leak private/permission-restricted records or bypass tombstones.
  Commercial workspace/user-specific route-transfer policy must be verified.

## 6. Initial consolidation and recovery

Use the laptop recovery copy (506 restored addresses, operator confirmed)
as the initial candidate set, not a universal winner. Both phones have
separate saved recovery files per operator confirmation; their counts/content
are not yet verified. Compare all three validated snapshots with authoritative
existing Drive records, consolidate exact matches and preserve aliases and
manual pins. Missing records are not deletions during initial merge. Review
conflicting manual pins, notes and Home before committing. Keep original
device IDs mapped to canonical IDs and preserve local routes, gig references,
and schedules; do not synchronize active routes implicitly. Do not upload raw
recovery files into shared storage or replace one phone's active route with
another's. Keep copies private until each device's data and actual runtime
behavior are verified.

## 7. Ordered implementation and release gates

1. Define workspace ownership, membership, authorization and tenant-bound
   storage/grant resolution; verify existing auth assumptions and migration
   impact. Explicitly decide whether initial deployment stays single-workspace
   while named-user commercial onboarding remains disabled.
2. Add roles, device enrollment/replacement/revocation, owner recovery and
   entitlement enforcement, with secure bootstrap and offline authorization.
3. Specify exact permanent record schema, field permissions, revisions,
   operation/deduplication bounds, deletion semantics and migration plan.
4. Implement authenticated sync server and durable client change queue;
   integrate existing address/correction/library owners, backup protections,
   startup/reconnect and minimal status. No temporary live bypasses.
5. Verify with isolated fixtures and exact-head CI; test tenant isolation,
   privilege escalation, copied/unknown device, concurrent last-slot claims,
   revocation and owner recovery, offline expiration/reconnect, duplicate
   retry, deletion and stale restore, active route/gig/Order ID preservation.
6. Before any real write, prove legacy/candidate writer isolation, verify
   pinned storage/grants and current authoritative records, and reconcile
   pending operations. Candidate traffic tags are not data isolation.
   Preserve exact known-good deployment and reversible data migration.
7. Consolidate three devices and validate actual cross-device edits, offline
   recovery, controlled replacement/revocation without locking out owner,
   ordinary workbook handoff and explicit route transfer. Confirm canonical
   origin behavior before final cutover, retire legacy only after verification.

Each runtime batch is Level 3 as applicable and requires detailed impact
record, explicit pre-merge approval and realistic targeted tests plus final
CI. No deployment or live-data writes authorized by this document. Do not
call the app commercially ready before multi-tenant isolation, licensing,
recovery and disclosure controls have passed real acceptance.

## 8. Change record

Documentation-only Level 1 PR; this file only. Baseline
23ed80a3dfdee4275c3fff3ba7ffdefe6058f8ef. Existing contracts and authentication
replacement plan remain unchanged. No workbook/router integration impact from
this documentation change. Review diff and required CI; no new runtime tests.
Future runtime changes that affect handoff require INTEGRATION_CONTRACT.md and
the Cross-System Reality Gate. Roll back by reverting this documentation PR.
No runtime, cloud configuration, permission, schema, deployment, or user-data
change.
