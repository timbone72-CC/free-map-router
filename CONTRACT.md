# Free Map Router Contract

This contract protects behavior the user has approved. It does not require
features that have not been built.

## 1. App purpose

Field Route Navigator (FRN) is a routing application for field workers. Its
purpose is to make daily routes easy to organize, optimize, navigate and track
through completion. It retains Google and Basic ordered route versions and
opens the selected version in Google Maps. Approved device synchronization
and workbook handoffs support routing; they do not expand its purpose.

Reusable routing information, such as saved addresses, verified map pins,
repeat-work templates and routing preferences, may be retained under the
existing contracts. Temporary job details, optional notes and planning values
serve the current route and any required handoff, not a permanent job history.
FRN is not a work-order management, inspection documentation, billing or
historical job-record system.

This purpose statement defines the product boundary for future development.
It does not authorize removing existing functionality, deleting data, changing
retention or recovery behavior, changing integration contracts, or weakening
protections. Existing approved manual-work records, active and pending routes,
rolling backup, safety metadata and other protected behavior remain governed
by their applicable contracts. Any retention or feature change requires
separate authorization and verification.

## 2. Address rules

1. Address is the only required stop field.
2. Any valid address may be added, regardless of company or source.
3. Company, client, label, and notes are optional display information. They
   never determine duplicates, saved locations, route order, or optimization.
4. One normalized physical address represents one saved stop.
5. Correcting a saved stop's written address retains that stop's ID, dedicated
   GIS/DCFS source, saved metadata, strongest pin, selection, and route
   membership. The prior exact normalized full address is remembered as a
   hidden alias of the corrected stop.
6. A later workbook address that exactly matches a saved correction alias uses
   the corrected stop. It must not recreate the prior address as a second stop
   or detach that workbook stop's Order IDs.
7. Every saved address correction is also kept in the app-owned Google Drive
   corrections record. It retains the original full address, corrected display
   address, dedicated GIS/DCFS source, and strongest saved pin. Workbook Order
   IDs remain attached only to the fresh workbook route snapshot, never to a
   permanent correction record.
8. A reusable manual/HNP property may also be retained in the separate Manual
   Work Library. That manual-property record never becomes the InspectorADE
   address-correction record and never stores GIS/DCFS source or workbook Order
   IDs.

9. An operator may explicitly approve a street-name spelling correction for
   other house numbers in the same town and state. Only numbered, complete
   addresses with an explicit town, two-letter state, and ZIP are eligible.
   Matching uses the exact previously approved old street text; the app must
   never infer or split compass letters on its own. Every application retains
   the full incoming address as an alias and changes no other property's pin,
   source, Order IDs, pay, work identity, or route membership.
10. Street-name rules sync through the existing app-owned Address Corrections
    Google Drive file. Its version-2 representation preserves exact-address
    corrections and adds approved street rules plus tombstones for removed
    rules. The app also reads version 1. Older app builds reject version 2
    rather than overwriting rules; devices must update before using street
    memory. Conflicting approved rules never auto-apply: show an address-card
    ! marker and require the operator to select one. Removing a rule stops
    future auto-corrections without rewriting past saved jobs.


## 3. Saved-data rules

1. Stops and the home address remain saved in the current browser until the
   user deletes or replaces them.
2. Home is stored separately from stops and is never imported or counted as a
   stop.
3. Existing legacy address data remains available as a recovery copy during
   migration.
4. A complete valid coordinate pair may be saved with an address. Partial or
   invalid coordinates are rejected.
5. A later import must not overwrite a manually saved coordinate pair with a
   less reliable location.
6. Free address lookup is started only by the user, caches successful results,
   shows OpenStreetMap attribution, and is limited to one outside request per
   second.
7. A found location is not silently treated as manually verified.
8. Clicking the map or dragging its pin marks the coordinates as manually
   verified and saves them with the address.
9. A manually verified pin must remain protected from later imports and
   automatic lookups.
10. Pin placement provides free **Aerial** and **Roads** views, with Aerial
    shown first so the user can identify the physical property.
11. **Clear Route** is one confirmed whole-route action, not a selected-slot
    clear. It clears all temporary route work as specified in §5 items 23–24.
    Cancel changes nothing. Saved addresses, pins, notes, Home, settings and
    independent work records are not deleted.
12. **Delete All Addresses** requires confirmation and removes all currently
    unprotected saved stops plus Google, Basic, and pending routes from this
    app. It does not delete Home, settings, workbook history, Google Doc history,
    or older backup files. In shared mode, explicit address deletion includes
    the reviewed attached local manual gigs and selected route references in
    one confirmation; never orphan an occurrence. Each approved device applies
    verified canonical deletions to the exact mapped local addresses and their
    local gig and route references, without another confirmation. Unrelated
    work, active edits and unresolved local writes remain protected. A saved
    address may be deleted independently of its Manual
    Work Library property; no archive is required and recurring work remains.
13. The app retains exactly two usable route versions: **Google Route** and
    **Basic Route**. Each remains saved in the current browser until replaced or
    cleared under the approved route controls.
