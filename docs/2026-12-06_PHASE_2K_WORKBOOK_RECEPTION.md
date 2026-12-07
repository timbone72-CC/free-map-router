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

## Follow-up implementation — existing server owner

This section supersedes the initial draft's missing implementation status
for the following bounded paths. Still draft; not a merge approval.

**Fresh-assignment witness:** use the existing candidate workspace
reservation shared by the canonical address and Manual Work Library
writers. Only after the canonical deletion PATCH and exact readback are
confirmed, while holding the same reservation, read the exact governed
workbook inbox through its pinned existing read-only transport. Retain
one bounded optional workbookFence in the existing reservation document:
epoch, covered record revision, exact inbox file ID, provider version,
export time, and trusted server observation time. No address, Order ID,
route history or new file/service. Failure to obtain evidence does not
undo or block an already verified deletion; a prior fence cannot cover
a newer deletion revision. Ordinary writes preserve the fence through
the existing CAS/update mask. Older server writers can erase this
optional evidence on rollback, safely returning automatic re-add to
the existing explicit review, without modifying shared address schema.

Only the explicit Check Workbook Route path can submit an automatic
re-add intent. The existing owner/device/epoch/revision proof, exact
single-readd operation, protected-reference checks, durable receipt,
and shared reservation remain mandatory. Server preflight and the
held-reservation write independently read the pinned current inbox
and existing permanent corrections. Require its version to advance
beyond the post-deletion observation, its producer-generated send
timestamp to be strictly after the observation and previous export,
not future, exact canonical JSON digest, nonempty distinct exact
Order IDs, exact unambiguous identity and matching corrected normalized
stop fields, no invented pins/notes/labels. Retain exact original address
aliases supplied by the governed producer/correction owner. Do not
restore old work or pin/notes from a deleted generation. A current
canonical receipt replay cannot write again; a definitively rejected
automatic readd has no local mutation and can retire its own rejected
intent. Unknown outcomes retain the original queue and receipt path.

This proves a later governed send relative to the observed deletion,
assuming the existing governed workbook producer is the authorized
inbox writer and its server clock is coherent with the observation
clock. It is not proof of when an individual inspection first arrived.
Legacy or unavailable fences, timestamp/clock ambiguity, changed file,
unknown fields, missing identities, ambiguous corrections and future
timestamps retain the previous explicit confirmation/review. A newer
deletion advances the global fence conservatively; earlier exports may
then require review. No workbook producer change.

**Independent permanent writes:** extend the existing controller/queue
only for the explicit verified current inbox when a known unrelated
field conflict or route projection review blocks ordinary reception.
Verify all referenced local and current canonical identities/pins/source,
distinct exact Order IDs, current owner scope, no overlapping head
intent, no tombstone claim, no pending projection journal or nonreference
edits. The new operation is an ordinary bounded create/edit envelope;
the original queue, baseline proof, local write owner and server receipt
owner are reused. One pending rejected edit/private head plus one
disjoint create/edit tail is supported. Retry the exact head to establish
definite 409 FIELD_CONFLICT; if it instead returns a receipt, preserve it
and use normal recovery. The independent tail must retain its original
operation and receipt; remove only that tail after verified application.
The original conflict remains intact. No new queue/alternate writer.
Interrupted pre-intent creation retains its durable local ID; a lost
response replays the original operation. New route staging recomputes
the exact Order IDs against acknowledged identities and uses the
pending-only writer, not active-plan replacement. A genuine overlapping
or unknown conflict, tombstone, ambiguous change, unresolved journal,
or multiple blocked heads remains review; the exceptional path does
not yet support re-add while an unrelated pending head exists. Such
combined cases retain the normal verified re-add/review path. Do not
claim universal conflict isolation or complete batch acceptance.

