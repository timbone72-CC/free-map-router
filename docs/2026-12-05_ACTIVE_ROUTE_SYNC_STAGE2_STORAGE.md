# Active route synchronization — Stage 2A storage and coordination

Level 3; baseline b3a58b4de03eb5d3c0918b8a2504b08de3b797ad
(merged Stage 1). Operator authorized this implementation batch. Explicit
pre-merge approval pending; live resource provisioning is not authorized
by this change. The shared-data policy still keeps routes local until
the full activation contract is approved and verified.

## Storage decision

Use a distinct owner-private app-owned Drive JSON record named
Field Route Navigator Active Route.json in the isolated candidate folder.
Keep the existing six resource IDs and shared address record unchanged.
The existing Firestore database continues to hold coordination metadata
only. No extra database, Cloud Run service, polling job, OAuth scope,
business payload in Firestore or independent route-history archive.
The rolling backup remains on its existing separate pinned file and
reservation. Manual local and cloud backup/restore remain independent
and available even when route sync is blocked. No automatic write to
the backup is permitted.

Reuse the established pinned, unique-file transport with a strict route
parser and the Stage 1 1 MiB limit. Reject collisions with any of the seven
existing files, folder or legacy workbook location. This is a proposed
storage target; no file has been created or registered.

## Cooperative atomic-write protection

Actual candidate shared-address and manual-library writers serialize on
the workspace manualWork reservation via fmr-shared-library-guard.js.
Use that same underlying Firestore CAS row, not a new route-only lock.
Verify the server-owned scope, resource pins, authorization, observed
base and exact replacement intent; read both route and shared address
records; prepare against the existing route engine's epoch/revision and
address generations. Acquire the row conditionally against the observed
version. Under the reservation, re-read and compare BOTH provider
versions and SHA-256 contents, revalidate all referenced generations and
authorization, then send at most one pinned route PATCH. Verify exact
target bytes and strictly advanced provider version, re-read the shared
address record, and release only this reservation. An exact no-op or
replay performs no PATCH; verify current references and stable idle row.
Reads expose owner-only route data without last-operation metadata and
fail if a reservation changes or a referenced generation no longer exists.

A lost response permits one pinned read-only confirmation, not a repeated
PATCH. Unconfirmed outcomes retain the durable shared reservation.
Only a private trusted recovery action, after independently confirmed
writer quiescence, can release it against the exact target or original
version and digest. No timer takeover, blind repair, unrelated lock
release, or automatic retry after an ambiguous dispatch. Recheck
authorization before disclosing a receipt. An unconfirmed route save may
temporarily block shared-address/library writes as well; it must not
block the independently governed manual backup.

This is serialized atomicity among cooperating writers, not a distributed
transaction across arbitrary external Drive clients. Before activation,
prove every authorized writer uses the same workspace reservation, pin
the private route file in server-owned resource claims, verify owner-only
permissions and exclusive writer isolation. Prevent out-of-band writers.
Stage 2A does not implement an HTTP endpoint, actual session/grant
binding, signed observed-route proof or replacement-intent verifier.
The injected trusted decision is an adapter contract, not authentication.
No activation on the basis of caller-provided booleans.

## Remaining required Stage 2B and later work

Implement the reviewed create-only private provisioning and exact
resource claim, fresh licensed-device/session/grant checks, protected
observed-base and replacement intent, and integration with actual
shared-address removal protection. The current address writer can still
delete an address referenced by a dormant route; this adapter refuses
to read/save stale referenced generations, but does not prevent that
deletion. Do not enable the service before the deletion guard and
recovery path are proven under the same lock. Verify actual owner/device
claims and deployment configuration before any provisioning. Initial
device choice, protected local remap, offline durable queue, gig/planning
projection, timing and backup-restore interaction remain subsequent
activation gates. No automatic whole-app restore, workbook submission,
or backup mutation. No workbook/router integration impact in this batch.

## PCL review

Current catalog main remains 4f4ea62969ba18cc0045791f94bad3c337e92f16
with 23 approved entries. No approved component supplies concurrent
Drive/Firestore storage or transaction coordination. PCL-0016–0019
are bounded backup diagnostics and additive review; PCL-0017's Node
byte-integrity comparison is compatible but does not replace the existing
transport, provider version checks, or authoritative digest ownership.
Avoid duplicate runtime integrity code/dependencies. Reuse existing
FRN transport, actual shared-library reservation, Firestore CAS and
Stage 1 engine. Use PCL-0022 v0.1.0 externally for complete base/staged
Git tree comparison of the four intended paths, with pinned SHA-256
ad3ec3d4157062e9359b2a47df96b4659f90e5652ce824f843a5728f28dbe1de
and test SHA-256
cad6cd8c8d089cdc9d8ea8270f758b340046b96161ca8d870d75733e4ce4b669.
Component tests 6/6 passed on the identical approved revision in Stage 1.
PCL-0020/21/23 remain diagnostic only; no change to trusted verifier or
branch protection. No new PCL admission; evaluate the reusable pieces
after independent verification and generalization.

## Verification and rollback

Nine focused tests use actual route producer/completion, shared writer
and shared-library guard with simulated provider and reservation,
including both contention directions, address and route drift, stale
clear, authorization, duplicate resource, lost reply, quiescent recovery,
actual Firestore reservation request shape and deleted-generation read
rejection. Assert independent backup bytes unchanged and no backup
writes. Existing transport coverage and final complete exact-head CI
plus independent feature preservation are required before merge.
No live data or cloud resources modified in tests. Rollback: revert the
four changed files; no live storage or route migration to undo.

## Reconciliation against PR #294 main — 2026-12-06

Owner authorized reconciliation of this inactive Stage 2A branch only.
Main baseline eec4c75545be946a8af355f275e7719dfbbee41d.
Preserve all current main code, including the post-deletion workbookFence
observation and its existing Firestore pending-only update mask. Transplant
only the original active-route transport and export into the current
fmr-drive-records.js; keep the existing route adapter unchanged. Update
the older conditional-create assertion to check both the original
precondition and the current pending-only mask. Extend the focused storage
fixture to exercise the actual Firestore store with a preexisting fence
across route acquire/release and verify backup bytes remain untouched.
No new fields, permissions, provisioning, runtime activation, service
wiring, workbook/router integration impact or live writes.
Previous focused results are historical; require fresh focused verification
on this reconciliation and final exact-head CI and independent preservation
before any approved merge. Baseline main full suite 1279; expected net
10 new storage tests, subject to actual suite results.
Rollback: abandon this branch or revert its inactive four-path diff;
the prior candidate and live workspace remain unchanged. Stage 2B
authorization, resource claim, deletion guard, timing and recovery
remain outstanding. Explicit Level 3 pre-merge approval not granted.

## Stage 2B — inactive trusted authorization, claims, intent and reference guard

Owner authorized a bulk development batch, not activation. Reconciled branch
baseline d174dad56401ef5db244842e1780d47fb7deeced; current main eec4c755.
Reuse workspace state, global resource claims, existing route.build and
permanentSync entitlements, approved devices, grant generation and HMAC
key ownership. Optional candidate-only activeRouteFileId may be registered
by the private provisioning store using a CAS workspace revision plus
create-only globally unique claim. Check exact six existing pins, shared
pin/claim, candidate scope, active licensed sole owner and no collisions.
No live claim, file, secret, scope or permission is created by this batch.

The inactive internal service binds current session and device, licensed
owner decisions, route/shared resource claims and current grant at every
storage gate. Read returns a scoped HMAC proof of the exact observed route
epoch/revision/digest. A separately prepared exact-operation proof binds
that observed base and exact proposed JSON bytes to the same device. It
does not establish human confirmation; the eventual UI must preserve the
existing explicit replace/clear confirmation before invoking this path.
Normal saves recheck the observed digest under the existing storage gate;
exact engine-verified replay is the only exception. No new public endpoint,
client code, or recovery command. No trust in caller-provided approval flags.

Inactive shared deletion reference check composes with the existing guard,
under its existing reservation and rechecks the pinned current route. It
permits unrelated deletes and rejects overlapping/stale references before
dispatch. It is an interim fail-closed boundary, NOT the final deletion
workflow: a coordinated recoverable exact-reference retirement must precede
activation so a confirmed delete never requires clearing the whole route.
No change to current live deletion or fresh-work re-add behavior.

Read surfaces: current workspace/claims, grant binding, route and shared
record. Write surfaces (fixtures only): candidate workspace optional pin
and global claim, single route record through existing reservation; no
backup, shared address or workbook writes from the route service. Existing
1 MiB record/operation bound, 128 KiB workspace bound and exact route
generation validation remain. HMAC proof contains no route history.
Uncertain dispatch remains existing reservation recovery; no new retry or
automatic lock release. Private Drive create/readback workflow, coordinated
deletion retirement, private recovery binding, device mapping, planning/
timing/gig support and UI intent/activation remain separately gated.
No workbook/router integration impact in this inactive slice. Focused
tests exercise real workspace store with simulated Firestore, trusted
service with actual storage/provider fixture, exact replay, tampered proof,
revocation, stale digest, and actual shared deletion guard. Main prior CI
1279; exact full suite required at final runtime head, not repeated now.
Rollback: discard this branch or revert this isolated change; no live
migration. Explicit Level 3 pre-merge approval remains pending.

## Stage 2B continuation — canonical retirement and private operator lifecycle

Owner authorized the next bulk development batch. Branch baseline
75b27fb8362147d7687c3ee544cd274ffd484207, main eec4c755. Replaces the
interim overlapping-reference blocker with canonical-first retirement:
the existing shared writer commits the authorized exact deletion and
its existing post-delete workbook fence. A separate internal maintenance
action derives only obsolete route references from the exact canonical
generation tombstones, preserves unrelated work, completion, both route
orders, pending work and unaffected Days, and uses the same pinned route
writer and existing reservation. No two-file atomicity is claimed. Until
retirement succeeds, ordinary route reads and writes reject stale
references; the future client lifecycle must request retirement before
reading/projecting a route and retry at safe boundaries after interruption.
Do not activate while this integration is missing. A fresh generation
never inherits the old route membership. No automatic replacement, clear,
workbook send, backup write, archive, or new reservation schema. An
unverified missing reference remains a conflict.