14. The app opens on Google Route. The operator may switch between Google Route
    and Basic Route inside Build Route; the last selected slot is not restored
    on reload. Explicitly selecting an empty version when the other contains
    remaining work creates only the empty version from that exact active-Day
    snapshot, marked Not Optimized, without a paid optimization or copying
    its field-start or schedule. Never overwrite a populated version or
    resurrect completed work; preserve the other version, work identities,
    other Days, and pending workbook route.

## 4. Page and menu rules

1. The app uses a visible **Go to** dropdown menu.
2. The menu contains these five understandable pages:
   **Home**, **Addresses**, **Import Addresses**, **Build Route**, and
   **Settings**.
3. Only the selected page is shown. The app must not return to one long page
   requiring the user to scroll through every feature.
4. Existing pages may not be renamed, removed, combined, or reordered without
   the user's approval.
5. Settings stores the Geoapify key only in the current browser. The key must
   never be committed to GitHub, included in route links, or displayed in full
   after saving.
6. Settings provides a downloadable backup and restore. The backup contains
   Home, saved addresses, pins, manual gigs, Google Route, Basic Route, and any
   pending new workbook route, but never the Geoapify key.
7. Google Drive backup uses the limited `drive.file` permission and may access
   only files created or selected for this app. It must never request access to
   every file in Google Drive.
8. The app creates and owns one Google Drive folder named **Free Map Router**.
   Its cloud backup and small app-owned permanent records are saved inside that
   folder and are not dependent on another application's filing rules.
9. Settings provides **Back Up Now** and **Restore from Drive**. Those controls
   manage the whole-app recovery snapshot. Ordinary pin, Home, Google Route,
   and Basic Route changes stay on the device and do not trigger a whole-app
   backup write. Permanent address corrections and Manual Work Library property
   saves are narrow exceptions that write only their own small app-owned files.
10. Correcting a saved address writes only the small, app-owned **Free Map
    Router Address Corrections.json** record to the existing app folder. This is
    not a route backup and does not write Home, routes, gigs, notes, labels, or
    API keys. Before workbook addresses are matched, the app loads that record.
    A correction-save failure leaves the device copy intact and reports that it
    was not saved permanently; a correction-load failure stops the workbook
    import rather than recreating a known old address.
11. The app folder contains one workbook handoff file named **Free Map Router
    Address Inbox.json**. It is reserved for Daily Print jobs from
    **InspectorADE Repeat Job Predictor - LIVE**.
12. The approved business-account sign-in uses the private read-only backend to
   check that inbox. Valid Daily Print addresses from an accepted current or
   newer export are added to saved addresses without weakening existing pins.
   A newly accepted route uses workbook print order and waits as **New Route
   Available** without replacing either usable route.
13. **Start New Route** requires confirmation, replaces both Google Route and
    Basic Route with the pending workbook jobs in print order, marks both Not
    Optimized, and clears the pending snapshot. Reconnecting to the same export
    preserves both usable route orders. An older export never replaces or
    stages a route automatically. Manual gigs whose `routeIncluded` value is
    true are then reapplied to both usable route versions by physical stop, so
    starting a workbook route does not silently discard planned manual work.
14. Downloaded and Google Drive backups preserve Google Route, Basic Route, any
    pending workbook route, and manual gigs. Older valid version-1 backups
    without gigs remain restorable and yield an empty gig collection.
15. Repeated manual backup requests are serialized so the latest requested
    state is written last.
16. Settings provides an **Update App** control that works only while online,
    removes only Free Map Router's app cache and service-worker registration,
    and reloads a cache-busted app URL. It does not delete Home, saved
    addresses, manual gigs, Manual Work Library records, pins, Google Route,
    Basic Route, pending route, backups, or browser settings.
17. The private backend may read the existing workbook inbox from the exact
    approved Drive folder through its dedicated service account. That reader is
    available only to the approved business Google identity, uses read-only
    Drive access, validates the existing inbox contract, and never creates,
    edits, moves, or deletes a Drive file.
18. A workbook inbox may include one or more real Order IDs for a physical
    stop. Those IDs remain attached to the pending route and then to both named
    route versions; a newer pending workbook route cannot replace the IDs that
    belong to either usable route.
19. **Send Route Order to Workbook** is always an explicit operator action. A
    route with no manual gigs writes only the displayed Google or Basic route to
    **Free Map Router Route Order.json**. When the displayed route contains one
    or more exact manual `Gig_ID`s, the same button first writes the existing
    **Free Map Router Gig Handoff.json** from the current manual-gig ledger and
    then writes **Free Map Router Route Order.json** only after that handoff
    succeeds. Both artifacts use the same operation `updatedAt` so the workbook
    can verify they belong to the same send. The action uses only the existing
    limited Drive connection, never becomes a background/automatic sync, and a
    duplicate exact governed file still stops the send instead of choosing one
    silently.
20. Downloaded and Drive backups retain each saved stop's optional address
    correction aliases. Older backups without aliases remain valid.