**Verification:** prior server/browser focused regression 124/124,
expanded grouped 188/188, final recovery/fence grouped 191/191 with zero
failures/skips; root JavaScript syntax and diff checks passed. Actual
producer-to-receiver synthetic artifact rerun used the same real
collector/export/write code and exact two synthetic Order IDs; no live
writes. Earlier exporter 17/17 reused (unchanged source).
No live Firestore metadata has been written, no new service, credentials,
permission or workbook modification. Full exact-head CI, independent
preservation, target prerequisite/reality gate and explicit Level 3
approval remain required. Test the server fence on a disposable
approved address and an authorized fresh workbook send; do not overwrite
the shared live inbox with synthetic data. Candidate device acceptance
and safe rollback remain outstanding. Prior working candidate
pr293-3a46817 remains unchanged.

Latest synthetic artifact SHA-256: 339878056b23b26d4584faf1772330cf0b705a0ea93fb52dfbea20a91079892a.

## Readiness audit correction — supersedes the experimental fence path

Baseline for audit: 4e654279dffe6df17642fa7b869a0aea5138d1cb.
Prior complete CI on proposed merge 07d5da5a9c75b934aa345969763a2459ffae5489
passed 1270/1270 and syntax. It is historical after these runtime changes.

**Recovery correction:** an independently queued tail is explicitly
identified by a bounded optional boolean in the existing durable local
queue entry (no new store, API, or server schema). Ordinary online Sync
reconstructs the exact original create/edit intent from the durable
operation after the head's definite FIELD_CONFLICT, without reading
or depending on the current workbook inbox. It reuses the controller's
identity, generation, pending overlap, projection, exact-retry and receipt
verification; never stages a route from recovery. The original rejected
head is unchanged and again reviewable after the tail is acknowledged.
An ordinary queued operation is not treated as a workbook tail. Further
queue additions behind a marked unresolved tail are refused. If the
tail itself develops a genuine conflict or unknown outcome, retain
the original entries and require review; this is not a universal
multi-conflict resolution implementation. Older clients cannot safely
interpret a marked queue entry; rollback must first settle that queue,
or retain its local recovery copy rather than discarding it.

**Current-inbox correction:** re-read the exact governed inbox immediately
before staging the isolated pending route, including after a permanent
write receipt. Recheck local identity and busy guards after that await.
If the workbook changes, no obsolete pending route is staged; a
permanent address already acknowledged remains saved. Reviewed returning
addresses also recheck the current inbox after confirmation, before each
re-add and after the acknowledged sequence. No current active-plan
replacement, no changed Order ID, and no automatic optimization.
There is no cross-system atomic transaction; the final read is the
last observable check before the synchronous pending write.

**Freshness blocker:** the exact workbook source checkout (346034e6)
was rechecked, including the explicit Send Checked Jobs producer,
updatedAt and Source_ID export. A later send does not establish that
a particular inspection assignment became new after deletion. A
provider-version fence alone cannot supply this missing authority.
The unmerged experimental automatic re-add path and its optional
server reservation metadata have been withdrawn from the draft;
the previously working explicit re-add confirmation and the existing
authorization/receipt/generation checks remain. This avoids speculative
schema metadata and extra provider calls on deletion, rather than
shipping an unverified feature or a dead mechanism. Client-asserted
freshness and speculative preflight are rejected by the existing HTTP
owner. No producer change authorized or made. Automatic re-add,
including during an unrelated conflict, remains blocked until a
trustworthy producer acceptance/assignment identity contract is
approved and verified. No inferred Order ID ordering or new services.

Tests: exact original head preserved, ordinary Sync lost-response and
pre-intent recovery, original head resolution, changed inbox between
verification and read-only stage and between verified permanent write
and stage, reviewed returning-address stale artifact rejection, forged
freshness rejection. Actual exporter/receiver fixture rerun preserves
both synthetic Order IDs and planning date; no live writes. Existing
17/17 workbook exporter evidence reused (producer unchanged).
No main or deployed candidate change; rollback candidate
pr293-3a46817 remains intact. Still a draft: final exact-head CI,
independent preservation, unresolved producer freshness/re-add isolation,
live environment prerequisites and reality gate, explicit Level 3
approval and operator acceptance remain outstanding.

