# Shared synchronization engine — Level 3 isolated implementation

Baseline: 35ab5a0ddb3dca0b8f0c0df3c6457580712b8940.
Scope: pure server-side validation and atomic merge of synthetic v1 records
under SHARED_SYNC_RECORD_V1. No HTTP, provider, browser, provisioning,
preferences, migration or live writes. Existing runtime owners unchanged.
Inputs are a validated record, explicit operation and trusted owner/device
context with an authorization predicate and protected-reference predicate.
These predicates are mandatory integration gates, not proof of live access.
Outputs are a new record and receipt, or a rejection without mutation.

Use proposed specification limits in fixtures; actual recovery snapshots have
not been measured and activation remains blocked pending their validation.
No credential, route, workbook, current gig or GPS fields are accepted.
Home remains owner-private. Preference allowlist stays empty.
Conservative duplicate matching: no silent merge of differing populated
fields; empty incoming optional values and weaker compatible pins cannot
overwrite existing values. Alias history may not be discarded. Re-add
requires matching a historical address key and explicit owner permission.
No bulk delete or multiple mutations to one record in one batch. Reject
unknown fields and future revisions. The engine compares claimed observed
field revisions; durable observed-baseline issuance/verification and actual
session/permission checks belong to the future server integration.

Risk: stale overwrite, identity collisions, invalid pins, resurrection,
duplicate operation and private disclosure. Focused synthetic tests cover
these plus all-or-nothing batches, protected references, receipt replay,
wrong owner/epoch, bounds and strict shape. No actual data touched.
Baseline suite to be obtained from exact-head CI; run focused tests before
push, full CI before merge. Explicit Level 3 pre-merge approval pending.
Rollback: revert the PR; no deployed or persisted data to roll back.
No workbook/router integration impact; no change to actual handoff paths.