21. The permanent **Free Map Router Manual Work.json** record uses the existing
    limited `drive.file` permission. Saving or editing a manual gig automatically
    attempts to merge and save its reusable physical property there. The record
    stores property identity/address/aliases and optional pin data only; it does
    not store route membership, gig pay, gig work-order IDs, GIS/DCFS source,
    workbook Order IDs, Home, or API keys. If the Drive write fails, the local
    gig/property remains saved and the app must clearly report that permanent
    Drive storage did not complete.
22. Manual Work Library synchronization merges records by immutable
    `propertyId` and per-property `updatedAt`; a newer archive/update must not be
    silently replaced by an older device copy. Library synchronization never
    restores missing saved addresses. Explicitly adding due work or an
    address can recreate its saved address using the authorized add/re-add
    path. Sync never adds it to Google Route or Basic Route.
23. A normal Manual Work Library removal is **Archive**, not permanent delete.
    Archived properties stay in the permanent record and can be restored.
    Permanent hard-delete of Manual Work Library property records is not part of
    the current feature.
24. Manual Work Library version 2 adds repeat-work templates while retaining
    the existing property structure and the same **Free Map Router Manual
    Work.json** file. A valid version-1 Manual Work Library remains readable and
    migrates to version 2 with its properties intact and no repeat templates.
25. The initial repeat-work model allows at most one active repeat template per
    reusable property. A template has its own immutable `templateId` and stores
    its `propertyId`, source/company, optional expected pay, optional default
    notes, cadence count and unit, next due date, fixed four-day alert lead,
    active state, and `updatedAt`. It never stores GIS/DCFS source, workbook
    Order IDs, route membership, Home, or API keys.
26. Repeat-template synchronization is stale-safe by immutable `templateId` and
    per-template `updatedAt`. An older device copy must not silently replace a
    newer saved cadence or next due date. Schedule saves and schedule
    advancement reuse the existing limited `drive.file` permission and the
    existing Manual Work Library file; no broader Drive access is requested.
27. A schedule write failure leaves the local schedule or locally advanced next
    due date intact and reports that permanent Drive storage did not complete.
    **Sync Library** remains the manual retry path.
28. Due status is derived from local calendar dates when the app opens or
    rerenders. It is **Due Soon** from four days before the scheduled date
    through the day before, **Due Today** on the scheduled date, and **Overdue**
    after it. No polling loop, timer, background notification, push permission,
    or Google Calendar integration is required to derive that in-app status.
29. Home may show one compact summary of repeat work that is due soon, due
    today, or overdue. Opening that summary may navigate to the existing
    Addresses → Work Library view; it must not create a gig or modify a route.

## 5. Route rules

1. A saved home address is required to build a round trip.
2. Every round trip starts and finishes at the saved home address.
3. Home is not included in the stop count.
4. Optimization may change stop order, but it must not add, remove, or silently
   replace selected stops.
5. Stops have no appointment windows unless the user approves that feature.
6. Home may use the free lookup and manual pin correction. Its verified
   coordinates remain stored only with the separate home record.
7. Free optimization requires verified coordinates for Home and every selected
   stop, and shortens the complete round trip anchored at Home.
8. Optimization must never return a route longer than its initial free
   nearest-stop order.
9. Address text remains the primary Google Maps destination and the
   user-facing route label. Coordinates stay hidden and are exported only when
   the user manually corrected that pin.
10. With a saved Geoapify key, the free **Optimize Route** action automatically
    finds and remembers missing coordinates for selected addresses before
    ordering them.
11. **Google Optimize** sends each ordinary stop to the private backend as its
    written address. The backend uses Google Geocoding for that request before
    Google Route Optimization. Google Optimize minimizes estimated driving time
    using traffic-aware road travel. A manually corrected stop instead uses its
    protected coordinates. Google results used for optimization do not rewrite
    saved pins or address text.
12. Automatic lookup never changes address text and never marks a pin as
    manually corrected.
13. A round trip that exceeds one safe Google Maps link is divided into
    numbered map sections. The sections preserve the optimized order, connect
    end-to-start without gaps, include every selected stop once, and finish at
    Home.
14. Build Route displays selected job stops with two-digit numbers matching
    the current route order. Home remains unnumbered at Start and Finish.
15. Build Route labels and Garmin point names may show `DCFS` or `GIS` when
    that source exists in the saved label or notes. They never insert `MCS`;
    when neither approved source is present, they show the number and address.
16. The live workbook may send an optional dedicated route `source` of `GIS` or
    `DCFS` with an address. That authoritative source is stored separately from
    client labels and notes, updates the matching physical address, and is used
    first by Build Route and Garmin. Older inboxes without `source` remain valid.
17. Up, Down, Remove, Start Navigation, Done, Google Maps, and Garmin operate
    on the Google or Basic slot selected in Build Route. Clear Route applies to
    the entire plan regardless of the selected slot. Basic
    Optimize always selects and updates only Basic Route. Google Optimize always
    selects and updates only Google Route. **Start Navigation** opens the first
    displayed job without completing or removing it. A pending workbook route
    changes neither slot until confirmed Start New Route creates both versions
    and selects Google Route.