Audit-correction focused tests: 150 passed, zero failures. Producer/receiver artifact SHA-256: 4c80a9e785030e1f4e6a4cc20456f383a667d6c4fc1ed2098ffb182fe510ea39.

## Authorized companion: original assignment timing evidence

Supersedes the prior withdrawal of the incomplete version-only proof.
Owner explicitly authorized the companion workbook export and this
integration. No producer import/commit changes or new workbook columns.
Workbook source inspection at 346034e6 confirmed Step 2 Imported_At
and new Job_Log commit Import_Date, with normal same-ID updates only
using the existing approved mutable-field list (neither date nor ID).
The optional v1 row assignmentEvidence contains exact orderId,
importedAt and acceptedAt; both are canonical original stored dates.
Missing, ambiguous, duplicate or invalid evidence is omitted at export;
oversize optional metadata is dropped rather than dropping any jobs.

Reintroduce only the previously reviewed same-reservation fence owner:
after an acknowledged canonical deletion, observe the pinned inbox
provider version and server time, storing one bounded optional
workbookFence in the existing reservation document. Reuse existing
owner/device authorization, pinned reads, revision, generation,
reference checks and exact receipt/replay. No new service, database,
credentials, permissions or permanent address schema. Require current
artifact digest, exact unique raw IDs and normalized/corrected identity,
later provider version, send after observation, and ALL IDs on the
returning stop to have original import and acceptance times strictly
after the conservative deletion observation, import <= acceptance <= send
<= server now. Server independently reads the exact governed artifact
and current correction record before dispatch while holding the
reservation; a browser claim alone is not authority. Old assignment
resend and mixed old/new stop, legacy, clock ambiguity, missing or
invalid evidence, absent deletion fence and changed artifact retain
review. Existing explicit confirmation remains for such cases. No
local address before confirmed removal-owner receipt; no prior
generation work/pin/notes restoration without approved correction
evidence. Re-read current inbox before re-add and after receipt before
staging; keep final isolated staging check and independent queue
recovery from eb47977. No automatic re-add while an unrelated queue
head remains: that combination still needs the targeted receipt
projection/recovery implementation. Do not claim the full batch closed.

Assumptions to verify in reality gate: actual workbook exporter is
authorized writer of exact pinned inbox, no alternate mutable writer,
healthy stored Date values and coherent server clocks, exact current
epoch and workspace, current reservation and protected reference
owner. New global observation is deliberately conservative (earlier
deletions/assignments may require review); no retroactive evidence
invented. Legacy automatic proof cannot be forged from a later send.
Extra provider reads only through existing owner on confirmed deletion
and explicit returning-address preflight/dispatch. No polling.

Prior 150/150 audit tests and full CI are historical, not final after
this change. Producer/reconciliation 43/43 and additional size test
1/1, FRN grouped focused 168/168 and actual Check Workbook Route
focused 1/1, actual cross-system fixture with real Send action and
exact two synthetic IDs through verifier passes; old per-assignment
timestamp rejected. No live writes or deployment. Final complete suites
on both runtime heads, independent preservation, real target
prerequisites and cross-system reality gate, remaining unrelated
conflict re-add acceptance, explicit Level 3 pre-merge authorization
and ordered receiver-first rollout outstanding. Prior deployed
candidate pr293-3a46817 unchanged. Rollback through protected prior
candidate and prior workbook source; settle marked queue entries first.

Companion workbook draft head: ce25e2f696a16b96bed7d24e6f0fc50001689255. Synthetic artifact SHA-256: f64855880f163f717dceb94cb795df6b4c5e9c61b26fac27b22de2cafa4dbd3a.

## Final development scope — automatic re-add conflict isolation

Authorized Level 3 change, baseline draft 85443314661ba0492904d8fd2d6618a06c80e88d.
Companion workbook PR #59 exact head ce25e2f696a16b96bed7d24e6f0fc50001689255
unchanged. No further workbook runtime, server storage, schema, permission,
dependency or infrastructure change. Existing server freshness/receipt
proof remains mandatory. Prior audit CI and focused results are historical
for changed runtime; reuse companion producer evidence.

