# Free Map Router — Authentication Replacement Plan

**Operator approval:** 2026-11-28  
**Status:** APPROVED — implementation pending; recurring defect open  
**Repository:** `timbone72-CC/free-map-router`  
**Next task:** 2 — verify existing Google Cloud configuration (in progress)

## Problem and evidence

Operators repeatedly encounter Google sign-in or account selection during ordinary FMR use, including on the Samsung A16. Prior changes addressed presentation or attempted browser-managed credential reuse, without establishing a durable FMR session:

- [PR #26](https://github.com/timbone72-CC/free-map-router/pull/26) — stale Google sign-in display, 2026-08-02.
- [PR #35](https://github.com/timbone72-CC/free-map-router/pull/35) — automatic returning Google identity, 2026-08-10.
- [PR #115](https://github.com/timbone72-CC/free-map-router/pull/115) — Drive account chooser reuse on A16, 2026-11-05.
- [PR #127](https://github.com/timbone72-CC/free-map-router/pull/127) — placement of sign-in and optimizer controls, 2026-11-08.

The 2026-11-28 source audit confirmed separate, memory-only Google identity and Drive access credentials. The Drive connection hint is not a session; the backend verifies a Google ID token on each protected request. Browser reloads discard both credentials. Automatic identity return and Drive grant reuse depend on Google and browser behavior. Some authorization failures clear the verified Drive hint. Previous mock-based tests established requested behavior, not actual device persistence.

The architectural limitation is confirmed. The exact live prompt trigger and live OAuth/Cloud Run configuration remain unverified. The separate startup querySelector defect is an adjacent finding, not proof of the authentication root cause or authorization for unrelated repairs.

## Approved objective

Sign in with the approved company Google account and grant the existing limited Drive access during setup. Maintain the connection across ordinary app use, page changes, Google Maps transitions, reloads and reopening; renew credentials when possible. Require interaction only for genuine reauthorization, revocation, explicit disconnect, session expiry or applicable Google/security policy. Preserve local use and data when offline or disconnected. Settings is the single account-management surface.

## Six-task execution tracker

Use PENDING / IN PROGRESS / VERIFIED; record evidence, commit/PR, and remaining blockers as each task advances. A task is not verified merely because code was written.

| Task | Scope | Status |
| --- | --- | --- |
| 1 | Establish required behavior and obtain operator approval | VERIFIED — 2026-11-28 |
| 2 | Verify existing Google Cloud configuration and architecture feasibility | IN PROGRESS |
| 3 | Implement secure persistent FMR session and renewable Drive authorization using existing backend where feasible | PENDING |
| 4 | Integrate every auth entry point and retire obsolete prompts/renewal logic | PENDING |
| 5 | Verify focused behavior, full regression gate and real-device acceptance | PENDING |
| 6 | Publish, verify live, document and close recurring defect | PENDING |

### Task 2 — configuration and design gate

Verify OAuth client type, approved account, consent screen audience/publishing status (including external Testing refresh-token limits), redirect URIs, origins, Cloud Run deployment and IAM, existing service account, exact governed Drive folder access and available secure durable credential storage. Do not expose secrets in logs, documentation or chat.

Determine a browser-compatible session transport. GitHub Pages and Cloud Run are cross-site; do not assume third-party cookies will survive browser restrictions. Evaluate same-origin delivery or another secure supported approach. If hosting origin must change, design and prove preservation/migration of existing browser-local routes, addresses and settings before cutover. Record actual configuration evidence, security model, storage/permission implications, exact rollback baseline and Level 3 impact record before runtime implementation. Stop if these structural assumptions cannot be verified.

## Approved storage and device-transfer policy (2026-11-28)

- Permanent records remain limited to saved property addresses and pins, shared address corrections, Manual Work Library properties (including archive status), recurring manual work schedules, Home address and applicable preferences. Preserve the separate governed Drive records and workbook handoff boundaries.
- Use one shared rolling Drive backup of current operational work: current Basic/Google routes, pending route, multi-day plan, work-item planning, active gigs and completion progress as applicable. Back Up Now replaces the previous snapshot; Restore from Drive transfers current work to another device. No permanent completed-route history or new route archive.
- When the operator finishes and explicitly clears a route, clear the corresponding current route from the shared backup while preserving permanent information and unrelated active work. When offline, persist the clear intent locally and reconcile on reconnect. A stale device or delayed write must not resurrect cleared routes or overwrite newer work; resolve conflicts safely rather than silently discarding newer work. Show backup time and originating device for informed replacement/restore.
- Preserve separate, device-specific recovery copies only for the hosting migration, not as a permanent parallel backup system. Include unsynced local Manual Work Library data and applicable preferences; validate before replacement, protect against partial restore, and retain old-origin data until successful per-device verification. Remove temporary migration copies after verified closeout; never include OAuth credentials or secrets in ordinary backup files. Disposable cache and transient location/UI state are not permanent records.
- Retain the existing Backup and Restore workflow and backward compatibility. Do not implement a comprehensive permanent backup expansion, new archive, migration wizard, or separate project. The exact schema, concurrency protocol, migration mechanism and credential handling remain design decisions for the Level 3 gate.

### Task 3 — authentication architecture

Reuse the existing Cloud Run backend where secure and feasible. Evaluate server-side OAuth authorization-code flow with offline access, backend-managed refresh credentials and a durable, revocable FMR session. Retain the approved-account identity gate and enforce account binding, token verification, secure state/CSRF and redirect handling, session expiry and revocation. Keep secrets and refresh credentials server-side with appropriate access controls; never store Google passwords or credentials in app backups, Drive data files or insecure browser storage. Handle refresh concurrency and distinguish transient errors from genuine reauthorization. No additional OAuth scopes or expanded Drive access without separate approval. Preserve the existing narrow service-account workbook reader boundary unless an explicitly approved design establishes equivalent protection.

The exact hosting, session storage, cookie and OAuth implementation is not selected until Task 2 is verified. Do not substitute repeated popup patches for durable session management.

### Task 4 — integration and cleanup

Trace every existing authentication entry point: Build Route sign-in, Check Workbook Route, Send Route Order to Workbook, Manage Street Corrections, shared correction saves, Sync Gigs to Workbook, Work Library sync/Drive-backed edits, Back Up Now, and Restore from Drive. Include automatic workbook checks and automatic manual-work writes in the audit. Google Optimize and Optimize New Stop Only must use the same approved application connection. Preserve the exact workbook folder, file formats, identities, and write boundaries. Use one clear Settings connection state and explicit disconnect/reconnect controls; remove obsolete mechanisms only after replacement is validated. No repeated account prompts from ordinary navigation, focus or background actions.

### Task 5 — acceptance and evidence

- Initial setup connects the approved account and authorized Drive access; wrong accounts are rejected.
- Navigation between FMR pages does not request another sign-in.
- Returning from Google Maps does not request another sign-in.
- Closing/reopening and reloading retain the valid application session.
- Expired Google access credentials renew automatically when the grant is valid.
- Verify on the laptop, primary Android phone and Samsung A16; record actual results for each.
- Offline or network failure preserves local routes and saved addresses and does not cause an authentication loop.
- Workbook receiving and sending both work through the real governed handoff; exact Order IDs and data ownership remain unchanged.
- Drive backup/restore, shared address corrections, Work Library and manual gig sync work.
- Verify current-route transfer across devices, rolling replacement, preservation of permanent records, online/offline clear reconciliation, stale-device rejection and recovery from partial restore. Verify old-origin data preservation before hosting cutover; no completed-route archive.
- Revoked or genuinely expired authorization has a clear, bounded reconnect path; no unauthorized access or silent data loss.

Use focused automated coverage during implementation, one complete final runtime regression and syntax gate on the final head, realistic safe-environment fixtures and the Cross-System Reality Gate where affected. Actual browser/device persistence is required; mocks alone do not establish acceptance. Avoid repetitive or temporary testing mechanisms in production.

### Task 6 — publication and closeout

Use the repository change-control contracts, branch/PR workflow, explicit Level 3 pre-merge operator approval and post-publication live checks. Record the exact tested commit and deployed versions. Mark tasks verified and close the defect only when acceptance evidence is recorded. No indefinite open PRs or unrelated feature expansion. If live verification fails, keep the defect open and restore the known-good app/configuration as appropriate.

## Protected behavior and boundaries

Preserve current routes, selected route slots, local addresses and settings, Basic and Google route functionality, navigation, workbook schemas and handoffs, exact work-item identities, existing backups and Drive permissions. No route-planner redesign, unrelated feature work, new backend unless demonstrated necessary, or broader permissions. Future runtime changes to authentication, hosting, storage or cross-system access are Level 3 and require the complete impact record and explicit pre-merge approval. This plan approval does not approve an unverified migration or scope expansion.

## Rollback and recovery

Before implementation, capture the known-good frontend commit, Cloud Run revision/configuration, OAuth setup and recoverable local-data backup/migration plan. Keep the current application recoverable during validation. Define reversible deployment and session cutover steps, preserve existing data and governed Drive files, and verify rollback in the safe environment. Do not revoke working grants or delete local data as a troubleshooting shortcut. Record exact rollback references in the Task 2 impact record; they are not yet verified.

## Documentation change record — Level 1

This change records the approved plan and links it from the existing field-work roadmap. Only this file and `docs/FIELD_WORK_EXPANSION_PLAN.md` are in scope. It changes no runtime, permissions, configuration, deployment, or data. No workbook/router integration impact from this documentation-only change. Review the diff against the approved plan and existing roadmap and allow repository CI to run; no additional runtime tests are required for documentation alone. Future implementation follows the higher-risk gates above.

## Progress evidence

- 2026-11-28: Operator approved the six-task plan after review of prior repairs and current browser/backend source. Task 1 verified; Task 2 pending. No cloud or runtime changes made.

- 2026-11-28: Live Cloud Run inspection confirms service `fmr-route-optimizer`, `us-central1`, revision `fmr-route-optimizer-00092-hph` at 100% traffic at time of inspection, with expected runtime service account. Project-level IAM output for that account lists `roles/routeoptimization.editor`. OAuth Audience is External / Testing with two test users; Publish app is disabled pending Branding configuration. Homepage, privacy-policy and terms URLs are blank. These are confirmed configuration observations, not a complete runtime or IAM audit. External Testing imposes a seven-day refresh-token lifetime for grants that include Drive; it does not by itself explain same-day prompts. See https://developers.google.com/identity/protocols/oauth2#expiration.
- 2026-11-28: Level 1 public branding prerequisite prepared: standalone `about.html`, `privacy.html`, and `terms.html` on existing GitHub Pages, plus this progress record. Public homepage explains app purpose and links to policy; privacy policy documents current data handling, not future unimplemented authentication. No changes to existing app entry point, scripts, scope, credentials, IAM, hosting origin, or workbook handoff. No workbook/router integration impact. Diff review and repository CI required; verify actual public URLs after merge, then enter URLs in Branding. Do not publish OAuth or change permissions until remaining configuration review is complete. Google acceptance/domain verification and live client settings remain unverified. Recheck current Cloud Run revision before implementation because main-branch merges may trigger a deployment.

- 2026-11-28: Operator screenshots and terminal outputs confirm branding saved and public pages live; OAuth External / In production, existing Web client matches deployed ID and authorized JavaScript origin, no redirect URI configured, only existing drive.file scope listed (no sensitive/restricted scopes). Cloud Run latest ready revision 00093-nfk uses image tagged 9623895efa4c79273730aca2ee7e19d81b9ca7c1, expected allowed origin/client/business account; service IAM grants run.invoker to allUsers and approved business account. Secret Manager API enabled by operator; listing succeeded with no secrets listed. Datastore API enabled; Firestore API disabled, database existence not verified. No new database, runtime permission grants, secrets, or hosting changes made. Same-origin Cloud Run delivery and Firestore sessions are candidates, not approved final architecture. Exact governed folder access, storage design, rollback/cutover and Level 3 impact record remain open.
- 2026-11-28: Source audit at 9623895efa4c79273730aca2ee7e19d81b9ca7c1 confirms backup v5 includes Home, stops, gigs, planning and route history; excludes separate local Manual Work Library and some preferences. Both restores require Home and write multiple keys without full rollback; Drive backup is one shared filename and queue is instance-local. Device contents and live restore not verified. Operator approved rolling backup and clearing policy above; no permanent route history. Task 2 remains IN PROGRESS. Documentation-only update to this plan (Level 1), no workbook/router integration impact; review diff and existing CI. No runtime or cloud changes in this documentation update.