18. After the approved business account signs in once, the app asks Google to
    renew that identity automatically when the app loads again. If Google
    cannot renew it, the existing company-account sign-in control remains
    available. Google identity credentials are never stored in browser storage,
    app backups, or Drive files.
19. When the business-authenticated app checks the workbook inbox, Build Route
    shows that the check is in progress. A newly accepted route reports **New
    Route Available** with its address count; a completed check with no newer
    route reports that the workbook route is up to date.
20. Build Route shows whether the selected Google or Basic route was last
    ordered by Google Optimize, by the basic optimizer, manually changed after
    optimization, or not optimized. This status remains saved with its route
    across reloads and backups. Up or Down after optimization marks only that
    selected route as manually changed; Start New Route creates both route
    versions as not optimized before any included manual-gig stops are reapplied.
21. The active-Day version-2 route-order return includes **every physical stop
    in the displayed Google or Basic route** in its visible order, including
    standalone address-only stops with no workbook Order ID or manual `Gig_ID`.
    Every real Order ID and routed Gig ID remains attached to its own physical
    stop; neither is invented from address text. A standalone address-only stop
    is printable route context, not a new workbook job, manual gig, or work
    item. The legacy version-1 return still requires real work identities and
    keeps its original behavior. The send refuses missing stop addresses,
    repeated Order IDs/Gig IDs across stops, or stale active-Day source data.
    An active-Day route without workbook work may omit workbook source time.
22. Correcting or de-duplicating a workbook-linked stop preserves its Order IDs
    in the pending, Google, and Basic snapshots. When an existing duplicate is
    merged, every affected snapshot is remapped to the retained workbook stop
    without changing route status or source export time. Manual gigs attached to
    a merged stop are remapped to the same retained stop ID.
23. **Clear Route** replaces the overlapping bulk clear controls with one
    action and one confirmation. It discards both route variants, every Day
    assignment, temporary route work and completion, schedule/navigation state,
    pending workbook route and all route-inclusion selections, including
    standalone addresses and every manual gig's `routeIncluded` flag. No
    source-specific or selected-slot bulk clear is required. A confirmed clear
    retains the latest workbook export watermark so a stale export or receiver
    cannot resurrect discarded work. Ordinary individual membership edits and
    the separate Google and Basic optimization actions remain available.
24. Clear Route is not record deletion. Keep all saved addresses, pins, aliases,
    notes, corrections, Home, settings, manual gig records and independent
    fields, reusable library/planning data, workbook records and recovery
    backups. Use the existing serialized owners and verify the complete local
    clear before reporting it. Distinguish local success from pending shared
    retirement; connected approved devices converge through existing sync.
    Preserve independent pending saves and genuine identity/generation conflict
    protections. Existing reviewed recovery must keep its authorized scope;
    no extra ordinary bulk clearing or recovery mechanism is introduced.
25. Build Route **Remove** changes only the selected route membership. It never
    archives or deletes a Manual Work Library property.
26. Work-item planning identity is separate from physical-stop identity. A
    planning record is owned by exact `kind + workItemId`: workbook work uses
    its exact Order ID / `Source_ID`, and manual work uses its immutable
    `Gig_ID`. Address text and route stop ID are never work-item identity.
27. A work-item planning record may store only the approved planning fields:
    optional `serviceMinutes`, optional local-calendar `assignedDate`, and
    `lockedDay`. Planning writes are revision-checked; a stale expected revision
    fails closed, while saving the same values does not create revision churn.
28. Without an exact override, ordinary workbook work uses a five-minute
    planning duration. A twenty-minute interior default may be applied only by
    an explicitly verified interior-code resolver; unknown or unverified work
    codes are never guessed. A manual gig uses the five-minute planning default
    with no saved planning record or blank Service Minutes; an explicit valid
    duration override still wins. Resolving the default creates no planning
    record and does not change the route.
29. Route planning derives work identity from each route snapshot's exact
    workbook Order IDs and manual `Gig_ID`s. Multiple distinct work items may
    share one physical driving stop, and their known service durations add at
    that stop without duplicating the stop or merging the work identities.
30. An unknown work-item duration is never silently treated as zero. The route
    planning projection reports missing duration explicitly. If the same exact
    work identity appears on two different physical route stops, projection
    fails closed instead of choosing one address silently.
31. Saving work-item planning metadata must not reorder either route, change
    route membership or optimization status, mutate address/source/pay data,
    change the workbook inbox, or alter InspectorADE history or prediction data.
    The Build Route planning editor refreshes only the planning projection after
    a successful save.
32. Downloaded and Drive whole-app backups preserve valid Phase 2G work-item
    planning records in current backup version 5. Valid version-4 and version-3
    backups retain their planning records when restored; older valid version-1
    and version-2 backups remain restorable and begin with an empty planning
    collection.
33. Build Route contains one compact **Workday** area for the current active
    Route Plan Day with **Route date**, **Departure**, **Preferred field-work
    finish**, and **Home by** controls. The one-day path remains valid without
    requiring multi-day setup.
34. When no saved workday context exists, the controls show the operator's
    current local calendar date and local clock time, plus the approved default
    Preferred finish of 3:00 PM and Home by of 5:00 PM. These defaults are not
    saved as fabricated historical route timing until the operator changes the
    timing or a later governed action explicitly persists it.
