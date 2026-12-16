# Field Route Navigator (FRN) — Field Work Expansion Roadmap

**Status:** DEVELOPMENT HOLD RELEASED — Phase 2K active; PR #354 implementation suspended for the priority read-only architectural necessity audit below; consolidated PR #346 candidate activated with partial field acceptance. Six usability areas reviewed; narrowed presentation package recorded, runtime implementation not authorized. Remaining functional defects, acceptance and release gates retained.

**Updated:** 2026-12-16

**Primary repo:** `timbone72-CC/free-map-router`

## Temporary owner-directed hold — 2026-12-08 (historical; conditional release below)

The owner paused all ordinary FRN development following the
[development process consistency audit](2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md).
This hold overrides the execution status of every roadmap phase and previously
authorized ordinary development task below, without removing any feature or
changing the approved product direction. The earlier phase statuses are the
retained plan for after the hold, not current implementation authorization.

Only owner-authorized consistency cleanup and urgent operational repairs
defined by the audit record may proceed. Do not block the owner's ordinary
field use or necessary emergency repair while working or preparing to work.
Existing safeguards and approval requirements remain. The owner explicitly accepted closure and authorized lifting the hold after PR #306 merged. The hold ends only on protected merge of the separate AGENTS.md amendment, as recorded in the [audit release decision](2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md#owner-acceptance-and-effective-hold-release--2026-12-08). Until then the original restrictions above remain binding.

## Priority read-only architectural necessity audit — 2026-12-16 Central

**Owner direction and authority:** "gather everything we just discussed and document it properly"; "be sure to not allow this to turn into something its not. stick to the plan". The owner requests one consolidated audit before writing a revised implementation plan. This is the current investigation checkpoint for PR #354. Suspend further prototype implementation, final runtime verification, merge and release of that correction package until the audit is consolidated and the owner authorizes a bounded revised implementation plan. The prior correction package below remains evidence and history, not permission to continue extending the prototype during the audit. This is a local hold on this package, not a reinstatement of the historical repository-wide hold or restriction of ordinary field use. No other phase is restarted or automatically authorized. No runtime change, deletion, migration, deployment, new gate or contract relaxation is authorized by this record.

**Product boundary and scope determination:** FRN is a lightweight field-routing application for one authenticated owner using approved synchronized devices, not a comprehensive inspection/business-management or job-retention system. Existing approved features remain protected: saved property identity/pins/aliases and notes, Home/preferences, independent manual work and recurring-work library, exact authorized workbook inbox/Order IDs and outbound route handoff, one active Route Plan (Days, Google and Basic routes, work identities and temporary completion), at most one latest pending route, valid timed schedules, offline intent and normal recovery. The workbook retains ownership of inspection assignments/status; FRN must not invent, archive or modify workbook work to repair its own synchronization. No accumulated completed-route archive, competing durable route owner or new storage system. See CONTRACT.md, SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md §§2–8, INTEGRATION_CONTRACT.md and AGENTS.md. Investigation of whether an existing mechanism is necessary is within the app's design; implementing changed deletion semantics, removing a protection or changing a data/operating contract requires demonstrated consequences, explicit scope reconciliation and the existing risk-matched authorization. Do not mistake temporary route facts for disposable unsynchronized operator work; valid schedules remain supported, stale schedules must not be represented as valid, and tombstones/receipts cannot be purged merely to avoid conflict.

