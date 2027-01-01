# Field Route Navigator (FRN) — Field Work Expansion Roadmap

**Status:** PR #408 is the last verified canonical production revision at 100% traffic; PR #404 was verified Ready as immediate rollback at activation. Older rollback evidence is retained below. PR #408 consolidated address entry is deployed; full field acceptance remains outstanding and the confirmed revisit/Day move follow-up is planned, not implemented. All three approved devices are synchronized after owner-confirmed resolution of competing test routes using existing review; automatic conflict-free initial route membership remains unaccepted. PR #396 selected bulk insertion and Priority 1 remain accepted; Priority 2 broader correction-memory observation, affected Phase 2K/6 field acceptance and previously accepted deferments remain open. Workbook PR #63 remains deployed; Phases 3–5 and road/construction avoidance remain owner-deferred.

**Updated:** 2026-12-29

**Primary repo:** `timbone72-CC/free-map-router`

## Approved focused follow-up — 2026-12-29 Central: deliberate revisits and Day moves

**Owner authorization:** “Approve the revised Add Stop to Route behavior. Update the existing contract and roadmap to permit confirmed revisits and Day reassignment, explain remaining restrictions, and preserve work identities and pay integrity. Documentation only. No deployment.” Supersedes only the earlier blanket ineligibility decision for completed and other-Day stops in the December 28 package; consolidated search, exact identity, placement preview/cancel, paid-job and route preservation otherwise remain in force.