35. Saved workday context uses local `YYYY-MM-DD`, local `HH:MM` values, and an
    IANA timezone. Reloading the app must preserve the saved local values without
    UTC date/time drift or reinterpretation into the device's later timezone.
36. Home by must be later than Departure on the route date. Invalid calendar
    dates, invalid local times, invalid timezones, and local times that do not
    exist because of timezone/DST rules fail visibly and must not overwrite the
    prior valid workday context.
37. Editing workday timing alone must not reorder Google Route or Basic Route,
    change route membership or optimizer status, mutate exact workbook Order IDs
    / `Source_ID`s or manual `Gig_ID`s, or change address/source/pay/workbook
    data.
38. Starting a genuinely new workbook route clears stale prior-day timing and
    schedule state rather than attaching an old route's timing/ETA context to the
    new work.
39. Route-history version 7 owns one canonical `activePlan` plus the existing
    pending workbook route. Each saved Route Plan Day owns its own `dayContext`,
    Google snapshot, and Basic snapshot. Current one-day compatibility views are
    derived from the active Day and are not separately persisted competing
    copies. A complete accepted timed Google schedule may be retained only on a
    Day's Google Route; Basic Route and pending routes do not gain Google
    schedule confidence. Older valid route history migrates without losing
    route order, route identity, source metadata, pay metadata, exact work
    identities, or pending workbook work.
40. A time-aware **Google Optimize** request uses the saved Route date,
    Departure, Home By, and IANA timezone to resolve whole-second timing. Each
    physical stop is sent once, and known Phase 2G work-item durations are
    summed once at that stop as Google service duration. Routed manual work with
    unknown duration blocks the timed request before the Google network call
    instead of being treated as zero.
41. Preferred field-work finish is a soft post-result comparison and is not a
    Google hard time window. When Home By is enabled, Home By remains the hard
    return bound. A skipped, incomplete, duplicate, unknown, stale, or infeasible
    Google result must not partially replace the accepted route.
42. A stored Google schedule is current only while its deterministic route,
    Home, service-duration, Departure, and Home By basis remains current. Basis
    changes remove schedule confidence without deleting route order. Valid
    schedule state survives ordinary route-history writes and is preserved by
    backup version 5 when its Route Plan Day and route identity remain valid.
43. The operator-controlled **Home By ON/OFF switch** controls whether Google
    Optimize enforces the saved Home By return deadline. OFF remains OFF across
    app reloads in the same browser until explicitly turned ON; it does not
    erase the last valid saved Home By time or alter stored route history.
    The switch defaults to ON if the operator has never chosen a setting,
    preserving established timed behavior. OFF uses the existing untimed
    request with exact stops and service durations and does not fabricate
    or persist a Home-By-safe schedule. Turning ON restores the timed behavior.
    Clearing the time field alone never turns this switch OFF.
44. Whole-app backup version 5 preserves route-history v7 Route Plan identity,
    ordered Days, per-Day Workday context, existing planning data, pending
    workbook route, and valid per-Day Google schedule state. Valid backup
    versions 1, 2, 3, and 4 remain restorable without inventing extra Days,
    workday timing, schedule confidence, or exact work identity that did not
    exist in those backups.

## 6. Manual gig rules

1. A manually entered paid job is a **gig/work item**, not a physical-stop
   identity and not an InspectorADE assignment.
2. Every manual gig receives one immutable internal `Gig_ID`. Address and vendor
   work-order ID are not gig identity.
3. Every gig references one existing physical stop by `stopId`. Multiple gigs
   may reference the same stop without creating duplicate driving stops.
4. A gig source such as `HNP` or `OTHER` is separate from the governed physical
   stop `GIS`/`DCFS` source and must never overwrite or impersonate it.
5. Vendor work-order/job ID is optional metadata. Two different `Gig_ID`s may
   carry the same work-order text without being silently merged.
6. `Expected_Pay` is an optional nonnegative planning value. Actual pay,
   submission state, completion lifecycle, and photo state are outside Phase 1A.
7. `routeIncluded=true` means the gig's physical stop is included in both saved
   route versions. The Manual Gigs list shows this state with a visible
   **Include in Route** checkbox. Checking or unchecking that box changes route
   membership directly without requiring Edit. Editing the gig's work details
   preserves its current route choice. Newly entered ordinary manual gigs start
   unchecked. Multiple included gigs at one property still produce one physical
   stop.
8. Removing the last included gig may remove a route stop only when that stop
   was added solely by manual-gig inclusion. A pre-existing manually selected
   stop or a stop carrying workbook Order IDs must remain.
9. Deleting a manual gig does not delete its physical saved address or its
   reusable Manual Work Library property. The shared address deletion
   confirmation may explicitly delete the exact attached local gig occurrences
   with the address; unreviewed occurrences must not be orphaned or removed.
10. Manual gigs never create or guess workbook Order IDs, never become
    InspectorADE `Source_ID`s, and never enter InspectorADE `Job_Log`,
    `Prediction_History`, or prediction scoring.
