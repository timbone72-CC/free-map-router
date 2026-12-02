# Shared address and Home save integration — Level 3

Baseline: b609fea8e4f0bf8038583ffe0ce5e768b4d75b83.
Scope: wire the existing address form create/edit and Home form save
owners to a scoped durable synchronization controller. This batch adds
the actual local persistence callbacks and bind point in app.js; the
controller is not mounted at startup yet. Without a bound controller,
the existing save behavior is unchanged. No live deployment or data
migration, no new provider, permissions, authentication or workbook format.

The approved consolidation must supply an exact owner/device baseline and
one-to-one local-to-server ID mapping. Initialization validates equality of
the normalized saved address groups and Home against the shared record;
it does not overwrite local data or upload a recovery snapshot. The
baseline/proofs and ID mapping are kept in the existing scoped IndexedDB
store alongside (separate key from) the durable queue. No raw credentials.
A scope-specific outer lock coordinates preparation and queue resume;
the inner queue lock protects intent/receipt transactions. Only trusted
authorized startup composition may initialize or bind this controller.

Explicit saves create one operation with the original observed field
revisions and proof tokens, persist it before local mutation, and use the
existing writeStops/writeHome owners. Recovery applies an intent only
when local fields still match the baseline or intended value. Unmapped
existing addresses, duplicate/alias collisions, changed local baselines,
and overlapping pending edits fail closed for review. Disjoint edits can
queue offline; a second edit to a still-pending field or an unconfirmed
new address needs review/confirmation before a new operation. No blind
rebasing or replacing an uncertain operation ID. Form submission is
guarded against duplicate simultaneous saves. A saved receipt is kept
until its canonical ID mapping and latest authorized baseline are durable.

Keep existing device stop IDs, route memberships, exact workbook Order
IDs and Gig IDs unchanged. The server uses its canonical ID through the
mapping; no physical route/gig ID rewrite on receipt. This is a concrete
mapping choice rather than immediate canonical ID replacement. Duplicate
merges that would remove a local stop are blocked in the shared form
path; the legacy form path is unchanged. Actual reference reconciliation
for imports, merges, deletes, restored backups and active plans is still
required. Receipt refresh does not overwrite local fields or automatically
apply another device's snapshot; remote projection/conflict review is
the next integration owner. Existing address correction writes remain
unchanged and require baseline-aware delta integration before activation.

The form hook is not activation: startup must establish the trusted scope,
mount the controller and cache its assets, hydrate the approved baseline,
and connect reconnect/foreground lifecycle, inbound projection, import,
automatic geocode, manual work, backup/restore, and deletion safeguards.
No fake data, provisional shared file, or automatic live writes added.
Real cross-device and IndexedDB acceptance remains pending.

Risk: stale local overwrite, duplicate save, lost acknowledgment, local
route/work reference loss, incorrect initial baseline. 37/37 focused
tests pass across controller, queue, address contract and gig contract.
Fixtures use the actual server merge/proof logic; the form wiring check
is source-level, not a browser/device acceptance test. Exact-head full
CI and explicit Level 3 pre-merge approval required. No workbook/router
integration impact. Rollback before activation: revert this PR; no data
change to reverse. After future activation preserve pending work and
baseline/mapping state before using a compatible rollback revision.

CI follow-up: the extracted route-card editor harness lacked the new
controller binding, causing the original route-return assertion to fail.
Corrected the fixture to execute the actual binding code; added successful
and rejected shared-save route-return tests. Existing assertions unchanged.
All seven route-card tests pass locally. No runtime change in this correction.