Private candidate-only runner fmr-active-route-private.js reuses existing
workspace CAS/global claims, scoped grant, owner-only Drive metadata,
bounded reads and pinned transports. Provisioning requires explicitly
reviewed exact shared-record digest, private folder and existing file
pins, no pending writes, sole licensed owner, exact workspace revision
and externally established writer quiescence. Creates only one empty
current-route record with the authoritative address epoch using a
generated ID; verifies exact bytes and metadata before claiming it.
Existing/ambiguous creation is inspection-only, never retry/adopt/delete.
Private reconciliation checks the existing registered pin and shared
claim, exact reservation ID, grant generation, workspace policy and
owner-only metadata. Separate private authority, no fabricated device
credential. Existing single-file base/target digest and version checks
distinguish confirmed save from unchanged base; recovery never repeats
an uncertain PATCH. The private job approval and quiescence environment
flags are operator attestations, not automatic proof of writer isolation.
Actual live resource configuration, quiescence, deployment and explicit
owner authorization remain future gates. No jobs or files created live.

Read surfaces: canonical shared record, route, private workspace claims,
grant binding and Drive metadata. Writes in fixtures only: one route
record, existing lock, private claim/workspace pin, and a single
create-only current route file. No existing backup, workbook handoff,
permission, service or historical storage changes. No workbook/router
integration impact while inactive; real producer/consumer acceptance
is required before activation. Limits remain 1 MiB route and 128 KiB
workspace; no new route data in lock metadata. Focused coverage includes
actual shared deletion, delayed delete/re-add, unrelated completion,
pending route, ambiguous retirement and recovery, duplicate create,
changed source/claim, and private approval failures. Baseline full CI
1279; exact final complete suite and independent preservation required
before any merge. Rollback: abandon branch or revert inactive additions;
no migration or live mutation to reverse. Explicit pre-merge approval
not granted.

## Stage 3A — inactive device mapping and durable offline route intent

Owner authorized next bulk development batch. Branch baseline c957f70,
main eec4c755. Reuse existing address controller serial lock and verified
mapping, canonical generation and projection baseline. No inferred identity
matches, ID creation, address writes or modifications to existing restore.
New opt-in mapping method verifies the complete applied address baseline,
no pending address operation or projection journal, and exact current local
and canonical groups. Online mapping verifies a fresh snapshot; offline
mapping uses only an existing verified baseline. Changes or ambiguity pause
rather than silently dropping route references.

Inactive browser-compatible controller translates only known stop-ID
locations in the canonical route history; it preserves the exact plan and
Day revisions, ordering, workbook IDs, pay maps, completion and pending
route, and proves inverse mapping. It refuses schedules, field-start
routes and manual-gig references until their dependent ownership and
projection contracts are implemented. It does not normalize away unknown
route data. Mapping uses the existing shared controller and local route
history writer. No local address, planning, gig, Home, setting, or backup
changes. No browser script loading, public asset registration, API wiring,
timers or event listeners yet.

Scope-bound record uses existing IndexedDB store and Web Locks adapter
contracts, one acknowledged base digest and local digest, at most one
pending exact operation or one inbound projection journal. Explicit initial
review chooses keep local or adopt shared; neither choice happens implicitly.
Capture preserves local work already saved through its existing owner,
including offline completion; reconnect prepares exact intent, persists
proof before dispatch, and verifies the exact receipt and readback before
clearing the pending item. Exact retry preserves operation bytes; newer
local work is never overwritten. Divergent or changed remote work blocks
dispatch. Explicit reviewed shared adoption is available for unsent intent
or verified receipt, never possible dispatch without receipt. No blind
clear, automatic history archive, or retry after unknown newer remote state.
Inbound projection persists a recovery journal before using the existing
route history writer with an exact local check. Reconnect verifies current
remote target before recovery; a changed target or mapping pauses for
review. No independent background worker.

Verification: actual shared-controller mapping fixture, canonical engine and
actual local route model in two synthetic ID spaces, offline completion,
lost receipt exact retry, interrupted journal recovery, stale competing
edit and explicit reviewed adoption. Synthetic transport does not establish
real HTTP or live device acceptance. Bounds: 1 MiB route/operation, 5000
references, 3 MiB device state. Remaining: wire actual authenticated
transport, storage/cache lifecycle and all local write owners; complete
timing, planning and gig projection; ensure confirmed-deletion lifecycle
and mapping retirement coordinate with local route owner; recover ambiguous
older receipts and superseded inbound journals without losing local work.
Actual IndexedDB restart and multi-tab concurrency acceptance remain
required. No workbook/router integration impact while inactive; actual
cross-system acceptance before activation. No live resource changes.
Exact final full suite and independent preservation required before merge.
Rollback: abandon inactive branch or revert this slice. No live migration.
Level 3 pre-merge approval remains pending.

## Stage 3B — current-plan work dependencies and portable timing foundation

Owner authorized the next related development batch. Branch baseline
d11db5a22b774eec6d4c7d37d5a10251e9c1514b; main eec4c755. Use the
existing gig-contract, work-item-planning, route-work-planning,
route-history and Google route basis owners. The inactive route engine
accepts an optional exact work bundle under its existing bounded record,
operation, receipt and revision protocol. The bundle contains only gigs
and planning for exact current-plan, pending or completed work references.
Require all referenced gig occurrences with matching stop IDs; reject
duplicate records, malformed or normalized-away values and unrelated
work. Existing route-only payloads remain readable; once work is present
a route-only update cannot silently discard the bundle. Canonical
reference retirement retains only surviving dependencies in the shared
current plan. It does not delete independent local gig/planning records,
permanent properties, templates, recurrence or job history.

Pure work adapter captures, validates, maps and previews exact current-plan
dependency differences. Explicit reviewed adoption compares the exact
difference list again; no automatic timestamp or revision winner. Preserve
unrelated local gig and planning rows, including when their work leaves
the current plan. A conflicting immutable gig creation identity is refused.
No actual local gig/planning writer is wired. A future device controller
must journal the coordinated route/gig/planning projection, respect
existing local owners and protect concurrent edits; this is still a
blocking activation gate.

Pure timing adapter reuses actual Google basis builder, local route
instant resolver and route planning projection. It binds exact canonical
stop order, verified saved Home and pin inputs, service durations, Home By,
preferred finish, time zone and toll policy to a SHA-256 compatibility
digest. The optimization owner must capture the digest at accepted
optimization time after its existing input recheck; recomputing only at
upload does not establish original input integrity. Capture checks that
digest and the existing exact local schedule basis, visits, service
duration and time bounds. Transfer result contains canonical visit IDs,
schedule metrics/times and digest, not the raw basis or location fields.
Destination reconstructs the basis only with matching trusted current
inputs. The digest is a compatibility check, not authorization or proof
of provider provenance. Field-start schedule transfer remains blocked.
No schedule clearing, reoptimization, live tracking or GPS origin
serialization. The existing engine still rejects embedded local schedule
basis, and the device adapter still refuses unsupported work/timing until
the complete portable record, actual authenticated transport and
journaled projection are connected. Independent manual-gig sync beyond
the current route remains outstanding, not replaced by this bundle.

Read/write surfaces: pure modules, inactive engine/retirement and fixtures
only. Existing 1 MiB route record/operation and reference bounds remain;
work list limit 10000, constrained further by the current-plan and payload
bounds. No new provider scopes, files, jobs, endpoints, assets, local
storage writes, backup changes or live data. No workbook/router runtime
integration change. Verify exact full suite, independent preservation and
real cross-device integration before activation. Rollback: revert this
inactive slice or discard draft branch. Explicit pre-merge approval
remains pending.

## Stage 3C — authenticated transport and opt-in device lifecycle

Owner authorized continuation of bulk development. Starting branch
610e3ee1eee2aaf46f691258dc61912106e7115c, main eec4c755.

Connect the inactive route service to the existing workspace business
and HTTP admission owner. Four exact operations: read, prepare intent,
save, and canonical-reference retirement. Use existing device/session
authentication, same-origin and CSRF checks, separate sync read/write
rate lanes, bounded request bodies, signed observed base and exact intent,
and existing shared writer reservation. Revalidate current session and
workspace authority within the route storage path. No client-selected
owner, file, reservation, admin action or provider credential. No
public provisioning or private recovery endpoint. Errors retain local
work; no retry of an ambiguous write except the existing exact-operation
protocol. The browser transport uses the existing serialized workspace
connection. No new authentication mechanism, permission, token store,
service or provider scope.

The runtime factory composes the existing device route controller with
the supplied IndexedDB store, Web Locks, verified address controller
and route-history storage owner. The opt-in lifecycle serializes explicit
owner local-commit notifications and coalesces incoming refreshes.
Reconnect, focus and visibility can refresh a joined device; they never
automatically join, choose a conflict winner or capture an arbitrary
local edit. Offline owner notifications retain pending intent. A second
local edit while pending is preserved locally for review. No new polling
interval. Healthy route reads no longer dispatch redundant retirement
requests; only the specific canonical reference conflict can request
retirement and then re-read.

Activation hold: configured runtime explicitly rejects any active-route
mode other than disabled. No live startup mount, asset registration or
deployment. Test-only service composition requires the existing shared
service and explicit cooperative reservation. Before enabling, integrate
the configured service with the actual shared guard and the protected
local write owners. Journaled multi-owner application of work/timing
dependencies, independent manual-gig sync, reviewed join/conflict UI,
deletion lifecycle coordination, superseded uncertain receipt recovery,
and real browser/device acceptance remain blocking gates. The route
controller still rejects unsupported timing/work dependencies rather
than losing them. No changes to workbook integration or backup.

Focused tests: actual auth ingress, bounded body, CSRF, rate lanes,
session revocation, browser operation allowlist and serialized bridge,
exact intent and replay through real storage with a simulated Drive
provider, and end-to-end runtime composition across two fixture devices
including offline capture, reconnect, canonical ID projection and no
extra retirement request or backup write. 76/76 passed. Not a live
HTTP or phone test. Exact full-suite and independent preservation
verification remain required at final head. No pre-merge approval.

## Stage 3D — protected local work projection and independent gig CAS preparation

Owner authorized the next bulk development batch. Starting branch
318d9cd355fc9fb2b7b63bf6879325ce92f70b4d, main eec4c755.

Extend existing manual-gigs.js and work-item-planning-runtime.js owners
with strict storage reads and exact before/after application methods.
Refuse invalid or normalized-away saved data; gig owner refuses pending
gig mutation, draft editing or permanent library synchronization and
requires all target addresses already exist. Projection does not call
property capture, recurrence, route inclusion, backup restore or remote
library writes. Actual owner cache and persisted bytes are checked.
New inactive local work journal uses existing store/locks interfaces.
Preview exact changes and bind review to the full local before digest
and trusted fresh route target; persist a single bounded before/after
journal before the first write. Recovery revalidates the exact remote
target and every owner value, then applies only before values through
existing gig, planning and route writers. Unknown edits pause; no
blind rollback, duplicate gig or implicit data discard. No atomic
multi-key localStorage transaction is claimed. Journal is cleared
after exact readback; it is temporary recovery data, not route history.
One 3 MiB journal maximum, 1 MiB current target maximum.