Problem: a proven fresh returning assignment could not be restored while
one unrelated rejected field operation was pending, because the existing
readd receipt path projected the entire shared record. Implementation:
- Existing queue marker now also allows an exact single server-proof-bearing
  readd. Ordinary manual readds/deletes cannot use this exception. Retain
  the head bytes; exact retry must demonstrate definitive FIELD_CONFLICT
  before independent dispatch. The server still checks exact proof,
  current governed inbox, acceptance times, protected references,
  revision/epoch/generation, reservation, authorization and receipt.
  Definite WORKBOOK_FRESHNESS_REQUIRED removes only the non-local-mutating
  rejected tail. Unknown outcomes retain the original intent.
- Controller rechecks exact tombstone, absence or exact acknowledged next
  generation, unique full alias keys, no overlap with head identity or
  server ID, current scope, durable queue and busy projection guard.
  The receipt applies only its exact new generation, requires every field
  revision/value to match the receipt, uses a stable local ID derived from
  the durable operation UUID, and leaves all other local rows and pending
  head values untouched. Verify mapping before append; verify local
  readback before baseline persistence. Retry recovers exact same ID
  after loss of response or failed baseline persistence. No old generation
  pin/notes/work restoration, no new queue/journal or additional writer.
  Ordinary Sync can replay that exact tail independent of the current
  export; no route is staged by recovery. A genuine target-generation
  change, conflicting later edit, unknown write or ambiguity retains review.
- Existing app explicit Check Workbook Route re-reads the governed inbox,
  restores proven returning stops one at a time through the existing
  controller, then recomputes exact order/pay mappings from acknowledged
  local IDs. Verified current mapped live generations with complete
  exact-ID timing metadata on that reference may be included read-only
  alongside ordinary create/edit operations. This is not a generation
  migration or authorization to change a readded row; exact mapped
  generation, canonical identity, pin, source, latest tombstone lineage
  and uniqueness remain required. Legacy references keep the conservative
  existing restriction. Evidence-bearing background refresh cannot
  resurrect anything. Only a newer, still-current exact export may stage
  the complete pending route. No partial route staging; confirmed
  independent permanent saves remain saved even if later route staging
  must wait. Existing correction/busy checks and Start New Route
  confirmation retained. Active plan, both slots, work IDs, completion,
  Home and unrelated permanent data are not replaced.
- One definitively rejected edit/private head plus one independent tail
  at a time; genuine overlapping, multiple unresolved, uncertain,
  protected-reference or unproven cases still require existing review.
  No assertion of universal conflict isolation. Rollback requires
  settling marked durable queue entries or retaining the local recovery
  copy, then prior protected source/candidate pr293-3a46817.

Tests: initial affected suite 109/109; new targeted 5/5 includes actual
explicit app check containing returning/new/existing addresses during
a rejected note edit, exact pending Order IDs, unchanged active plan,
background/freshness refusal, lost response with later changed export,
failed local baseline persistence, overlapping identity/busy refusal.
Additional negative test confirms no substitution of a later deleted
generation for exact receipt. Final grouped focused evidence below.
Actual unchanged companion Send/collector/writer fixture produces
the exact artifact consumed by the real FRN parser/mapper, pending
writer and server validator; stale per-assignment evidence rejected.
This is fixture evidence only; no live writes, no deployment. Remaining
gates are final complete suites on both exact runtime heads, independent
preservation check, current target prerequisites and Cross-System
Reality Gate, explicit Level 3 approval, ordered receiver-first rollout
and affected real-device acceptance. No new development scope required
for the bounded approved independent re-add path.

Final grouped FRN focused tests: 175 passed, zero failures; root syntax/diff checks passed. Actual synthetic artifact SHA-256: 988915030452f65629c744b59a46cc66757aa463bb4579097656b8b6bb0463e2.