11. Downloaded and Drive backups preserve manual gigs. Version-1 backups without
    gigs remain valid and restore with no manual gigs.
12. Manual Drive backup/restore is recovery, not live multi-device gig
    synchronization. The Manual Work Library is a separate reusable-property
    record and does not turn the gig collection into a live shared database.
13. Clear Route unselects every manual gig without deleting it. Immutable
    `Gig_ID`, source, work-order ID, expected pay, notes, dates, completion and
    physical-stop attachment remain saved; only route selection and required
    synchronization metadata change. An unselected gig cannot carry forward
    into a later workbook route unless the operator includes it again.
14. A reusable Manual Work Library property has its own immutable `propertyId`.
    It is physical-property memory, not a `Gig_ID`, and multiple current or
    future gig occurrences may use the same property without duplicating the
    driving stop.
15. Archiving a Manual Work Library property is not gig deletion and is not
    permanent data deletion. An active gig must be resolved before its property
    can be archived through the normal control.
16. A repeat template is reusable planning data attached to a property. It is
    not today's gig and its `templateId` is never used as a `Gig_ID`.
17. **Add to Route** is the only Phase 1C action that materializes due repeat
    work into today's work. It creates one new manual gig with a new immutable
    `Gig_ID`, inherits the template source, expected pay, and default notes,
    leaves work-order/job ID blank for the current assignment, and includes the
    physical stop in both saved route versions without duplicating that stop.
18. Due status alone must never create a gig, select an address, or add a stop
    to either route. The operator must press **Add to Route**.
19. When due repeat work is added to the route, the template advances from its
    scheduled due date rather than the button-press date. Daily and weekly
    cadence skips missed periods to the first future scheduled occurrence;
    monthly cadence preserves its scheduled day where possible and clamps to
    the last valid day of shorter months. This prevents late or early work from
    causing cadence drift.
20. Creating a scheduled gig never invents workbook Order IDs, never changes
    the pending workbook route, and never changes InspectorADE source,
    prediction, or history data.
21. Phase 2E may carry an already-routed manual gig's exact immutable `Gig_ID`
    in the explicit route-order return so the workbook can print that work at
    the correct visible stop. This route context never converts the gig into a
    workbook Order ID and never uses address or work-order text as gig identity.
    When the exact gig is not yet in workbook `Gig_Log`, the workbook companion
    may append that missing routed gig only from the same-send validated gig
    handoff whose top-level `updatedAt` exactly matches the route order; existing
    Gig_Log rows remain workbook-protected and are not auto-updated by receive.

## 7. Change control

1. A live-tested change confirmed by the user as **Works** becomes protected.
2. Before changing runtime behavior, the relevant product, change-control, and
   regression contracts must be read.
3. The required process must match the risk: low-risk work stays light, normal
   features receive focused protection, and high-risk data or deployment work
   receives stronger review and rollback controls.
4. Preserve approved functionality, data integrity, security, and required
   verification. Internal implementation mechanisms are not inherently protected
   functionality. Within authorized scope, simplify or remove unnecessary
   restrictions while preserving required outcomes. Additional safeguards must
   address a demonstrated defect or an established requirement.
5. Only files and behavior required for the approved change may be modified.
6. Experimental behavior may not be written directly to `main`.
7. The user's approval of a documented Level 1 or Level 2 scope counts once; do
   not require duplicate approval unless the scope changes.
8. Level 3 changes require explicit pre-merge approval because they can broadly
   affect data, permissions, routing, or deployment.
9. New features, fields, pages, services, paid APIs, or workflow changes require
   approval before implementation.
10. A change is incomplete if its risk-matched regression checks fail or if it
    violates this contract.
11. Guardrails must not be expanded merely to slow development. They exist to
    make forward progress safer and more reliable.

## 8. Required regression protection

Tests must continue to protect:

- address-only stop creation;
- company-independent address identity;
- safe legacy migration;
- valid coordinate pairs and manual-coordinate priority;
- home stored separately from stops;
- round trips starting and finishing at home;
- large routes split without dropping or reordering stops;
- manual Gig_ID identity without weakening physical-stop identity;
- same-address gigs remaining distinct while routing once;
- gig attachment surviving physical-stop correction/remap;
- route-order return preserving exact workbook Order IDs and routed manual
  Gig_IDs without guessing identity from address text;
- route sends containing manual gigs publishing the existing validated gig
  handoff first and the route order second with one shared operation timestamp,
  while no-gig route sends remain route-order-only;
- permanent Manual Work Library property identity, stale-safe merge, archive,
  restore, and no automatic route inclusion;
- version-1 Manual Work Library compatibility plus repeat-template identity,
  stale-safe schedule merge, four-day due boundaries, and anchored recurrence;
- explicit scheduled **Add to Route** creating a distinct gig without workbook
  identity or automatic route insertion;
- Manual Work Library separation from InspectorADE source, Order IDs, and
  permanent address-correction memory;
- one confirmed whole-route clear across both variants and all Days, including
  pending work and all inclusion flags, without deleting saved physical stops,
  independent work records or workbook/backup data;