Extend existing route mapper with separate explicit work-aware mapping
methods, reversible exact canonical generation and occurrence identity.
The old route-only method/controller still fails closed on work payloads.
No device mode is enabled by this change. Before activation the single
device controller must own the work projection lifecycle and acknowledged
base, ensure existing local writers respect a pending journal across tabs
and restarts, refresh cached route/UI safely, reconcile excluded gig
membership flags, and coordinate actual address deletion and portable
timing dependencies. The trusted verifyTarget callback is an integration
contract, not itself a fresh authenticated transport implementation.

Independent gig preparation is an inactive pure per-occurrence compare-
and-set validator, separate from route order. It compares exact reviewed
before row with authoritative current row, preserves unrelated changes,
requires exact live address generation, refuses active/referenced gigs
and route membership changes, requires explicit deletion approval, and
requires exact collection revision for creates to prevent delayed create
replay after deletion. It does not interpret equal target as a receipt.
No tombstone/archive or new cloud storage. No existing permanent property
or template schema change. Remaining: determine trusted canonical
occurrence persistence using existing governed writer ownership, bind
current scope/route refs and exact receipt/retry to it, connect independent
gig offline intent and planning lifecycle. Do not assume this validator
alone implements independent sync.

Verification: actual browser gig/planning owners in VM, existing route
model, exact review, interrupted planning write, changed remote target,
changed local record, corrupt local storage, unrelated record/backup and
library preservation, canonical work roundtrip, independent mutation
conflict, stale creation and generation guards. No real browser/device
acceptance or new live writes. Runtime activation remains hard-disabled,
no new file provisioning, endpoints, cloud permissions or polling.
Rollback: revert inactive slice; no live migration. Exact complete suite
and independent preservation verification remain required at final head.
No pre-merge approval.

## Stage 3E — governed independent gig persistence and unified inbound review

Owner authorized continuation of bulk development. Starting branch
776724f48115ece4ca8f45c68f5007cbed4b4e60, main eec4c755.

Keep a distinct bounded independentGigs collection in the single current
active-route record, not a new file, service, route archive, permanent
property library or template schema. Server owns the collection. Route
replacement/clear cannot supply or overwrite it. Reuse existing signed
base/operation intent, authenticated service, revision, shared reservation,
pinned Drive transport, exact last-operation retry, confirmed readback
and private reconciliation. New gigIntent operation is a single exact
create/edit/delete, not a bulk replacement. It binds the current record
revision, canonical address generation and before row. Trusted storage
accepts an explicit signed delete intent, not a caller approval flag;
the actual user-confirmation UI remains to be connected. No implicit
deletion by omission. An outdated operation cannot recreate deleted work.
Canonical reference retirement removes independent occurrences only
with exact authoritative address tombstones, including when no active
route exists. It never transfers a gig to a new generation.

A normal route update cannot overlap an independent occurrence or silently
drop a previously routed occurrence. This is a deliberate inactive
activation hold until explicit atomic membership transfers are supported;
it is not an acceptable final route-clear or route-replacement workflow.
Existing live behavior remains untouched. No claim of operational
independent gig sync or full route lifecycle acceptance.

Unified device mapping validates both current-plan and independent
occurrence identities and canonical generations. Inactive explicit
review runtime connects the existing address mapping, authenticated
transport contract and actual local gig/planning/route projection
journal, re-reads the exact remote target before apply/recovery, and
preserves unrelated local rows. Independent inbound upserts require
exact reviewed differences and matching immutable creation/stop
identity; absent remote rows never imply local deletion. Legacy
nonempty plans without work metadata require review, not empty-work
adoption. Existing route-only controller still refuses work-bearing
records. This new opt-in review path is not an automatic synchronization
mount or replacement for the durable outbound controller.

Remaining blocking gates: integrate unified inbound projection with
the sole device outbound queue and acknowledged base; explicit atomic
membership transfers that preserve all existing route replacement,
clear and workbook-start behaviors; acknowledged independent deletions
and offline intent; portable timing and its local owners; cached UI
refresh and inter-tab writer discipline; superseded uncertain receipts
and recovery; configured service/asset/mount integration; actual
cross-device verification. Independent manual-gig planning outside
the route still needs its storage ownership contract. No new permissions,
cloud resources, data migration, polling or live writes. Rollback is
discard/revert the inactive branch slice. Main and live candidate
unchanged. Focused combined suite 241/241 passed, including authenticated
fixture persistence/replay, route clear preservation, stale-create
rejection, tombstone retirement, overlap/exit protection, exact mapping,
fresh target checks and actual local owner projection. No full-suite
or independent preservation approval yet. No pre-merge authorization.

## Stage 3F — atomic gig membership and unified outbound queue

Owner authorized next bulk development batch. Starting branch
b1fd78e39c1449a062e099cd2c17af12890413a7, main eec4c755.

An explicit signed route operation can include the exact set of gig
membership transfers. The server independently derives the required
set from the observed route and independent collection. Enter transfers
require the same occurrence ID, creation identity, canonical stop and
generation, business details and planning; only route membership and
the owning toggle timestamp may change. Exit transfers preserve the
existing exact occurrence and planning in the independent collection.
The exact local owner timestamp may accompany an exit. No duplicate
occurrence, transfer by omission, unrelated edit, or loss of saved gig
data. Existing routed occurrence identity is protected. Old operations
without required explicit transfers still fail closed. Canonical
address tombstone retirement remains a separate path. Independent rows
accept an optional exact gig planning record (or explicit null);
older rows without that field convey no planning deletion intent.
No new cloud file, scope or historical route data.

The existing device queue dispatch routine is shared by the inactive
route-only and unified modes. Unified outbound state uses the same
device key and Web Lock; incompatible state versions refuse migration
or simultaneous ownership. One bounded current acknowledged canonical
payload, its digest, local owner digest, and at most one exact pending
operation are overwritten, not accumulated. The existing local projection
journal remains a temporary separate recovery boundary. An exact
reviewed inbound projection or its confirmed recovery establishes the
acknowledged base; recheck target and owner readback before acknowledging.
Outbound route capture derives the exact current work bundle and required
transfers from existing local owners and acknowledged membership. Explicit
single-gig intent capture maps its exact before/after values and live
generation, rejects unrelated governed row/route divergence, and never
infers creation or deletion from a whole local collection. A transfer-out
requires the actual owner to reflect deselection and its timestamp.

Offline capture performs no network write. Resume uses the same signed
intent and receipt sequence as the route-only controller, persisting proof
before dispatch and receipt before final readback. Verify exact committed
revision, digest and expected canonical payload before clearing the
pending item. Lost response repeats the identical request only; newer
local work is reported and retained. Stale remote base or unknown later
receipt remains review, not a blind overwrite. Inbound review cannot run
over a pending outbound intent. No automatic mount or event hookup.

Limits remain 1 MiB payload/operation and 3 MiB device queue state.
Focused combined regression: 243/243 passed, including actual
authenticated service + storage fixture, offline gig create, exact lost
receipt retry, membership in/out with planning preservation, invalid
transfer rejection, current record/backup preservation and existing
address/route/workspace suites. Fixed an initial offline-entry check
to reject before requesting online address mapping. No live acceptance.

Still required before activation: existing UI route-clear and workbook-start
selection semantics must be reconciled with explicit transfer capture;
actual local write-owner notifications, portable timing, independent
remote deletion projection with acknowledged provenance, conflict/review
controls and superseded receipt/journal recovery, inter-tab writer
discipline, configured runtime/asset mount and real-device validation.
The unified runtime is an opt-in fixture-tested path, not the live
configured runtime. No automatic conflict winner. Full exact-head suite
and independent preservation check still required. Main/live unchanged.
No provisioning, permission changes, merge or deployment authorized.

## Stage 3G — portable timing and explicit UI owner connections

Owner authorized next bulk development batch. Starting branch
4012d4c69cba32e059ddc2cc73244e8cb6505111, main eec4c755.

Keep the accepted Google schedule's local basis on the originating
device. An optional optimization-time observation digest is derived
from the prepared saved Home, destinations, service seconds, day time
context and toll choice after the existing provider-response context
check. Recheck the exact prepared context after computing the digest,
before accepting the route. Both local normalization layers preserve
the optional observation. No change to the local optimizer when the
inactive timing module is not loaded. No automatically paid optimization,
GPS-origin capture or field-start schedule transfer.

Portable route capture validates the original local observation and
current exact inputs, then translates the schedule visits and basis
digest to canonical IDs. The shared record has a bounded timing array
keyed by exact current Day IDs; no raw Home, pin coordinates, local
basis key or local observation stored in that array. Server validates
exact row shape, order and chronology; compatibility is not provider
provenance. Destination projection reconstructs its local schedule and
observation only if exact current inputs and incoming work planning
match. Missing or stale observation, unsupported field-start route,
or incompatible target pauses rather than silently removing timing.
An older route update cannot omit an established timing field;
explicit timing invalidation uses an empty array. Canonical retirement
retains unchanged Day timing rows only. Unified capture and projection
reuse the existing acknowledged record and local journal.

The existing app bridge supplies copied saved timing context and
projection busy gates; no new location request. Explicit completed
workbook-start, entire-plan clear, Done/Navigate Next, Google Optimize,
Google insertion, gig-membership and planning-save actions notify an
optional owner coordinator. Notifications occur only after the owning
write; missing or failing notification does not undo local work.
The opt-in coordinator serializes supported action notifications,
captures via the existing unified queue and drains only when connected.
Independent planning outside the current route remains explicit review.
No global listener, automatic mount, second queue, or capture of
intermediate startup/restore writes. Other UI write paths, independent
gig action integration, clear/start membership flag reconciliation,
acknowledged independent deletion projection, unresolved/superseded
receipt and journal recovery, inter-tab discipline, and configured
runtime startup remain activation gates. Existing live field-start,
backup, route and gig behavior is not replaced.

Full local regression after installing existing locked dependencies
in the isolated temporary checkout: 1335/1335 passed, zero skips or
failures. No dependency version or lockfile changes. Initial focused
test found observation dropped by the Day normalizer; fixed both
normalization layers. Initial full run found optional notification
helper was not available in isolated function fixtures and dependency
modules were absent; corrected the owner calls and installed locked
dependencies before the passing full run. Syntax checks passed.
No live device acceptance, provisioning, infrastructure or permission
changes, activation, merge or deployment. Final exact-head CI and
independent preservation approval remain required before merge.

