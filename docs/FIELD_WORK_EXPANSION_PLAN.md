# Field Route Navigator (FRN) — Field Work Expansion Roadmap

**Status:** IN PROGRESS — PHASE 2J HISTORICAL CLOSEOUT COMPLETE / PHASE 2K CANDIDATE SOAK AND REMAINING WORK / SHARED-ADDRESS DELETION ACCEPTED  
**Updated:** 2026-12-03  
**Primary repo:** `timbone72-CC/free-map-router`

## Purpose

Make this document the durable execution roadmap for expanding Free Map Router from a workbook-fed route optimizer into a broader field-work tool that can also handle manually entered gigs, route pay, realistic workday planning, multi-day routes, HNP work orders, job-site photos, business Drive storage, and later file-organizer integration.

This is the single planning source of truth for this expansion. Add future ideas here instead of scattering the same plan across multiple documents.

The evidence and product reasoning behind the current route-planner direction are recorded in `docs/2026-09-02_ROUTE_PLANNER_PRODUCT_AUDIT.md`. That audit preserves alternatives, risks, and deferred ideas; this roadmap carries only the operator-approved direction so the planning source of truth stays concise.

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

## Target User Flow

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
14. Send the HNP/gig record and relevant work-order information to the gig side of the workbook and include it on the Google Print route output where appropriate.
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

Keep one master roadmap, but treat the expansion as two visible product lanes so route planning and field-media work do not become one giant release.

### Lane 1 — Route Planner Core

Phase 2F through Phase 2K: selectable sync, work-item planning metadata, time-aware routing, planner UI foundation, multi-day Route Plans, active-plan completion state, replanning, day-aware workbook return/print, known-road handling, persistence, and route-planner soak/polish.

### Lane 2 — Field Operations

Phase 3 through Phase 6: work-order/evidence workflow, photos, business Drive media, file-organizer integration, and broader field-work cleanup/soak.

The lanes share exact work identity and route context, but Phase 3 runtime must not be built on an unstable Route Plan model.

## Planned Job Lifecycle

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

**Status — 2026-12-03:** IN PROGRESS. The following work is merged and included in the verified candidate revision `fmr-route-optimizer-00138-vxj` (runtime commit `0b5b11ff19149278592575b8109987ea8de9eb73`). Production traffic remains on `00098-ln5`. The latest exact-head CI passed 1,188/1,188 tests. Do not treat candidate deployment as production cutover or assume that every earlier feature has completed live field acceptance.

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

#### Route-execution acceptance evidence — 2026-12-03

