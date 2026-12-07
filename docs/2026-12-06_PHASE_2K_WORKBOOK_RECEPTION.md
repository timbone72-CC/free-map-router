# Phase 2K — Workbook reception, generation retirement and conflict isolation

## Status: partial implementation; draft, not ready to merge

Level 3. Owner authorized a coordinated workbook reception batch and essential
Desktop Commander use. Baseline main: 3a46817f064f760b4ca639e71f738606bc18c550.
Prior candidate PR #293 passed automated verification (1259/1259) and the
owner reported successful Home By, Home and correction device checks
(PR #293 comment 7469877690). No production cutover.

The combined scope remains incomplete. Automatic fresh-assignment re-add
is NOT implemented, and imports requiring new/changed permanent addresses
still require normal shared queue review. Do not remove these safeguards
merely to complete the batch. Keep this PR draft until the missing
fresh-assignment authority, full verification and integration gates are
resolved and explicit Level 3 pre-merge approval is received.

## Findings and implementation

- fmr-shared-address-sync.js: current canonical proof/epoch/revision
  validation previously refused a device that skipped delete/re-add. Only
  when the existing exact incoming-removal owner is present, verified
  projection accepts a contiguous immutable tombstone chain with strictly
  increasing deletion revisions, retained previous keys and overlapping
  generation identity. Require latest live field revisions to follow the
  final tombstone. Retire the old local ID and its exact affected local
  route/gig references using the existing durable deletion-only journal.
  Normal subsequent projection installs the fresh generation using a new
  local ID. No old route/work/pin/notes migration into the new identity.
  Missing or changed tombstones, ambiguity, stale generation, lost
  authorization and untracked local edits remain blocked. The strict
  checks for restore/provenance, ordinary receipts and conflict review
  remain strict; stale pending edits are retained and cannot overwrite
  the new generation.
- app.js and shared controller: narrowly isolate a known unrelated
  FIELD_CONFLICT or SYNC_ROUTE_REVIEW for route-only staging. Re-read the
  exact governed inbox and verify current canonical generation-1 addresses
  with unchanged full saved-stop list, identity, pin and source, exact
  nonempty distinct Order IDs, no overlapping pending operation, no
  projection journal or tombstones for referenced addresses, and current
  owner/device authority. Check busy guards and pending correction edits.
  Stage under the controller lock with no permanent address write,
  correction write, queue dispatch/reordering or baseline change.
  Unresolved review remains visible. Changed/cached/older artifact,
  missing or conflicting identity, new or modified address, returning
  deleted address, overlapping pending operation or unknown failure
  retain ordinary review. No partial subset import.
- route-history.js: compare export time across every Day/slot and pending
  route, not only the selected Day. New isolated staging helper reuses
  the existing normalization/write owner with the exact canonical active
  plan and changes only pending. Refuse damaged/noncanonical route data
  or missing references. Verify stored result; no compatibility rebase of
  active Day, no revision/route order/work-item/completion changes.
- index.html and fmr-public-assets.js: cache pins for changed public
  runtime only. Other test files change only matching cache assertions.

No new service, permissions, schema, file, identity, dependency, paid
optimization, polling, route archive, workbook producer/return format or
production change. Existing corrected-address/manual-pin protection and
Start New Route confirmation are unchanged.

## Fresh assignment authority still missing

Actual current workbook checkout on the owner's laptop is
audit/fix-codex-findings at 346034e6eaaa4649f7f32785ffe524b14699438f,
not the stale default branch bf05a40bca5111eaeb081fa95c287f2495152fdd.
Read 22_FreeMapRouterExport.gs and the actual checked-job collector.
The producer exports exact eligible checked jobs, Source_IDs, address,
optional source/pay/correction alias and planningDate; updatedAt is the
time of the Send action, not each assignment's acceptance time.
Canonical shared tombstones contain ID, generation, address keys and
deletedRevision, not a trusted deletion timestamp or accepted export
watermark. A locally newer-looking inbox timestamp does not prove its
relationship to the canonical deletion. Do not infer freshness from
Order ID magnitude, wall clocks on clients, unseen exports, or a mere
tombstone revision. Retain existing explicit returning-address review
and background/offline prohibition. The remaining design must establish
trusted ordering of the explicit governed export and exact tombstone,
with exact Order IDs and current epoch/generation, and fail closed on
legacy records without proof. Evaluate a conservative existing
server-owned Drive revision/modified-time witness against the exclusive
writer guarantees before any durable metadata change. No such authority
or schema change is implemented or approved by this draft.

## Cross-system evidence and limits

Operator: Print > check eligible open jobs > Send Checked Jobs to Free
Map Router -> governed existing Free Map Router Address Inbox.json
(version 1) -> authenticated FRN Check Workbook Route -> read/parse
corrections and shared identities -> New Route Available -> explicit
Start New Route confirmation. Return/handoff unchanged.

Both actual source trees inspected. Workbook source pins the candidate
folder already configured for the existing integration. The default
branch was stale; the local governed checkout was clean and unmodified.
Existing exporter suite passed 17/17. Executed the actual
iadfSendCheckedJobsToRouter, real checked-row collector, actual export
builder and writer with isolated in-memory Sheets/Drive adapters, not a
live workbook or shared Drive write. Produced and inspected one physical
stop with distinct synthetic Order IDs TEST-ORDER-A and TEST-ORDER-B,
expected pay 12, planningDate 2026-12-06, only rows B2 and B3 consumed.
Actual receiver parser, import mapper and new pending writer accepted
the exact produced JSON, preserving IDs and planning date. Artifact
SHA-256:
3cbc3696634cec58624ddf8bf8dc6987e42ab69df8dfff63479db7caf3de087f.
Reproduction script and artifact: private local temporary work directory
frn-workbook-reception.nzVWVal6. No production/live data writes.
Separate real controller/app fixture exercises conflict isolation, stale
cache rejection, pending-only exact plan preservation, canonical
generation retirement and negative cases. This is fixture evidence, not
a live integration acceptance claim. Live prerequisite confirmation,
actual governed handoff validation and operator acceptance are
outstanding; no merge/publication readiness claim. Workbook runtime
unchanged; no companion workbook change authorized here.

## Focused verification and rollback

Generation-focused 82/82. Initial isolation assertion failure identified
the existing compatibility rebase incrementing the active Day/plan
revision; comparing persisted before-state reproduced it. Corrected the
new isolated path to use a true pending-only owner, then focused rerun
passed. Added contiguous/overlap chain, stale input and all-Days timestamp
tests. Final grouped FRN focused 180/180, zero failures/skips, syntax and
diff checks passed. Workbook exporter 17/17 and producer/receiver
synthetic artifact check passed. Full exact-head CI and independent
preservation are still mandatory; draft not mergeable by instruction.

Hard limits remain existing shared record, operation and tombstone bounds;
chain check bounded to 10000 tombstones. On interrupted retirement,
reuse the existing journal, confirm old generation cleanup before new
ID projection. On any unresolved conflict, retain queue and local work;
do not discard requests or clear routes. On stale/invalid artifact or
failed verification no pending-only write occurs. Rollback is prior
main/candidate pr293-3a46817, through protected PR/redeployment only.
No deployment in this draft.

Remaining gates: trusted fresh-assignment automatic re-add and complete
isolation for imports requiring permanent writes; integration reality
gate on final scope; exact final CI and independent preservation,
explicit operator merge authorization, candidate deployment and
real-device acceptance.