- exact Phase 2G work-item identity by `kind + workItemId`, independent of
  physical-stop identity;
- five-minute ordinary workbook defaults, verified-only twenty-minute interior
  defaults, and five-minute manual-gig defaults without a required planning
  save, with valid explicit overrides retained;
- same-stop work-item aggregation without duplicate driving stops or lost exact
  Order IDs / `Gig_ID`s;
- fail-closed duplicate exact-work identity across different physical stops;
- stale-safe planning revisions and planning-only saves that do not change route
  order, route membership, optimizer status, source, pay, or workbook state;
- version-5 backup preservation of planning, Route Plan Days, and workday context
  plus version-1/version-2/version-3/version-4 restore compatibility without
  invented timing or extra Days;
- route-history v6-to-v7 migration without route/order/work-identity/pending-work
  loss;
- exact local date/time/timezone workday round trip without UTC drift;
- invalid Home-by/Departure and nonexistent DST local times failing closed;
- timing edits preserving route order, membership, optimizer status, exact work
  identity, source, pay, and workbook state;
- new workbook routes clearing stale workday/schedule state;
- time-aware Google requests using one physical visit per stop, summed known
  service duration, selected Departure/Home By timing, and fail-closed unknown
  routed manual duration;
- complete Google schedule validation with one-to-one visit identity,
  Google-only schedule persistence, stale-basis invalidation, and Basic Route
  remaining schedule-null;
- Home By hard-conflict behavior applying no partial route while Preferred
  finish remains a soft post-result warning;
- backup version 5 preserving a valid per-Day Google schedule through ordinary
  route-history writes and restore;
- persistent Home By OFF switch preserving the saved time, exact stops and
  service durations, without fabricating timed schedule confidence;
- version-1 backup compatibility and version-2 gig preservation; and
- the five-page dropdown menu with only one selected page visible.

## 9. Phase 2H-C planner protection

1. Build Route planner facts are derived from the current governed route, work,
   pay, Workday, schedule, and saved-stop state. Planner rendering never becomes
   a second durable route or storage owner.
2. One planner card represents one physical `stopId`. Distinct workbook Order
   IDs / `Source_ID`s and manual `Gig_ID`s remain distinct work items nested
   beneath that stop, and work-item count remains separate from physical-stop
   count.
3. The day summary reports expected pay and service time with explicit
   completeness. Missing represented pay or unknown service duration never
   becomes a false complete `$0` or `0 min` result.
4. Traffic-aware ETA, travel, field-finish, Home, Preferred Finish, and Home By
   facts are shown only from a current valid Google schedule whose governed
   basis still matches. Basic Route never claims Google traffic timing
   confidence.
5. The planner map uses only valid saved display coordinates. Google
   request-only geocoding coordinates are never planner-map truth. A route stop
   without a saved display coordinate remains in the ordered planner list,
   remains part of route identity, and is reported as unplottable rather than
   being dropped.
6. Marker/card focus resolves by exact `stopId` and is presentation state only.
   Focusing a stop must not add, remove, reorder, complete, optimize, edit pins,
   write planning data, call Google, or write Drive/workbook state.
7. Desktop and phone consume the same derived planner model. Desktop/tablet may
   show map and cards together with the route-card pane scrolling independently
   beside the map. Phone List/Map mode is presentation-only and must not create a
   second route, second planner model, persisted mobile route state, observer,
   polling loop, or duplicate event-registration loop.
8. Phase 2H-C preserves the existing five top-level pages and protected Build
   Route controls. It adds no new map provider/package/API key, OAuth scope,
   Drive file, storage schema, backup schema, workbook handoff schema, or Google
   optimization request/response contract.

## 10. Phase 2I-C multi-day planning protection

1. The existing one-day route path remains first-class. Multi-day planning adds
   bounded controls inside Build Route and does not add a sixth top-level page,
   second planner, alternate mobile route state, timer, polling loop, or
   MutationObserver.
2. Exact work-item Day assignment remains owned by the existing planning
   `assignedDate` / `lockedDay` fields. The Route Plan stores exact work identity
   and per-Day route state but does not duplicate those exact-work assignment
   fields. Standalone route-only stops may retain their own assignment because no
   exact work-item planning record exists for them.
3. Automatic Day assignment is explicit, deterministic, local, and network-free.
   It must not invoke Google Optimize, Drive, workbook handoff, or any provider
   API. Google optimization remains a separate operator action on the selected
   Day only.
4. Exact work sharing one physical `stopId` stays on the same Day by default.
   Automatic assignment must never create two driving visits to the same
   property merely because multiple Order IDs / `Gig_ID`s exist there.
5. A manual gig with unknown service duration is never counted as zero. If it
   already has a valid manual Day assignment it may remain there; otherwise it
   stays visibly unassigned until the operator supplies enough information or
   moves it manually.
6. Only actual due-date data may influence Day priority. Current governed
   workbook inbox data has no workbook due-date field, so Phase 2I-C does not
   fabricate one. Valid manual-gig due dates may be used.