The deployed candidate runtime `0b5b11f` and roadmap merge `116f10d` differ only in this document. Reuse the verified [PR #271 CI run 47204423168](https://github.com/timbone72-CC/free-map-router/actions/runs/47204423168) on head `e4c6bdc` (1,188/1,188 passed, zero failures or skips), rather than repeating the same full runtime tests solely for documentation.

| Acceptance area | Automated evidence | Live candidate gate |
| --- | --- | --- |
| Basic replan from selected origin to Home | PASS: actual controls, preview/apply, exact remaining IDs | Open: first verify preview and Cancel on a phone; use saved pinned origin if GPS unavailable. |
| Google replan | PASS: authenticated adapter, exact origin acknowledgement, timing and guarded Apply | Open: explicit operator test; no paid calls or changes to live routes during this audit. |
| Cancellation and stale previews | PASS: late/denied GPS, no write on Cancel, changed route/address refused | Open: actual controls and unchanged route after Cancel. |
| Navigation and completion | PASS: current-origin links, exact Map completion, no completed-work resurrection | Open: operator-controlled test of navigation and actual completion when appropriate. |
| Multi-day plan and reopen/backup | PASS: other Day, locked assignments, pending inbox and exact completion IDs retained; backup round trip | Open: actual reopen and authorized backup/restore verification without overwriting current work. |
| Active-Day workbook return | PASS: shared-session guarded Drive writer fixture, exact work IDs | Open: verify isolated candidate handoff and actual receiving workbook/print; no live send in this audit. |
| Confirmed shared address deletion | PASS: 512 to 389 regression, mixed update and interrupted journal | CLOSED: operator confirmed all three devices at 389 after PR #271. |

The synthetic checks are existing CI evidence, not newly executed tests or proof of live field acceptance. Start with the non-mutating Basic replan preview/Cancel test; only proceed to an Apply or completion on an appropriate operator-approved route. Keep all existing deletion and sync behavior intact.

#### Remaining Phase 2K work

- ~~Reconcile the unfinished Pause/Resume work.~~ **CLOSED — retired 2026-12-03.** The audited stash (`a04466c8e98a222da2309f4d3c8be9380f21724c`, based on `bfd56ec`) implemented pausing an address-deletion review to manually resolve protected route/gig references, not pausing an active driving route. PRs #269–271 supersede that workflow. Keep the stash only as historical reference; do not apply, rebase, merge or revive its archive/reference blockers. The existing deletion system and three-device acceptance remain intact. A genuine active-route pause/resume capability would require a separately approved design.
- Finish the candidate's live replan, navigation, completion, reopen/backup and active-Day workbook return acceptance where evidence is outstanding; distinguish existing historical workbook acceptance from the current candidate.
- Settle the operator-controlled handling of new work arriving during an active multi-day plan without silently disturbing started/completed/locked work.
- Design and perform the approved controlled road/construction-avoidance test before selecting an enforcement method.
- Finish real-work soak/calibration and then the separate responsive usability/visual-polish slice. Preserve the simple ordinary workflow; do not add unnecessary setup steps.
- Broader live Route Plan / gig synchronization and production cutover remain separate governed decisions, not part of this deletion closeout.

The detailed approved requirements below remain the acceptance target. Finish the route-planning track by protecting it against the changes that happen during actual field work.

Replanning and persistence:

- a newer workbook export must not silently destroy an existing multi-day plan;
- new work arriving mid-plan must never silently reshuffle or replace the active plan. The exact first-version handling remains intentionally open until this phase is designed; an **Unplanned / New Work** staging area that waits for operator placement or suggestion is a candidate, not yet a locked implementation requirement;
- started, completed, printed, or otherwise locked work must not silently move to another day during replan;
- add an explicit **Replan Remaining From Here** path: initial planning remains `Home → planned work → Home`, while an in-field replan uses the current/chosen position → unfinished work → Home;
- Replan Remaining uses only unfinished work and the active plan's lightweight completion identity so completed jobs cannot be re-added;
- the first version does not require continuous background GPS/fleet tracking. A user-invoked current-location or chosen-current-point replan is sufficient;
- backups/restores must preserve the multi-day plan and its exact work-item identity;
- any future true multi-device route-plan editing must use stale-safe revision rules and an authenticated central authority rather than treating backup/restore as live synchronization;
- the existing shared permanent-record service is in candidate use; extending that authority to Route Plans, Days and individual gig occurrences remains a separate future governed design;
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

**Phase 2F-2K sequencing rule:** complete and validate each phase before making the next phase depend on it. Phase 3 design work may continue in parallel, but Phase 3 runtime coding should not depend on an unstable route/day identity model.

## Route-Planner Decisions Intentionally Deferred

The following are deliberately **not** locked into the first route-planner implementation yet:

- exact placement/suggestion behavior for new work arriving during an active multi-day plan;
- the exact technical enforcement method for arbitrary known-road avoidance until the controlled Google behavior test is performed;
- the provider/model, offline queue and conflict resolution for broader live Route Plan/Day/gig synchronization (permanent-address shared sync is already implemented);
- permanent detailed completed-route history;
- continuous GPS/fleet tracking;
- automatic background replanning;
- generic High/Medium/Low route priority;
- mandatory lunch/break scheduling;
- AI-estimated service duration;
- a new top-level page merely for planner controls.

Deferring these items does not mean they are forgotten. The audit remains the evidence record for revisiting them when real use justifies the added complexity.

### Phase 3 — HNP Work-Order View and Field Photo Evidence

**Status:** DESIGN AUDIT IN PROGRESS — NO RUNTIME CODING AUTHORIZED.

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
- Do not make Phase 3 depend on Field Photo Prep runtime until that project is itself approved and implemented; its GitHub `main` currently does not contain a production Android runtime.
- Do not duplicate photo-byte ownership in both apps without an explicit handoff contract.

See `docs/2026-08-27_PHASE_3_FIELD_PHOTO_DESIGN_AUDIT.md` for the evidence-based starting audit.

### Phase 4 — Business Google Drive Job Media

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

Review the existing file-organizer workbook before assigning it responsibilities.

Preferred separation:

- Free Map Router owns the relationship between route stop, gig/work order, and the job evidence manifest.
- The organizer may handle later filing, cleanup, retention, movement, indexing, or archival.
- The organizer must not be required to infer which unsorted photos belong to which job.
- Do not duplicate a filing function in both systems unless one is explicitly the authoritative writer and the other is read-only/supporting.

### Phase 6 — Field Workflow Cleanup and Soak

After the core features work together:

- streamline taps and status visibility for phone use;
- clearly show job state, photo state, upload state, and pay state;
- confirm remote/multi-device edits cannot overwrite newer field state;
- add practical recovery for interrupted work;
- validate representative real HNP jobs before broad use.

A successful test run is not the end of the rollout. Use a controlled soak period with real jobs and watch for sync conflicts, missing photos, duplicate uploads, Drive filing errors, route-pay mismatches, and workbook handoff problems before expanding the feature set.

## Decisions Still Needed Before Phase 3 Photo Runtime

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
