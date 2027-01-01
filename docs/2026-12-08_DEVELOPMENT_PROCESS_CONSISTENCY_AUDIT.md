# FRN development process consistency audit and recovery hold

**Date:** 2026-12-08 (Central)  
**Owner decision:** Halt all ordinary FRN development until consistency cleanup is accepted; emergency fixes are excluded, including when the owner is in the field or needs to leave for work.  
**Hold status:** OWNER APPROVED LIFT — effective upon protected merge of the separate AGENTS.md hold-lift amendment.  
**Audited baseline:** `e8103e0afdc6ef2251b32eda190d2e86697e4b6f` (merged PR #299).  
**Scope:** Entire FRN project at the development-process level; repository inventory, selected runtime ownership and tests, recent PR/build history, governance, deployment, synchronization and operator workflows. Read-only audit. Not a line-by-line certification, live cloud IAM/cost audit, or live inspection of every device. No other app or workbook implementation is in scope.

## Owner acceptance and effective hold release — 2026-12-08

The owner explicitly approved lifting the development hold on December 8, 2026, after accepting the five deferments and merging PR #306. The lift takes effect only when the separate exact-target protected AGENTS.md amendment merges to main; until then its active hold instruction remains binding. No existing change-control, independent preservation, testing, security, data integrity or release gate is waived. Resume the last approved roadmap scope only. No live release or production promotion is authorized.

All twelve findings are accounted for in the [merged Batch 5 acceptance ledger](2026-12-31_FIELD_WORK_EXPANSION_PLAN_ARCHIVE.md#batch-5--closure-audit-and-owner-acceptance-2026-12-08), PR #306, merge `922f790d584aea5d11568f3a06a643c95d40c1c9`. D03/D04/D05/D07/D09 are accepted deferments, not resolved runtime defects; prior D01/D12 limitations remain accepted. Full administrative protection endpoint access was unavailable; both required trusted checks were confirmed. First combined live release remains untested. No deployment solely for closure. Preserve all seven drafts, prior evidence and affected acceptance gates.

## Binding hold (historical instruction; remains binding until effective release above)

Do not begin, continue, merge, or deploy ordinary feature work, roadmap
implementation, routine maintenance, speculative changes, refactoring, or
unrelated corrections during this hold. This applies to every FRN phase,
existing draft and previously approved ordinary task; preserve their state.
No feature removal, branch deletion, production promotion, permission change,
new service, parallel verifier or route-history database is authorized by
these findings. Prior approval does not override the hold.

Permitted work categories:

1. **Consistency cleanup:** a narrowly scoped batch expressly authorized by
   the owner to address the audit findings, including the hold documentation
   itself, evidence review, tested reuse of existing procedures, and approved
   acceptance checks. The audit is not blanket authority to implement all
   recommendations or expand scope.
2. **Urgent operational repair:** when an existing capability fails, becomes
   unusable, or materially threatens safe/reliable completion of current or
   imminent field work, the owner may request immediate diagnosis and a
   narrowly scoped repair. This includes preparing to leave for work, not only
   being physically in the field. Restore known-good behavior where safe;
   otherwise make the smallest verified correction. No additional hold-specific
   approval or cleanup-completion dependency is required. Existing change
   classification, required approvals (including Level 3), tests, independent
   preservation, protected merges, data integrity, security and controlled
   release remain in force. Record urgency, affected work, rollback, verification
   and outcome in the existing change record. No unrelated improvements;
   return to the hold immediately afterward. Existing protections are not
   bypassed even for an emergency.

Ordinary FRN use is not suspended: accessing saved work, route planning,
navigation, approved sync, backup/restore, workbook exchanges and other
existing operations remain available under existing safeguards. Do not disable
the app, change access, alter production traffic, or create operational friction
merely to enforce a development hold. Read-only diagnosis and review are
permitted; no additional DC use is authorized by this record.

**Enforcement boundary:** this record is mandatory project governance via
AGENTS.md, the single roadmap, and the PR review template. It does not itself
create a machine-enforced merge-category gate. Existing GitHub protection
and independent verifier remain untouched. Agents and reviewers must stop
disallowed work before editing or merging. Do not falsely claim a technical
lock. Any stronger enforcement proposal must be separately reviewed, reuse
existing authority, and preserve the emergency path and everyday operation.

## Executive conclusion

Repeated preventable rework is primarily a development-process consistency
problem, not proof that the entire application or the independent verifier
is defective. Previously proven procedures are reconstructed instead of
reused exactly; dependency boundaries are not consistently identified in
advance; passing automated tests do not necessarily prove field usability;
and procedural continuity depends too much on conversation memory.

Keep the established application and protections. No wholesale rewrite or
second verification system is justified.

## Evidence and findings

Baseline inventory: 477 tracked files; 97 first-party root JavaScript files
(1,756,745 bytes); 152 test files; 201 Markdown documents under docs/.
PR #299 exact-head CI passed 1,287/1,287 tests, zero failures/skips, and syntax;
trusted independent preservation passed; normal protected merge completed.
Candidate pr299-e8103e0 was deployed after digest and configuration checks;
owner confirmed saved Home feedback and visible insertion progress, and
screenshots showed successful placement previews. This does not certify all
operator scenarios or every prior candidate acceptance gate.

Severity describes process reliability and risk of future changes, not a
claim that all findings are currently causing runtime failures.

| ID | Severity | Finding and evidence | Recommended disposition |
| --- | --- | --- | --- |
| D01 | High | Release procedure reconstruction: PR #299 deployment initially expected Cloud Build results.images even though cloudbuild.yaml uses pack --publish; Artifact Registry exact commit tag resolved the digest. Earlier candidate staging misused latestReady as a required identity for a retired zero-traffic revision. No canonical executable candidate-release procedure identified in the tracked baseline. | Reuse and test the proven immutable-image candidate release and rollback procedure, with configuration, traffic, identity and health checks retained. |
| D02 | High | Regression dependency discovery: PRs #274 (route switching), #276 (locked new-stop insertion), #280 (Avoid Tolls), #286 (whole-plan clear) restored or corrected established behavior. | Map existing features to owners, dependent modules and existing tests/probes before modifications; preserve all features. |
| D03 | High | Overlapping responsibilities: app.js (~5,777 lines, 239,800 bytes) and google-route-browser.js both set googleInsertStop.disabled using different criteria; app.js extends its own route bridge. Large route-history/shared-sync/workspace modules warrant careful ownership review; size alone proves no defect. | Establish single ownership and reconcile demonstrated overlaps only in bounded, approved changes. No broad refactor. |
| D04 | High | Operator-workflow coverage: insertion correctly rejected missing Home coordinates but feedback was difficult to find; Home pin message remained stale after save. PR #299 corrected these after live evidence. | Test visible progress, rejection, success, cancel and preserved state in the actual affected operator workflow, alongside existing unit tests. |
| D05 | High | Synchronization assumptions: device-local identities, unrelated pending edits, delete/re-add lineage, other-Day references and background/interactive request competition contributed to documented restore/sync defects (PRs #257, #277–279, #285–287, #294). Single-owner target remains partly implemented. | Reconcile existing owners and active-plan foundation; retain one logical active plan and independent rolling backup. No competing engine or database. |
| D06 | High | Procedural continuity relies on remembered outcomes instead of exact tested implementations; the deployment error is direct evidence. | Make the repository authoritative for approved procedures, current state, prerequisites, rollback and acceptance evidence. |
| D07 | Medium | PR #298 first-head CI passed 1,276/1,285; nine failures were stale cache-pin assertions, corrected by version-only updates. PR #299 aligned all affected references and passed. | Review single-source versioning and preflight using existing digest-verified shell; preserve exact invalidation, loading order and asset integrity. |
| D08 | Medium | PR #299 CI completed 05:01:20 UTC, independent status arrived 05:04:41 UTC, merge 05:08:50 UTC on Dec 8. Repeated manual status requests occurred; verifier did pass. | Improve completion visibility via existing event-driven infrastructure, only if justified; no bypass, duplicate verifier or extra polling. |
| D09 | Medium | Historical records are extensive and can be mistaken for current requirements. August 2 violation report already identified repeated instructions, stale records and unverified assumptions; current controls are stronger. Security closeout still labels automatic push-build acceptance open although later protected merges produced successful builds. | Provide a concise authoritative entry point and reconcile actual acceptance evidence; preserve historical evidence and distinguish unverified claims. |
| D10 | High | Engineering Signature requires reuse before rebuilding. Stage 1 active-route record evaluated PCL, but latest release procedure was reconstructed incorrectly. | Apply reuse to application code, operational procedures and verification methods. Use existing FRN/PCL owners; no parallel enforcement service. |
| D11 | Medium | Seven open drafts at audit baseline: #284, #273, #133, #125, #114, #112, #110. #284 contains inactive active-route storage/reservation work; its base has moved. | Reconcile and classify drafts as active, superseded, reference-only or abandoned. Do not merge/delete automatically. |
| D12 | Medium | Locked application dependencies are a strength; cloudbuild.yaml still selects node:22, pack builder image and gcr.io/buildpacks/builder:latest, which can change with time. | Evaluate controlled tooling pinning and security updates; continue deploying previously verified immutable digests. No confirmed causal link to latest failure. |

### Evidence index

- [Engineering and development guardrails](../AGENTS.md), [Change control](../CHANGE_CONTROL_CONTRACT.md), [Testing contract](../TESTING_CONTRACT.md), [PR template](../.github/pull_request_template.md).
- [Historical violation report](2026-08-02_CHANGE_CONTROL_VIOLATION_REPORT.md), [Product audit](2026-09-02_ROUTE_PLANNER_PRODUCT_AUDIT.md), [Roadmap](FIELD_WORK_EXPANSION_PLAN.md).
- [Cloud build configuration](../cloudbuild.yaml), [CI workflow](../.github/workflows/verify.yml), [Build configuration tests](../tests/cloudbuild-deployment.test.js), [Historical build prerequisite correction](2026-11-30_CLOUDBUILD_LOCKED_DEPENDENCIES.md), [Verifier storage isolation closeout](2026-12-07_VERIFIER_STORAGE_ISOLATION_CLOSEOUT.md).
- [App UI owner](../app.js), [Google browser adapter](../google-route-browser.js), [Route history](../route-history.js), [Public assets](../fmr-public-assets.js), [Offline worker](../fmr-offline-worker.js), [Runtime exceptions](../RUNTIME_EXCEPTIONS.json).
- [PR #298 first-head failure](https://github.com/timbone72-CC/free-map-router/actions/runs/47984996943/job/147203173236), [PR #299](https://github.com/timbone72-CC/free-map-router/pull/299), [PR #299 CI](https://github.com/timbone72-CC/free-map-router/actions/runs/47990911673/job/147222660614), [PR #299 automatic build](https://console.cloud.google.com/cloud-build/builds/6cd6eedc-75ee-49b3-8dee-8cd58b6578a6?project=170117881136).
- [Insertion UI relocation](2026-12-07_PHASE_2K_VISIBLE_MANUAL_INSERTION.md), [Guided new address](2026-12-07_PHASE_2K_GUIDED_NEW_ADDRESS.md), [Feedback correction](2026-12-07_PHASE_2K_INSERTION_HOME_FEEDBACK.md), [Avoid Tolls restoration](2026-12-05_RESTORE_AVOID_TOLLS.md).
- [Single-owner contract](../SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md), [Rate isolation](2026-12-02_WORKSPACE_RATE_ISOLATION.md), [Scoped restore](2026-12-04_INDEPENDENT_REVIEWED_ROUTE_RESTORE.md), [Restore lineage repair](2026-12-05_CROSS_DEVICE_ROUTE_RESTORE_REPAIR.md), [Whole-plan clear repair](2026-12-06_CLEAR_PLAN_SYNC_REPAIR.md), [Workbook reception](2026-12-06_PHASE_2K_WORKBOOK_RECEPTION.md), [Active-route foundation/PCL assessment](2026-12-05_ACTIVE_ROUTE_SYNC_STAGE1.md), [Open Stage 2A draft](https://github.com/timbone72-CC/free-map-router/pull/284).

## Required stops versus preventable rework

Missing mandatory verification, functional test failures, unexpected security
configuration, invalid/stale identities and unsafe releases are necessary
stops. Incorrect deployment commands, missed version references and hidden
feedback are preventable. Reconstructing a proven procedure is redundant.
Repeated status checking is inefficient. Conflicting control ownership and
unreconciled data-authority assumptions are structural risks.

Retain protected main, exact-head CI and independent preservation, controlled
build/release separation, immutable image deployment, rollback, locked
dependencies, existing identity and ownership contracts, and digest-verified
offline assets.

## Cleanup sequence (recommendations, not implementation authorization)

| Batch | Findings | Acceptance evidence needed before closure |
| --- | --- | --- |
| 1. Standardize operations | D01, D10, D12 | Retrieve the last verified procedure; version-control and test a narrow reusable release/rollback utility with exact commit/build/image identity, candidate configuration, no production traffic change, no latestReady assumption, verified health and safe rollback. Existing merge/build/preservation safeguards retained. Review tooling reproducibility separately without creating new infrastructure. |
| 2. Development continuity | D06, D09, D11, D10 | Single concise entry point to current contracts, verified utilities, current acceptance state and relevant unresolved work; reconcile draft #284 and other drafts without merging/deleting them; record reuse decisions and remaining limitations. |
| 3. Dependency and ownership map | D02, D03, D05 | Identify protected features, owning modules, actual writer boundaries, dependent controls, existing tests/probes, known overlaps and sync contract conflicts; scope any necessary corrections separately; no speculative redesign. |
| 4. Verification efficiency and usability | D04, D07, D08 | Prove an operator-flow test covers visible success/failure/cancel where relevant; reconcile asset-version checks without weakening integrity; evaluate event-driven status visibility and preserve mandatory independent checks. |
| 5. Closure decision | D01–D12 | Review evidence against every finding; record each as verified resolved or explicitly owner-accepted residual risk/deferment with rationale and next owner/action. Preserve field usability and normal production access; confirm no safeguard was weakened. |

As originally adopted, the active hold remains until the owner explicitly accepts the cleanup
closeout and authorizes resuming ordinary FRN development. Passing tests,
completing a single batch, merging this record, emergency repair, time elapsed,
and prior roadmap approval do not lift it. The roadmap remains unchanged
in substance; resume the last approved scope only after release of the hold.

## Change record for adopting this audit and hold

Level 1 documentation-only; owner requested documenting findings and blocking
ordinary FRN work with an emergency exception. Owner-authorized split: PR #300
contains this audit, docs/FIELD_WORK_EXPANSION_PLAN.md, and
.github/pull_request_template.md. After its protected merge, the exact original
AGENTS.md revision from b00d3f3405ca49abfa4e2970bcba552e84ecded1
will be reviewed in a separate single-file PR with fresh exact-target protected
document approval. The verifier requires that isolation; its rules are unchanged.
No runtime, test, build, deployment, permissions, data, branch-protection or
verification workflow changes. No workbook/router integration impact.
Verify the three-file and separate single-file diffs, binding hold and
exceptions, roadmap precedence, and unchanged existing safeguards; normal
protected PR checks apply to each exact head. Baseline rollback: `e8103e0afdc6ef2251b32eda190d2e86697e4b6f`. Do not revert or lift the hold
without owner direction. No live deployment is required for documentation.
