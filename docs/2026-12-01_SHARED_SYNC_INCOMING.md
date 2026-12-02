# Incoming shared address and Home synchronization — Level 3

Baseline: ed2cd37fe9f0e411441e96f4e43e7a1377c37d46.
Scope: extend the existing device address controller to receive the
authorized shared snapshot after draining the durable queue, through
its existing resume owner (startup/reconnect/foreground when mounted).
No new polling, cloud writes, account, provider or workbook handoff.

The persisted controller baseline becomes version 2: the latest signed
snapshot, one-to-one canonical mapping, last acknowledged local values,
and an optional local projection journal. Version 1 was never mounted
or provisioned; no runtime v1 migration is assumed. Unknown versions
fail closed; do not delete existing pending data. Receipt application
updates the acknowledged local values for the exact confirmed operation,
not all fields from the latest server snapshot. This prevents receipt
refresh from consuming unrelated incoming changes before applying them.

Only pull when connected, local access remains valid and the durable
queue is empty. No incoming overwrite while any pending/conflicting
operation remains. Verify workspace/subject, epoch, monotonic snapshot
and field revisions and unchanged generations. A different value at the
same revision, unexpected local drift, alias collision, deletion or Home
clear blocks projection. Do not treat absence as deletion or automatically
restore a deleted stop. Remote re-add/delete generation reconciliation is
not implemented. Existing manual pin/conflict rules remain server-owned.

Keep every existing device-local ID and route/work reference unchanged.
New remote addresses receive a new stable local ID, persisted in the
journal before any local write; do not reuse another device's local ID.
Do not modify route history, plan days, order IDs, gig IDs, schedules
or completion state. The application callback checks active/pending
route slots, stored plan work/standalone stop references and plan days.
Defer the whole incoming batch if it would affect protected stops,
Home while a route is protected, an open address edit, unsaved Home
draft, active save/handoff/import/insertion or pending assumed location.
This conservative batching may defer unrelated additions together with
a protected change until a subsequent authorized resume. No navigation
target is silently changed.

Before writing localStorage, durably save the target snapshot, mapping,
and local projection journal under the existing scope lock. Each local
store must still equal the recorded before or target values; apply only
needed writes and verify both readbacks before committing the baseline.
Recover interrupted split writes/final metadata failures using the same
target and IDs. Unexpected local edits during recovery stop for review.
No local reference removal. App callbacks use existing writeStops/
writeHome and targeted rendering; they do not save route history.

Remaining gates: trusted startup mounting and lifecycle/status controls,
actual cross-tab app ownership and browser storage acceptance, explicit
conflict resolution, automatic geocode/import/library/correction writers,
backup/restore epoch protection, delete/readd reference reconciliation,
preferences, private initial consolidation and approved provisioning.
This PR alone does not activate auto-sync or change the live application.
Actual device snapshots and storage bounds still require verification.
No workbook/router integration impact.

Focused synthetic tests use real server merge and proof logic for
incoming changes, local/remote disjoint edits, protected route deferral,
local drift, tombstone rejection, pending conflicts, split local writes
and journal restart. Route editor and local address/gig regression
coverage included. App guard check is source-level, not a real device
test. Exact-head full CI and explicit Level 3 pre-merge approval required.
Rollback before activation: revert PR; no deployed data to undo. Once
activated, preserve queue and v2 journal/mapping; use a compatible
rollback after resolving the journal, not a binary expecting v1.