7. Saved display coordinates may influence deterministic local geography
   ordering. Missing coordinates do not delete, hide, or fabricate work, and no
   request-only geocoding coordinate becomes saved planner truth.
8. A Day-count suggestion is a minimum derived from known service time and the
   current Workday target. Unknown-duration work is reported separately and is
   not hidden inside that minimum. Overflow remains visible for manual review.
9. Creating/replacing a multi-day plan requires explicit operator confirmation.
   Cancel leaves the current active plan unchanged. Replace may change only the
   active plan's Day assignments/routes and existing planning assignment fields;
   it must preserve saved addresses, pins, gigs, Manual Work Library records,
   permanent corrections, workbook history, prediction history, and the pending
   workbook route.
10. Generated or reassigned Day route snapshots begin without stale optimization
    or schedule confidence. Google and Basic candidates are produced locally; a
    valid Google schedule can exist only after the operator explicitly optimizes
    that selected Day through the governed Google path.
11. Day switching changes the active `dayId` and renders that Day through the
    existing planner/Workday owners. It does not add/remove exact work, call
    Google, or mutate the pending workbook route.
12. Bulk Day-assignment commits must re-check both Route Plan revision and
    planning state before writing. A stale change fails closed. If planning is
    written but the paired Route Plan write unexpectedly fails, the pre-action
    planning snapshot is restored.
13. Whole-app backup version 5 preserves the resulting multi-day Route Plan and
    its existing planning records; no backup schema or Drive filename change is
    introduced by Phase 2I-C.
14. **Confirmed Day move through Add Stop to Route (owner-approved 2026-12-29).** For remaining work assigned to another Day, identify the assigned and target active route dates and offer a confirmed move. Reuse existing Day-move and assignment owners. Move the existing physical stop and exact unfinished work once, preserving IDs, saved address/pin, pay and explicit lock intent. Cancel leaves both Days unchanged; no duplicate physical stop across Days, duplicate work item, silent reopening or automatic reassignment. Update only affected assignments and route/schedule confidence; preserve unrelated Days and relative order. Use existing placement/review and explicit optimization when needed, not an automatic paid optimization.

## 11. Phase 2I-D active-plan completion protection

1. `Done & Navigate Next` completes one physical stop in the active Route Plan Day and records every exact workbook Order ID / manual `Gig_ID` represented at that stop. Route-only stops retain only `stopId` plus completion timestamp; no invented work identity is created.
2. Completion records are temporary active-plan facts only: `{kind, workItemId, stopId, completedAt}` for exact work and `{stopId, completedAt}` for standalone route-only stops. They do not copy address, coordinates, pay, notes, route geometry, workbook history, or permanent gig history.
3. Completing a stop removes that physical stop from both Google and Basic candidates for the active Day and clears stale Google schedule confidence. The exact work pool remains available only as identity needed to prevent resurrection while the active plan exists.
4. Completed exact work and completed standalone stops are excluded from Day-count suggestions, automatic reassignment, manual Day-assignment lists, and ordinary Route Plan candidate regeneration. Ordinary writes or slot switching must not resurrect them. Only the explicit revisit in item 11 below may reopen temporary route-only completion; no exact work order is reopened by that action.
5. Completion writes increment the active Day and Route Plan revision and use the existing route-history v7 stale-write gate. A stale completion or conflicting write fails closed before navigation state is changed.
6. Stop-ID remap carries temporary completion identity to the retained physical stop. Removing an exact work item from the active plan removes its corresponding temporary completion record.
7. Route Plan schema version 1 gains only backward-compatible optional completion arrays; route-history remains version 7 and whole-app backup remains version 5. Older valid Route Plans/backups with no completion arrays normalize with no invented completion state. Backup v5 preserves valid completion arrays.
8. Deliberate active-plan replacement requires the existing explicit confirmation. Cancel leaves plan/completion state unchanged. Replace discards temporary completion progress and carries forward only work that was still remaining, so completed jobs are not silently resurrected by replacement.
9. Starting a newer pending workbook route explicitly replaces the active Route Plan and its temporary completion progress after confirmation. It does not delete saved addresses, pins, manual gigs, permanent corrections, workbook history, or prediction history.
10. No workbook/router handoff schema, Drive filename/permission, Google optimization request, top-level page count, alternate mobile route state, polling loop, observer, or permanent detailed completed-route archive is added by Phase 2I-D.
11. **Confirmed revisit through Add Stop to Route (owner-approved 2026-12-29).** Explain that the saved stop was previously completed and offer a deliberate return using its existing `stopId`, address and pin. Cancel leaves route and completion unchanged. On confirmed placement, reopen only temporary route-only completion where applicable. A return to a completed workbook or manual job is navigation-only: preserve existing exact completion facts, work identities, work-order state and pay. Do not create another work identity, duplicate expected pay or automatically reopen completed work. Additional work or changed pay follows the existing workbook or Manual Jobs workflow. Preserve unrelated completed stops, other Days, relative order, existing placement preview/cancel and synchronization semantics. No new schema, storage, recovery mechanism or blanket relaxation is authorized; if the existing representation cannot safely express a navigation-only revisit, reconcile that narrow implementation issue before proceeding.