## December 8 consolidated inactive checkpoint

**Level 3. Development evidence only; not merge-ready, not activated.**

Owner-directed Phase 2K Package 3 continuation on December 8 follows the
protected hold release in #308 and checkpoint reconciliation in #309.
Retain the existing draft #284 (prior head
`9a3c6f7a96833c8e41990ca4435304f80b2857ad`) and reconcile main at
`c4a164fd9b49360574ae89988f566c46219f0220`. The owner authorized essential
Desktop Commander calls for this package only beyond the previous usage
threshold. No Level 3 pre-merge approval or live activation is inferred.
All accepted deferments remain open; the three natural Package 2 field
checks are explicitly deferred, not waived (see #294 discussion).

### Scope and ownership

- Preserve one authoritative private current-plan record, existing approved
  workspace/device authorization, signed observed-base/intent proof and
  shared manualWork reservation. No additional service, permission, timer,
  historical route archive, or competing route owner.
- Unified runtime and current-plan work owners: explicit route/gig/planning
  capture, exact membership transfers, independent selection clearing,
  retained selection on whole-plan clear, routed edits and routed deletion.
  Deletion is a signed explicit transfer, not inference from a local missing
  row. Receiving projection derives absence from the newer authenticated
  governed collection and the exact acknowledged prior occurrence; check
  the current local row, planning and address generation. Retain saved
  addresses and planning. This is not a new gig tombstone or historical
  identity registry.
- Local projection and existing IndexedDB adapter: exact reviewed targets,
  interrupted/superseded journal recovery, and atomic journal clearance
  with durable device acknowledgment. Reuse exclusive startup ownership
  and protect startup/backup restore against unresolved recovery. Keep the
  rolling backup independent and preserve its existing conditional clear.
- Workspace startup/UI: dormant assets, review controls, exact explicit
  first-device route publish only for pristine revision zero, verified
  incoming changes, retry of exact pending saves through existing refresh
  lifecycle, and narrow pending display-field isolation. No automatic
  joining, overwrite of unacknowledged local work, or new polling service.
- Workbook reception remains explicit and pending-only until Start New
  Route. Do not modify the workbook, its source data, export schema or
  Drive file pins. The changed receiving/sync workflow still needs the
  affected Cross-System Reality Gate before any merge or deployment.

### Evidence at this checkpoint

Existing focused development runs were followed by one complete local
checkpoint suite: **1357/1357 passed**, no failures or skips; all root
JavaScript syntax checks passed. Node v22.23.5; reused the original
checkout's installed dependencies after comparing both package.json and
package-lock.json byte-for-byte. A prior run in the temporary worktree
could not load 13 suites until those existing dependencies were supplied;
that earlier failed run is not claimed as passing. The final routed
removal focused run passed 43/43. Test coverage includes authenticated
storage fixtures and simulated interrupted/reopened/receiving device
checkpoints, not actual multi-device browser acceptance.

### Explicit unresolved gates (do not merge or enable)

- Address-changing gig edits and historical local-only gig migration need
  a separately reviewed exact old/new identity and stale/replay design;
  do not loosen the present identity guard or silently publish old work.
- Full offline multi-action intent coverage, routed/independent edge
  cases, safe isolation beyond verified display fields, and actual browser
  mount/startup, transaction, recovery and approved-device soak evidence
  remain to be independently evaluated. Focused passing fixtures are not
  proof of all owner paths or the final acceptance contract.
- Preserve Package 2 deferrals and #308 recovery-audit limitations. Reuse
  existing exact-head CI and independent preservation publisher; satisfy
  affected workbook reality gate, Level 3 explicit pre-merge approval,
  and applicable candidate acceptance before activation. The startup
  activation constant remains false; no live provisioning, configuration,
  release or data change was performed in this package.

Rollback before merge: retain prior draft head and main reconciliation
parent above; use a reviewed corrective commit on the existing draft, not
force push. No production rollback or private-resource deletion is needed
for this unpublished checkpoint. Re-evaluate any later deployment and
rollback against the current release contract before activation.

## Runtime correctness follow-up — inactive draft

Baseline `cfac1f017758acfd04c11c16e8c66e4fb066b8aa`; its Verify Contract
and App CI run 48226526526 succeeded, but no independent preservation
status was published. Owner authorized continuation, not merge/activation.

- Rehydrate the actual route owner and render the verified stored target
  while the projection guard is held, before the atomic acknowledgment
  and journal clear. Presentation failure retains the journal; recovery
  refreshes without repeating already committed owner writes. Address
  deletion review now prevents concurrent route projection.
- Ordinary incoming/review reads with no pending operation or journal may
  invoke the existing authenticated canonical retirement operation once,
  only on a definite ROUTE_SYNC_REFERENCE_CONFLICT. The trusted server
  still proves exact tombstones under the existing reservation. No automatic
  local adoption of changed work, pending operation replacement, or new
  timer/service. Actual address-owner reconciliation of retired gig
  generations remains incomplete; missing mapping evidence fails closed.
- Consecutive eligible offline route-only changes may replace one UNSENT
  operation only if proof and receipt are absent, its exact non-route
  digest still matches, routed work metadata is unchanged and no membership
  transfer is involved. The optional digest is bound into the durable
  intent checksum. Previously stored intents without it remain readable
  but cannot coalesce. Signed/possibly dispatched requests retain exact
  replay bytes. Mixed gig/planning actions and changes after dispatch
  still require a durable multi-action design; no silent upload claim.

Focused tests: initial 44/44; expanded suite 45/46 with one test-only
source-locator error; corrected locator passed 1/1. No outstanding observed
focused failures. Authenticated storage fixtures exercise retirement and
offline coalescing, and VM evaluates the actual bridge method. These are
not browser/device acceptance or a new full exact-head CI result.

Keep draft and activation constant false. All prior blockers, accepted
field deferments and final integration/independent checks remain; no
production data, resource, permission, workbook or release change.
Rollback through a reviewed corrective commit on this draft only.

## Durable multi-action offline follow-up — inactive draft

Baseline `7570e3e33e04d4366580d12efa0908f5a67df4f1`. Operator
requested the next development batch, not merge or activation.

Reuse the same scoped device record, lock, IndexedDB store, reservation,
server authorization, observed-base and receipt protocol. An optional
ordered unsigned tail retains later exact actions in that device record;
no second queue, cloud schema, service, timer, or credential. Each entry
binds its exact operation, expected result digest, local digest and
sorted local work/history evidence into the existing intent checksum.
The predicted prior payload/revision is solely local validation evidence,
never a server-issued token. Reconstruct and validate the entire chain on
read. Promote the next entry only with exact authenticated head receipt
and verified readback, persisting acknowledgment and promotion together.
Preserve signed head bytes and exact replay after ambiguous dispatch.
Drain is bounded and uses the existing reconnect/retry owner.

Deferred gig/planning events must reverse to the prior local evidence;
no unrelated local row or unexplained route change is accepted. Eligible
route-only changes require unchanged local work and no membership
transfer. Existing unsent head coalescing remains. A competing remote
revision stops dispatch, retains the tail, and requires exact review;
explicit shared adoption shows every queued operation and warns those
intentions are discarded rather than uploaded. Unknown signed outcomes
remain blocked. Existing restore guard recognizes the retained head.

Development bound: one head plus eight later operations, subject to the
existing 3 MiB device-state limit. Excess local changes are retained but
not acknowledged; no overwrite of earlier intents. This bound is not a
final approved field-capacity policy. Rapid owner events that have not
been durably captured, deferred membership-changing/deletion/move
transitions, full address-retirement reconciliation, historical local-only
migration and real browser/approved-device acceptance remain activation
blockers. Do not infer all local work synchronized from a drained queue.
Older pending entries without the new evidence remain readable but
cannot accept a deferred action without the required evidence.

Verification: previous focused suite 46/46; expanded 47/47; final
strengthened mixed sequence 1/1, including two interrupted dispatches,
reopened runtime, exact signed replay, gig/planning/route sequence,
unrelated edit and tamper rejection, capacity overflow, known superseded
head review and preserved backup. No full new exact-head CI result or
actual device acceptance claimed. Existing protection and all accepted
Package 2 field deferments remain. No live data, resource, permission,
workbook, configuration or release changes. Keep activation false and
PR draft. Rollback through a reviewed corrective commit on the draft.

## Independent gig identity and pristine migration follow-up — inactive draft

Baseline `b4b6860509aeb6cf943adb644715afda89e21010`. Operator requested
continuation, not merge or activation.

- Independent, unselected gig moves use an explicit `move` intent in the
  existing signed per-occurrence CAS protocol. Preserve ID, creation time,
  and planning; verify exact previous row and collection revision, old
  and new live address generations, and absence of routed references.
  Generic edit retains the original stop/generation identity restriction.
  The actual manual gig edit notification already provides before/after
  evidence; no second writer, service, permission, or local identity
  replacement. Receiving projection derives exact prior-row movement
  evidence from the acknowledged collection and authenticated newer
  target with both generations mapped. Reject conflicting local rows or
  unknown identities rather than overwrite them.
- Explicit initial migration review is available only before this device
  joins, against the pristine revision-zero shared route/gig collection.
  Show the exact route, eligible unselected local occurrences with their
  planning, and excluded rows. Recheck exact review and authenticated
  base before persisting the complete ordered queue in one device-state
  write. Existing signed creation checks and verified head promotion
  govern each upload. Preserve retained workbook export watermark even
  when the local plan has no stops. Excluded rows remain local. The
  existing bounded queue/storage limit applies; no implicit batching
  across a non-pristine collection or blind historical import.

Verification: original focused suite 50/50; expanded independent and
actual authenticated storage suite 28/28; additional retained-watermark
scenario 1/1. Fixtures verify old/new generation checks, ordinary edit
restriction, stale revision and replay rejection, exact reviewed initial
migration, stale local review, signed lost-response recovery, receiving
projection, unrelated work and backup preservation. Not actual browser
or approved-device acceptance; new exact-head CI remains outstanding.

Remaining activation blockers: routed/selected gig moves need exact
Day, timing, completion and route-membership transition evidence; an
established shared collection has no durable historical gig deletion
registry, so missing rows alone cannot authorize historical import.
Do not weaken those guards. Initial migration is limited by the temporary
queue capacity; more extensive reviewed migration needs a safe bounded
workflow. Prior offline capture/membership, address retirement,
workbook reality, independent preservation, and browser/device gates
remain. Preserve accepted field deferments. No live data, workbook,
configuration, infrastructure, permission or release changes. Keep both
activation holds and the PR draft; rollback through a reviewed corrective
commit on the draft only.

## Routed occurrence identity follow-up — inactive draft

Baseline `2db774ed15945ef12df80e253400a7864cbea64d`. Operator requested
continuation, not activation or merge.

The existing manual-gig remove/add toggle targets the active Day and
cannot prove preservation of the original Day. The route-history owner
now provides a deterministic exact routed move preparation using the
original occurrence's single Day and original Google/Basic membership.
Keep the plan ID, active Day, exact workbook IDs/pay, unrelated work and
other Days/completions. Replace a removed gig-only stop in place; insert
next to the source if unrelated work remains there. Existing destination
membership keeps its order. Invalidate affected slot timing only. Preserve
pending workbook state. Reject completed occurrences, ambiguous membership,
field-origin routes, destination standalone conflicts, and destination
membership on another Day rather than rewrite those facts.

The configured manual-gig owner uses this preparation before writing;
legacy/dormant behavior is unchanged. The existing signed route operation
carries one explicit `move` transfer. Trusted save rederives the exact
transition, checks both address generations (including a source absent
from the next route), unchanged unrelated generations/work/planning,
and retained timing outside the affected Day. Ordinary route replacement
cannot move a routed occurrence. Receiver requires the acknowledged
prior row, both live generation mappings and matching local planning
before changing its address. Existing queue, lock, reservation and
receipt authority remain. No new service, resource, permission or
parallel writer. A routed move behind an existing pending operation
still requires exact deferred route-delta evidence and is not accepted
by the current tail capture guard.

Focused evidence: initial existing suite 51/51; new signed storage and
multi-Day tests 2/2; strengthened actual unrelated completion/cross-Day
boundary test 1/1. Initial new test incorrectly expected full transition
validation at intent signing; corrected to exercise the trusted save,
which rejects the implicit move. The fixtures verify existing locked
planning, exact workbook preservation, original non-active Day,
unrelated completed work, rejection of completed/cross-Day moves, and
acknowledged receiving projection. Actual browser/manual UI write and
crash-boundary acceptance remain unverified. Local gig/history writes
are still separate owner writes; failure rollback is limited to the
unchanged prior history case. Do not claim atomic local persistence.

Remaining identity scope: established-collection historical migration
cannot be made generally safe from current collection absence; durable
historical identity/deletion evidence would expand the existing storage
contract and needs a separate owner scope decision. No implicit import
or permanent history registry introduced. Preserve prior queue capacity,
rapid capture, retired-generation, integration, independent preservation,
and field acceptance blockers and accepted deferments. Keep draft and
activation false. No live data, workbook, deployment or infrastructure
change. Rollback through reviewed corrective commit on draft only.

## Offline capacity, capture and recovery integration — inactive draft

Baseline `29041619b546801100d94b30964792c0e942fed1`. Owner requested
continuation, not activation or merge.

- Increase the existing scoped device record's queue capacity from nine
  to 64 operations (one head and up to 63 unsigned entries), retaining
  the existing 3 MiB record and 1 MiB operation bounds. A single drain
  processes at most 16 operations, retaining acknowledged progress and
  the next exact head atomically. Existing refresh/reconnect owner retries
  remaining work; no timer or second queue. Report partial drains as
  pending, not synchronized. Actual available count depends on payload
  size; 64 is a development bound, not a guarantee for every route.
- The existing writer gate now reserves a synchronous capture boundary
  on an explicit owner notification until its exact intent is durably
  staged (or capture fails). Competing ordinary writes and projection are
  refused during that boundary. Release before that event's outbound
  transmission. A new capture can still wait behind an existing network
  operation or busy address owner; a user may need to retry a blocked
  action. Do not characterize this as unrestricted rapid-action support.
  No new write-ahead queue: abrupt termination before intent staging can
  leave unacknowledged local changes, which remain saved and require review.
- Restore boundary now compares the exact durable local work digest to
  the acknowledged device digest as well as checking the pending head
  and projection journal. Do not let a restore overwrite an unacknowledged
  local commit merely because no pending intent exists. Startup check
  uses canonical route-history version 7 and existing owner storage keys;
  invalid/unknown evidence fails closed. No restore behavior change when
  route sync is dormant.
- Deferred routed move may include the actual owner's exact before-history.
  Reconstruct and compare the previous local evidence to the queue tip;
  derive the same deterministic move and exact canonical transfer. Reject
  missing/tampered evidence, preserve the earlier signed/unsigned head,
  and retain all existing Day/completion/generation safeguards. Other
  deferred membership/clear/delete transitions still require exact proof.

Focused verification: 62/62 passed, including 64 queued operations,
capacity overflow retaining earlier work, four bounded drain passes,
lost-response replay, deferred routed move and tampered prior-history
rejection, synchronous capture exclusion and release before send, partial
queue reporting, and restore rejection over uncaptured local work. These
are local authenticated storage and owner fixtures, not actual browser
or device acceptance. The capture boundary is deliberately conservative;
verify all actual owner paths, busy lifecycles, user-facing retry behavior,
crash boundary, capacity/byte-limit usability and automatic continuation
before enabling. Established historical migration, broader conflict
isolation and retired-generation reconciliation remain unresolved.
Keep all prior accepted deferments and final gates. No activation,
merge, workbook, private live data, resource or deployment changes.
Rollback via reviewed corrective commit on the draft only.

## Consolidated integration corrections — inactive draft

Baseline `e4bd350508b81f28d423779e619bfbd6c819348b`. Exact baseline
Verify Contract and App run 48229796321 passed. Independent preservation
status was absent. Owner requested the mandatory audit corrections, not
merge, activation, scope expansion or acceptance of proposed deferments.

- Route-slot persistence is no longer a generic shared-publish owner.
  Explicit reverse/order/selection/Basic optimization callers opt in
  after committing the route; Google optimization retains its existing
  final-result notification. Rolling-backup local clear and legacy
  address-maintenance writes do not opt in. The existing whole-plan
  clear invoked by address-conflict resolution confirms local-only scope
  and no longer emits a shared clear. Preserve independent conditional
  backup behavior. Further explicit route operations after a local-only
  divergence still need an exact pre-action boundary before activation;
  eliminating the immediate notification is not a durable divergence
  fence for all subsequent actions.
- The unified online mapping consumer may use a verified subset when
  unrelated remote address rows differ, retaining the old strict default
  for other callers. Omitted references cannot be used as canonical
  identities. Existing pending-address exception is still restricted to
  exact display-field intent. Stage and dispatch require every old and
  expected governed route and independent gig generation to be mapped.
  No local address/queue write or guessed identity. This is not general
  isolation of arbitrary pending pin/identity/preferences conflicts.
- Pass tombstone generation evidence separately from the exact portable
  mapping under the existing authenticated address lock. During reviewed
  retirement, omit an unmappable prior deleted occurrence only when its
  exact generation has an authenticated tombstone and its local gig is
  already absent. Missing proof or a surviving local gig blocks. This
  does not authorize deleting local work, or automatically acknowledging
  a changed local snapshot. Actual address-owner reconciliation, skipped
  generations and automatic safe retirement still need acceptance.
- Add explicit review/re-stage of an interrupted uncaptured route-only
  change when no queued operation or projection journal exists and the
  remote base is unchanged. Verify exact local snapshot, unchanged
  governed work, no membership transfers, all local gig/planning rows
  accounted for, current generation mappings and explicit confirmation.
  Recheck the exact review before staging. This is recovery of a reviewed
  route replacement, not reconstruction of missing historical gig intent.
  Abrupt termination before capture is still not crash-atomic; a durable
  original owner-intent boundary remains unresolved. No new storage key,
  schema, queue, service, permission, or historical registry introduced.

Focused development verification: initial 161/162, one source-assertion
failure due to the changed explicit reverse-route flag; corrected suite
164/164, zero failures/skips. Includes actual route-slot helper VM,
address-controller subset fixture, authenticated route storage with
simulated retirement evidence and missing/surviving-gig rejection, and
reviewed route recovery after an uncaptured completion. Not an actual
multi-device/browser result or new exact-head full CI. Do not claim all
four mandatory audit findings closed. Outstanding: durable local-only
scope across later edits; crash-atomic exact owner intent (especially
membership/deletion and planning); automatic retired-generation
reconciliation and broad dependency isolation; actual browser and
workbook reality gate; full exact-head verification and independent
preservation; explicit Level 3 pre-merge approval and candidate device
acceptance. Proposed additional deferments require owner acceptance.
Retain all prior accepted deferments and inactive startup constant.
No workbook, live data, resources, configuration or deployment changes.
Rollback by reviewed corrective commit on the existing draft.

## Durable local scope and route-slot write boundary — inactive draft

Baseline `1b2c0ba9e60966033281334b78b2de4a33a446b2`. Operator requested
continued correction of the local-write/intent boundary, not activation
or merge. Implementation decision: introduce one scoped localStorage
metadata key `fmr-local-work-boundary-v1:<scope>` under the existing
exclusive startup/writer owner. No cloud schema, second dispatch queue,
service, permission or credential. Marker size bounded to 3 MiB;
quota/write failure prevents the protected route mutation.

- Before either existing local-only clear, persist a local-only fence.
  Retain it across restart and later edits. Ordinary capture (route and
  gig) and automatic incoming adoption cannot cross the fence. Earlier
  durably authorized queue entries retain their exact replay authority.
  Explicit reviewed shared adoption, pristine initial publish/migration,
  or reviewed route replacement can clear the exact fence only after
  verified local projection acknowledgment or durable queue staging.
  Backup restore refuses an unresolved boundary. Dormant and legacy
  behavior remains unchanged.
- Explicit route-slot writes prepare exact before bytes for the three
  work-owner keys and intended canonical route-history bytes before the
  actual history write. This is local write-ahead evidence, not server
  authorization. A reopened runtime distinguishes prepared/not committed,
  exact committed, already durably staged, and changed/ambiguous states.
  The exact previous snapshot must match the acknowledged device or
  queue-tip digest before staging. Unrelated or earlier unacknowledged
  work cannot be folded into this slot action; a no-op notification
  without a marker cannot publish divergent work. Existing refresh and
  signed operation/receipt path handle recovery and dispatch. Keep
  evidence on ambiguity; do not infer a missing gig mutation.

Verification: initial 66/66 focused tests; new exact recovery and actual
slot-owner tests 2/2; final focused suite 67/67, zero failures or skips.
Fixtures exercise interruption before write, after write, after durable
staging but before boundary cleanup, restart, exact queue preservation,
local-only fence across later publication attempts, explicit initial and
subsequent review, earlier unacknowledged divergence, and backup
preservation. These are simulated storage/reopen boundaries, not actual
browser power-loss or device acceptance. Do not claim cross-storage
atomicity: localStorage and IndexedDB remain distinct; the new marker
provides recoverable evidence for single route-slot actions only.

Remaining mandatory work: other route/planning/gig owners, especially
compound membership and deletion writes, still need exact precommit
intent/transition evidence; browser startup/restore/crash behavior and
local metadata quota usability need actual verification. Automatic
retired-generation reconciliation and broad dependency isolation remain
unresolved. Additional proposed deferments are not owner-approved.
Keep all existing accepted deferments, exact-head CI/independent
preservation, workbook reality gate, Level 3 approval and candidate
acceptance requirements. Activation stays false. No live data, workbook,
resources, configuration or deployment changes. Rollback through reviewed
corrective commit on draft; do not erase unresolved local metadata.

## Single-occurrence work write boundary — inactive draft

Baseline `136c1ecc7cc37476f9f4bb526bac8e4f26ca9297`. Owner requested
continuation, not merge or activation.

Extend the existing scoped localStorage boundary with a `work-row`
variant. No additional key, queue, cloud schema, permission or service.
The actual gig/planning contract writers prepare exact before-owner bytes,
intended serialized owner value and the explicit occurrence event before
committing a single-field mutation. Verify the before/after row and all
other rows; preserve the local-only fence. While a route-slot or work-row
boundary is unresolved, other ordinary owner writes are refused (including
startup initialization); the capture owner may recover the exact marker.
Reopened recovery distinguishes prepared, committed, already staged and
ambiguous changes. Compare the before snapshot to the acknowledged or
queued tip digest, retain earlier pending envelopes, and clear the marker
only after exact staging or a proved no-commit/already-staged outcome.
Existing explicit review, restore protection and exact signed replay
remain. Scope covers single-row gig creation, independent edit/move/delete,
same-address routed detail/completion edit, and explicit planning saves.
Routed planning uses an exact one-item work-bundle replacement, preserving
other rows and route identity. No generic shared route replacement to
recover a planning event. Unsupported or ambiguous cases remain paused.

Verification: initial 79/81, one startup fixture missing getItem and one
whitespace-sensitive source assertion; fixed the fixture and preserved
format. New authenticated recovery test initially exposed synchronous
validation rejection; made recovery consistently asynchronous. Final
focused suite 82/82 with no failures or skips, changed runtime syntax and
diff checks passed. Tests exercise actual gig and planning contract
writers, prepared/no-commit, committed/reopen, duplicate marker cleanup,
wrong-event rejection, pending independent planning, routed workbook
planning and backup preservation. These are storage/runtime fixtures,
not an actual browser or approved-device acceptance. Do not claim that
all compound owner actions are crash-atomic. The marker only covers one
owner field per operation; existing compound membership, routed move,
routed deletion, bulk clear and other multi-owner route actions need
exact precommit multi-field evidence and recovery. Other local owner
paths and UI busy/retry sequencing need integration acceptance, including
route timing invalidation after planning edits. Local metadata quota,
retired-generation reconciliation, broader conflict isolation, accepted
field deferments and existing release/independent verification gates
remain. No activation, merge, deployment or live data/workbook changes.
Rollback via reviewed corrective commit on the draft, retaining any
unresolved boundary evidence.

## Compound gig and route write recovery — inactive draft

Baseline `3cf3ea7edc7c93ab99f84548f2828ffe6d76e387`; prior draft push
verified. Owner requested continuation, not merge or activation.

Extend the same scoped local write-ahead metadata record with exact
before/after bytes for gig and route-history owners, unchanged planning,
and the explicit compound action. Extract the existing route-history
normalization and revision checks into a nonwriting preparation function
so the actual owners can prepare both intended values before either
write. Reuse the existing writer gate with one-field, exact-byte permits;
no extra queue, local storage key, cloud schema, service or permission.
The configured manual owner and bulk manual-work clear use the marker
for routed deletion, selected membership, routed moves and bulk clear.
The bulk clear validates every gig's retained identity and attributes,
allowing only the intended selection and timestamp changes. Ordinary
writes remain blocked during unresolved partial commit. Do not attempt
legacy rollback across the retained marker.

On reopening, classify the exact stored fields as uncommitted, partial,
committed, already staged or changed. A prepared but uncommitted action
is not submitted. A partial action may finish through the actual owners
only when its previous snapshot matches the acknowledged or queued tip,
all required target generation mappings are available, and every current
field is its exact recorded before or after value. Reuse the existing
signed transfer and ordered queue; preserve previous pending head bytes.
Clear the marker after exact durable staging or proved no-commit/already
staged evidence. Do not treat local evidence as server authorization.
The local-only fence remains separate: actions within that scope stay
local and retain legacy local-write behavior; compound crash recovery
for that local-only mode is not established by this change.

Verification: initial focused 76/76; new authenticated partial-owner
write scenario passed, including prepared/no-commit, membership entry,
routed move and deletion behind an offline head, changed planning
rejection, and bulk clear preserving gig and workbook work. Final
combined affected-owner suite 133/133, no failures or skips; changed
JavaScript syntax and diff checks passed. Tests use actual storage owner
contracts and simulated restart/transport, not actual browser power loss,
manual UI execution or device acceptance. This is recoverable multi-key
local evidence, not a distributed or physically atomic transaction.

Remaining gates: other explicit route-only owners (completion, workbook
start/staging, Day changes, Google result and remaining replan) need an
exact original write boundary; local-only compound crash recovery,
selected-but-unrouted and other edge transitions, browser startup and
quota/busy/presentation behavior still need review. Existing retirement
and broad dependency isolation gaps, workbook reality gate, accepted
field deferments, exact-head CI and independent preservation, Level 3
pre-merge approval and candidate acceptance remain. Activation stays
false. No live data, workbook, resources, configuration or deployment
changes. Rollback via reviewed corrective commit on the draft only;
retain any unresolved local recovery evidence.

## Consolidated route-owner write protection — inactive draft

Baseline `f10b6a7fec673be6c547d580212df615411b3baf`. Operator requested
continuation, not merge or activation.

Reuse the existing scoped write-ahead marker for named route-history
owner actions, retaining the original route-slot marker format for
compatibility. Bind exact before snapshot, intended history bytes and
action before the owner writes. A different notification cannot borrow
that evidence; an absent marker for a protected action cannot publish
an earlier divergent snapshot. Preserve exact queued/signed head bytes;
verified additional named actions may append to the existing ordered
queue. Prepared/no-commit, committed/reopen and already-staged evidence
use the established recovery path. Local-only scope remains fenced.
No global history watcher, extra storage key, queue or service.

Explicit protected call sites: single-stop/map completion; remaining
replan; accepted Google insertion; explicit workday save; explicit
workbook pending reception, including the verified isolated reference
writer; confirmed Start New Route; Clear InspectorADE; single-plan Day
selection; and configured Google optimization result. For configured
workbook start, prepare selected gig membership with the started plan
before its one durable write, and suppress the old second reapply write.
For configured Google optimization, prepare accepted order and optional
validated schedule before its one durable write, retaining Basic and
pending route. Legacy/dormant two-write behavior stays available.

Extend the existing compound marker to Day assignment/lock changes with
exact planning and history bytes and unchanged gigs. Validate retained
planning rows, prior work identities, unchanged service minutes and
allowed revision/assignment/lock changes. Complete exact partial writes
through existing planning/history owners under byte-specific permits.
Preserve the existing plan revision, pending-route and planning CAS
checks. Existing local-only compound behavior remains unchanged. No
new authority or cloud schema.

Evidence: initial 89/89 focused checks; new authenticated fixture
verifies explicit pending workbook staging, separate start, interrupted
multi-Day assignment and completion in order behind an immutable queued
head. Actual Google bridge VM verifies invalid schedule prevents writes
and valid order+schedule uses one write, with Basic/pending preserved.
Affected-owner run of 25 suites: 255 passing tests; two backend suites
failed to load because the temporary worktree had no installed
@simplewebauthn/server. Compared both package manifests byte-for-byte
with the existing installed checkout and reran ONLY those two suites
with its NODE_PATH: 18/18 passed. Total 273 passing tests across these
two runs, not a single clean full regression. Syntax/diff checks passed.
No actual Google request, browser power-loss, workbook handoff or
approved-device acceptance claimed.

Outstanding scope: automatic/background inbox staging and implicit
Google preparation/default-day writes are not given new publication
authority; they can still leave local divergence needing explicit review.
Scheduled gig creation with linked template advancement is a compound
cross-owner operation that is not covered by the current route/gig marker
or prior-occurrence transfer contract. Local-only compound recovery and
selected-but-unrouted edge transitions remain; audit actual busy/UI,
quota, cache and startup integration. Retired-generation reconciliation
and broader conflict isolation, workbook reality gate, accepted field
deferments, final exact-head CI/independent preservation, explicit
Level 3 merge authorization and candidate acceptance remain. Do not
claim all remaining route-owner paths closed. Activation remains false.
No live data, workbook, configuration, deployment or resource changes.
Rollback by reviewed corrective commit on draft only, retaining any
unresolved local boundary evidence.

## Background workbook staging boundary — 2026-12-09 Central

Level 3 inactive-draft continuation, owner-directed exact checkpoint
`10b335f7e6590bf4ada3536531d73d13b43cebb3`. Scope reconciled against
main after #310: only the governing periodic resynchronization amendment
changed since the draft's previous base; all accepted deferments and
existing explicit merge, preservation, integration and release gates remain.

Both ordinary background inbox staging and the verified independent-reference
staging path now ask the canonical route-history owner for a local-only write.
When the serialized history differs, that owner verifies write access and
persists the existing local-only fence before committing history bytes.
Identical bytes do not create a fence. A local-only write cannot also claim
explicit owner authority. Failure to persist the fence stops the history
write. No new queue, marker format, storage key, writer or publication
authority is introduced. Explicit Check Workbook Route keeps its existing
named write boundary; it cannot implicitly authorize earlier local-only
divergence. Existing review/capture and pending-queue owners are reused.
The two affected workspace asset references advance to rs2; other pins,
loading order and digest checks are preserved.

Focused evidence: actual ordinary and disjoint-conflict inbox handlers
retain the local fence and emit no route-publication event; exact pending
Order IDs and planning date survive, with the existing route kept.
The authenticated runtime fixture stages a newer background inbox behind
an immutable offline head, restarts, rejects unintended capture, drains
the earlier head, and publishes the new pending route only through the
existing explicit reviewed route path. The active plan and separate backup
remain unchanged. A separate fence test checks unchanged bytes, conflicting
authority flags and refusal before history mutation on fence-storage
failure. The offline workspace asset test verifies both new pins.
Five focused tests passed; changed runtime syntax and diff checks passed.
No repeat of earlier complete CI, actual producer fixture or artifact
recovery evidence merely for this correction.

The workbook producer, inbox schema, proof checks, Drive identities and
permissions are unchanged. Existing live workbook/Drive prerequisite and
historical authorized-read evidence is retained. This is focused receiving
side development evidence, not a new live export or field acceptance.
A process loss after fencing but before a history commit remains
conservatively review-blocked by the existing local-only mechanism;
broader local-only recovery remains outstanding. No activation or live
write occurred. ACTIVE_ROUTE_SYNC_ENABLED remains false. Rollback by a
reviewed corrective commit on this draft; retain unresolved local evidence.

## Implicit Google workday preparation — 2026-12-09 Central

Level 3 inactive-draft continuation from d256214005533ce4fa65662db302e5a7264ba90f,
owner directed reconciling the Google preparation boundary with reduced
Desktop Commander use. No changed runtime base or new authorization.
Prior explicit Google order/schedule and insertion owners remain intact.

The actual timed snapshot preparation writes a default Day context only
when none is saved. Both optimization and insertion use that preparation.
Keep the existing default-save behavior, but request the canonical
route-history owner's existing local-only fence before changing its bytes.
Do not turn a preparation step into an authorized shared publication.
Existing contexts require no new write. Legacy/dormant behavior stays
available. Existing review is required before publishing local-only
divergence, including later accepted optimization when the default was
implicitly saved. No new marker, queue, service, notification or authority.
Advance only the affected workspace Google browser cache pin to rs2;
retain all other pins, digest and loading order checks.

Focused evidence: existing default-workday test preserves Basic and
pending; configured real preparation fixture verifies fence failure
prevents history mutation, new default is fenced, exact work/route
references remain, repeat preparation does not write, a later named
write cannot replace the fence, and an already saved context introduces
no new fence. Existing offline asset test verifies updated reference.
Three focused tests passed; changed JavaScript syntax/diff checks passed.
Reuse previous background-fence authenticated restart and immutable
queue proof; no redundant full-suite run for this intermediate change.

No workbook handoff contract change, provider call, live data, deployment
or activation. Existing integration, field deferments, independent
preservation and final Level 3 gates remain. Explicit creation of the
other route version is a distinct owner action; review separately rather
than changing it as part of implicit preparation. Broader local-only
recovery and operator acceptance remain open. Rollback by a reviewed
corrective commit on this draft, retaining unresolved local evidence.

## Scheduled gig materialization compound boundary — 2026-12-09 Central

Level 3 inactive-draft continuation from 101b4c47ca96419210f300c03b2aa99aacc2f0e9.
Owner authorized extending the existing compound recovery journal to
cover scheduled gig materialization and exact template advancement.
Reconciled the current governing scope and affected ownership map. No
additional storage owner, new journal key, cloud schema, API, permission,
workbook change, deployment, or activation authorized.

The actual scheduled Add to Route handler previously wrote the new gig,
route membership, and advanced template separately. Isolated interruption
at either later write left the template due and a retry generated a
second occurrence; failure of the library write could still request route
publication. The configured writer now records the existing history/gigs/
planning bytes, exact before/after library bytes, immutable new Gig_ID,
template identity, and original calendar date/timestamp in the existing
scoped write-ahead journal as a scheduled compound transition.

The journal validates a single new normal gig against its due template,
the exact anchored next recurrence produced by the existing library
owner, and the exact route membership produced by the canonical route
history owner. Preparation captures deterministic timestamps without
changing defaults for other callers. The three local writes use the
existing byte-specific permits. Planning, unrelated properties/templates,
other occurrences and pending workbook data are retained. A prepared or
partially committed scheduled marker is resumed using the recorded bytes,
not a new gig or recalculation with the current date. Local startup and
the unified route recovery path reuse the same owner writers. Another
scheduled addition, independent library save, or incoming route
projection cannot supersede an unresolved scheduled marker. If the
earlier scope was local-only, completing the scheduled transition restores
that fence; it does not authorize route publication.

A matching scheduled owner notification can capture only after the
local compound operation is complete. The acknowledged prior digest
must match for ordinary publication; the exact staged route operation
appends behind an immutable offline head, and an already staged save
does not append again on restart. An incomplete marker is not eligible
for explicit join or review publication. Library data is not embedded
in the active-route payload. Its remote synchronization remains with
the existing permanent Manual Work Library owner; the existing Sync
Library action remains the retry path once local route recovery is clear.
An incompatible earlier local divergence or changed saved reference
still requires review, rather than automatic publication or repair.

Evidence: actual Add to Route handler exercised with real local storage
contracts and injected interruption before the gig, history, template,
and journal writes, in both ordinary and pre-existing local-only scope.
Reopened recovery preserved the exact Gig_ID, due date, both route
versions, pending workbook references and single cadence advancement.
Duplicate retry, competing library write, incomplete marker deletion and
projection over interrupted work are blocked. Existing authenticated
runtime fixture verifies a partial scheduled transition behind an
immutable offline head, rejection of a mismatched notification, exact
append, restart after queue commit, and eventual ordered fixture
acknowledgment with no library field in the route payload. The initial
runtime fixture targeted a completed workbook stop and failed on the
existing completed-work invariant. Corrected the fixture to start the
next pending route before adding scheduled work; did not change that
separate route behavior. Final affected-owner verification: 111/111
tests passed, zero failures; changed JavaScript syntax and diff checks
passed. Updated exact affected workspace cache pins and corresponding
offline asset assertions; other pins and loading order retained.

No workbook/router integration contract or handoff format change:
the original exact Order ID/Gig_ID separation and pending inbox are
preserved. Reuse the existing integration and field evidence. The
local compound journal is not an atomic transaction across the separate
Drive files and does not establish concurrent cross-device recurrence
deduplication, a new authorization, or live-device acceptance. The
existing library synchronization can still require manual retry. Broader
local-only compound recovery, other route boundaries, final exact-head
CI, independent preservation, explicit Level 3 approval and candidate
acceptance remain open. ACTIVE_ROUTE_SYNC_ENABLED remains false. No
live writes or deployment. Rollback by reviewed corrective commit on
this inactive draft, retaining unresolved local recovery evidence.

## Local-only compound recovery — 2026-12-09 Central

Level 3 inactive-draft continuation from 49ed958066fb574f0ba66d308ee27762d86adfc9.
Owner directed reconciliation of remaining local-only compound recovery.
Scope resynchronized against the existing Phase 2K acceptance ledger,
current AGENTS.md and ownership boundaries. No new writer, resource,
authority, queue, or release authorization.

The two existing compound preparations previously returned no marker
inside a local-only fence, leaving gig membership, routed moves/deletion,
bulk manual-work clearing and Day assignment/lock changes vulnerable to
interruption between owner writes. The same compound marker now records
the existing local-only scope, using an optional true-only flag; ordinary
compound markers retain their prior format. The existing byte-specific
owner permits and exact before/after checks are retained. Completion
restores the original fence rather than deleting it or staging an outbound
save. A prepared, partial or fully committed local-only compound transition
can finish using its exact recorded intended bytes; an unrelated third
value or invalid saved reference stops recovery. No new change is inferred.
Explicit join, uncaptured route review and remote projection cannot
consume an unresolved local-only compound marker.

The manual-gig initialization owner completes the exact local recovery
through the existing canonical storage owners before ordinary gig/library
initialization writes, including when a device reopens offline or before
joining synchronization. Route presentation state is reread and planning
initialization uses its existing stored-value read. The unified runtime
also recognizes the local-only marker, returns after restoring its fence
and does not stage a new outbound operation. Already authorized pending
head bytes are retained; only the preexisting queued save may drain. The
scheduled-gig compound mechanism from the preceding batch is preserved.

Focused evidence: five owner transitions exercised at four interruption
states (before either write, between writes, after both writes but before
fence restoration, and uninterrupted). Exact saved identities, route
history, pending workbook state and unrelated library bytes were retained.
Actual manual-gig initialization prefix was exercised with canonical local
storage contracts; incomplete marker deletion and projection blocked,
third-value divergence refused, reopen restored the original fence.
Authenticated simulated transport verified interrupted local membership
behind an immutable pending operation, wrong notification rejection,
no new outbound entry, prior queue drain, and continued remote/local review
separation. Changed asset pins verified through the offline workspace shell.

Affected suite result: 58/58 passed, zero failures or skips. Changed
JavaScript syntax and diff checks passed.
This is local recovery and simulated transport evidence, not actual
browser power-loss or field acceptance. Local-only changes still require
their existing explicit review; this batch does not broaden publication
eligibility, address generation authority, or recovery of older changes
already interrupted without a marker. Selected-but-unrouted transitions,
retirement/broader conflict isolation, busy/quota/presentation and actual
browser/device acceptance remain to be reconciled. No workbook/router
handoff impact; retain existing integration evidence and accepted field
deferments. Activation remains false. No live writes or deployment.
Rollback by a reviewed corrective commit on this draft, retaining any
unresolved local recovery evidence.

## Selected-but-unrouted manual gig transitions — 2026-12-09 Central

Level 3 inactive-draft continuation from 40f20775d942fc6a97f9d6cc004c842900ab52fe.
Owner directed reconciliation of selected-but-unrouted transitions.
Retain existing Phase 2K requirements, accepted deferments, scoped
recovery and exact-target release gates.

A confirmed entire-plan clear may retain an independent occurrence's
Include in Route selection. That preference is not proof of a route
reference. The configured manual-gig owner now checks the canonical
reference inventory, including pending work, all plan work items and
all Days/completed work, before selecting the independent path for
an already-selected occurrence. If no reference exists, uncheck and
delete use their existing exact single-row journal and notification;
address and other edits preserve the selection without a route write.
Actually referenced occurrences retain the existing compound and
routed-move handling. Missing reference-owner support fails closed.
Legacy behavior without the configured gate is unchanged.

The independent move validator now accepts a retained true selection
only when it remains unchanged across the move. Existing protected
route-ID rejection, exact-revision CAS, before-row equality, immutable
Gig_ID/creation time, both address generations and unchanged planning
remain mandatory. No independent create with selection true or move
that changes selection is newly authorized. No schema or operation
type change. Previously untracked selected historical rows are not
automatically migrated, and work still referenced by an active plan
is not reclassified as independent just because it is unassigned to
a Day. Existing planning/route owner boundaries remain.

Focused evidence: actual manual-gig edit, uncheck and confirmed delete
handlers executed with canonical storage and write-ahead gate; exact
single-row marker/event, unchanged route bytes, unrelated gig and
occurrence identity retained. Independent validator rejects a protected
reference, stale revision, wrong destination generation and simultaneous
selection change. Existing authenticated fixture extends actual
clear-plan/retained-selection transfer through an independent address
move, queued uncheck, reselect/clear and exact deletion; immutable
pending head, saved planning and unrelated occurrence retained.
No new service, permission, file, live request or deployment.
Affected browser pin and existing offline shell assertions updated.

Affected suite result: 61/61 passed, zero failures or skips. Changed
JavaScript syntax and diff checks passed.
Evidence is isolated owner execution and signed simulated transport,
not physical device acceptance. Broader retired-generation and
unrelated-conflict isolation, busy/quota/presentation and browser
acceptance still outstanding. No workbook handoff changes; retain
existing producer/receiver evidence. Activation remains false.
Rollback by a reviewed corrective commit on the inactive draft,
preserving any unresolved recovery evidence.

## Retired-generation and targeted mapping isolation — 2026-12-09 Central

Level 3 inactive-draft continuation from b47090cb1cd225b8be5a9e955cdd4a581af4eef8.
Owner directed retirement and unrelated-conflict reconciliation. Reuse
the existing address-owner generation chain and deletion projection,
canonical route retirement, exact signed save, and two-device evidence.

The strict route mapping reader previously rejected a skipped address
generation globally, even in its opt-in verified-subset mode. Only in
the online isolated reader with the existing confirmed-removal owner,
validate the complete retirement chain using the same address-owner
checks as normal projection. Do not perform projection, remapping or
deletion here. Omit old generations until normal address reconciliation
has produced a fresh local identity. In this isolated reader, compare
route-relevant identity, pin and source fields; remote display-only
label/notes differences do not exclude an otherwise verified reference.
Keep exact local snapshot and pending-intent checks, strict default
mapping behavior and all route payload generation requirements.
Missing/altered tombstone proof, affected identity/pin/source conflict,
and unverified generations remain fail-closed. Update the exact affected
workspace browser asset pin.

Evidence: actual address controller skipped-delete/readd fixture now
verifies read-only subset mapping before reconciliation, unchanged
local route/gig/address data and queue, missing proof refusal, then
normal address projection with fresh local ID and no inherited gig
or library mutation. Existing exact pending display-conflict fixture
and actual offline workspace shell passed. Extend existing two-device
authenticated retirement fixture through canonical generation-2 readd,
fresh device-local mappings, stale generation-1 signed-save rejection,
and fresh exact Order ID pending reception on the second device with
the surviving active route and gig unchanged. Initial test assertion
expected rejection at intent preparation; corrected to exercise the
authoritative save, which rejects the stale generation without a write.
Four focused tests passed, syntax and diff checks passed. This combines
actual address-controller fixtures with a signed route fixture using
simulated verified mapping outcomes; not live device acceptance.

Remaining limit: old queued route operations that depend on retired
generations still pause with immutable bytes; no automatic discard,
rewrite, rebase, or implicit approval. Broad isolation for arbitrary
pending identity/pin/private-preference conflicts and partial route
payload conflicts is not established. Do not weaken signed exact-base
checks to force such a save. Historical local-only and field deferments
remain governed. No workbook producer change, live write, deployment,
new storage key, service or permission. Activation remains false.
Rollback by reviewed corrective draft commit preserving any pending
recovery evidence. Remaining UI/busy/quota/startup and final acceptance
gates remain open.

## Startup, busy state, quota and recovery presentation — 2026-12-09 Central

Level 3 inactive draft continuation from d08b8eea1fecde2376ae00b45823cf80bdf3fed0.
Owner approved the consolidated corrections documented in PR #284
comment 7562495843. Existing scope resynchronization, acceptance ledger,
protected feature owners, field deferments, and explicit pre-merge
approval remain in force. No new runtime owner or activation authority.

The manual recovery control now uses the existing serialized owner-event
path to distinguish an incoming projection journal from an exact local
route/work-row/compound marker. Incoming recovery requires connectivity
and retains exact target checks. Local recovery stages only the recorded
transition through the existing capture guard; it does not drain the
outbound queue or initiate an unrelated inbound refresh. A plain local-only
fence does not authorize a publication; unresolved boundaries and unjoined
devices remain blocked. Existing retry-pending-save control stays separate.

The existing recovery UI disables both top-level and review-specific
buttons during actions and invalidates removed review buttons. Action
results, current recovery evidence and last lifecycle status are presented
separately. Refresh current local review status after actions or lifecycle
events, using a sequence guard to prevent stale async reads overriding a
newer state. Do not infer successful recovery from an empty incoming
journal. Browser quota errors, storage access errors and the existing
recovery-record size cap are distinguished. The IndexedDB adapter and
local marker retain their existing transaction/write-ahead rules;
startup keeps its existing exclusive lock and conceals the app on storage
failure. No automatic eviction, journal clearance, retry of ambiguous
remote write, new storage key, or new timer. Update exact asset versions
and existing offline manifests through their owning renderer.

Focused verification: 44/44 initial affected tests passed; after refining
status presentation, all 11 UI tests passed. The additional public-assets
suite initially failed one old startup-version assertion; updated that
exact expectation and all 7/7 passed. Across the five affected files,
51 distinct tests passed on their final affected code, without rerunning
unchanged suites. Includes fault-injected local marker quota before/after
write, reopened marker, simulated IndexedDB quota/availability,
exact recovery dispatch and queue isolation, busy and duplicate clicks,
startup concealment and actual served offline shell. Changed JavaScript
syntax and diff checks passed. Browser/device evidence remains simulated
and exact-head full CI, independent preservation, actual device acceptance
and Level 3 release approval remain outstanding. Some other app storage
errors may still use their existing owner-specific messages; no general
storage cleanup or cross-device transaction guarantee is claimed.

No workbook producer or workbook/router handoff logic changed. Existing
workbook preflight test and accepted field deferments retained; no live
requests, writes, new permission, deployment or activation. Rollback via
reviewed corrective commit on this draft, preserving unresolved journals
and prior authorized queue state. Activation remains false.

## Readiness regression correction and main reconciliation — 2026-12-09 Central

Owner approved the focused package following the readiness audit in PR
#284 comment 7562746017. Level 3 inactive draft baseline
15ce1be5a2dac71d23e6135f98fee629b6a787d7; merge current main
35819881a83dbb821077104c9c629669bdf347f3 into draft without rewriting
history. Main-side changes limited to 28 lines of AGENTS.md. Existing
scope resynchronization, acceptance ledger, feature ownership map,
contracts, accepted deferments and independent merge gates retained.

Exact-head CI run 48382474708 passed 1384/1387 tests, failed three:
background route fence, local-only compound recovery and Google default
workday fence. Syntax step skipped. The new marker error wrapper masked
existing fixture exceptions. Classify recognized browser quota and
storage access errors; rethrow other errors unchanged. No alteration
of marker bytes, write ordering, failure-stop, recovery validation,
queued saves or publication authority. Leave all three previously
failing tests unchanged, extend existing quota test for access failure
and unknown error propagation, update writer gate asset pin and its
existing offline-shell assertion.

Focused verification: all three prior failures and both affected
diagnostic/asset tests passed; changed JavaScript syntax and diff checks
passed. Final exact-head CI and independent preservation are separate
gates; no claim of real-device acceptance. No workbook/router integration
impact from this error-contract correction. Previously outstanding
receiver acceptance, broader conflict isolation, historical migration,
cross-file recurrence limits and field deferments remain open.
No live writes, new storage, permission, service, deployment, activation
or merge to main. Both activation holds remain. Rollback by reviewed
corrective draft commit preserving unresolved recovery evidence.

## Targeted confirmed address-conflict isolation — 2026-12-09 Central

Owner authorized the next in-scope Phase 2K Package 3 batch following
scope-resynchronization comment 7562905421 and assessment 7562856015.
Baseline a6f6c61727da59d7e84353f73b70ca8980040ec9, main
35819881a83dbb821077104c9c629669bdf347f3. Reuse prior exact-head
1387/1387 CI and syntax evidence as baseline, not final evidence for
this changed head. Existing ownership map, authorization, contracts,
deferments and release gates retained.

Existing address-controller verified-subset reader now permits one
single-row, locally applied, unresolved identity/pin edit (optionally
with display fields) only after the same controller observes the
normal authenticated queue transport's definitive HTTP 409
FIELD_CONFLICT for that exact envelope. A fresh snapshot must still
prove the field conflict at the same generation; reconstruct exact
local groups from acknowledged base plus recorded intent, require
unchanged private inputs, exclude disputed row and all overlapping
old/local/remote alias keys, and recheck local state and unchanged queue
before handing verified subset to its existing consumer. No new queue,
store, receipt, owner, retry, network write or persisted rejection
record. A restarted controller cannot rely on an unproven outcome;
normal existing sync must re-establish the exact rejection. Uncertain
dispatch, multiple pending entries, private/Home/preferences, source
edits and missing/retired disputed generation remain protected.
Strict default/offline readers, existing display-only behavior,
projection/receipt and timing protections, complete acknowledged and
expected route/independent-gig payload mapping and signed CAS unchanged.
Neither a pending workbook route nor a historical gig gains new
publication authority. No automatic conflict resolution or historical
migration; explicit local review remains necessary for affected work.

Focused evidence: 6/6 mapping and isolation tests (three existing
mapping tests and three new cases), plus 1/1 existing offline asset
test. Initial combined identity/pin test correctly hit alias-history
protection before conflict; corrected only the fixture to retain the
remote alias and exercise an actual field conflict. Tests use actual
address controller/queue and authenticated proof fixtures with real
canonical route/gig mapping, not live browser or two-device transport.
Prove both pin and identity isolation, unaffected exact pending Order
IDs, blocked dependent gig/route mapping, alias overlap, retired
generation, unknown receipt, restarted controller, multi-entry queue,
dirty state, journal, concurrent local change and Home refusal. Queue,
local and shared bytes unchanged by mapping. Changed JS syntax and diff
checks passed; exact workspace asset pin updated.
No workbook producer, handoff format or receiver staging writer
change; shared-address owner is an affected dependency, so retain
existing workbook reception evidence and all outstanding affected
receiver/device gates. No live writes, permission, new infrastructure,
deployment or activation. Separate Home/timing-dependent conflicts,
historical migration and stale queued retired-generation operations
remain unproven, not waived. Rollback through reviewed draft
correction, preserving pending evidence. Both activation holds remain.