**Baseline and evidence to retain:** runtime baseline and rollback point `b567d6797a2b632fc67527fb3a9ab7c5cace1282` (PR #351); production pin `fmr-route-optimizer-00098-ln5`; prior draft head `61d84d39ed78a06928e3f01655ef5fee56f22f46` (roadmap-only). Runtime prototype is uncommitted in isolated checkout `/tmp/frn-pr354.R8IPmX`; preserved `stage3-owner-alignment.patch` SHA-256 `09f911d42c119e139ae26be3074ec5e862ce0f484158332e43c66d54f58a9649`, 10 files, 466 insertions/55 deletions; previous stage2-review and stage2-scheduled patches retained. Do not discard, apply to main, deploy or treat temporary path as a durable remote backup; this checkpoint cites prior recorded evidence, not a fresh filesystem inspection. [Reproduction](https://github.com/timbone72-CC/free-map-router/pull/354#issuecomment-7774985786), [scheduled-path evidence](https://github.com/timbone72-CC/free-map-router/pull/354#issuecomment-7786269470), [scheduled deletion failure](https://github.com/timbone72-CC/free-map-router/pull/354#issuecomment-7786348503), [simplified owner-alignment prototype](https://github.com/timbone72-CC/free-map-router/pull/354#issuecomment-7786976282). Existing synthetic tests reproduce legitimate pin invalidation followed by ROUTE_DEVICE_LOCAL_BOUNDARY; four revised pin/deletion-after-capture scenarios passed, including scheduled and offline correction. Deletion of a routed property before a live schedule is invalidated remained a failing test; missed intermediate corrections, restart/receipt ordering, workbook reception and live three-device acceptance are not established. The original duplicate creation and exact field incident causality remain unproven. No claim of release readiness.

**Central question:** Why does each affected component, dependency, restriction or recovery path exist, is its original risk still relevant to this product, what actually breaks without it, and does it belong in a revised implementation plan? Evaluate product requirements, architectural choices and historical contracts separately. A working safeguard may protect against an avoidable architectural defect; an apparently redundant check may protect a real concurrency, stale-device or authorization boundary. Neither preservation nor removal is automatic.

**Four execution batches (six coordinated audit lenses, no implementation):**

| Batch | Audit lenses and required output |
| --- | --- |
| 1 — Architectural necessity and data ownership/lifecycle | Map actual affected feature owners, permanent records, current/pending route, derived optimization/timing, gigs/planning, workbook boundary, recovery metadata and retention. Trace why each significant component exists through source and historical commits/PRs/contracts. Identify overlapping ownership, unnecessary persisted facts and legitimate current-route protections. Output an owner/lifecycle map and initial dispositions. |
| 2 — Dependencies, safeguards and restrictions | Trace actual operator correction, deletion, completion, route replacement and reconnect from entry point through local writes, address queue, route/gig/planning owners, locks, mapping, shared reservation and receipt. Inventory local and server protected-reference checks and other affected prerequisites; inspect exact predicates, rechecks under reservations, original purpose and actual failure consequences. Determine whether a reference identifies authorized removal consequences or must genuinely prevent deletion. Compare initiating and receiving-device paths, pending work, generation transitions and workbook re-add authorization. Output an evidence-based dependency/restriction map; do not bypass checks. |
| 3 — Synchronization, recovery and code reuse | Trace authoritative vs derived state verification, exact acknowledgments, write-ahead journals, tombstones, offline queues, projection, retry, conflicts, interruption and stale schedule behavior. Identify recovery required for real failures versus recovery compensating for inconsistent recording. Compare current prototype against existing owners and verified failures. Evaluate reuse/consolidation before new code: existing address queue, route writer gate, local work projection, route-work-clear helper, schedule input proof and canonical retirement. Study WatermelonDB record-level change/acknowledgment and TanStack Query targeted invalidation as reference implementations, not dependencies or drop-in fixes. Output specific replacement/consolidation opportunities, compatibility constraints and risk. |
| 4 — Independent review and consolidation | Cross-check evidence, contradictions, scope, actual code/history, owner boundaries and consequences across all six lenses. Challenge unsupported assumptions, distinguish observed failures from inferred cause, assess whether each proposal genuinely reduces coupling, branches, duplication, maintenance and provider/tool costs. Use bounded independent review where available. Deliver one consolidated finding/disposition ledger with unresolved questions and plan readiness; only then draft the revised implementation plan for owner review. |

**Required evidence for each material finding:** affected exact file/function and repository revision with source references; relevant commit/PR/contract history and original purpose (unknown if not established); actual reads/writes, owner and downstream dependencies; current necessity and counterexample/removal consequence, including authorized deletion, offline/retry, stale or concurrent device, unrelated unsynced work and preservation of valid timing where applicable; proposed disposition RETAIN / SIMPLIFY / CONSOLIDATE / CORRECT / REMOVE, with rationale and whether it belongs in the revised implementation plan (yes/no/defer); evidence classification (source-verified, existing test evidence, owner-reported, inference or unknown); existing reuse candidate and affected behavior/verification needed. Compare alternatives without changing behavior. Do not equate synthetic fixture passes with live acceptance, or source line count with proven architectural improvement. If historical intent is unavailable, record it as unknown rather than inventing it.

**Specific architectural hypotheses to test, not conclusions or authorized fixes:** (a) `app.js` local correction and removal callbacks alter route history before normal route ownership/acknowledgment; `fmr-unified-work-runtime.js` compares a combined history/gig/planning digest, making derived changes candidates for false conflict; verify all affected callers and existing reconciliation before choosing replacement; (b) `fmr-shared-sync-storage.js` checks protected references before reservation and again under reservation before deletion dispatch, but exact predicate and necessity of requiring prior detachment remain to be traced; `fmr-shared-address-sync.js` also checks local removability and has confirmed-removal projection. Investigate whether one reviewed deletion intent and existing retirement owner can coordinate effects without pre-detachment, while preserving authenticated authorization, exact IDs/generations, pending work, independent records and genuine protected references; do not simply reverse order or drop the guard; (c) distinguish the validity of calculated schedules from authoritative route integrity using existing `fmr-route-timing-sync.js` input proof and `route-history.js` invalidation; don't drop integrity checks, show stale timing or remove valid schedule synchronization; (d) align recording at point of change instead of adding retrospective digest exceptions; investigate removal of prototype complexity rather than accumulating special cases. The external reference source locations are [WatermelonDB fetchLocal](https://github.com/Nozbe/WatermelonDB/blob/master/src/sync/impl/fetchLocal.js), [markAsSynced](https://github.com/Nozbe/WatermelonDB/blob/master/src/sync/impl/markAsSynced.js), [synchronize](https://github.com/Nozbe/WatermelonDB/blob/master/src/sync/impl/synchronize.js), [TanStack queryClient](https://github.com/TanStack/query/blob/main/packages/query-core/src/queryClient.ts), [query invalidate](https://github.com/TanStack/query/blob/main/packages/query-core/src/query.ts). Prior source review supports these patterns, not a verified FRN implementation. Reuse of external code would require compatible license, dependencies, security and contract verification; no copying/installing during audit.

**Execution discipline:** heavy in depth, not indiscriminate tool use. Use GitHub source/history for ordinary read-only work; use Codex selectively if actually available and authorized, with a bounded read-only assignment, exact question, allowed surfaces, output/evidence and stop condition; no autonomous implementation, parallel plan, unrelated repository sweep or independent expansion. Codex is not required and its availability is unverified; do not claim it ran without evidence. Desktop Commander sparingly for essential local evidence only, observing existing resource restrictions; no DC solely for planning, repeated passing tests, full suite, new harness or production diagnostics merely to satisfy paperwork. Reuse prior evidence and narrow missing investigations. Record checkpoints and findings here and in PR #354; no new governance, agents with separate authority, recurring tasks, storage, infrastructure, migrations, UI redesign, fuzzy matching, feature removal, workbook changes or global synchronization rewrite. Audit existing contracts/safeguards for necessity without changing them or bypassing gates. Adjacent issues recorded as deferred with their boundary; expanding scope requires explicit owner approval. Keep the actual operator finish line central. Stop on missing evidence or scope mismatch rather than drifting into implementation.

**Audit finish line and transition:** four batches complete with cross-checked source/history evidence, all significant mechanisms classified and unresolved risks explicitly reported; establish what is needed, what can safely be removed/replaced, and what causes legitimate route operations to fail. Draft one smallest coherent implementation plan from the ledger, identifying exact existing owners, intended removals/reuse, protected features, contract conflicts, rollback, essential focused tests and affected real-device/workbook acceptance. If evidence is insufficient, isolate the remaining question and do not authorize speculative implementation. Obtain owner approval of the revised scope before editing runtime. Retain existing Level 3 pre-merge approval, exact-head final full suite/syntax and independent preservation requirements, and separately authorized candidate release/field acceptance. No extra approval loops within approved scope. Intended field outcome remains correction/deletion of exact property, completion on one device, automatic convergence across approved devices and next valid workbook route without routine recovery prompts. No duplicate-creation fix claim without evidence.

**Change record:** Level 1 documentation only, this existing roadmap on draft PR #354. Preserves historical plan and all existing contracts, runtime, data, permissions, infrastructure, CI and release settings. No workbook/router integration impact from documentation. Review exact documentation diff; normal repository checks when applicable; no runtime tests, build, deployment or merge authorized. Rollback this documentation change on the draft branch if needed. Audit status: planned, not started; implementation suspended for this package.

### Batch 1 — Architectural necessity and data ownership/lifecycle findings (2026-12-16 Central)

**Status:** initial ownership/lifecycle map and source/history dispositions complete; no implementation decision or permission to remove protections. Inspected immutable runtime baseline `b567d6797a2b632fc67527fb3a9ab7c5cace1282`, draft roadmap head `69eca90ee4dd4e877874caabd8ef3919cf2d07ff`. Read the historical December 8 ownership map, December 1 shared-record design, December 5 active-route foundation, December 3 confirmed deletion projection, December 6 verified pin/remaining address sync, December 10 confirmed receipt recovery, December 12 route replacement retirement and merged PRs #271/#284/#291/#293/#334. Reuse original evidence rather than reopening accepted features. GitHub read-only source and history inspection; no Codex invocation, Desktop Commander, fresh tests, live resources or runtime modifications. Findings below use **S** = source verified, **H** = historical documented purpose, **T** = previously recorded synthetic test evidence, **I** = inference/needs further evidence. Current production/candidate state and local prototype bytes were not re-inspected; exact historical field causality remains unproven.

**Owner and retention map (initial decisions):** shared address record owns stable property ID/generation, pin/aliases, labels/notes, Home/shared preferences; local normalized stops/Home and controller applied state are synchronized copies, not competing authority. Permanent corrections and Manual Work Library remain separate record owners; occurrence Gig_ID is distinct from reusable library property. Workbook owns Order IDs, assignment eligibility/status; FRN owns latest validated pending route and route-return output. Route plan/history own one current plan, Day assignments, both versions, temporary completion and at most one pending route. Current valid schedule is a derived result tied to exact input basis, not an independent business record. Gigs/planning retain distinct local row ownership; canonical route bundle contains referenced work plus independent-gig synchronization where applicable. Queue, receipts, generation markers, projection/writer journals, acknowledged payload and exact before-image provide bounded recovery and stale protection; they are not alternative business owners or route archives. Explicit rolling backup is a separate recovery owner. These boundaries follow SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md §§3–7. Actual relevant sources/dispositions:

| Finding | Evidence, historical purpose and actual dependencies | Initial necessity/disposition and plan inclusion |
| --- | --- | --- |
| B1-01: Permanent addresses and corrections | **S/H:** [contract.js:93–120](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/contract.js#L93-L120), [contract.js:183–261](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/contract.js#L183-L261), [contract.js:313–333](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/contract.js#L313-L333) normalize/write stable local identities; [fmr-shared-sync.js:137–140](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync.js#L137-L140) authoritative address record with field revisions, generations, tombstones, receipts; [fmr-shared-address-sync.js:180–230](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L180-L230) applies queued intent; [fmr-shared-address-sync.js:1285–1354](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1285-L1354) projects verified snapshot and mapping. December 1 shared record design explicitly separates corrections/library/workbook/backup; stable ID prevents address text changes from creating new work identity. | **RETAIN** ownership, exact normalized/alias identity, generations, receipt checks and verified pins. Removing them permits stale edits, wrong merges or data loss. Plan: preserve, not rewrite. Duplicate creation remains unproven; no new matching rules. |
| B1-02: Current and pending route | **S/H:** [route-history.js:20–26](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L20-L26), [route-history.js:1984–2119](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L1984-L2119), [route-plan.js:676–740](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-plan.js#L676-L740) one canonical active plan and latest pending, Start New Route creates new plan and consumes pending; completion records exact work and removes stop from active Day slots. December 5 foundation and [#284](https://github.com/timbone72-CC/free-map-router/pull/284) added shared current-route owner independently of backup; [#334](https://github.com/timbone72-CC/free-map-router/pull/334) corrected receiving/replacement. | **RETAIN** current-plan identity, Days, both orders, exact temporary completion and pending work. No evidence of an accumulating archive in inspected current-plan owner; removing active completion would allow stale devices to repeat work. Plan: preserve; review unnecessary dependence on superseded state in Batch 3, no historical archive or additional owner. |
| B1-03: Derived timing/optimization crossing owners | **S/H/T:** [app.js:3417–3455](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3417-L3455) shared input callbacks invalidate before writing stops/Home/preferences; [route-history.js:1332–1391](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L1332-L1391) changes plan/day revisions and only affected schedule/status, but calls writeRouteHistory without ownerAction; ordinary explicit route writes can record exact before-image. [#291](https://github.com/timbone72-CC/free-map-router/pull/291), [#293](https://github.com/timbone72-CC/free-map-router/pull/293) introduced targeted invalidation to avoid stale timing, explicitly outside active-route sync scope. Prior PR354 red pin->completion and four prototype passes support defect, not full live proof. | **CORRECT** inconsistent recording; preserve invalidation purpose, exact work/order and unaffected Days. Include owner alignment in revised plan after Batch 2–3. Do not add a second owner or broad retrospective digest exception. Home/preference paths inspected but no fresh failure established; assess affected behavior within this same ownership boundary, not unrelated UI. |
| B1-04: Deletion ownership overlap | **S/H/T:** [app.js:1007–1058](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L1007-L1058) initiating device detaches route, removes exact reviewed gigs, then queues address deletion; [app.js:3274–3294](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3274-L3294) receiver uses same local removal helpers after confirmed deletion; [fmr-active-route-retirement.js:11–54](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-retirement.js#L11-L54) server uses separate normalized retirement transform and portable retain. [fmr-shared-address-sync.js:161–184](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L161-L184) requires local removability before intent/dispatch. [#271](https://github.com/timbone72-CC/free-map-router/pull/271) historically established authoritative tombstone-backed receiver cleanup; original December 1 design explicitly required requesting-device references clear to prevent silent work loss. Scheduled deletion before any pin correction remains red. | **CONSOLIDATE candidate**, not a proven safe implementation. Existing distinct permanent deletion authority and route/gig owners necessary; exact consequences, one confirmation, generation protection and unrelated/pending work must survive. Plan: investigate reusing confirmed-removal/retirement owners instead of pre-detachment and differing transformations; prove actual order and restart cases in Batch 2–3. |
| B1-05: Actual server protected-reference meaning | **S:** [fmr-active-route-deletion-guard.js:9–28](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-deletion-guard.js#L9-L28) validates scope, address epoch and calls planRetirement against current record; valid live generation references pass, stale ones require exact tombstones. [fmr-shared-library-guard.js:16–33](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-library-guard.js#L16-L33) allows exact delete batch or single readd and delegates optional active-route guard; library stays independent. [fmr-workspace-business.js:244–251](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-workspace-business.js#L244-L251) and [fmr-workspace-business.js:283–288](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-workspace-business.js#L283-L288) wire this path when configured. Correction to earlier assumption: this server guard is not a blanket current-route-detachment requirement. Actual candidate configuration and all other predicates not checked in this batch. | **RETAIN** verified scope/epoch/tombstone purpose provisionally; local prerequisite identified as primary investigation. Plan inclusion of changed checks: DEFER until Batch 2 traces complete authorization/proof/local/remote/reservation/readd chain. Do not remove the server guard wholesale or assume two reads are redundant across a reservation. |
| B1-06: Validity of derived schedule versus route integrity | **S/H/T:** [fmr-route-timing-sync.js:25–65](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-route-timing-sync.js#L25-L65) basis binds canonical stop identities, locations, durations, Home, timing and tolls; [fmr-portable-route-state.js:29–72](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-portable-route-state.js#L29-L72) strips device-local schedule from canonical history, transfers validated timing separately and reprojects from current context; [fmr-unified-work-runtime.js:438–474](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L438-L474) retirement proof reconstructs prior portable state before comparing combined digest. CONTRACT.md §§39–42 preserves valid schedule and invalidates stale basis. Prior red scheduled deletion demonstrates stale dependency case. | **SIMPLIFY candidate**: distinguish derived validity from authoritative route integrity using existing proof/owner, without discarding valid timed optimization or allowing stale data. Plan: include after Batch 3 proves preservation and exact before-image; no new cache/storage and no blanket hash exclusion. |
| B1-07: Work/gig/planning retention and verification scope | **S/I:** [manual-gigs.js:78–88](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/manual-gigs.js#L78-L88) independent occurrence/library writes; [manual-gigs.js:126–137](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/manual-gigs.js#L126-L137) route membership writes; [manual-gigs.js:1469–1490](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/manual-gigs.js#L1469-L1490) exact reviewed deletion. [work-item-planning.js:220–229](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/work-item-planning.js#L220-L229) separate persisted rows; [fmr-route-work-sync.js:18–37](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-route-work-sync.js#L18-L37) refs current/pending and completed work; [fmr-route-work-sync.js:60–118](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-route-work-sync.js#L60-L118) captures/retains relevant work and preserves unrelated local rows on adoption. [fmr-unified-work-runtime.js:55–70](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L55-L70) combined local snapshot includes all gigs/planning, not just route bundle. Historical #284 deliberately added independent gig/plan synchronization. Local planning can survive replacement; no measured growth, full retention inventory or proof that a particular row can be deleted. | **RETAIN** independent manual work, reusable library and exact relevant planning. **SIMPLIFY candidate** operation verification scope if proven; DEFER retention removal (not authorized) and measure/trace in Batch 3. Removing independent rows or blindly narrowing hash could hide unsynced changes. |
| B1-08: Durable intent and recovery | **S/H:** [fmr-shared-sync-queue.js:196–267](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-queue.js#L196-L267) persists intent before local apply and receipt before removal; [fmr-local-work-writer-gate.js:224–240](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-local-work-writer-gate.js#L224-L240) before-image; [fmr-local-work-writer-gate.js:415–439](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-local-work-writer-gate.js#L415-L439) exact interrupted-state proof; [fmr-unified-work-runtime.js:149–175](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L149-L175) stores current acknowledged payload/digests and minimal retirement mapping/gig IDs, not a second historical route owner. December 10 confirmed receipt recovery documented a circular dependency between address queue and route writer gate; December 12 old-route queue retirement protects mixed unsynced work. | **RETAIN** durable pending intent, exact receipt and stale/replay protection. **SIMPLIFY/CONSOLIDATE candidates** only for recovery compensating for inconsistent recording; Batch 3 must separate real interruptions and conflicts from avoidable dependencies. No deleting queues, tombstones or before-images; no new recovery store. |
| B1-09: Workbook and backup independence | **S/H:** [app.js:4298–4326](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L4298-L4326) workbook check entry, [route-history.js:1984–2099](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L1984-L2099) stage/start; workbook-inbox-reader.js, inbox.js and integration contract own validated receive. [fmr-rolling-backup-ui.js:176–264](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-rolling-backup-ui.js#L176-L264) separate save/restore/conditional clear; [fmr-device-recovery.js:193–238](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-device-recovery.js#L193-L238) current address rebinding and restore; December 5 foundation requires independent backup, December 8 ownership map O5 flags conditional clear semantic conflict. | **RETAIN** distinct workbook and explicit recovery owners. Do not add a dependency on backup to live sync or alter workbook payload/status. Conditional backup clear semantics separate deferred question unless directly implicated; plan includes affected normal next-route acceptance, not redesign. |

**Batch 1 conclusions and limits:** The intended data ownership is already defined; source confirms multiple logical callers to one route persistence owner and divergent recording/retirement paths, not evidence of multiple competing authoritative route databases. Retain necessary outcomes, challenge unnecessary inter-owner dependency. No mechanism classified REMOVE with sufficient evidence yet. The strongest new finding is that the configured server guard's predicate supports canonical deletion with live valid route references, while the initiating local path still pre-detaches route/gigs; do not plan server safeguard removal on the earlier mistaken blanket-block assumption. Batch 2 owns exact prerequisite/lock/permission tracing, including server checks before and under reservation, local affected edits, failed dispatch and receiver missed intermediate changes; Batch 3 owns digest/retention/recovery and reuse alternatives; Batch 4 independently challenges all findings. Original historical reason for every individual later verification branch is not yet established; retain unknowns rather than assume redundancy. No implementation plan yet, no runtime authorization, no new features or audit expansion. **Next: Batch 2 only.**

### Batch 2 — Dependency, safeguard and restriction audit (2026-12-16 Central)

**Status:** scoped source-level lifecycle and restriction mapping complete. Baseline `b567d6797a2b632fc67527fb3a9ab7c5cace1282`; prior roadmap checkpoint `839b910b6a7445b7c3a5851948d86c0180f36f7f`. Evidence codes S/H/T/I as in Batch 1. Prior historical PRs #271/#284/#291/#293/#334/#351 and December 1 shared-record design, December 10 confirmed-address recovery, December 12 replacement-queue retirement and single-owner contract establish the applicable purposes. No independent field reproduction, runtime change, live read, fresh test run, Codex or Desktop Commander invocation. This does not certify every possible runtime interleaving or establish the current deployed configuration. No implementation approval.

**Operator lifecycle dependency map (source-verified):**

| Workflow | Actual dependency chain, state writes and stop conditions |
| --- | --- |
| Correct address/pin | [app.js:2562–2577](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L2562-L2577) retains editing ID; [app.js:4477–4495](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L4477-L4495) calls applyStopEdit and rejects shared merge; [app.js:3536–3554](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3536-L3554) awaits save then starts normal resume, releases busy flag. [fmr-shared-address-sync.js:492–535](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L492-L535) recovers existing projection, verifies exact local expected value/mapping/field base and no conflicting pending field; queue records signed delta before applying it. [fmr-shared-address-sync.js:180–229](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L180-L229) applies normalized same-ID fields; [app.js:3417–3455](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3417-L3455) invalidates affected route timing before saved stop/Home/preference write. [route-history.js:1332–1391](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L1332-L1391) writes changed history without normal ownerAction boundary. Queue checks intent, dispatches online, persists receipt before applying acknowledged baseline; receiving verified corrections use journal and same local callback. Route capture later requires acknowledged combined before-digest. Edit/save busy flags may defer route projection until later lifecycle. |
| Delete address | [app.js:849–955](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L849-L955) reviews exact selected records and all route/Day/attached-gig references once; requires online, no global busy operation; warns local detachment remains if shared save fails. [app.js:956–1074](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L956-L1074) checks empty address queue, exact reviewed row and whole route basis, verifies gigs, detaches local route and deletes occurrences BEFORE controller queues address intent. [fmr-shared-address-sync.js:1079–1097](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1079-L1097) requires online/empty queue/exact mapped snapshot, then checkRemoval; [app.js:3510–3515](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3510-L3515) canRemove requires no protected route references and no attached gigs. [fmr-shared-address-sync.js:161–184](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L161-L184) repeats removability at local intent/dispatch. Existing durable queue then records operation, sends, confirms receipt and applies deletion-only projection with exact tombstones. No rollback of initiating pre-detachment upon queue failure. Server may retire canonically confirmed route/gig references through existing retirement path, not an arbitrary client deletion. |
| Complete stop/map | [app.js:3103–3161](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3103-L3161) Done & Navigate Next requires Home, next usable destination URL, current saved stop and navigation not paused; writes explicit complete-stop boundary and notifies before external navigation. [app.js:1317–1370](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L1317-L1370) map-complete verifies exact plan/revision/Day/slot/map IDs and one confirmation, computes all completions and makes one owner write. [route-plan.js:676–740](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-plan.js#L676-L740) preserves exact completed work and removes remaining stop from both versions. [fmr-active-route-runtime.js:121–176](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-runtime.js#L121-L176) captures exact owner intent and releases capture before network phase; offline retains staged intent. [fmr-unified-work-runtime.js:1100–1148](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L1100-L1148) demands exact committed before-image against acknowledged/queued digest unless narrowly verified preview/start/clear case; previous unrecorded derived changes can block publication despite successful local completion. |
| Replace route | [app.js:2224–2272](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L2224-L2272) explicit confirmation authorizes replacing temporary plan/both versions/progress on approved devices, keeps saved properties and manual gigs; [route-history.js:2053–2099](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/route-history.js#L2053-L2099) consumes one pending preview, creates fresh plan; ownerAction workbook-start journals exact transition. [fmr-unified-work-runtime.js:1042–1076](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L1042-L1076) and [fmr-unified-work-runtime.js:1100–1148](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L1100-L1148) distinguish valid staged preview from other changes; receiver [fmr-unified-work-runtime.js:634–680](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L634-L680) adopts newer verified plan only after disposition of local boundary/digest. Historical December 12 and #334 corrections allow proven obsolete route-only work/preview retirement, not arbitrary mixed or uncertain writes. |
| Reconnect and receive | [fmr-shared-sync-ui.js:459–545](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-ui.js#L459-L545) single-flight existing lifecycle: if writer fenced, reconcile one eligible confirmed address receipt then route refresh; if gate still closed stop normal address work; otherwise resume address queue/projection, existing permanent owners, active-route refresh. [fmr-shared-address-sync.js:1480–1512](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1480-L1512) address serial queue/journal recovery and pull; [fmr-active-route-runtime.js:178–229](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-runtime.js#L178-L229) route recovery/receive/queued outbound phases; [fmr-unified-work-runtime.js:634–680](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L634-L680) checks newer target, local digest, exact retirement/preview/supersession before projection. [fmr-shared-address-sync.js:926–1030](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L926-L1030) requires verified mapping and no journal, generally no pending address operation except exact display-only or isolated rejected edit with nonconflicting mappings. Existing route receiver can prove disjoint references but not ignore actual missing/changed generation. No new timer or manual per-device confirmation needed as a product requirement. |

**Detailed restriction ledger (initial plan dispositions; B2-01–B2-11):**

| Finding | Exact condition, purpose, necessity and consequence | Disposition / revised plan inclusion |
| --- | --- | --- |
| B2-01: Identity and edit protection | **S/H:** [fmr-shared-address-sync.js:509–532](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L509-L532) exact expected normalized row, unique keys, manual pin preservation, no old tombstone resurrection, exact mapped generation/field basis and same-field pending check. [fmr-shared-sync.js:197–299](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync.js#L197-L299) server verifies scope/epoch/receipt digest, current field revisions, alias history, pin provenance and exact generation. Historical shared-data record and #291/#293 preserve identity, unrelated fields and manually verified pins. Dropping these permits wrong merges, stale overwrite or undoing deletion; existence of another route is not a reason to block a verified same-ID edit. | **RETAIN** purpose and existing owners; yes as protected outcome, no general rewrite or matching changes. Original duplicate not proven. |
| B2-02: Local pre-detachment is not a necessary deletion outcome | **S/H/T:** [app.js:956–1074](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L956-L1074), [fmr-shared-address-sync.js:1079–1097](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1079-L1097), [fmr-shared-address-sync.js:161–184](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L161-L184), [app.js:3510–3515](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3510-L3515) require local route/gig references absent before delete submission, intent and dispatch. December 1 design required requesting-device reference clearance; prevents silent work loss, but current UI already authorizes exact consequences. Actual local detach/gig writes precede even durable deletion enqueue; failed validation, storage failure, crash or rejected dispatch can leave local work removed while shared address survives. UI explicitly discloses this partial-outcome behavior; no claim of unauthorized deletion. Prior PR354 synthetic failure supports mismatch risk, not proof of every listed interleaving. | **CORRECT/CONSOLIDATE**: include replacing the pre-detachment prerequisite with durable, exact authorized coordinated intent and existing confirmed removal/retirement owners as a design candidate. Verify how to preserve review of changed route/gig consequences at dispatch and retry; existing envelope only binds address identity/generation/revision, not every reviewed work row. Do not just drop canRemove, reverse ordering, or expand schema/contract without reconciliation and approval. Offline policy change not authorized. |
| B2-03: One confirmation and affected-work review | **S/H:** [app.js:849–955](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L849-L955) exact route/Day/Order/Gig consequences, [app.js:964–1039](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L964-L1039) rechecks selection/whole plan and attached occurrences, [manual-gigs.js:1431–1468](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/manual-gigs.js#L1431-L1468) verifies exact rows/current write owner. Contract §4 and #271 require one initiating confirmation; receiver may apply confirmed exact deletion, while editing affected occurrence or competing genuine work must be protected. Whole-plan JSON equality is broader than selected affected refs, but protects review validity while route changes; deleting an unrelated property should not require entire plan unchanged. | **RETAIN** exact affected review; **SIMPLIFY candidate** affected-reference proof rather than broad whole-plan/busy dependency, only if actual review stays current. Include in deletion design review; no new confirmation loops, do not authorize changed work without evidence. |
| B2-04: Actual server reference guard and reservation | **S/H:** [fmr-active-route-deletion-guard.js:9–28](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-deletion-guard.js#L9-L28) validates route scope/address epoch and planRetirement against current canonical address record; live valid reference is not prohibited, stale reference requires exact tombstones. [fmr-shared-library-guard.js:16–33](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-library-guard.js#L16-L33) independent permanent library, allowed all-delete batch/single readd; shared reservation maps sharedSync to manualWork. [fmr-workspace-business.js:244–251](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-workspace-business.js#L244-L251) and [fmr-workspace-business.js:283–288](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-workspace-business.js#L283-L288) actual conditional configuration; [fmr-shared-sync-storage.js:126–188](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-storage.js#L126-L188) precheck, CAS, verify base and repeat protected check under held reservation, current authorization before dispatch, readback; [fmr-active-route-storage.js:164–216](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-storage.js#L164-L216) route writer rechecks both actual records under reservation. Without final checks, a competing route/address/library write, grant change or uncertain provider result can invalidate the precheck. Existing shared and route record owners require serialized writes, not new infrastructure. Pre-reservation check may be early rejection/cost optimization rather than separate correctness boundary; historical exact purpose of every redundant-looking call unknown. | **RETAIN** final protected/ref/scope and authorization/readback/CAS boundaries. Review whether earlier check adds any correctness value versus avoiding failed reservations, but **DEFER** eliminating it absent proof and cost analysis; not main correction. Do not treat server guard as local detachment requirement or discard both checks. |
| B2-05: Authenticated exact deletion and readd proof | **S/H:** [fmr-shared-sync-http.js:35–66](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-http.js#L35-L66) verifies signed envelope before bound access; [fmr-shared-sync-proof.js:24–74](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-proof.js#L24-L74) binds device, epoch, revision, target ID/generation and delete max-field revision or tombstone revision; [fmr-shared-sync-access.js:22–74](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-access.js#L22-L74) checks approved device, license/owner role, pinned file/grant/policy, session revalidation before/after provider access; [fmr-shared-sync.js:272–299](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync.js#L272-L299) exact deletion revision/tombstone and higher generation on readd. Removing lets stale/revoked or changed-record operation act as current. Repeated authorization across awaits not proven redundant. | **RETAIN** exact proof, current device/session/grant and replay checks as protected behavior, no auth refactor in plan. |
| B2-06: Canonical receiving deletion and generation transitions | **S/H:** [fmr-shared-address-sync.js:230–253](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L230-L253) confirms receipt/tombstone revision and absence; [fmr-shared-address-sync.js:110–153](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L110-L153) and [fmr-shared-address-sync.js:1250–1276](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1250-L1276) validate generation chain and prior keys; [fmr-shared-address-sync.js:1363–1380](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1363-L1380) persists deletion-only journal then recovers before other projections; [fmr-shared-address-sync.js:1285–1353](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1285-L1353) exact before/target address values and confirmed removal callback before writeStops. [app.js:3274–3294](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3274-L3294) route/gig detach via current owners; [fmr-active-route-storage.js:92–163](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-storage.js#L92-L163) route read refuses stale refs, retire endpoint commits proven retirement; [fmr-active-route-sync.js:183–231](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-sync.js#L183-L231) retains independent gigs except canonical tombstone retirements. #271 removed repeated receiver approval. A skipped deletion/readd must get new local identity/generation, not inherit old work. Server retirement is separate from address commit, so transient reference conflict and retry are real requirements. | **CONSOLIDATE** candidate removal transformation and initiating/receiving recording. Preserve exact journal, unrelated records, generation validation and real conflict isolation. Include coordinated existing-owner reuse; no additional durable store or fake atomicity across files. Batch 3 compare retirement and local transforms/schedule proof; no safe removal of all retirement yet. |
| B2-07: Global busy and queue restrictions | **S/H/I:** [app.js:3229–3246](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3229-L3246) global busy flags include any address edit/save, pin lookup, route return/import/insertion/replan/location; [app.js:3460–3515](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3460-L3515) checks busy before classifying exact affected refs, confirmed removals, display-only and verified correction. [app.js:4685–4688](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L4685-L4688) active-route projection also blocks any pending deletion/draft. [manual-gigs.js:1448–1467](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/manual-gigs.js#L1448-L1467) already isolates unrelated deletion with exact zero attached gigs, whereas canProjectSyncGigs globally blocks gig/library edit. #351 allows one exact new unprotected address during replan, not existing edits/deleted readds. [fmr-shared-address-sync.js:1079–1097](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1079-L1097) requires empty entire address queue; [fmr-shared-address-sync.js:926–1030](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L926-L1030) route mapping restricts pending operations with narrow display/isolated conflict paths. Some mutual exclusion protects actual shared writes; unrelated draft or pending record can still block broader work. | **SIMPLIFY candidate** exact affected dependency isolation using existing classification/owners. Include only paths necessary for correction/deletion/completion/next-route acceptance; no global busy-state rewrite or parallel dispatch. Need prove genuine overlap vs unrelated work and queue/lock ordering in Batch 3. Existing protective exception tests remain; unrelated UX features deferred. |
| B2-08: Address-before-route dependency and lock ordering | **S/H/T:** [fmr-shared-address-sync.js:87–100](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L87-L100) scoped address Web Lock; [fmr-shared-address-sync.js:492–508](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L492-L508) submit and [fmr-shared-address-sync.js:1489–1512](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1489-L1512) resume acquire it and await queue/journal application; [fmr-unified-work-runtime.js:44–70](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L44-L70), [fmr-unified-work-runtime.js:376–417](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L376-L417) acquire route lock then address mapping lock, while callback route/history writes are synchronous. Awaiting route capture/refresh inside address-owner callback would request same non-reentrant address lock through route owner, causing deadlock. [fmr-shared-sync-ui.js:476–520](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-ui.js#L476-L520) existing lifecycle tries receipt reconciliation before route recovery and stops if fence remains. Dec10 documented actual circular dependency confirmed receipt vs route gate; no evidence every pending case is covered. | **CORRECT** ownership/recording and sequencing at existing safe boundary; include explicit lock order and release-before-cross-owner-network work. **RETAIN** locks and exact receipt; do not add await route notification inside address lock, bypass writer gate or add background retry. Batch 3 assess whether special-case receipt/recovery branches can be replaced. |
| B2-09: Completion and route replacement proof | **S/H/T:** [app.js:1317–1370](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L1317-L1370) map exact plan/revision/slot/IDs prevents marking stale map; [app.js:3103–3161](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L3103-L3161) Done & Navigate Next checks Home, destination and paused navigation; [app.js:2224–2272](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/app.js#L2224-L2272) Start confirms replacing temporary route only. [fmr-active-route-runtime.js:121–176](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-runtime.js#L121-L176) durable capture before network; [fmr-unified-work-runtime.js:1100–1148](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L1100-L1148) combined before digest and verified pending/start exceptions; prior pin/deletion then completion mismatch is supported by synthetic and owner field evidence, exact field causal order unknown. Map completion and navigation are distinct, not authority to change Done UI/Home requirement. | **RETAIN** exact target and explicit replacement authorization; **CORRECT** false dependency on unrecorded previous derived change, not completion algorithm. Plan includes existing completion and new route reception verification. Do not reopen accepted pause/navigation or workbook semantics. |
| B2-10: Reconnect and obsolete route-only work | **S/H:** [fmr-active-route-runtime.js:178–229](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-active-route-runtime.js#L178-L229) refresh handles unfinished projection, writer boundary, outbound queue then newer receive; [fmr-unified-work-runtime.js:634–680](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-unified-work-runtime.js#L634-L680) evaluates boundary, digest, retirement, verified preview/supersession; December 12 queue retirement and #334 distinguish proven superseded temporary plan from mixed independent/unconfirmed work. A receiver missing intermediate pin/deletion change may encounter stale timing and digest before newer canonical route applies; prior prototype does not establish skipped-intermediate acceptance. | **RETAIN** protection for real mixed/uncertain writes; **SIMPLIFY candidate** verified replacement without reconstructing obsolete derived values, within existing owner. Batch 3 inspect exact recovery/queue branches and prior failing scheduled case. Do not clear unknown pending operations. |
| B2-11: Fresh workbook readd vs ordinary deletion | **S/H:** [fmr-shared-address-sync.js:1110–1150](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-address-sync.js#L1110-L1150) manual readd requires exact tombstone and empty queue; proof-bearing workbook readd has narrowly isolated pending-tail path. [fmr-workbook-readd-proof.js:19–76](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-workbook-readd-proof.js#L19-L76) verifies post-deletion pinned file version, fresh export timestamp, assignment imported/accepted after fence, exact order IDs, correction resolution and unique match; [fmr-shared-sync-storage.js:103–125](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-storage.js#L103-L125) check and [fmr-shared-sync-storage.js:159–169](https://github.com/timbone72-CC/free-map-router/blob/b567d6797a2b632fc67527fb3a9ab7c5cace1282/fmr-shared-sync-storage.js#L159-L169) recheck actual workbook evidence under reservation. Old exports cannot resurrect deleted generations; workbook owns eligibility. No evidence of unnecessary requirement here within ordinary address correction scope. | **RETAIN** existing freshness, identity and isolated readd protection. Plan includes receiving next legitimate route only; no workbook format/producer change, bypass of proof or expanded readd implementation. |

**Conclusion and handoff:** Most necessary checks protect identity, authorization, actual concurrency, pending intent and exact deletion/readd evidence. The local pre-detachment requirement is the clearest architectural correction candidate: user-reviewed removal consequences can be preserved while investigating a durable coordinated operation rather than destructive local writes before queue persistence. Current server guard already supports live valid references; no blanket server removal proposed. Global busy/empty queue and combined state checks have broader effects than the product's affected-record objective, but scope isolation must preserve overlapping and independent unsynced work. No unconditional REMOVE disposition yet; replacing prerequisite is proposed, not authorized or proven safe with existing envelope schema. Batch 3 now owns targeted proof of simpler recording, timing-independent validity, retirement transformation, queue/journal/receipt recovery and reuse, including failed dispatch, skipped intermediate receiver, stale generation and existing prototype limitations. Historical original intent of every branch and exact runtime occurrence remain unknown where not documented. No structural expansion or unrelated fix. **Next: Batch 3 only.**

## Priority correction package — address/route change consistency (2026-12-16 Central)

**Owner direction:** "lets try it. do we have a documented plan we can stic to. so we dont have scope creep". One bounded Level 3 runtime correction package; plan recorded before implementation. Existing roadmap remains intact. Prioritize this package before unrelated roadmap work. Baseline and rollback commit: `b567d6797a2b632fc67527fb3a9ab7c5cace1282` (PR #351). Candidate field evidence is owner-reported, not an independently reproduced live defect.

**Problem and evidence:** December 14 and 15 field incidents involved an unrecognized address, corrected coordinates, apparent duplicate, and deletion; subsequent optimization or route synchronization failed. December 15 laptop read-only evidence: acknowledged plan revision 28, 32 work items, 3 remaining stops, 29 completed work items; pre-map-completion revision 30, 31 work items, 2 remaining stops, 29 completed; after revision 32, 31 work items, 0 remaining stops, 31 completed. Same plan identity; retained committed map-complete boundary with neither before nor after digest matching acknowledged state. Phones retained remaining route. Exact deleted identity, initiating duplicate creation and causal order are not independently proven. Source: app.js address deletion and incoming deletion projection, local shared address write callbacks; route-history.js invalidateSharedTiming; fmr-unified-work-runtime.js capture/receive and verified retirement proof. Derived timing invalidation and local detachment can write route history outside ordinary operator publication; existing address journal and retirement proof must be examined before choosing repair.

**Scope and order (one PR):**

1. Read applicable runtime contracts and trace existing address queue/journal, route writer gate, canonical route acknowledgement and deletion retirement paths. Reproduce the mismatch with synthetic existing fixtures before changing runtime. Verify whether existing reconciliation already covers a given path; avoid fixing it twice.
2. Align address/pin correction and deletion route-side changes with the existing ownership/recording mechanism. Operator intent must be recorded and recoverable; verified incoming changes must be reconciled, not echoed as new operator edits. Preserve deliberate derived optimization/timing invalidation, and reconcile only exact proven effects. Use existing queue, gate and acknowledgement paths; do not accept arbitrary changed digests or blindly add notifications inside address projection. Confirm actual ordering against the existing locks, mapping and tombstone dependencies; if this cannot be done without structural expansion, stop and report.
3. Reuse existing focused tests to verify routed pin correction followed by completion, exact unused duplicate removal and authorized routed-address deletion followed by completion, including receiving-device convergence and an interrupted/retried operation where affected. Verify existing workbook reception is not blocked by these legitimate changes. Reproduce whether the apparent duplicate persists after this repair. Do not change matching rules to force this outcome.
4. Review every changed block against this scope. Run final exact-head full suite/syntax once, plus existing independent preservation verification. Obtain required Level 3 pre-merge approval. Candidate release/activation separately authorized using existing procedure; production and rollback pins remain unchanged. Field finish line: edit existing routed location, retain its ID and exact work; if a differently spelled unused duplicate exists, delete only that copy; finish route, both phones automatically converge, load next workbook route without Recovery Tools. If duplicate creation persists despite correct synchronization, record separate identity defect and stop this package rather than widening it. Do not mark duplicate creation fixed without evidence.

**Impact record:** expected owners: app.js (address save/delete/projection), route-history.js (derived timing and route writes), fmr-unified-work-runtime.js / existing writer gate or address sync owner only where proven necessary; existing affected tests. Read/write existing saved stops, route history, gig/planning references where exact authorized deletion requires them, current mappings/generations, queue/journal and acknowledgements; optional schedule and pin/alias data remain optional. No schema, permission, infrastructure, API limit, polling or storage changes; existing scope/size/batch limits remain. Preserve plan identity, exact Order IDs/Gig IDs, completion and day assignment, both route modes, manual pins, address aliases, unrelated property and repeat records, stale-generation protection, account isolation and authenticated device boundaries. Never revive tombstones, silently discard work, force-acknowledge an unknown state or misreport pending writes as synced. Use existing synthetic fixture environment; prior #351 CI reported 1,457/1,457 tests, not a fresh run; verify actual final count and all required checks once. On failure stop affected operation, preserve existing journals and evidence; no live data recovery or mutation in development. Revert through protected PR if needed; candidate rollback via existing verified procedure to prior pinned revision, no automatic production change. Workbook handoff format/producer/receiver semantics unchanged; normal next-route reception is an affected smoke check, not authority to modify workbook. If actual integration semantics must change, stop and apply integration contract before any expanded work. Level 3 pre-merge approval pending; release authorization pending.

**Explicit exclusions:** no fuzzy address matching, automatic coordinate-based merges, broad deduplication, UI redesign, global synchronization rewrite, new recovery system, disabled safeguards, new infrastructure, new background work, historical route archive, unrelated defect fixes or changes to workbook. No extra test harness, parallel plan, repeated passing tests, or Desktop Commander use solely for planning. Any scope expansion requires explicit owner authorization; report adjacent defects separately.

## Current development checkpoint — 2026-12-13

**Route reception correction — accepted within observed scope.** The [PR #334 release and initial Samsung acceptance](https://github.com/timbone72-CC/free-map-router/pull/334#issuecomment-7675397058) superseded failed reception attempts through PR #333. The [subsequent three-device field report](https://github.com/timbone72-CC/free-map-router/pull/334#issuecomment-7675759328) established fresh five-job workbook reception, automatic active-route replacement across laptop, A16 and Samsung after Start New Route on laptop, and completion initiated on A16 propagating across all three. A16 initially reported ROUTE_DEVICE_LOCAL_BOUNDARY, then received the route without reported manual recovery. Significant delays were reported; no elapsed times measured. These are historical owner-reported field results on the PR334 candidate, not independent telemetry, exact loaded asset verification or wider gig/multi-day/offline/backup/conflict acceptance. Do not reopen the accepted functional correction without a concrete regression. Latency and cost are the separate optimization scope below.

**Owner-authorized simplification — 2026-12-13.** These are the current implementation checkpoints; do not restart completed work. Each protected merge retains the required CI and independent preservation, and Level 3 owner approval where required. All four batches are implementation-complete; the consolidated application changes were activated on the PR346 owner candidate, not promoted to production.

| Batch | Established implementation and remaining evidence |
| --- | --- |
| 1 — development verification | PRs [#336](https://github.com/timbone72-CC/free-map-router/pull/336), [#337](https://github.com/timbone72-CC/free-map-router/pull/337), [#338](https://github.com/timbone72-CC/free-map-router/pull/338) extend the existing approval mechanism and correct verifier packaging; [activation record](https://github.com/timbone72-CC/free-map-router/pull/337#issuecomment-7676521133) retains rollback pins. [#339](https://github.com/timbone72-CC/free-map-router/pull/339#issuecomment-7676634867) protected merge d74bb7e proves ordinary docs-only CI skips runtime steps. Cloud Build existing global main trigger now ignores docs/*.md and docs/**/*.md by path only, with all other fields unchanged; mixed/nonmatching application changes retain full build verification. Observe filter behavior during ordinary changes, not artificial builds. |
| 2 — provider costs | [#340](https://github.com/timbone72-CC/free-map-router/pull/340) merge f92a2e5 removes unused terminal read token acquisition while preserving fresh permission checks; [#341](https://github.com/timbone72-CC/free-map-router/pull/341) merge 4d433a0 combines pinned Drive searches. Modeled quiet-cycle reads 74+ to 58+ Firestore and 24 to 23 Drive; not billing telemetry. Implementation closed. |
| 3 — synchronization efficiency | [#342](https://github.com/timbone72-CC/free-map-router/pull/342) merge 3cef5f3 skips unchanged address reconstruction; [#343](https://github.com/timbone72-CC/free-map-router/pull/343) merge 0ac2fea combines ordinary incoming route/address reads under both existing permission boundaries, with old-client and recovery paths; [#344](https://github.com/timbone72-CC/free-map-router/pull/344) merge e859d2b skips exact unchanged permanent-library reconciliation. Modeled quiet-cycle totals after Batches 2–3: 56+ Firestore reads and 19 Drive requests (excluding extra session reads, compared with 74+ and 24). No polling interval or data-retention changes. Implementation closed; PR346 field observations below do not establish measured latency or billing improvement. |
| 4 — release and maintenance | [#345](https://github.com/timbone72-CC/free-map-router/pull/345) merge ef88c65 simplifies release inputs and redacted failure diagnostics, retaining the existing verified candidate transaction. [#346](https://github.com/timbone72-CC/free-map-router/pull/346) merge 56e84ef (CI run 49144029973 and independent preservation passed) derives hosted JS/CSS URLs from the existing SHA-256 manifest owner; 31 focused tests retained without repetition. Batch 4 implementation is closed. Owner reported all three devices updated; offline reopening and rollback compatibility remain unverified for this candidate. All four simplification batches are implementation-complete. |

### Current maintenance entry point

Use the [existing candidate release guide](../tools/offline-release-planner/README.md), not historical commands copied from old PRs. Its discovery and safe diagnostics are supplied by #345, with the narrow SDK metadata-equivalence correction in [#348](https://github.com/timbone72-CC/free-map-router/pull/348). December 8 and December 10 evidence sections describe their historical scope, not instructions to release PR321 or to repeat previously demonstrated rollback. PR334 used a reviewed metadata-equivalent allowance. PR346 subsequently activated through the corrected #348 utility with exact-scope owner terminal confirmation and independent read-only readback. Retain the recorded preflight and activation evidence; do not repeat it for this documentation task.

1. **Ordinary changes:** use the existing change class and protected PR process. Run focused affected tests and reuse final exact-head CI; ordinary positively identified Markdown changes under docs/ use lightweight CI. Do not run full local suites, manually trigger independent verification or build/deploy solely to close paperwork. Preserve integration checks when the workbook boundary is actually affected. Record results once in the PR and current checkpoint.
2. **A necessary candidate release:** only after explicit separate authorization, use the latest reviewed merged release tool on the designated laptop. From its directory, the normal read-only command is `python3 release_cli.py --pr PR_NUMBER --production PINNED_PRODUCTION_REVISION --account RELEASE_ACCOUNT`. It discovers a unique exact-merge successful global build and current named candidate, or stops; explicit `--build-id` and `--previous` remain available. No automatic latest-PR or production selection. The last recorded production pin is fmr-route-optimizer-00098-ln5; refresh actual routing at release time, never silently adopt a changed production pin. Add `--execute` only for a separately authorized release, with the original interactive exact-scope confirmation, local lock, current configuration and health checks. A read-only preflight is not approval or deployment.
3. **A failed release:** the existing tool reports the last verification stage and safe known reason. Stop on missing/ambiguous evidence, drift or unknown operation outcome; inspect current state before retry. Keep the previous immutable candidate and its proven health. The transaction may restore the previous tag on known health failure; a separately authorized standalone rollback reuses the traffic-only method demonstrated in the [live rollback evidence](../tools/offline-release-planner/2026-12-08_LIVE_ROLLBACK_EVIDENCE.md), subject to the later [accepted concurrency decision](../tools/offline-release-planner/2026-12-08_RELEASE_CONCURRENCY_DECISION.md), fresh exact routing/configuration and previous-revision health checks. The isolated-test rollback proposal is not a live FRN procedure; stale ETags are not an established atomic safeguard. No production promotion, speculative configuration allowance, automatic retry or cache/data deletion.
4. **Hosted asset maintenance:** the existing public asset owner derives hosted unified/workspace routing script and stylesheet URLs and offline manifest digests from actual bytes. No manually maintained hosted overrides or version suffixes; preserve allowlist, loading order, CSP, exact digest checks and complete offline-shell install. Static index and separate account startup literal pins remain compatibility surfaces; inspect and update only affected references when their own behavior requires it. A mismatching digest is refused. Keep older clients and rollback behavior in the next affected live check; a legacy-server rollback may need a network-only reload, not clearing saved work.
5. **Future separately authorized field release:** use one meaningful candidate release rather than releasing each presentation change; retain prior candidate/production pins and verify affected workflows. Reuse PR346 field evidence; outstanding acceptance of automatic phone reception, changed address/library data and offline reopening remains separate unless affected by the approved change. Measure actual synchronization delay and provider usage where available; do not infer performance from fixture estimates. No release or repeated historical acceptance test is authorized by this record.

**Retained limitations:** phone-based candidate release execution/approval is not implemented: the current exact-scope owner terminal remains mandatory. A secure existing-runner approach requires separately authorized review; no extra runner, credentials, IAM or bypass is introduced. Floating build-tool pinning, standalone manual rollback and other accepted D03/D04/D05/D07/D09 and D12 limitations remain to the extent not evidenced; no accepted deferment is a waiver. Historical December 8 procedures remain evidence; no new maintenance system or protection changes.

**Change record — simplification closeout:** Level 1 documentation only, existing roadmap; maintain the current release README as the execution owner. Baseline protected #346 merge 56e84eff17a91fa61e72875c17f8a33564802fc7. No workbook/router integration impact. No runtime, workflow, permission, data, infrastructure or release changes in this documentation package. Diff/contract review and mandatory protected PR checks only; no extra runtime tests or live release.

**Start here.** Baseline for the owner-approved Package 4 plan: `6c2d3579b0ce9d25d59a5f71493d0abcacc6f764` (merged PR #319). PR #308 released the hold; PR #310 established periodic scope resynchronization in AGENTS.md. The December 8 continuity record below and the dated feature ownership map are historical snapshots, not instructions to restart merged work.

| Boundary | Current evidence and remaining action |
| --- | --- |
| Package 1 — shared addresses | Accepted prior pin, label, Home By and correction evidence remains. PR #317 corrected intentional Home replacement; PR #318 records owner-confirmed matching Home and ordinary workbook reception. Do not repeat accepted checks absent an affected change. |
| Package 2 — workbook reception | PR #294/companion #59 implementation and ordinary reception retained. PR #312 [actual isolated producer artifact](https://github.com/timbone72-CC/free-map-router/pull/312#issuecomment-7575410916) and configured receiver evidence retained; PR #318 records same five-job preview on three real devices. Targeted fresh-assignment re-add, skipped-generation and unrelated-conflict isolation remain unaccepted in live use; retain separate 16-versus-21 producer discrepancy. No workbook writes authorized by this record. |
| Package 3 — active-plan/gig sync | PR #284 merged at `10adcfd4e958cb3f6f821a57f8058cc0e628f7af`; #311–313 delivered preparation/composition/tooling. Owner explicitly authorized real-workspace activation in [PR #314](https://github.com/timbone72-CC/free-map-router/pull/314), superseding D05's pre-activation timing, not outstanding acceptance. #315/#317/#318 operational repairs merged. [PR #318 acceptance](https://github.com/timbone72-CC/free-map-router/pull/318#issuecomment-7599229409): owner reported same active route after explicit review and automatic job completion propagation across laptop, A16 and Samsung. PR #334 corrected recorded-local-preview retirement and superseded incoming journal recovery; initial Samsung adoption and the subsequent fresh five-job reception, automatic start/replacement on all three devices and A16 completion propagation are owner-reported as accepted above. Do not conflate earlier manual reconciliation, the initial adoption and the subsequent complete fresh-route cycle; significant latency and remaining gig/multi-day/offline/backup and conflict cases require evidence where affected. Historical initiating cause unconfirmed; rejected experimental repair is not authorized. |
| Candidate release | [PR #346 verified activation](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7678439672): merge `56e84eff17a91fa61e72875c17f8a33564802fc7`, build `3f0f4f45-15a5-4337-8810-b975fc77e5e6` SUCCESS, candidate `fmr-route-optimizer-pr346-56e84ef`, previous/rollback `fmr-route-optimizer-pr334-0f519fd`, production `fmr-route-optimizer-00098-ln5` at 100% as verified at activation. Image `sha256:e992cf396932dff51ae930593c62986eeef9c7f6dd2e9b0c01d1e241f1181258`. Corrected release utility #348 merge `ae108ce969185a66adb696a238972cbf5dabf8b8`; [PR348 preflight](https://github.com/timbone72-CC/free-map-router/pull/348#issuecomment-7678125483). [PR334 release](https://github.com/timbone72-CC/free-map-router/pull/334#issuecomment-7675397058) and [PR318 release](https://github.com/timbone72-CC/free-map-router/pull/318#issuecomment-7594889679) remain historical evidence. Recorded evidence, not fresh cloud verification; no production promotion authorized. |
| Independent preservation | [PR #318 exact-head evidence](https://github.com/timbone72-CC/free-map-router/pull/318#issuecomment-7594693944): CI 1,414/1,414 and syntax passed, trusted status 61235748512 passed using existing recovery. PR #319 subsequently passed exact-head CI (run 48640123377) and independent preservation after automatic dispatch on attempt 1 at 20:28:19 UTC, as recorded in its protected merge. The earlier HTTP 403 did not recur; its original cause remains unconfirmed. PR #334 exact head `a520b7790dca08747a1e062a24c609e71eadf26e` passed 1,433/1,433 tests and syntax (run 49129074638), independent preservation and protected merge; post-merge run 49129496806 passed. Observe ordinary future events; no speculative repair, new verifier, permission expansion or bypass. |
| Next roadmap work | Owner-approved bounded Package 4 plan and merged 4A (#321) remain historical/current functional checkpoints; do not restart them. Current authorization is this Level 1 documentation reconciliation only. Next proposed runtime work is the narrowed presentation package below, subject to separate explicit authorization and normal protected process. Keep outstanding functional defects and remaining Package 4 acceptance separate; retain accepted deferments. No runtime change or release authorized. |

All five accepted deferments D03/D04/D05/D07/D09 remain open to the extent not evidenced above; no accepted deferment is a waiver. Preserve the established branch protection, independent verification, existing release/recovery procedures and preparation-only Phases 3–5. Reuse evidence rather than restart completed work.

**Change record (2026-12-10 Central):** owner requested correction of discrepancies identified during roadmap resynchronization. Level 1 documentation only; reconcile this authoritative roadmap with verified PR/owner acceptance records through #318; retain historical evidence, requirements and gates. No workbook/router integration impact. No runtime, data, permissions, infrastructure, release or verifier changes. Rollback via protected revert of this one-file change. Diff/contract review and normal mandatory PR checks; no duplicate local runtime tests or live checks.

**Change record (2026-12-13 Central):** owner requested recording PR #334 deployment and automatic synchronization acceptance, and updating the roadmap without further runtime changes. Level 1 documentation only; this existing roadmap is the sole changed file. Baseline `0f519fd8535a827c58f6e742262c2bbbf648e560`. Preserve historical evidence, five accepted deferments, independent checks, and production release gates. No workbook/router integration impact. No runtime, data, permission, infrastructure, workflow or release change; rollback by protected revert of the roadmap edit. Diff/contract review and normal mandatory PR checks only; no duplicate local runtime tests or live acceptance run. No Desktop Commander usage.

### PR346 field acceptance and usability checkpoint — 2026-12-13 Central

[Verified activation](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7678439672) and [owner-reported timed field acceptance](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7678669649) supersede earlier pending-release language. Laptop received fresh workbook work automatically in under 30 seconds; both phones required refresh after approximately three minutes. One Start New Route action on laptop propagated automatically to Samsung in 45 seconds and A16 in 105 seconds. A16 completion propagated to Samsung in 58 seconds and laptop in 117 seconds without refresh. Owner accepted ordinary use as-is and deferred automatic workbook reception investigation. These are bounded owner observations, not instrumented telemetry or evidence of performance improvement. No general offline, backup, gig, conflict or multi-day acceptance inferred.

**Narrowed usability scope — readiness accepted; implementation deferred.** Owner accepted the readiness findings and authorized this documentation checkpoint only. The [consolidated six-area proposal](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7682313303) supplies detailed evidence and layout examples. The final decisions below supersede its conflicting alternatives, not its safeguards. One coherent presentation work package, proposed Level 2 because existing interactive controls are reorganized; no runtime work until separately authorized. All six areas reviewed; Manual Jobs save/include assessment remains incomplete.

| Area | Final narrowed presentation scope |
| --- | --- |
| [Add Stop to Route](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7680449153) | Preserve separate new/saved address paths, validation, selection, preview and Cancel. Use Find Best Position, Review Stop Placement and Add to Route; explain existing relative order preserved. No unified input, auto-selection, duplicate-handler change or placement options. |
| [Replan Remaining Stops](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7680901490) | Use My Current Location, Find Nearby Addresses, Starting from, Use This Route; ask where starting from. Keep existing location choices, filters, GPS/Google disclosure, scope and cancellation. Show existing calculation activity and keep confirmation reachable. No additional starting-address input or optimization changes. |
| [Manual Jobs](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7681323686) | Manual Jobs, Save Job, Company, **Expected Pay** (not Job Pay), Date Completed; keep Include in Route and all fields/choices. Explain save versus inclusion and existing explicit workbook handoff. Keep internal gig identifiers and separate records unchanged. |
| [Today's Route](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7681738114) | Compact stop cards with existing readable number/address, source, work identities, map status, service/pay; remove duplicate duration only when equivalent for a single work item. Address-only stop, No saved map pin. Expandable Manage Stop holds existing Up/Down/Edit/Remove and internal Stop ID; preserve eligible actions, existing card structure/selectors and confirmations. Leave map controls, ordering and data alone. |
| [Navigation and completion](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7681918961) | Heading Here → Set My Location consistently, including insertion/replan guidance; Use this address as my location? / Confirm Location. Clarify assumed address versus live GPS. Keep Start Navigation and Done & Navigate Next prominent, Add Stop/Replan/Mark Map Complete accessible. Collapse existing Job Planning and secondary Pause/Resume controls; show paused status and accessible Resume. No completion/navigation changes. |
| Overall interface | Keep existing Home page; collapse saved Home editor/map only when configured, without hiding unsaved edits/errors; preserve resize on expansion and repeat job summary. Addresses: Add / Edit Address, Company, City, Map Status, Address Corrections, **Find Missing Locations**, Find Again, **Location Needs Review** for unresolved lookup. Keep row Delete separate from Delete Selected and Delete All Addresses, and Clear Route distinct; group existing bulk controls under Manage Addresses. Saved Properties (not Recurring Jobs), Schedule Repeat Job, Sync Properties, Show Archived Properties; retain schedules/archive/sync. Route Planner / Select Route / Optimize Route with active mode clear. Check for New Jobs (description includes loading saved corrections), **Send Route Order** (description identifies workbook destination); no handoff semantics change. Compact existing Workday Schedule, Multi-Day Planning, Maps & Navigation, Clear Route & Jobs sections. Settings: visible truthful connection and separate sync status; existing Device Sync, Recovery Tools, Location Settings, App Updates, Device Backup and Google Drive Backup sections; recovery controls accessible from visible warning, **no new Review Sync Issue button or recovery action**. Preserve all recovery, key masking, file/checkbox, backup/restore and sign-out semantics. Only correct obsolete migration copy where verified. |

**Design and implementation constraints:** owner-preferred compact collapsed controls with short descriptions beneath, two columns where space permits, one on narrow screens, expanded content width as needed. Consistent spacing and touch targets; do not shrink readable addresses or hide active warnings, unsaved edits, errors, required reviews or destructive confirmations. Keep existing DOM IDs, selectors, card structure, event ownership, data contracts, route modes, all functions and disabled-state semantics. Use index.html/CSS and the existing owning render functions (app.js, google-route-browser.js, manual-gigs.js, relevant settings/recovery/planning UI owners); do not add a post-render controller, timer, observer, storage field, dashboard, workflow or new navigation mode. Preserve map invalidation when expanding Home. D03 competing insertion availability writers remain separate; do not add a third writer or silently fix that issue. No workbook/router integration impact intended; if actual handoff behavior must change, stop and rescope under applicable contract.

**Separate deferred functional issues:** [Manual Jobs blocker](https://github.com/timbone72-CC/free-map-router/pull/346#issuecomment-7681323686): source confirms fieldStart:true rejected by synchronization (ROUTE_DEVICE_FEATURE_REVIEW), which can leave writer recovery blocking even unselected Manual Jobs (LOCAL_WRITER_RECOVERY_REQUIRED). Exact live retained transaction unverified; A16 Home versus laptop assumed starting location consistent with issue, not forensic proof. This is the priority functional defect for separately authorized work; no bypass, journal clearing or recovery mutation here. Also retain automatic workbook reception, intermittent Samsung stale-state conflict (later insertion synchronized automatically on both phones), zero-minute address-only stops, unresolved Google Maps directions, possible duplicate formatted saved properties and unverified pay observations separately. Do not change stored data, test job, address or workbook. No field acceptance claim for blocked or untested scenarios.

**Future finish line:** one scoped protected presentation PR, focused affected verification during work, final exact-head CI plus independent preservation once, and separately authorized candidate activation with existing production pin/rollback safeguards. Confirm readable compact desktop/phone layouts, control parity and semantics (including recovery/clear actions, active states and maps), not generalized functional acceptance. Reconcile owning files, tests, contract gates and exact rollback baseline before future runtime changes. Existing blockers are neither presentation regressions by assumption nor waived requirements. Retain D03/D04/D05/D07/D09/D12 and preparation-only later phases; no new infrastructure or repetitive verification cycle.

**Change record — final narrowed usability scope (2026-12-13 Central):** Level 1 documentation only; sole file this roadmap, baseline `ae108ce969185a66adb696a238972cbf5dabf8b8`. Owner authorized accepted readiness findings and checkpoint reconciliation, not runtime implementation or deployment. Preserve all historical records and existing protections. No workbook/router integration impact. Diff review and mandatory ordinary docs-only protected checks; no local runtime tests, build or live release. Roll back documentation via protected revert of this one-file change.

## Historical development checkpoint — 2026-12-08 (Batch 2 continuity)

**Historical record:** this was the December 8 checkpoint. The current December 13 checkpoint above supersedes its execution/status instructions; retain the historical evidence. Baseline main `a6e24d358e16b8023ce807f4a1dd99a78589b645` (merged PR #302). See the owner-approved conditional hold release above and Batch 5 ledger below.

### Authority and reusable procedures

- [AGENTS.md](../AGENTS.md) and the [hold/audit](2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md) govern permitted work. [CONTRACT.md](../CONTRACT.md), [change control](../CHANGE_CONTROL_CONTRACT.md), [testing](../TESTING_CONTRACT.md), [regression checklist](../REGRESSION_CHECKLIST.md), [single-owner contract](../SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md) and, for affected workbook exchanges, [integration contract](../INTEGRATION_CONTRACT.md) govern scope and acceptance. Conflicts stop the affected action; prior approvals never override an active hold or current acceptance gates.
- Reuse the [merged Batch 1 release utility and evidence](../tools/offline-release-planner/README.md) (PR #302), not reconstructed commands. Owner terminal verified 57/57 utility tests, authenticated GitHub/build/registry/configuration/health and previous image availability. Live rollback PR299→PR298→PR299 was separately proven. Local lock is not cross-host atomic protection; standalone rollback remains manual. The owner accepted these limitations and deferred floating builder pinning at PR #302. New combined live release requires its own authorization and fresh checks. No deployment merely to collect evidence.
- Reuse the existing exact-head CI and independent preservation publisher (App 6059437). PR #302 CI run 48183877243 and trusted status 61034822056 passed; normal merge confirmed. No parallel verifier, extra polling, new authority or duplicate catalog. PCL-0022 was previously evaluated as offline changed-file diagnostic in Stage 1; PCL-0020/21/23 remain diagnostic validators, not merge authority. See [Stage 1 reuse assessment](2026-12-05_ACTIVE_ROUTE_SYNC_STAGE1.md) and the draft's Stage 2A–3G evidence. No new catalog lookup, component acceptance or runtime dependency claimed here.

### Historical acceptance ledger — December 8

| Boundary | Established evidence | Remaining checkpoint |
| --- | --- | --- |
| Application release | PR #299 merged `e8103e0afdc6ef2251b32eda190d2e86697e4b6f`; recorded build 6cd6eedc-75ee-49b3-8dee-8cd58b6578a6 SUCCESS. Last owner-authenticated check: candidate pr299-e8103e0 healthy; production 00098-ln5 at 100%. PR #302 adds tooling only. | Do not confuse main with running app; refresh exact target only when an authorized release requires it. |
| Verifier storage isolation | [Historical closeout](2026-12-07_VERIFIER_STORAGE_ISOLATION_CLOSEOUT.md) recorded accepted IAM cutover. Later protected merges and exact-commit successful PR299 build establish subsequent build success. PR302 proves continued independent verification. | Automatic Cloud Build trigger ID/event and execution principal are not in the retained PR299 identity capture. Confirm from existing build evidence when available; no manufactured merge, manual build, or IAM change. |
| Shared address sync (work package 1) | **Accepted.** #271 deletion convergence and #290 label sync retained. [#291 operator acceptance](https://github.com/timbone72-CC/free-map-router/pull/291#issuecomment-7469280372) records verified pin synchronization, route order and progress on candidate pr291-41f9519 (1,250/1,250 CI). [#293 operator acceptance](https://github.com/timbone72-CC/free-map-router/pull/293#issuecomment-7469877690) records Home By, Home location and reversible routed-address correction synchronization on candidate pr293-3a46817 (1,259/1,259 CI). Both protected merges confirmed. | No repeat of accepted scenarios without a new affected change or concrete regression. Operator reports, not independent device traces or production acceptance. |
| Workbook reception (roadmap work package 2) | PR #294 merged `eec4c75545be946a8af355f275e7719dfbbee41d`; PR body records 1279/1279 FRN CI, companion #59 561/561 and real producer/receiver synthetic fixture. [Workbook #59](https://github.com/timbone72-CC/inspectorade-drop-forecast-workbook-audit/pull/59) confirmed merged to `audit/fix-codex-findings` at `48f57e5c535c76c28089d4cf807c36559c931d25`. Historical December 6 Central owner conversation reports exact workbook commit, successful 49-file clasp push and Works after seven-job New Route Available / Start New Route; prior assistant recorded existing-route preservation and actual governed export inspection. | Retain reported ordinary reception acceptance; exact live Drive file pins/writer and full device trace not independently re-established here. Target only outstanding automatic fresh-assignment re-add, skipped-generation reconciliation and unrelated-conflict isolation where live evidence is missing; reconcile 16-versus-21 discrepancy separately at producer. No invented jobs or workbook change. |
| Route insertion and field execution | PR #299 candidate accepted saved Home feedback and insertion progress/preview per audit. Previously restored route choice and replan remain protected. | Remaining preview/cancel, Apply, navigation, completion/reopen, backup and actual-work soak only where existing evidence is missing. Driving pause/resume is distinct from obsolete address review. |
| Authentication/publication | Historical approved devices and candidate access retained; current candidate health passed. | Production authentication cutover and candidate-specific handoff/device gates remain separate; no promotion authorized. |

### Seven drafts at the December 8 inventory — historical, not execution authority

Inventory from GitHub on December 8: all seven below are open drafts. Classification is a continuity decision, not branch deletion, closing, rebasing, merging or permission to resume. Reference-only does not mean that a feature or requirement is abandoned.

| Draft / exact head | Disposition and next authorized review |
| --- | --- |
| [#284](https://github.com/timbone72-CC/free-map-router/pull/284) `9a3c6f7a96833c8e41990ca4435304f80b2857ad` | **Active continuation, frozen.** Title and PR body describe Stage 2A but actual branch and [record](https://github.com/timbone72-CC/free-map-router/blob/9a3c6f7a96833c8e41990ca4435304f80b2857ad/docs/2026-12-05_ACTIVE_ROUTE_SYNC_STAGE2_STORAGE.md) extend through Stage 3G (portable timing and explicit owner notifications). Latest record reports 1335/1335 local tests, not fresh CI/live acceptance. Branch 11 commits ahead, 56 behind current main; 48 changed paths vs its base, with observed main-side path overlap in app.js and google-route-browser.js. Reconcile those and all relevant contracts before any authorized rebase. Preserve inactive existing implementation, no restart at Stage 2B, no second active-plan owner. |
| [#273](https://github.com/timbone72-CC/free-map-router/pull/273) `60cc81164d983c70cc5c1a5854336bb343e76e66` | **Superseded.** Its useful address-review retirement finding is already incorporated below; leave stale roadmap draft and stash untouched. |
| [#133](https://github.com/timbone72-CC/free-map-router/pull/133) `a6e047adc67ced59d1d02eb782aa98fdb86faa06` | **Reference-only, unresolved requirement.** Exact per-Order-ID expected-pay proposal. Current inbox-pay tests cover physical-stop totals/unknown amounts, not proof of exact job pay propagation. Reassess actual producer and receiver contract before any authorized continuation; preserve existing totals, manual gigs and print. |
| [#125](https://github.com/timbone72-CC/free-map-router/pull/125) `8ce7991d916e878a79ae0c73b01aec70978eeeaf` | **Reference-only, unresolved requirement.** Exact workbook due-date proposal with companion workbook #45. Current inspected inbox/route-history/route-plan sources do not establish the draft's per-Order-ID due-date storage path. Require current producer/consumer reality gate; do not equate manual-gig due dates with workbook due dates. |
| [#114](https://github.com/timbone72-CC/free-map-router/pull/114) `7f2e76110cc4b81ceccbcb6f100024d06f978e4c` | **Superseded as general workflow guidance.** Current AGENTS.md, hold and PR template govern continuity and approvals. Proposed Copilot-specific entry point is not present in current tree; separately evaluate only if needed. Do not overwrite current rules with stale template. |
| [#112](https://github.com/timbone72-CC/free-map-router/pull/112) `36ce0cfbcdc817b76fdd9fdac4c960060a42fe19` | **Reference-only diagnostic.** Historical test removes false Clinton completion markers in memory, not an approved repair. Current canonical persistence tests protect plan identity/revisions and current completion contract must govern any later investigation. Never clear real completion evidence to force reconciliation. |
| [#110](https://github.com/timbone72-CC/free-map-router/pull/110) `f7e787afe4232b44555520460222c27c6ac33f47` | **Reference-only safety repair.** Historical startup completed-gig crash mitigation; draft patches old manual-gigs ownership/cache pin. No present reproduction or proof of exact supersession established; re-evaluate current owner only if authorized and relevant. Do not copy old automatic-write logic or revive completed work. |

**Historical Stage 3G checkpoint for #284 (superseded by the December 10 checkpoint above):** existing stage record still requires clear/start membership-flag reconciliation, remaining independent gig actions and owner notifications, acknowledged independent deletion projection, conflict/review controls, superseded receipt/journal recovery, inter-tab writer discipline, configured asset/runtime mount and real-device validation. Prior work on private resource claim, authorization, deletion guards, work projection, portable timing and unified queue must be reviewed and reused rather than rebuilt. All remain inactive; no live provisioning or activation established.

**Historical December 8 next permitted work (superseded above):** Batches 1–5 merged as PRs #302–306. Owner explicitly approved lifting the hold after acceptance. Until the isolated AGENTS.md amendment merges, finish only the protected hold-lift documentation. Protected hold-lift PR #308 merged at `ef2d732abaf664743a41307c2f976d335922b4c9`; current AGENTS.md confirms release. Owner-directed Phase 2K resumption on December 8 reconciled Package 1 from exact PR #291/#293 acceptance records; it is accepted. Package 2 is next: reconcile remaining live workbook reception evidence at the affected boundary before progressing to PR #284 at its actual checkpoint. Reuse the [feature ownership map](2026-12-08_FEATURE_DEPENDENCY_OWNERSHIP_MAP.md), [verification efficiency evidence](2026-12-08_VERIFICATION_EFFICIENCY_USABILITY.md) and existing release utility; do not restart the foundation or change roadmap priority. No runtime change or deployment is authorized by the hold lift itself.

**Resumption change record (2026-12-08 Central):** Level 1 documentation only, owner directed resuming the existing checkpoint after #308, preserving accepted deferments and avoiding repeated testing. Scope: reconcile existing acceptance and next package in this roadmap only. Baseline `ef2d732abaf664743a41307c2f976d335922b4c9`. No workbook/router integration impact from this documentation edit. No runtime, tests, data, permissions, draft, deployment or verifier change. Preserve historical evidence, remaining live acceptance and all protected merge gates. Rollback via protected revert of this documentation change only. No local runtime tests or Desktop Commander calls.

### Batch 5 — closure audit and owner acceptance (2026-12-08)

Reviewed baseline PR #299 merge `e8103e0afdc6ef2251b32eda190d2e86697e4b6f` through Batch 4 merge `916a79dd0dc88f6323cbedb9c85fea60b177ee82`: 39 changed paths, limited to documentation and new offline-release-planner files. No existing application source, application tests, build configuration or CI workflows changed. All four PRs are merged and their exact-head required CI and preservation contexts succeeded (CI runs 48183877243, 48186070962, 48187518901, 48192651767 respectively). Main branch metadata confirms protected main, required verify (App 15368) and frn/feature-preservation (App 6059437), enforcement level everyone. Full administrative protection endpoint returned 403; do not infer a fresh complete settings or Cloud IAM certification. All seven draft heads in the ledger remain unchanged. Comparison from the final 57-test utility commit to the inspected main shows only documentation differences; no utility code changes. No new live deployment, full-suite execution, field certification or Cloud mutation was performed for this audit.

| Finding | Closure disposition and next owner/action |
| --- | --- |
| D01 — Release procedure | PR #302 merged; 57 tests and authenticated historical read-only compatibility passed. Owner previously accepted local-only lock, proven manual standalone rollback and separate first live transaction authorization. Release operator must use fresh exact-target preflight and controlled candidate-only release; no test deployment solely for closure. |
| D02 — Dependencies | PR #304 maps 15 feature groups and 98 existing test files. Future implementing agent refreshes affected dependency map before editing. |
| D03 — Overlapping ownership | **Owner accepted deferment.** Route UI owner to resolve competing insertion-button writers with a separately scoped targeted correction; retain canonical persistence and do not refactor other overlaps without demonstrated conflict. |
| D04 — Field usability | **Owner accepted deferment.** Existing insertion operator-flow tests and limited owner observations retained; implementing agent and operator complete affected outstanding direct-address, preview/cancel, Apply, navigation, completion/reopen, recovery and actual-work acceptance at the relevant runtime boundary. |
| D05 — Synchronization | **Owner accepted deferment.** Resume frozen PR #284 from Stage 3G only when authorized, reconcile actual main overlap, preserve single-owner contracts, existing shared write protection and independent backup; complete unresolved real-device checks before activation. |
| D06 — Continuity | PR #303 established this authoritative checkpoint; future implementing agent maintains it and reuses verified procedures. |
| D07 — Cache versions | **Owner accepted deferment.** Retain Batch 4 focused preflight and digest authority; asset owner may propose separately authorized single-source literal-pin improvement without weakening assertions or invalidation. |
| D08 — Verification efficiency | PR #305 preserves existing event-driven independent checks and lean evidence reuse. Owner declined follow-up checker; no latency reduction or new automation claimed. |
| D09 — Historical evidence | **Owner accepted deferment.** Responsible release/handoff agents reconcile existing automatic build-trigger provenance, workbook producer/consumer and device acceptance evidence at the affected boundary; missing evidence remains unverified and does not waive any gate. |
| D10 — Reuse | PRs #302–305 retain existing operational, feature and verification owners; implementing agents evaluate existing compatible work first. |
| D11 — Drafts | All seven classified and exact heads preserved; no deletion, rebase or automatic merge. |
| D12 — Tooling | Owner previously accepted deferral of floating build-tool pinning in PR #302; release/build owner retains immutable image identity and separately scopes tooling maintenance. |

Owner acceptance of D03/D04/D05/D07/D09 is acceptance of bounded residual risk and scheduling, not proof of resolution or permission to remove a requirement. The owner explicitly authorized the hold lift after PR #306 merged; the effective-release rule above governs when ordinary work may resume. Keep emergency repair and ordinary application use available, mandatory independent checks and all normal change/release approvals in force. No production promotion, new infrastructure, or live release authorized by this closure record.

**Batch 5 change record:** owner authorized final acceptance audit and explicitly accepted the five identified deferments. Documentation-only correction of this checkpoint and the release utility README status; no workbook/router integration impact. Baseline rollback `916a79dd0dc88f6323cbedb9c85fea60b177ee82` via protected revert of these documentation edits only. Review exact two-file scope and both normal mandatory PR checks. No new local tests or live smoke for documentation; no Desktop Commander usage. No hold lift by this PR.

**Batch 2 change record:** owner requested one consolidated continuity package (D06/D09/D11/D10). Level 1 documentation only; this section is the single current entry point in the existing roadmap, no competing status document or historical record deletion. Reviewed seven draft metadata/diffs, Stage 3G record, main-tree comparison, relevant source/test evidence and merged PR records. No workbook/router integration impact. No code, tests, data, draft state, permissions, runtime, workflow or release changes. Rollback via protected revert of this section only; hold and all prior requirements remain. Verify the one-file documentation diff and normal mandatory PR checks. No repeated runtime or live checks for this documentation change.

## Purpose

Make this document the durable execution roadmap for Field Route Navigator (FRN) as an independent, professional field-focused route planner: workbook-fed and manual work, route pay, realistic workdays, multi-day plans, navigation, one-owner multi-device operation and reliable field execution. Preserve future work-order, photo, business-media and file-organizer integration options without implementing those workflows now.

This is the single planning source of truth for this expansion. Add future ideas here instead of scattering the same plan across multiple documents.

The evidence and product reasoning behind the current route-planner direction are recorded in `docs/2026-09-02_ROUTE_PLANNER_PRODUCT_AUDIT.md`. That audit preserves alternatives, risks, and deferred ideas; this roadmap carries only the operator-approved direction so the planning source of truth stays concise.

## Owner-approved roadmap direction — 2026-12-06

The owner directed preparation for Phase 3 (work orders/photos), Phase 4 (business Drive job media) and Phase 5 (File Organizer integration), with implementation of each deferred. Phase 6 is retained. Consolidate the remaining route-planner features here; no existing functionality is authorized for removal.

| Track | Disposition |
| --- | --- |
| Phases 1–2J | Preserve implemented behavior and historical acceptance; candidate-specific gates remain separate. |
| Phase 2K | Active: reliability, targeted shared-data sync, work reception, one shared current plan, field execution, road awareness and acceptance. |
| Phase 3 | Prepare only; work-order/evidence runtime deferred. |
| Phase 4 | Prepare only; new job-media storage/upload runtime deferred. |
| Phase 5 | Prepare only; file-organizer runtime deferred. |
| Phase 6 | Active for route-related usability, resilience and field validation. Media-dependent checks remain deferred with their parent phases. |

Preparation means document ownership/integration boundaries, preserve compatible stable work/route identities, and evaluate reuse when a real requirement is defined. It does not mean adding dormant runtime code, speculative interfaces, hooks, permissions, duplicate job databases, extra Drive files or new services. Separate owner approval is required for Phase 3–5 implementation. Detailed historical requirements remain reference material, not an active build queue.

FRN remains independently usable without Field Work Hub (FWH), Field Photo Prep (FPP), the File Organizer or another optional app. FWH is a separate multi-user contractor dispatch, offline evidence, office review and controlled client-delivery product; FPP is a separate photo workflow. Evaluate existing capabilities and boundaries before any future reuse; no decision that FWH replaces FRN's work-order concept, app dependency, merger or authority transfer is approved. Preserve existing InspectorADE handoff and exact work identities.

## Approved Product Name — 2026-11-29

The permanent public-facing product name is **Field Route Navigator** (FRN), replacing Free Map Router as the display brand. Its purpose is field-focused route planning and workday navigation, not full business or employee management. The name does not make a pricing promise.

Implement the public-facing rebrand as a separate bounded change: visible app branding, page titles, installed-app display labels, and public branding pages. Preserve the existing repository name, hosting origins, Google Cloud project and services, authentication configuration, storage keys, Drive file and folder identities, and workbook contracts. Historical references and compatibility identifiers may retain the old name. No technical migration or deployment is authorized by this naming decision. Keep the authentication release gates intact; verify the branding change independently before publication.

## Approved Authentication Reliability Correction — 2026-11-28

The recurring Google sign-in defect is an approved, bounded maintenance project. Track its six tasks and evidence in the [Authentication Replacement Plan](2026-11-28_AUTHENTICATION_REPLACEMENT_PLAN.md) and subsequent workspace/device change records. The candidate now has authenticated workspace access, approved devices, persistent sign-in, bounded offline authorization, and governed shared storage. Both phones and the laptop have used the candidate. The earlier Task 2-next statement is superseded; do not equate candidate acceptance with general production publication. Final authentication publication/closeout and any outstanding integration acceptance remain separate gates.

## Data Ownership Rules

- Every manually created gig receives a stable internal `Gig_ID` or equivalent permanent job identity. Address alone is never the job identity.
- Vendor work-order IDs remain stored separately when available.
- InspectorADE jobs and HNP/other gigs may share one route experience, but HNP/other gigs must not enter InspectorADE prediction history or be treated as InspectorADE repeats.
- The app owns route-stop state and field capture state.
- Planning metadata such as estimated service time, due date, locked/assigned day, and day assignment belongs to the exact work item (`Source_ID`/Order ID or `Gig_ID`), not merely to the physical address.
- A physical address may still route once while contributing the combined service time of multiple distinct work items at that stop.
- A future multi-day **Route Plan** is owned by Free Map Router. The workbook may receive the active day's route for numbering/printing, but it must not become the durable database for the whole multi-day plan.
- Route Plan / Day / work-item planning records must be structured with stable identities and stale-write/revision boundaries so future true cross-device synchronization can be added without rebuilding the planner or making one device permanently authoritative.
- `Gig_Log` is the durable workbook mirror/ledger for manual gig/pay data; workbook-owned `Actual_Pay` must survive later FMR syncs.
- Google Drive owns job media files once the Phase 4 storage design is approved; the app will record upload state and location rather than treating transient browser state as the durable media archive.
- Existing InspectorADE/workbook address corrections remain owned by the permanent address-corrections store. They are not replaced by the Manual Work Library or by point-in-time backups.
- Cross-device writes must be stale-safe so an older phone/PC state cannot silently replace newer job data.

## Target User Flow (historical full expansion; work-order/media portions of steps 9–14 deferred)

1. Receive InspectorADE jobs from the workbook and/or manually add an HNP or other gig in Free Map Router.
2. Mix all selected work into one planning pool while retaining each exact Order ID / `Gig_ID` even when several work items share one physical address.
3. For an ordinary one-day route, optionally set the route date, departure time, preferred field-work finish, home-by time, and realistic service duration; normal inspection work starts with a five-minute planning default and verified interior work with a twenty-minute planning default unless explicitly overridden. Preferred field-work finish defaults to 3:00 PM and home-by defaults to 5:00 PM; both are adjustable for the selected day.
4. For a larger workload, create a multi-day Route Plan so work can be divided into Day 1 / Day 2 / Day 3 or an automatic number of days without losing or duplicating any selected work item.
5. Optimize each chosen day using the existing Basic or Google route paths; Google remains the traffic-aware time-planning authority while Basic remains the protected fallback route-order option.
6. Show expected route pay, work-item count, physical-stop count, estimated service time, and estimated finish/home time for the selected day where the available data supports it.
7. Use the built-in known-road/construction-avoidance capability when field knowledge says a road or corridor should not be used even if Google's current road data has not caught up. The capability is a standard part of route planning, while entering a restriction is only necessary when there is actually something to avoid.
8. When the route changes after work has started, use the explicit **Replan Remaining From Here** path that replans only unfinished work from the current/chosen position back to Home rather than pretending the vehicle is still at Home.
9. Tap an HNP stop to open its job/work-order view.
10. Capture or attach required job-site photos from the phone using an evidence plan tied to the exact gig/work order, not merely a loose camera roll.
11. Keep each photo tied to the correct `Gig_ID`, work order, evidence category/line item, and capture session from the moment it enters the job workflow.
12. Preserve the original field evidence and any required capture metadata; derivative resize/compression is allowed only after the client-specific requirement is known.
13. Save/upload job media safely to the configured Google Drive destination, with recoverable pending state when offline or interrupted.
14. Preserve the existing HNP/gig handoff to the workbook and mixed Google Print output. Additional evidence-specific handoff is deferred.
15. Record actual pay later without overwriting what the route was expected to earn when planned.

## Route-Planning Usability Principle

The route-planning upgrades are capabilities, not mandatory wizard steps.

- The current simple one-day routing path must remain quick and usable when the operator does not need advanced planning controls.
- Departure time, preferred field-work finish, home-by time, per-work-item duration overrides, multi-day planning, manual day locking, and similar planning controls should be available when useful without forcing the operator to configure every field for every route.
- Sensible defaults should carry ordinary routes so the operator can use the extra detail only when the day requires it.
- Standard built-in capabilities such as known-road/construction avoidance remain part of the product even though no restriction entry is needed on days when there is nothing known to avoid.

## Route-Planner Product Structure Principle

Prepare the app for a modern route-planner experience early, but defer professional visual polish until the planning behavior has survived real field use.

Early route-planner phases should establish the permanent structural concepts that later polish will use:

- current day / Route Plan context;
- a day summary model for work-item count, physical stops, pay, departure, preferred field finish, estimated home time, and warnings when data supports them;
- a planning **Map / List** ownership model rather than a route surface that is only a long list of controls;
- reusable stop-card data such as stop number, address, exact work items, service time, due status, ETA/schedule facts when available, and active-plan completion status;
- a clear distinction between primary route actions such as Optimize / Start Route and secondary maintenance, export, workbook, Garmin, clear, and advanced planning actions;
- responsive boundaries that can later support desktop map+list and phone map/list switching without creating two different planner systems;
- styling and visual polish separated from route behavior so a later professional-design pass does not require rebuilding the planner.

Plain early UI is acceptable. Do not spend implementation time polishing temporary layouts that the roadmap already intends to replace.

## Shared Data and Future Route-Plan Synchronization Boundary

Shared permanent-address synchronization is implemented and candidate-tested. It uses the authenticated workspace/device scope, governed shared storage, durable local queue, canonical record revisions, exact identity mapping, deletion tombstones and recoverable projection journal. Saved addresses, pins, Home and the general Home By enabled preference participate; permanent address corrections and the Manual Work Library use their existing governed record owners. Foreground, reconnect and bounded read-only periodic refresh are implemented, with local conflict and offline protections.

Route Plans, Day assignments, temporary completion state and individual manual-gig occurrences are still device-local. A confirmed shared deletion removes that exact address's local route/gig references on each receiving device; this is not general cross-device editing of gigs or Route Plans. Backup/restore remains recovery, not live plan synchronization. Keep stable identities and stale-write boundaries; any broader route-plan synchronization needs its own approved design. See [shared sync application integration](2026-12-02_SHARED_SYNC_APPLICATION_INTEGRATION.md) and [confirmed deletion projection](2026-12-03_PHASE_2K_CONFIRMED_DELETION_PROJECTION.md).

## Product Lanes

One master roadmap; the active route-planner lane includes retained route-related Phase 6 improvements. The field-media lane is preparation-only and does not block route-planner completion.

### Lane 1 — Route Planner Core

Phase 2F–2K plus route-related Phase 6: selectable sync, work-item planning, time-aware routing, planner UI, multi-day plans, active-plan completion, replanning, day-aware workbook return/print, known-road handling, shared current-plan sync, persistence, field soak and usability.

### Lane 2 — Field Operations (deferred)

Phases 3–5 and media-dependent Phase 6: prepare only. Revisit work-order/evidence, photos, business Drive media and file-organizer integration when the owner identifies a need and approves a design. Preserve exact work identity and route context for separately approved optional integrations; no runtime dependency on this lane.

## Planned Job Lifecycle (future field-media reference, not an active runtime requirement)

Initial lifecycle to validate during implementation:

`RECEIVED -> ROUTE_PLANNED -> IN_PROGRESS -> PHOTOS_PENDING -> COMPLETE -> UPLOADED -> SUBMITTED -> PAID`

The exact labels may change before implementation, but the build must have an explicit lifecycle rather than unrelated checkboxes scattered across the app and workbook.

Rules:

- Completion and upload are separate states.
- A job can be complete in the field while media upload is still pending.
- A failed upload cannot silently mark a job uploaded.
- Later workbook/pay edits must not erase field evidence or the lightweight completion state that is still required by an active Route Plan.

## Roadmap

### Phase 1 — Safe Baseline and Manual Stops

Before runtime work:

- Record the current live app commit/version and rollback point.
- Preserve current workbook import, Basic/Google route selection, corrected-address behavior, route persistence/backups, navigation, and current Google Print behavior.

Build:

- Add manual stop creation directly in Free Map Router.
- Minimum planned fields:
  - stable internal `Gig_ID`
  - source/company (`HNP`, `Other`, etc.)
  - address
  - work-order/job ID when available
  - expected pay when known
  - notes
  - route inclusion state
- Manual stops must behave like normal stops for selection, ordering, Basic optimization, Google optimization, navigation, saving/restoring, and printing.
- Repeated visits to the same address must remain distinct gigs when their IDs/work orders differ.

Acceptance direction:

- Existing workbook-fed routes still work unchanged.
- Manual and workbook stops can coexist in the same route.
- A stale device state cannot silently delete or replace a newer manually entered gig.

**Current status:** Implemented and live-tested. Manual gigs remain separate from InspectorADE history and can share one physical stop with workbook work.

### Phase 1B — Manual Work Library and Due Dates

Keep the next step narrow: add durable reuse and simple scheduling for manual/HNP work without turning Free Map Router into a calendar system.

Permanent Manual Work Library:

- Store reusable manual/HNP properties in one permanent Google Drive Manual Work Library.
- A property record owns the reusable physical address, corrected address/pin when applicable, and property-level notes.
- The library is independent of today's route membership. Removing work from Build Route must not delete the permanent property.
- The library must not replace or duplicate the existing InspectorADE permanent address-corrections file.
- Saving a manual property should update its durable library record automatically when Drive is available; **Back Up Now** remains a separate whole-app recovery snapshot.

Repeat-job templates:

- A repeat template attaches to one permanent manual property and may store company/source, normal expected pay, default notes, cadence, next due date, and alert lead time.
- The template is not today's gig. When the operator chooses **Add to Route**, Free Map Router creates or activates a distinct gig occurrence with its own `Gig_ID`.
- Keep recurrence intentionally small at first: every X days, every X weeks, or every X months.
- The next scheduled occurrence should normally advance from the scheduled due date rather than drifting from a late completion date.

Due alerts:

- Free Map Router automatically evaluates due status when the app opens or refreshes.
- Initial statuses: **Overdue**, **Due Today**, **Due Soon**, and **Upcoming**.
- A small Home summary may show counts such as `2 due soon • 1 overdue` and link to the existing manual-work surface; do not add another top-level page just for alerts.
- A due alert may offer **Add to Route**, but due work is **never automatically added** to Google Route or Basic Route.
- The operator always decides whether a due job belongs on today's route.
- No Google Calendar, background push-notification service, or new notification permission is part of Phase 1B.

Deletion safety:

- **Remove from Route** changes route membership only.
- **Delete Gig** removes only that gig occurrence and keeps the reusable property.
- Normal property removal should prefer **Archive** so an accidental cleanup is recoverable.
- Permanent property deletion must use an explicit destructive warning and must not silently destroy the only durable copy.
- A Build Route removal that deletes the saved address is a defect, not intended behavior and not something the Drive library should mask.

Phase 1B exclusions:

- no InspectorADE workbook schema/runtime changes;
- no changes to InspectorADE `Job_Log`, `Prediction_History`, or prediction scoring;
- no Google Calendar integration;
- no background push notification service;
- no new Google permissions unless a later approved implementation proves they are required;
- no route auto-add from schedules;
- no photo/media workflow yet.

**Current status:** Implemented as the durable Manual Work Library / repeat-template foundation used by the later Phase 2 gig flow.

### Phase 2 — Gig Workbook Handoff, Route Pay, and Mixed Print

Create a separate gig data path rather than reusing InspectorADE `Job_Log`.

Implemented behavior:

- manual gigs carry due/completed dates while preserving immutable `Gig_ID` identity;
- expected route pay combines InspectorADE and manual-gig work without combining their histories;
- manual gig records sync explicitly through the governed Gig Handoff into workbook `Gig_Log`;
- workbook `Actual_Pay` remains workbook-owned and is preserved by later FMR syncs;
- route return carries exact workbook Order IDs and exact manual `Gig_ID` values by visible physical stop;
- Google Print can show InspectorADE and manual-gig cards in the same current route packet;
- blank manual expected pay remains visibly unknown rather than silently becoming `$0`;
- visible **Include in Route** checkboxes show and control manual-gig route membership directly;
- Drive identity is pinned to the governed Free Map Router folder/resources rather than name-based duplicate-folder lookup.

**Production checkpoint — 2026-08-27:** Phase 2A through Phase 2E were production-validated after an ordered workbook-first rollout. The governed workbook handoff produced a current 13-job LIVE route, the production FMR read it successfully, and the mixed exact Order-ID/Gig-ID round trip had already passed in the Live Sandbox/shared handoff with mixed Google Doc output. See `docs/2026-08-27_PHASE_2_PRODUCTION_COMPLETION_RECORD.md`.

Use a real-work soak before adding photo/media runtime. Watch for route-pay mismatches, stale gig sync, wrong route membership, mixed-print identity errors, and Drive handoff failures. Phase 2 completion does not authorize Phase 3 runtime edits.

### Phase 2F — Selectable Sync Cleanup

Finish the already-approved workbook ↔ Free Map Router route-membership cleanup before multi-day planning depends on that boundary.

Required behavior:

- send exactly the selected eligible InspectorADE assignments;
- retain every distinct selected `Source_ID` / work-order identity when multiple selected assignments share one physical address;
- completed, cancelled, or previously sent work must not silently re-enter a new route sync merely because another assignment shares the address;
- resend/override must be explicit;
- prediction identity remains separate from FMR stop identity and permanent address correction;
- starting or refreshing a workbook route must not silently discard included manual gigs.

Acceptance direction:

- a deliberately selected small subset reaches FMR with no extra eligible/completed/cancelled jobs;
- same-address multi-order work remains one physical driving stop with all intended work IDs preserved;
- later route-planning phases can trust the incoming work pool.

### Phase 2G — Work-Item Planning Foundation

Add the minimum planning metadata needed to model a real workday without turning a physical address into a work-item identity.

Planning rules:

- service duration belongs to the exact work item, not the address;
- normal InspectorADE inspection planning default: **5 minutes** unless overridden;
- interior inspection planning default: **20 minutes** unless overridden;
- do not infer or hard-code which InspectorADE job/work codes are interior until the mapping is verified against real work;
- once a verified code mapping exists, FMR should automatically apply the interior planning default to those exact verified codes; unknown or unverified codes must not be guessed and remain subject to the normal default/manual override;
- if one physical stop contains a five-minute job and a twenty-minute job, the planner should treat that stop as one drive stop with **25 minutes** of service time;
- manual/HNP gigs may later carry their own default or per-occurrence duration without changing physical-stop identity;
- due date / assigned day / locked-day information, when available, belongs to the exact work item;
- generic High/Medium/Low planning priority is intentionally excluded from the first route-planner release unless a later real workflow proves it is needed;
- geography must not push genuinely due work to a later day merely because another split looks cleaner;
- local route date/time values must be timezone-safe so a future morning route does not shift because of UTC or daylight-saving conversion;
- new planning records should use stable identities and revision/update boundaries that do not depend on one browser being permanently authoritative.

Cross-system implication:

- the current workbook Address Inbox is address-oriented, so any future InspectorADE per-order planning metadata must be added backward-compatibly and must retain exact `Source_ID` ownership;
- the workbook must not become the durable owner of FMR route-day state.

### Phase 2H — Time-Aware Single-Day Routing and Planner UI Foundation

Make the existing Google route model reflect the operator's real working day and establish the permanent planner structure before multi-day splitting is introduced.

Initial workday controls:

- **Route date / departure time:** operator-selected, with a convenient current-time default for same-day planning;
- **Preferred field-work finish:** default **3:00 PM**, editable for the selected day;
- **Home by:** default **5:00 PM**, editable for the selected day;
- 3:00 PM is a preferred field-work finish target, not an automatic route-failure boundary. The planner may show a sensible route that runs somewhat later when that still fits the operator's stronger home-by goal, but it must make the overrun visible rather than hiding it;
- the home-by value is the stronger daily planning bound. If the selected work cannot meet it, the planner must report the overflow/constraint conflict and require an operator adjustment or explicit override rather than silently exceeding it;
- these controls should have usable defaults and must not force an extra setup workflow for an ordinary one-day route.

Google-route requirements:

- feed realistic service duration into the Google model rather than the current zero-second visit assumption;
- use the selected future departure time so traffic-aware planning is based on the intended route date/time rather than simply the moment the Optimize button is pressed;
- preserve the current one-driver / one-vehicle round trip that starts and ends at Home;
- preserve traffic-aware time optimization, the working large-route 30s/60s solver timeout behavior, and complete-response validation;
- retain useful Google schedule output such as visit timing, vehicle start/end timing, and total service/travel duration so the app can show a truthful estimated day instead of only stop order;
- make those schedule facts available to the day summary / stop-card model without requiring a dense timetable as the first mobile UI;
- if the selected work cannot fit the chosen workday, report the overflow clearly rather than silently omitting work.

Planner UI foundation before Phase 2I depends on it:

- establish a real planning Map/List surface within the protected existing navigation rather than adding a new top-level page;
- establish reusable day-summary and stop-card data models before multi-day logic needs to render them;
- preserve exact work identities under each physical stop while displaying one numbered driving stop;
- separate primary planning/execution actions from secondary workbook, Garmin, clear, maintenance, and advanced controls in the page structure even if the first styling remains plain;
- design responsive ownership so later professional desktop/mobile presentation can be added without rebuilding route state or optimization logic;
- do not spend this phase on professional visual polish, animations, decorative styling, or a cosmetic redesign.

Basic route boundary:

- Basic Route remains a protected fallback ordering method;
- because it does not use Google's live/forecast traffic model, it must not present the same confidence in time-of-day/home-by estimates as Google Route.

### Phase 2I — Multi-Day Route Plans

Add a deliberate planning layer above the current Google/Basic route slots rather than multiplying ad-hoc saved routes.

Target model:

- **Route Plan** = all selected work to be completed across one or more days;
- **Day** = one dated subset of that plan with its own departure, preferred field-work finish, home-by, work-item assignments, and route status;
- **Route** = the Google or Basic ordering for that day;
- Route Plan / Day state must have stable identity/revision boundaries suitable for later stale-safe synchronization without requiring live sync in this phase;
- existing valid single-day Google/Basic route history must migrate safely into a one-day plan rather than disappear.

Planner behavior:

- allow Day 1 / Day 2 / Day 3 or automatic day count;
- multi-day planning is available when needed and must not replace the simple one-day path for smaller workloads;
- split the workload using geography plus due dates plus realistic service time and daily hours;
- keep multiple work items at one physical address on the same day by default so the operator is not sent to the same property on separate days without a deliberate override;
- allow manual movement or locking of work items between days before final optimization;
- every selected work item must appear exactly once across the active plan unless the operator explicitly removes it;
- no silent skipping, duplication, or overflow loss;
- optimize each day separately as one vehicle rather than pretending different calendar days are multiple simultaneous vehicles;
- make Google reoptimization an explicit action so automatic splitter retries cannot create wasteful API usage loops.

Active-plan completion and replacement rules:

- a completed work item disappears from the **remaining work** view but retains only the lightweight identity/status needed to prevent it from re-entering the active plan during replanning;
- do not accumulate duplicate copies of address, coordinates, pay, route geometry, notes, or other already-owned job data merely to preserve completed-route history;
- detailed completed-route history is not a permanent FMR archive requirement;
- when the operator starts creating a different Route Plan while another plan is active, FMR should warn that an active plan exists and ask whether to delete/replace it;
- confirming deletion/replacement may purge the old plan's temporary completion state as part of starting the new plan; cancelling must leave the current plan untouched.

Day summary direction:

- show work-item count and physical-stop count separately;
- show expected pay when available;
- show estimated service time, drive time, preferred field finish, and home time when supported by the chosen optimizer;
- use retained Google schedule/ETA facts to support useful stop cards and route summaries without requiring every timestamp to dominate the mobile screen;
- make it obvious which day and optimizer are currently displayed.

**Current status — 2026-09-08:** Complete. Phase 2I-A through 2I-D are merged and published. The final runtime is `de7d63909268f6bac770f671bad15991ae9fb954`. Route-history v7 / backup v5, multi-day Day management, local assignment, per-Day Workday state, manual move/lock, and active-plan completion/replacement are all in the published app. The final coherent deployed-artifact closeout smoke passed with no completed-work resurrection, no pending-work loss, and the five-page desktop/phone planner boundary preserved. See `docs/PHASE_2I_MULTI_DAY_ROUTE_PLAN_CLOSEOUT_2026-09-08.md`.

### Phase 2J — Day-Aware Workbook Return and Print

**Status:** Historical implementation, deployment and cross-system acceptance completed on 2026-09-09. See [Phase 2J closeout](PHASE_2J_DAY_AWARE_WORKBOOK_RETURN_AND_PRINT_PLAN_2026-09-08.md). The new candidate's workbook connection/handoff permissions and end-to-end acceptance must be tracked separately; the historical gate is not proof that the new candidate handoff is complete.

Make the workbook/FMR integration understand that one active day's route may be a deliberate subset of a larger Route Plan.

Required boundary:

- FMR remains the owner of the complete multi-day plan;
- **Send Route Order to Workbook** sends the active day only;
- the workbook numbers/prints only that returned day while leaving the other planned days stored in FMR;
- the existing exact current-inbox protection must be evolved safely so a valid Day 1 subset is not misclassified as a damaged/missing-ID return merely because Day 2 and Day 3 remain in the source planning pool;
- returned InspectorADE Order IDs and manual `Gig_ID`s remain exact work identity; address text remains context only;
- Day 2 can later be sent/printed without requiring the operator to rebuild the full plan or accidentally re-import Day 1 work;
- route date/day labeling should be visible enough that a printed packet cannot be mistaken for another day's route;
- the current misleading route-order success count should be cleaned up here so the message reports InspectorADE jobs, manual gigs, and total work items rather than only “workbook jobs.”

This phase is cross-application work and must use the Integration Contract / Cross-System Reality Gate when implementation is authorized.

### Phase 2K — Replanning, Persistence, Road Avoidance, and Real-World Soak

**Status — 2026-12-10:** IN PROGRESS; see the current December 10 checkpoint above for activation and acceptance. Historical December 6 record follows. Historical December 3 checkpoint: candidate `fmr-route-optimizer-00138-vxj`, runtime `0b5b11ff19149278592575b8109987ea8de9eb73`, exact CI 1,188/1,188. PR #290 exact CI 1,242/1,242; operator accepted label sync on `fmr-route-optimizer-pr290-9685d2a`. Latest confirmed candidate deployment: `fmr-route-optimizer-pr291-41f9519`, runtime merge `41f9519fc40f4a4929a9276998ec312cf1fd4e13`, exact PR #291 CI 1,250/1,250, independent preservation passed, Cloud Build `7d42f93f-158e-4d83-a5be-8b4e6862c824` SUCCESS, exact live runtime assets matched. At that deployment production remained on `00098-ln5`; refresh actual deployment state before release. PR #291 merged and candidate-deployed; subsequent #291 and #293 PR comments record operator acceptance as reconciled in the current ledger above. At that historical checkpoint PR #284 was open and inactive; it has since merged and owner-workspace activation was authorized in #314. Do not equate historical or candidate acceptance with production cutover.

#### Implemented and candidate-deployed

| Work | Evidence / status |
| --- | --- |
| Shared workspace, device authorization and permanent data synchronization | PRs #250–257 and earlier workspace/shared-sync implementation records; reviewed join, correction/library sync, reconnect/foreground refresh, bounded periodic reads, clock and offline fixes, routing quota isolation. |
| Replan Remaining From Here | PRs #258–260; separate field origin and Home destination; one-shot GPS or confirmed Heading Here, preview/cancel, guarded active-Day Apply, exact unfinished work identities, Basic/Google support. Field route acceptance and full real-work soak remain open. |
| Starting address usability | PRs #261–264; saved-address fallback, searchable visible results, nearby GPS-based search and pin filters. No continuous location tracking. |
| Find Missing Pins | PRs #265–266; explicit bounded Geoapify batches, conservative property-pin acceptance, cancellation and manual-pin/stale-record protection. Device-local review history avoids repeating previously reviewed unresolved addresses; explicit retry and correction invalidation remain available. |
| Independent address deletion | PRs #268–270; one confirmation, selected addresses or Delete All, exact attached local gigs/route references, no compulsory archive, no automatic resurrection by the Manual Work Library. Recurring templates, reusable properties and unrelated work are preserved. PR #267 is superseded and must not be merged. |
| Cross-device deletion | PR #271; verified canonical tombstones project exact address/gig/route removals on every approved device without a second confirmation. Unrelated route-edit conflicts cannot block the confirmed removal phase. Genuine pending writes, active edits, stale generations and invalid snapshots remain protected. |

**Live acceptance — confirmed by operator on 2026-12-03:** The four-address deletion with attached gigs worked after PR #270. Following PR #271 deployment, the laptop and both Android phones each reported 389 saved addresses; the previously reported phone count of 512 converged to 389 without repeating the cleanup. The 123-address regression also passed in the two-controller fixture. This closes the reported deletion synchronization issue; it does not establish unrestricted synchronization of other device-local work. Local reference removals may precede shared confirmation or a journal recovery; do not revive tombstones or downgrade to an incompatible reader during an unsettled journal.

Implementation evidence: [operator replan](2026-12-03_PHASE_2K_OPERATOR_REPLAN.md), [nearby and pin filters](2026-12-03_PHASE_2K_NEARBY_AND_PIN_FILTERS.md), [bulk pins](2026-12-03_PHASE_2K_BULK_MISSING_PINS.md), [pin review history](2026-12-03_PHASE_2K_PIN_REVIEW_HISTORY.md), [independent deletion](2026-12-03_PHASE_2K_INDEPENDENT_ADDRESS_DELETION.md), [confirmed gig deletion](2026-12-03_PHASE_2K_CONFIRMED_ADDRESS_GIG_DELETION.md), [cross-device deletion](2026-12-03_PHASE_2K_CONFIRMED_DELETION_PROJECTION.md).

#### Consolidated active execution queue — 2026-12-06

Read with [SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md](../SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md). This order consolidates agreed work; new runtime designs and each applicable approval/acceptance gate still require their existing process.

| Batch | Remaining scope | Current evidence / completion gate |
| --- | --- | --- |
| 1. Targeted shared address sync | **Accepted.** Verified pins, Home, general Home By and address corrections with affected-only timing invalidation and existing busy/conflict protections. | Contract adopted #288–289; notes/labels #290 accepted. #291 and #293 merged and operator accepted; see current acceptance ledger. Preserve existing behavior and reuse accepted evidence. |
| 2. Workbook reception and targeted conflicts | **Implementation merged; remaining acceptance.** Automatically resolve/re-add verified legitimate fresh work at deleted addresses; reconcile devices that missed generation changes; isolate unrelated review from valid imports/restores. Preserve new-route confirmation, exact Order IDs, approved corrections and stale-replay protection. | #294 and companion #59 merged; ordinary seven-job reception/activation previously reported accepted. Reconcile exact governed artifact prerequisites and remaining targeted live cases, not a repeat of development or ordinary reception. Investigate known 16-job inbox versus 21-job backup discrepancy separately on producer side; never fabricate omitted jobs. Actual producer/consumer acceptance required for affected handoffs. |
| 3. Live active-plan and gig sync | **Candidate activated; partial real-device acceptance.** One logical current plan across approved devices: both route versions, Days, exact assignments and completion. | #284 merged, #314 activated owner workspace, #315/#317/#318 repairs merged. Three-device route reconciliation and automatic completion propagation accepted. PR #334: automatic adoption of existing shared route accepted on Samsung. Next fresh-route activation, A16 on PR #334, and remaining affected gig/multi-day/offline/backup cases remain open. See December 13 checkpoint; no second plan owner or historical archive. |
| 4. Field execution and changing work | **Owner-approved bounded plan:** 4A pause/resume; 4B new work and route changes; 4C recovery and field acceptance. See the plan and finish line below. | 0/3 batches completed at adoption. Preserve existing replan, chosen start, Google insertion, navigation, completion and recovery; retain affected-boundary acceptance and separately review clear/rolling-backup semantics. |
| 5. Road awareness and calibration | Controlled known-road/construction avoidance test and evidence-based implementation; truthful timing when inputs change, explicit paid reoptimization; field calibration of service/travel/finish estimates; consider configurable reserve only if actual field evidence warrants it. | Planned. Preserve Basic fallback and ordinary no-restriction workflow; no promise Google Maps honors arbitrary blocked corridors before testing. |
| 6. Usability and release closeout | Retained route-focused Phase 6: daily Home summary, responsive Map/List and stop cards, clear actions, fewer taps, actionable sync/recovery status, real-work soak. Candidate active-Day workbook return/print and final authentication/production readiness. | Active objective. Professional polish follows reliable core behavior; cutover separately authorized. |

Existing capabilities to preserve, not rebuild: Replan Remaining From Here, Optimize New Stop Only, saved-address starting point/Heading Here, GPS-on-demand nearby and pin filters, bulk missing-pin review, Basic/Google switching, avoid tolls, both route orders, multi-day assignment/locks, exact stop completion, address deletion and cross-device permanent-data sync.

**Retired address-review draft, not route pause/resume:** PR #273's documentation-only draft records that audited stash `a04466c8e98a222da2309f4d3c8be9380f21724c` (base `bfd56ec`) paused obsolete address-deletion review; PRs #269–271 supersede that workflow. Keep as historical reference, do not apply, rebase or revive its archive/reference blockers. Real driving-route pause/resume is a distinct future design. This consolidation incorporates #273's useful finding; do not merge its stale competing roadmap draft blindly.

**Acceptance and release boundaries:** Required CI and independent preservation remain mandatory. Candidate replan/navigation/completion/reopen, verified rolling backup/restore, active-Day workbook send/receive/print, real-device sync and field soak require current evidence where outstanding. Credit accepted tests rather than repeat for reassurance. Final authentication publication/production cutover separately governed. The missing-work discrepancy is a separate producer investigation, not permission to change workbook history or eligibility.

#### Package 4 — bounded implementation plan and finish line

**Owner-approved — 2026-12-10 Central.** The owner agreed to record this plan before beginning 4A. Objective: change a working day without losing completed work, disrupting an existing route or starting over. Three consolidated batches; do not expand Package 4 after its finish line is satisfied. Status at adoption: 0/3 complete. The following defines intended operator outcomes, not an assertion that controls already exist or an approved storage/API design.

| Batch | Bounded scope and observable outcome |
| --- | --- |
| 4A — Pause and resume | Interrupt an unfinished driving route, retain position in the work sequence, both usable route orders and exact completion, and resume the remaining work later, including after closing and reopening FRN. Reuse the current route/Day/navigation owners. Determine the smallest pause/resume design from current code and contracts before editing; no continuous GPS or assumption that FRN controls external navigation. |
| 4B — New work and route changes | Stage new work without silently replacing or reshuffling the active plan. Operator can choose to insert into the current route, assign to another Day, or leave unplanned. Reuse existing pending workbook route, Optimize New Stop Only, Replan Remaining From Here and Day planning where compatible; preserve exact Order IDs, Gig IDs, both route versions and started/completed/printed/locked work. Keep deliberate Start New Route behavior and workbook ownership intact. Establish exact placement semantics before implementation; no automatic paid optimization. |
| 4C — Recovery and field acceptance | Verify affected pause/resume, placement, replan preview/Cancel/Apply, navigation, completion, reopen and approved-device continuation using realistic workflows. Verify existing rolling backup and recovery independently of live synchronization; review legacy clear/backup coupling separately and do not change Clear Route semantics without approved reconciliation. Preserve one current rolling backup and exact multi-day work identities. Credit existing evidence; do not repeat unrelated accepted checks. |

**Finish line — all applicable outcomes evidenced in normal field use:**

- [ ] Pause an unfinished route and resume it later.
- [ ] Close and reopen FRN without losing progress.
- [ ] Receive new jobs without automatically replacing the active route.
- [ ] Insert new work or assign it to another Day, with the choice to leave it unplanned.
- [ ] Replan without disturbing completed or locked work.
- [ ] Continue affected work on another approved device.
- [ ] Recover saved work using the existing backup mechanism.
- [ ] Pass required verification and affected field acceptance, including cross-system reality checks if the workbook handoff is affected.

**Scope limits and sequencing:** preserve existing controls, routing providers, Heading Here, GPS-on-demand, multi-day planning, synchronization, recovery, one-owner authority and branch protection. No new infrastructure, continuous tracking, unnecessary optimizer charges, wholesale redesign or unrelated cleanup. The illustrated controls in the planning conversation are conceptual, not mandated visual design. No blanket acceptance of Packages 2/3: verify outstanding dependencies where needed and observe automatic next-route activation in normal use. Use the existing risk-matched approvals, exact-head CI, independent preservation and release authorization. Resynchronize at the established checkpoints; do not create new gates or repeat accepted evidence. When all finish-line outcomes are evidenced, record closure and proceed to Package 5 (road awareness/calibration), then Package 6 (usability/release closeout). Route-planner completion is readiness for separately authorized production release, not automatic promotion or implementation of media Phases 3–5.

**Plan adoption change record:** owner instruction to record the agreed bounded plan in the existing roadmap before beginning 4A. Level 1 documentation only; baseline `6c2d3579b0ce9d25d59a5f71493d0abcacc6f764`. Also reconcile the now-successful PR #319 automatic verification in the current checkpoint. Preserve the five accepted deferments and all outstanding acceptance and release gates. No workbook/router integration impact from this edit; no runtime, data, workflow, permission, infrastructure or deployment changes. Rollback via protected revert of this roadmap-only change. Diff/contract review and normal required PR checks; no extra local runtime tests or live smoke. Next authorized action after protected merge: bounded 4A owner/design review and implementation subject to existing safeguards.

The detailed approved requirements below remain the acceptance target. Finish the route-planning track by protecting it against the changes that happen during actual field work.

Replanning and persistence:

- a newer workbook export must not silently destroy an existing multi-day plan;
- new work arriving mid-plan must never silently reshuffle or replace the active plan. the approved Package 4B outcome is operator-controlled staging and placement, including leaving work unplanned; exact control layout, storage and insertion behavior remain to be designed within existing contracts;
- started, completed, printed, or otherwise locked work must not silently move to another day during replan;
- add an explicit **Replan Remaining From Here** path: initial planning remains `Home → planned work → Home`, while an in-field replan uses the current/chosen position → unfinished work → Home;
- Replan Remaining uses only unfinished work and the active plan's lightweight completion identity so completed jobs cannot be re-added;
- the first version does not require continuous background GPS/fleet tracking. A user-invoked current-location or chosen-current-point replan is sufficient;
- backups/restores must preserve the multi-day plan and its exact work-item identity;
- any future true multi-device route-plan editing must use stale-safe revision rules and an authenticated central authority rather than treating backup/restore as live synchronization;
- the existing shared permanent-record service and separately governed active-route synchronization are in candidate use; preserve their separate owners and verify outstanding Route Plan, Day and gig occurrence scenarios at the affected boundary;
- API usage should be guarded so FMR performs local/geographic candidate splitting first and sends only serious day candidates to Google rather than brute-force retrying many combinations.

#### Standard known-road / construction avoidance

Known-road/construction avoidance is a **standard built-in route-planning capability**.

It is not an optional add-on that may be omitted from the planned product. At the same time, ordinary routing must not force the operator to enter or acknowledge a restriction when there is no known road problem that day.

Design direction:

- the feature ships as part of the standard route-planning toolset;
- when no known restrictions are recorded, routing proceeds normally with no extra required setup;
- the operator may add a known closed or undesirable road/corridor with a short name, reason, and optional until-date;
- the operator may remove, ignore, or temporarily disable any saved road restriction;
- the feature must never modify saved job addresses, Order IDs, `Gig_ID`s, permanent correction aliases, or prediction identity;
- when a restriction applies to a plan/day, FMR should use the known restriction as planning guidance and/or warn when the selected Google route appears to depend on that blocked corridor;
- because normal Google Maps multi-stop links recalculate the actual road path, the first version must not falsely promise that a marked road can never be used by Google Maps navigation;
- during this phase, perform a controlled real-world test with a known closure/undesirable corridor and measure what Google Route Optimization and the final Google Maps navigation path can actually be influenced to do;
- choose the strongest practical first-version enforcement/warning method only from that test evidence; do not pre-commit to a forced-detour technique that Google may not honor;
- any later stronger enforcement method (for example, forced detour waypoints or a different route-path/navigation contract) requires its own design and approval rather than silently replacing the current Google Maps behavior.

This standard feature exists for cases where field knowledge is newer or more accurate than Google's current road-closure data. The capability should always be available even though the operator only needs to enter restrictions when a real closure or avoidance condition exists.

Real-world soak and calibration:

- test representative large routes, same-address multi-order stops, manual gigs, interior inspections, different departure/preferred-finish/home-by times, known road closures, and day-to-day replanning;
- compare predicted versus actual finish/home times;
- keep five-minute normal and twenty-minute interior service defaults as starting estimates, not immutable truths;
- add a configurable daily reserve/buffer only if field evidence shows the planner is consistently too aggressive;
- verify that active-plan completion identity remains lightweight and is purged when the operator deliberately replaces/deletes the plan rather than accumulating indefinitely;
- retain a clean rollback path between each implementation slice instead of shipping the whole track as one giant route-system replacement.

Route-planner visual polish after behavior is proven:

- after the Route Plan, map/list, stop-card, timing, replanning, and road-awareness behavior survives field use, perform a separate professional visual polish slice;
- improve typography, spacing, cards, icons, responsive presentation, mobile action hierarchy, and the Home/day summary without redesigning the underlying route model;
- Home may evolve from primarily Home Base setup into a useful daily summary once reliable day-plan data exists, while Home Base editing remains available;
- professional polish must not become a prerequisite for validating the underlying planner behavior.

**Phase 2F-2K sequencing rule:** complete and validate each affected boundary before making the next feature depend on it. Retained Phase 6 route usability belongs to the active track. Phases 3–5 remain preparation-only even after Phase 2K acceptance until separately authorized.

## Route-Planner Decisions Intentionally Deferred

The following are deliberately **not** locked into the first route-planner implementation yet:

- exact placement/suggestion behavior for new work arriving during an active multi-day plan;
- the exact technical enforcement method for arbitrary known-road avoidance until the controlled Google behavior test is performed;
- exact technical implementation and conflict resolution for broader live Route Plan/Day/gig sync (active roadmap objective; reconcile existing inactive foundation and single-owner contract rather than create a competing design);
- permanent detailed completed-route history;
- continuous GPS/fleet tracking;
- automatic background replanning;
- generic High/Medium/Low route priority;
- mandatory lunch/break scheduling;
- AI-estimated service duration;
- a new top-level page merely for planner controls.

Deferring these items does not mean they are forgotten. The audit remains the evidence record for revisiting them when real use justifies the added complexity.

### Phase 3 — HNP Work-Order View and Field Photo Evidence

**Status — 2026-12-06:** PREPARE ONLY — IMPLEMENTATION DEFERRED BY OWNER. No work-order/photo runtime, placeholders or new storage authorized. Historical requirements below remain future reference; first evaluate existing FWH/FPP capabilities and boundaries.

An HNP stop should be able to open a job/work-order view in the app, but the photo workflow must preserve field evidence and client-specific requirements rather than reducing every job to a generic Inside/Outside photo bucket.

Initial work-order concept to audit:

- work-order/job details and current instructions;
- evidence plan / required-shot checklist for the active order;
- broad groups such as Identity/Access, Exterior, Interior, Work/Line Item, Damage/Measurements, Notices/Final Secure where useful;
- before/during/after stages for work line items when required;
- required/collected photo counts as a completeness aid, not as a substitute for coverage;
- job notes and unable-to-complete/exception notes;
- field QC before leaving the property;
- completion action that cannot claim evidence-ready status when required evidence is missing.

Photo evidence requirements already established by the Phase 3 audit:

- Every photo entering the job workflow must be associated with exact `Gig_ID`, work-order ID when present, evidence category/line item, and capture/visit context.
- Original field photos are source evidence and must not be overwritten, renamed in place, moved, deleted, or silently stripped of metadata by the workflow.
- The active work order/client instructions control exact shot count, allowed image type/size, date/time/GPS requirements, line-item mapping, and submission deadline.
- Preserve capture date/time and GPS/location when the client requires them; do not invent missing metadata.
- Retakes and true accidental duplicates must remain distinguishable enough to avoid mixing required angles or visits.
- Before/during/after work should retain stage identity and matching-angle context when required.
- The app must support a field QC check before the operator leaves when a return trip would be costly or impossible.
- Compression/resizing may be used only after confirming client acceptance; originals remain retained separately.

Reliability requirements:

- Do not hold a large batch of full-resolution images only in volatile browser memory.
- Captured/attached evidence must have recoverable pending state before it is considered safe.
- Offline or failed uploads remain visibly pending; a failed upload cannot mark the job uploaded.
- Closing/reopening the app must not lose the job/evidence manifest for photos already accepted into the workflow.
- A later visit or correction must not overwrite the original visit record or original submitted package.

#### Phase 3 audit boundary with Field Photo Prep

A separate `field-photo-prep` project already has a contract foundation for protecting original photos while creating resized copies. Its approved role is company-neutral derivative preparation: select existing photos, create separate resized copies, preserve supported metadata, and share/upload those copies through Android. Its contract explicitly excludes a job database, vendor-specific workflow, automatic upload, and direct Drive API integration in the initial release.

Therefore the current design direction is:

- Free Map Router owns job identity, work-order context, evidence requirements, evidence manifest, route linkage, and job-level completion/QC state.
- Field Photo Prep may later remain an optional derivative-processing helper, but it must not become the authority for `Gig_ID`, work-order state, route state, or evidence completeness.
- The historical audit noted FPP runtime was not present at that time. Recheck its actual capability and approved boundaries when a future integration is authorized; FRN must remain independently usable.
- Do not duplicate photo-byte ownership in both apps without an explicit handoff contract.

See `docs/2026-08-27_PHASE_3_FIELD_PHOTO_DESIGN_AUDIT.md` for the evidence-based starting audit.

### Phase 4 — Business Google Drive Job Media

**Status — 2026-12-06:** PREPARE ONLY — IMPLEMENTATION DEFERRED BY OWNER. Preserve existing routing/permanent-record/backup Drive connectivity. The following is future media design reference; no additional media storage, upload worker, account migration or permissions authorized.

Photo/work-order storage must use a configurable Drive destination and must not hard-code the current personal Google account.

The design must support moving new job media to the business Google Drive/account without rebuilding the photo system.

Candidate structure:

```text
Field Jobs/
  HNP/
    2026/
      <ADDRESS>/
        <GIG_OR_WORK_ORDER_ID>/
          Work Order/
          Original Photos/
          Prepared Photos/
          <ADDRESS>-<GIG_OR_WORK_ORDER_ID>.zip
```

Drive requirements to settle before implementation:

- exact business account/folder ownership;
- authorization method used by the app/backend;
- private-by-default sharing behavior;
- who may access job folders;
- retention period for work orders, original photos, prepared copies, and ZIP packages;
- whether old personal-Drive records are migrated or only new jobs use business Drive;
- whether Drive retains individual photos, a ZIP package, or both.

Upload integrity:

- The app records pending, uploaded, and failed media state.
- A job is not marked fully uploaded until the expected files are verified at the destination.
- Cross-device retries must not duplicate or overwrite unrelated job media.
- Original evidence and prepared/upload copies must remain distinguishable.

### Phase 5 — Existing File Organizer Integration

**Status — 2026-12-06:** PREPARE ONLY — IMPLEMENTATION DEFERRED BY OWNER. Preserve future optional integration boundaries; no filing, archival or cleanup runtime now. Historical design direction follows.

Review the existing file-organizer workbook before assigning it responsibilities.

Preferred separation:

- Free Map Router owns the relationship between route stop, gig/work order, and the job evidence manifest.
- The organizer may handle later filing, cleanup, retention, movement, indexing, or archival.
- The organizer must not be required to infer which unsorted photos belong to which job.
- Do not duplicate a filing function in both systems unless one is explicitly the authoritative writer and the other is read-only/supporting.

### Phase 6 — Field Workflow Cleanup and Soak

**Status — 2026-12-06:** RETAINED — ACTIVE ROUTE-FOCUSED SCOPE. Coordinate with Phase 2K's consolidated queue rather than duplicate it or wait for deferred media phases.

- streamline taps, confirmations and status visibility on phone and desktop;
- improve responsive Map/List, stop cards, action hierarchy and daily Home summary (remaining stops, due work, expected pay, truthful finish estimates when supported); retain easy Home Base editing;
- clearly show route, stop completion, work planning, expected pay and shared-sync status; isolate failures and show affected items and recovery actions;
- verify approved-device edits cannot overwrite newer field state;
- preserve recoverable interrupted/offline work, both route orders and plan progress;
- validate representative real inspection and manual-gig/HNP routes, workbook return/printing and everyday field execution;
- conduct real-work soak for sync conflicts, pay mismatches, timing calibration and handoff problems before broader release.

**Deferred media-dependent reference:** Job-level evidence/photo/upload status, missing-photo/duplicate-upload/Drive-filing checks and real end-to-end HNP evidence delivery remain future acceptance requirements with Phases 3–5, not prerequisites for finishing the navigator. Retaining Phase 6 does not authorize a new work-order lifecycle, photo runtime or file-management responsibility.

## Decisions Still Needed Before Any Future Phase 3 Photo Runtime (deferred)

- Exact HNP/client image requirements: original resolution versus accepted resized copies, maximum/minimum dimensions, file type, and file-size limits.
- Exact HNP/client metadata requirements: visible timestamp, EXIF capture time, GPS/location metadata, or combinations of these.
- Whether work-order evidence is entered manually, imported from a file/message, or later parsed from another source.
- Whether the first Phase 3 runtime slice attaches existing camera photos to the exact gig or launches a camera/capture path from inside the job view.
- Whether required-shot rules begin as operator-entered checklists or use a small set of reusable work-type templates.
- Whether and how Field Photo Prep participates in derivative preparation without becoming a second job database.
- Exact business Drive account/folder ownership and authorization method for Phase 4.
- Whether Drive retains originals plus prepared copies, originals plus ZIP, or all three.
- Retention/deletion rules for original evidence, prepared copies, and corrected/resubmitted packages.

## Protected Existing Behavior

Future work must preserve unless a later approved change explicitly says otherwise:

- existing InspectorADE workbook-to-router import;
- exact workbook Order-ID and manual `Gig_ID` identity handoff;
- permanent InspectorADE/workbook address corrections: once a correction is successfully stored in Google Drive, future matching workbook imports should reuse it rather than requiring the operator to correct the same incoming address again;
- governed Free Map Router Drive resource identity and limited `drive.file` scope unless a later approved design proves a permission change is required;
- Basic and Google route choices;
- current one-driver / one-vehicle routing model;
- corrected-address behavior and source association;
- manual **Include in Route** selections and shared-stop behavior;
- same-address work-item identity remaining distinct while the property routes once;
- route persistence and backup behavior;
- route expected-pay behavior and blank-pay warning semantics;
- Google Print output for current InspectorADE and manual gig work;
- navigation/export behavior;
- current Google Maps navigation behavior unless a later road-avoidance design explicitly changes it;
- known-road/construction avoidance is a standard built-in planning capability, while ordinary routing remains usable with no restriction entries when nothing is known to be blocked;
- future Route Plan completion tracking must remain lightweight and bounded rather than creating an unbounded permanent detailed route-history archive;
- backup/restore remains recovery behavior; permanent-record synchronization does not make backups a live Route Plan synchronization mechanism;
- InspectorADE prediction/history isolation from unrelated gigs;
- workbook ownership of `Actual_Pay`.

## Risk and Change-Control Notes

- 2026-12-06 consolidation: Level 1 documentation-only owner-directed change to `docs/FIELD_WORK_EXPANSION_PLAN.md` only. Baseline `9685d2aa60c539d977902e6ca1b39f1db61c0774`. Preserve all existing behavior, historical acceptance and deferred requirements. Queue is an ordering/ownership decision, not runtime authorization. No workbook/router integration impact. No runtime, contract, storage, schema, dependency, permission, service, other-app, deployment or data changes. Verify exact one-file diff, owner decisions, current PR status and required repository gates. No local runtime testing or live acceptance implied. Existing protections remain mandatory; revert documentation through governed PR path if necessary.

- 2026-12-03 reconciliation: Level 1 documentation-only change to this master roadmap, reflecting merged candidate work and operator-reported acceptance. The prior runtime baseline is `0b5b11f`. Existing route, deletion, synchronization, authentication, storage, permissions, workbook contracts, deployment and historical phase decisions are protected. Verify the documentation diff against merged PRs, deployed revision and operator acceptance, plus repository CI. No workbook/router integration impact. No runtime feature or deployment is authorized by this record.

- This 2026-09-02 route-planner roadmap consolidation is documentation-only Level 1 work based on `docs/2026-09-02_ROUTE_PLANNER_PRODUCT_AUDIT.md` and the operator's accepted follow-up decisions. It authorizes no runtime, storage-schema, handoff, API-permission, route-algorithm, Drive, workbook-data, synchronization-service, or deployment change.
- Changed surfaces for this consolidation: `docs/FIELD_WORK_EXPANSION_PLAN.md` and `docs/2026-09-02_ROUTE_PLANNER_ROADMAP_CONSOLIDATION_CHANGE_RECORD.md` only.
- Protected behavior: all current production routing, Google/Basic selection, exact Order-ID/`Gig_ID` identity, Drive resources, workbook handoffs, predictions, manual gigs, printing, navigation, and five-page app navigation remain unchanged by this documentation update.
- Verification for this Level 1 update is diff/contract review plus repository CI; no runtime test or live smoke check is required because no runtime file changes.
- No workbook/router integration impact from this documentation-only change. Future Phase 2F/2G/2J implementation will have cross-system impact and must use `INTEGRATION_CONTRACT.md` and the Cross-System Reality Gate when separately authorized.
- The prior 2026-09-02 road-avoidance/usability correction and the route-planner product audit were documentation-only Level 1 work and authorized no runtime, permission, schema, Drive-media, or deployment change.
- A work-order view that only presents already-stored gig data may be normal feature work, but any new persistent evidence/job schema must be classified by its real storage impact.
- Photo persistence, automatic uploads, business Drive media creation, new OAuth scopes, true cross-device synchronization, cross-device media state, and deletion/retention behavior are Level 3 candidates and require their own impact record and explicit pre-merge approval when implementation is authorized.
- Do not combine selectable sync, work-item planning metadata, time-aware routing, multi-day storage migration, day-aware workbook return, road avoidance, live synchronization, work-order UI, photo-byte storage, compression, Drive upload, and file-organizer integration into one release.
- Each implementation slice must establish one durable ownership boundary and rollback point before the next slice starts.
- Phase 2 remains in real-work soak while Phase 3 is designed; do not reopen or modify R6 conflict reconciliation as part of this expansion.

### Phase 2K Package 3 — owner-directed working-workspace activation (2026-12-09 Central)
The owner accepted recoverable route/address data risk, requested direct activation on the real working workspace rather than another isolated acceptance cycle, and directed safe completion without additional unnecessary guardrails. This supersedes the isolated-first sequencing for this package (including D05 pre-activation device-check timing), not the requirement to observe actual-device operation before declaring the feature accepted. Retain all other deferments, existing mandatory CI and independent preservation, exact owner/device/Drive claims, offline authorization, stale-operation protection, recovery and explicit workbook handoff. No production promotion, new permission, parallel service, new archive, or workbook modification. Use the existing private active-route provisioner for the real workspace only, existing release/template/traffic transport and recovery receipt, existing owner-reviewed device join, then ordinary use and a brief affected live check. Preserve the previous working revision and complete original template; restore them on a material failure. No additional isolated window or repeat of successful producer/receiver or release evidence. Real resource provisioning and deployment are separate authorized release actions after protected review; this change does not itself activate anything.