**Release and field evidence:** [PR #408](https://github.com/timbone72-CC/free-map-router/pull/408) merged at `4ed3f5a57f453a0b45cec8ebee435b32dbb071e6`; [Cloud Build](https://console.cloud.google.com/cloud-build/builds/2861967c-e307-44ac-9655-70071313f468?project=free-map-router) SUCCESS, immutable image `sha256:fba98d6903072e9e40c0aae77fbdd1bc78456aa0b74ae852213f34b6c4a18c45`. Separately authorized staging and traffic-only activation confirmed `fmr-route-optimizer-pr408-4ed3f5a` at 100% desired/observed traffic, HTTP 200 health, unchanged non-image runtime configuration, and `fmr-route-optimizer-pr404-b2a5728` Ready as immediate rollback. Staging service latest Ready remained #404 while the candidate revision was Ready/inactive; subsequent activation succeeded. Recorded results only, not fresh live checks. Operator screenshot confirmed the unified interface and the generic ineligible message for a recognized saved address whose map the operator reported completed; exact persisted completion state was not inspected. Legitimate returns include missed inspection actions, additional form requirements and customer requests/extra pay. Full #408 field acceptance and previous outstanding acceptance/deferments remain open.

**Minimum implementation plan (separate runtime PR only after this documentation change and implementation authorization):**

- Recognize saved identities first. Extend the existing [eligibility owner](https://github.com/timbone72-CC/free-map-router/blob/4ed3f5a57f453a0b45cec8ebee435b32dbb071e6/route-history.js#L2210-L2275) to explain actual reasons: previously completed, other-Day assignment (show date), already on route, exact workbook/manual work needing its existing assignment path, or no active Google Route. Preserve explicit ambiguous selection, valid manual-job repositioning, exact pending workbook additions and genuine unavailable/stale prerequisites.
- Offer “This stop was previously completed. Add it back to your route?” and Cancel. Allow deliberate reopening of temporary standalone completion only. For completed paid work, revisit for navigation only: preserve exact completion, work identities, work-order state and pay. Additional work or changed pay follows existing workbook or Manual Jobs workflow. The [Route Plan model](https://github.com/timbone72-CC/free-map-router/blob/4ed3f5a57f453a0b45cec8ebee435b32dbb071e6/route-plan.js#L480-L507) prohibits an active route stop with completed facts, so bypassing eligibility alone is insufficient. Reuse existing representation and the narrow §11 contract exception; if a navigation-only revisit cannot be expressed without a new schema or loss of completed work, reconcile that implementation issue before proceeding.
- Offer to move unfinished work from its assigned Day to the selected active route Day, showing both dates. Reuse existing [Day move](https://github.com/timbone72-CC/free-map-router/blob/4ed3f5a57f453a0b45cec8ebee435b32dbb071e6/route-plan-days.js) and [paired plan/planning save](https://github.com/timbone72-CC/free-map-router/blob/4ed3f5a57f453a0b45cec8ebee435b32dbb071e6/route-plan-controls.js). Do not duplicate stops, IDs or pay; preserve explicit lock intent. The existing move regenerates Day snapshots and clears schedules; limit changes to affected Days and invalidate only affected confidence.
- Reuse Find Best Position, Review Stop Placement, Add to Route, existing Day assignment, route-history write and synchronization owners. Cancel or stale/failed placement leaves both original and target unchanged. Preserve relative order, completed work, independent work, genuine conflicts, Google/Basic semantics and security. No new modules, storage, schemas, recovery systems, restrictions, permissions, APIs or unrelated changes. No workbook/router handoff change intended; if required, stop and reconcile scope.

**Finish line:** Normal saved/new addresses retain #408 behavior. A confirmed revisit adds navigation without duplicating or reopening exact paid work; a confirmed Day move relocates existing unfinished work once. Genuine remaining blocks explain why and the existing action. Verify confirmation/cancel, exact completion/pay retention, unaffected Day order/snapshots, duplicate/conflict behavior and ordinary insertion with focused affected coverage and mandatory GitHub checks. Live acceptance during ordinary field use after separately authorized release; no manufactured conflicts or redundant tests.

**Change record:** Level 1, roadmap documentation only; original production baseline `4ed3f5a57f453a0b45cec8ebee435b32dbb071e6`. The protected `CONTRACT.md` amendment [PR #409](https://github.com/timbone72-CC/free-map-router/pull/409) passed exact-head GitHub verification and independent preservation, then merged at `145e856ec6a789cbed14f17e3bac45ffe7cad0bd`. This separate roadmap-only follow-up is based on that merge. Runtime behavior, user data, workbook/router integration and production/rollback are unchanged. Exact diff/contract review and mandatory protected CI apply; no additional runtime tests, Desktop Commander, build request, staging or activation. Rollback by protected revert of this documentation edit.

## Approved focused usability package — 2026-12-28 Central: Add Stop to Route

**Owner-approved scope:** “Approve the focused implementation plan and revise the conflicting roadmap decision.” This supersedes only the December 13 Add Stop to Route requirement to keep separate entry paths and prohibit unified input/auto-selection. All other accepted usability decisions, current production/rollback evidence, field acceptance, and deferments remain intact. Ordinary reliability observation continues; this is the next authorized development package, not a broader interface redesign.

**Problem and source evidence:** In the #404 production source, [the route controls](https://github.com/timbone72-CC/free-map-router/blob/b2a5728e0604d975c0e4abf380be6f57e982d07e/index.html#L662-L703) require an operator to choose New Address versus Saved Address beforehand. [The guided save handler](https://github.com/timbone72-CC/free-map-router/blob/b2a5728e0604d975c0e4abf380be6f57e982d07e/app.js#L4717-L4721) rejects recognized saved addresses/aliases and requires cancellation and another search. [The existing selection handoff](https://github.com/timbone72-CC/free-map-router/blob/b2a5728e0604d975c0e4abf380be6f57e982d07e/app.js#L2804-L2828) already selects an exact newly saved ID through the existing eligibility renderer. No live regression or new failure is alleged.

**Approved implementation (one focused Level 2 PR, following this Level 1 roadmap change):**

- Use one address-entry starting point under Add Stop to Route; reuse existing saved-address search, City/County filters, suggestions, normalized address/remembered alias matching and the existing editor. Do not guess a full address from a partial search or invent a new matching algorithm.
- Automatically direct a uniquely recognized, eligible saved address to the existing selection handoff and Find Best Position. Reuse the existing stop ID, address, corrections and pin without a save, overwrite or unnecessary location lookup. Multiple possible matches remain an explicit selection; never choose an ambiguous match automatically.
- For an explicitly entered unrecognized address, open/prefill the existing new-address editor and use its existing save and exact-ID selection handoff. Preserve normal validation, editable draft, Cancel, manual pin and missing-location behavior, and deliberate re-add after deletion; do not silently discard edits or restore deleted records.
- Match against saved identity before treating a property as new, including saved addresses that cannot be inserted. Keep the existing eligibility owner in route-history.js, including completed work, other-Day assignments, explicit manual-job repositioning and exact pending workbook additions. Explain an unavailable or already-routed address without duplicating it or bypassing existing assignment rules.
- Keep Find Best Position, Review Stop Placement, Add to Route, cancellation, relative order and all existing Google/Basic route semantics. Automatic direction means selection/navigation to the appropriate existing action, not an automatic save, optimization request or route modification. Preserve existing separate paid Manual Jobs flow, exact work identities, saved data, synchronization and genuine-conflict handling.
- Limit changes to the existing UI owners (index.html and app.js, including the existing guided editor, matching and selection handoff) and focused affected coverage. Reuse contract.js, route-history.js and google-route-browser.js behavior; no new module, storage, matching system, restriction, recovery mechanism, synchronization owner, API, workflow, permission or unrelated cleanup. No workbook/router integration impact intended; if that changes, stop and reconcile scope.

**Finish line:** The operator enters an address once and reaches the correct existing path without first deciding new versus saved, unnecessary repeat search, repeated lookup of a saved pin, or duplicate stop. Verify unique exact/alias match reuse, ambiguous/no match, existing ineligible or already-routed stop, explicit new save/re-add, cancel and unchanged route ordering/work identities with existing focused coverage wherever possible; use the mandatory exact-head GitHub checks once for the runtime package. After a separately authorized release, accept during ordinary use on laptop/phone; no manufactured live conflict, test route, or repeated acceptance of unrelated features. Refresh the runtime baseline before implementation. No runtime work or deployment occurs in this roadmap-only PR.

**Change record:** Level 1, documentation only; baseline `b158a9735c6eee27b6294e6b6800cd246414f93a`; sole file this roadmap. Owner approval above replaces the historical split-entry decision only. Prior acceptance, production and rollback references, protected functions, deferred Home summary/professional polish, and all outstanding field acceptance remain unchanged. No workbook/router integration impact. Review exact diff and existing mandatory GitHub verification; no new runtime tests, Desktop Commander, live data, build, deployment or configuration changes. Rollback by protected revert of this documentation edit.

## Production and field-acceptance checkpoint — 2026-12-25 Central: PR #404 production and three-device synchronization

**Owner-authorized Level 1 documentation only.** This checkpoint supersedes the December 24 current release and onboarding status; preserve all historical verification, field acceptance, outstanding items and owner deferments below. No new implementation, live test, recovery, release or deployment is authorized.

- Natural phone onboarding to the canonical production host: owner reported both phones approved/verified alongside the laptop. The laptop still showed ROUTE_DEVICE_JOIN and an interrupted local save. Read-only browser inspection confirmed `joined=false`, `interruptedWrite=route-slot`, `incomingRecovery=false`. The PR #402 initial join block was below the early writer-fence return and excluded interrupted-write records; existing local recovery requires established membership. This was the confirmed circular dependency, not device-approval failure.
- [PR #404](https://github.com/timbone72-CC/free-map-router/pull/404) addressed that ordering in the existing shared-sync UI: reach the existing inspect/apply projection on initial membership before ordinary writer-fence return, including compatible prepared/committed route-slot cases after existing address prerequisites. Existing genuine-conflict handling and projection commit retained; no new module, storage, recovery owner, restrictions system, permission, workflow or workbook handoff. Exact head `a458a08fadabd862a0e118905b62386f3b85a3b2`; focused 8/8, [GitHub Verify Contract and App](https://github.com/timbone72-CC/free-map-router/actions/runs/51853761212) 1,548/1,548 and syntax passed; independent frn/feature-preservation SUCCESS. [Verification record](https://github.com/timbone72-CC/free-map-router/pull/404#issuecomment-8077431494); protected merge after explicit owner authorization `b2a5728e0604d975c0e4abf380be6f57e982d07e`.
- Existing automatic build trigger: [Cloud Build e096ff12-0a19-4db3-bd14-90343663f48d](https://console.cloud.google.com/cloud-build/builds/e096ff12-0a19-4db3-bd14-90343663f48d?project=free-map-router) SUCCESS for exact merge, immutable image `sha256:dc02dd63130bf6f6406dcbe3edce3a583d57d2a5876153774a09fadb9ae82265`. The build reader's wrapper reported an inconsistent exit code after explicit successful build and image verification; no duplicate build. Read-only preflight verified exact image, production and rollback pins, approved non-image configuration, canonical health correlated to PR #402, existing owner grant and all five reservations clear. Initial reservation reader used the wrong field for drive-save records; corrected remaining read-only checks against existing `pending` schema and confirmed unchanged service fingerprint, exit 0.
- Separately authorized zero-traffic staging and traffic-only activation both exited 0: `fmr-route-optimizer-pr404-b2a5728` Ready at zero traffic before activation, then 100% desired/observed production traffic. Canonical /health HTTP 200, ok=true, log correlated to exact #404 revision; non-image runtime configuration unchanged. Immediate rollback `fmr-route-optimizer-pr402-4bc3aab` Ready at exact image `sha256:58b1ad98e7f3dac0cbc67b5a8933dece1bdd00f7ec246cd10b589367a5ee3d50`; historical `fmr-route-optimizer-pr401-7714dc9-full` Ready, retained at staging. No new tags, resource authorities or release tooling. These are saved release results, not fresh live checks for this documentation.
- **Live evidence and precise acceptance boundary:** after ordinary reload the laptop still displayed ROUTE_DEVICE_JOIN. Read-only browser inspection confirmed the updated #404 code was loaded and the recorded route-slot was a committed `workbook-start` with `localOnlyBefore=true`; #404's automatic join still excludes that marker. The owner confirmed phones held a different route and both were test routes. Existing Review shared route displayed local 4-stop plan versus shared 5-stop Google/20-stop Basic plan plus 9-stop pending preview; five independent gigs and one independent planning record were additive (local null), no existing local gig/planning record in the displayed differences was overwritten. Owner applied that reviewed shared route after confirming both routes were test routes and reported **Shared data synced**, with the laptop route matching both phones. Credit successful three-device convergence and existing genuine-conflict resolution only. Do not infer automatic initial membership success, automatic publication of a competing workbook start, conflict-free onboarding with that marker, or broader completion/offline/recovery acceptance. No further correction or deployment requested for the test-route conflict.
- **Next unfinished priority:** ordinary Phase 2K Package 4C / Phase 6 field-use acceptance per the retained reconciliation below. Automatic conflict-free initial route membership remains outstanding; observe the next natural eligible onboarding without creating a conflict, disconnecting working devices, clearing storage, or initiating unnecessary recovery. If a real defect occurs, isolate it under separately authorized scope. Preserve remaining acceptance, corrections-memory observation and owner-deferred road awareness/Phases 3–5; no new tests, monitoring or tooling.

**Change record:** Level 1; owner authorization: “Record the PR #404 production release and successful three-device synchronization in the roadmap.” Baseline `b2a5728e0604d975c0e4abf380be6f57e982d07e`; sole file this roadmap. No workbook/router integration impact. Historical evidence and outstanding acceptance preserved. Diff/contract review and normal docs-only GitHub verification; no new runtime tests, live reads, Desktop Commander, Cloud Build, release, deployment or runtime change. Rollback by protected revert of this documentation edit.

## Owner-deferred proposal — 2026-12-25 Central: customer management and Stripe subscriptions

**Deferred, not approved for implementation.** Owner stated uncertainty about both FRN's readiness and the correctness of the proposed commercial plan and requested that it be recorded for later consideration. Preserve the proposal without promoting it to an active priority, changing contracts, declaring readiness, or opening runtime work. The current next unfinished priority and outstanding acceptance above remain unchanged.

**Recorded preferences, not finalized commercial terms:** operator-approved customer registration (no public self-signup initially); configurable pricing to be determined later; configurable license allowances; hybrid subscription management (Stripe handles automated payments/renewals, FRN retains manual administrative control); a private customer-management page usable on laptop and phone; independent workspaces in one application. Target one operator authorization per new customer, then existing Google sign-in, Drive consent and first-device enrollment/passkey/recovery-code procedure. Customers manage their own additional devices and memberships; platform administration does not grant access to their business records.

**Audit basis and boundaries:** existing [workspace identity](../fmr-workspace-identity.js), [workspace store](../fmr-workspace-store.js), [entitlements](../fmr-workspace-entitlements.js), [provisioning](../fmr-workspace-provision.js), [isolated resource creation](../fmr-isolated-workspace-provision.js), [grant coordinator](../fmr-grant-coordinator.js), [business composition](../fmr-workspace-business.js) and [enrollment](../fmr-workspace-enrollment.js) provide reusable functionality, but canonical production is pinned to a single owner/workspace and grant. Existing per-workspace user/device limits, expiry, suspension and feature checks are not a monthly optimization-usage meter. Existing workspace-member invitations do not establish independent customer ownership. No connected Stripe integration or live independent-customer acceptance is established.

| Proposed package (sequence for later review) | Minimum intended scope and acceptance |
| --- | --- |
| 0 — Contract reconciliation | If expressly approved later, reconcile only the external subscription and independent-workspace boundaries in CONTRACT.md and SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md; retain §7 Rule 4 (#376), security, data integrity, required verification and release protections. No internal billing/job-management system. |
| 1 — Independent customers | Resolve verified identity to authorized workspace; use workspace-bound grant, registered file IDs and existing resource/provisioning, join/projection and first-owner enrollment functions. Carry original operator authorization through first-device approval, with existing identity/device/passkey proofs retained. Verify isolated data, local/offline/session scope, sync, exact routes and work identities for two independently licensed workspaces; preserve existing owner data and optional workbook handoff. |
| 2 — Private customer management | Expose existing operator-authorized licensing and provisioning controls for approval, renewal/expiry, suspension/reactivation, complimentary access and configurable allowances. Separate platform from workspace roles; administrator sees license/billing status, not private customer work. Verify one authorization and independent customer onboarding, including management from phone. |
| 3 — Stripe subscription integration | Prefer Stripe Billing, hosted Checkout and Customer Portal; map authenticated customer/subscription IDs to the correct FRN workspace and existing license updates. Required verified webhook handling for checkout, renewals, failed payments, cancellations, refunds/disputes/fraud signals; prevent duplicate/out-of-order updates and preserve manual suspensions/complimentary access. Keep credentials in existing secret storage. No real payments until owner approves pricing, policies and applicable tax setup. |
| 4 — Verification and release | Reuse existing focused fixtures, complete exact-head CI and independent preservation, isolated customer and Stripe sandbox acceptance, separately authorized production release and compatible rollback that preserves newly enrolled customer data. No claim that a prior single-owner revision is automatically safe for additional customers. |

**Still undecided:** readiness for commercial use, whether this design is the smallest correct solution, prices, monthly optimization allowance/counting policy (not yet implemented), payment-failure/grace, cancellation/refund policies and applicable tax setup. Preliminary 4–7 focused development day estimate was illustrative only, not verified or committed. Review existing real-use evidence and re-audit the proposed scope against then-current source before requesting any implementation authorization. Preserve normal routing/workbook work, genuine conflict handling, customer isolation, required security and the existing preservation amendment; no new database, hosting platform, authentication or recovery system, deployment per customer, custom billing engine, blanket restriction or monitoring system proposed. No scheduled work or automatic resumption.

**Change record:** Level 1; owner authorization: “im not sure of two things. that the app is ready. and if this plan is correct. lets record the plan for a later”. Baseline `b158a9735c6eee27b6294e6b6800cd246414f93a` (PR #405). Sole file this roadmap; existing status, acceptance, historical evidence and deferments preserved. No contract, workbook/router integration, runtime, tests, live data, permissions, billing configuration, workflow, Desktop Commander, release or deployment change authorized. Existing docs-only diff/contract review and mandatory protected GitHub verification apply; rollback by protected revert.

**Reconciliation — 2026-12-31 Central:** PR #406's original December 25 proposal is retained for later review. Its audit basis and preliminary estimate are historical, not a fresh technical or commercial-readiness assessment. Existing roadmap priorities, acceptance and owner deferments remain unchanged. Level 1 documentation only, owner authorized resolving PR #406; baseline `7cc9bab814b008b1993c75010980cfaa7021c587`. No workbook/router integration impact. Diff/contract review and existing required PR checks; no runtime, billing, payment, permission, data or deployment changes. Rollback by protected revert.

## Historical checkpoints (archived 2026-12-31)

Historical and superseded dated checkpoints from 2026-12-08 through 2026-12-24 (original lines 58–617, including the 2026-12-16 architectural necessity audit, Batch 2 continuity checkpoint, and Batch 5 closure/acceptance ledger for D01–D12) were moved verbatim without alteration to [2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md](2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md).

- Batch 5 acceptance ledger: [2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#batch-5--closure-audit-and-owner-acceptance-2026-12-08](2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#batch-5--closure-audit-and-owner-acceptance-2026-12-08)
- Batch 2 continuity checkpoint: [2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#historical-development-checkpoint--2026-12-08-batch-2-continuity](2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#historical-development-checkpoint--2026-12-08-batch-2-continuity)

**Archive change record:** Level 1, documentation-only. Owner authorization: “Approve recommendation 1 only.” Baseline `5a8c8ef`. Moved lines 58–617 verbatim into the dated archive file and updated the two cross-file links pointing to moved sections (`docs/2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md` and `docs/2026-12-08_FEATURE_DEPENDENCY_OWNERSHIP_MAP.md`). All active work, requirements, deferred decisions, acceptance records, and historical evidence remain intact. No workbook/router integration impact. No runtime, test, workflow, safeguard, deployment, or permission changes. Verification: exact byte-preservation check, diff/contract review, and mandatory docs-only PR checks. Rollback by protected revert of this PR.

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

#### Historical consolidated execution queue — 2026-12-06

See the December 24 current checkpoint for reconciled dispositions. The adoption-era status below preserves original evidence and does not authorize restarting completed or deferred work.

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
| 4C — Recovery and field acceptance | Verify affected ordinary route continuation, placement, replan preview/Cancel/Apply, navigation, completion, reopen and approved-device continuation using realistic workflows. Verify existing rolling backup and recovery independently of live synchronization; review legacy clear/backup coupling separately and do not change Clear Route semantics without approved reconciliation. Preserve one current rolling backup and exact multi-day work identities. Credit existing evidence; do not repeat unrelated accepted checks. |

**Finish line — all applicable outcomes evidenced in normal field use:**

- [ ] Resume unfinished work naturally when returning to FRN; the explicit Pause Navigation control is not required for this outcome. Dedicated button acceptance is [deferred to cleanup](#deferred-cleanup).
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

**Current disposition (2026-12-24): owner-deferred.** Retain the original design requirements below as future reference; #384–386 expressly preserve this deferment. Do not execute the controlled test or implement this feature without separate owner authorization.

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

### Deferred Cleanup

- **Pause Navigation / Resume (Package 4A, PR #321).** Owner direction, December 10, 2026 Central: “put it in a cleanup section. i can ignore it.” Leave the optional control in the app; it is not required to stop work and return later using existing route persistence. PR #321 implemented the control and [candidate activation evidence](https://github.com/timbone72-CC/free-map-router/pull/321#issuecomment-7608464978) records a healthy deployment, not dedicated button acceptance. Defer dedicated button acceptance and any removal decision until separately authorized cleanup. Preserve ordinary route order, completion, reopening, navigation and approved-device continuation/recovery; their applicable outstanding acceptance checks remain in force. See the [archived December 24 checkpoint](2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#historical-checkpoint--2026-12-24-central-canonical-production-and-remaining-route-focused-work) for later 4A reconciliation. No new pause system, feature removal or runtime work is authorized.

**Change record:** Level 1 roadmap-only reconciliation of PR #323; owner authorized resolving its outstanding documentation. Baseline `2b6a6062dde0d63f988226881408a55a1822afbd`. Preserve later roadmap decisions, historical evidence, outstanding acceptance and the five existing deferments. No workbook/router integration impact. No runtime, tests, data, permissions, workflow or deployment changes. Diff/contract review and existing required PR checks; no local runtime tests. Rollback by protected revert of this documentation change.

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

**Status — 2026-12-24:** RETAINED — ACTIVE ROUTE-FOCUSED SCOPE. Production cutover is complete; see the current December 24 reconciliation for implemented usability and remaining natural field acceptance, deferred road awareness, and separately scoped future polish. Coordinate with Phase 2K rather than duplicate it or wait for deferred media phases.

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
