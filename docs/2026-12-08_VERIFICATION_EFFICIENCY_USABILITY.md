# FRN verification efficiency and operator usability — Batch 4

**Date:** 2026-12-08 Central. **Findings:** D04, D07, D08. **Inspected main:** `20f0a62215aae7121e7b45e6fe7ab7b1d9f52a60` (merged PR #304). **Authority:** owner requested one consolidated Batch 4 documentation PR. Development hold remains ACTIVE. This evidence record supplements existing contracts; it does not introduce new verification authority, authorize runtime changes, or lift the hold.

## D04 — Existing operator-flow coverage

The [original insertion feedback record](2026-12-07_PHASE_2K_INSERTION_HOME_FEEDBACK.md) describes the actual operator's missing-Home blocker, successful placement preview and insertion (21 to 22 stops), and stale saved-Home message. PR #299 addressed feedback location and saved-coordinate presentation. The [original consistency audit](2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md) and [current roadmap](FIELD_WORK_EXPANSION_PLAN.md) retain the subsequent owner-reported feedback and preview acceptance; they do not establish all device scenarios.

Reviewed existing tests on the inspected main:

| Existing evidence | What is actually asserted |
| --- | --- |
| [google-route-insertion-ui.test.js L822–844](../tests/google-route-insertion-ui.test.js#L822-L844) | Authenticated insertion fixture checks local preparing, Google calculation and proposed-map review messages; successful final local status; Cancel, stale calculation and stale preview return no applied result with local cancellation/rejection feedback. Missing Home and signed-out paths make no request and apply nothing, with the expected local messages. |
| [Same file L431–463](../tests/google-route-insertion-ui.test.js#L431-L463) | Success preview/address/order/map, cancellation without write, stale calculation and stale Continue rejection. |
| [Same file L73–138](../tests/google-route-insertion-ui.test.js#L73-L138) | Existing route order, exact work IDs, Basic route and route return preserved; one write for valid insertion; invalid/reordered results and stale changes refused. |
| [guided-route-new-address.test.js L111–175](../tests/guided-route-new-address.test.js#L111-L175) | Existing editor reused, Cancel without save/plan changes, exact eligible-address selection without insertion, duplicate/alias and failed shared-save handling; explicit re-add/eligibility guards remain. |

The existing fixture meets the audit's operator-flow test requirement for insertion success, failure and cancellation. This is source review and reuse of successful existing CI, not a fresh test execution, a physical-phone browser run, or proof of every interaction. PR #299's documented 1287/1287 result and the later successful exact-head CI runs are retained; no new test count is asserted.

For an authorized future operator-facing change, reuse the relevant test(s) in the [Batch 3 feature map](2026-12-08_FEATURE_DEPENDENCY_OWNERSHIP_MAP.md), exercising the real handler/owner and its state transitions instead of only an isolated helper. Check the message beside the triggering control, pending/busy behavior, visible success or rejection, cancellation where offered, exact writes or no writes, and unaffected selections/work. Apply only the relevant [regression checklist](../REGRESSION_CHECKLIST.md) live checks for the risk class. Do not require a new dialog, test framework, screenshot suite, or blanket live retest.

Residual: actual direct-new-address phone acceptance, remaining preview/Cancel, Apply, navigation, completion/reopen, recovery and real-work soak evidence must be reconciled at their affected authorized runtime boundary. The Batch 3 competing insertion-state writers remain a separately scoped finding. Do not infer current live acceptance or repair either here.

## D07 — Cache-version preflight and existing integrity owner

The audit records PR #298's first-head 1276/1285 result: nine stale literal cache-pin assertions, subsequently corrected. PR #299's aligned references passed. The current [route-order-ui cache-pin test](../tests/route-order-ui-cache-pin.test.js) illustrates the duplication: it asserts exact `route-order-ui.js?v=1.2.2` and `app.js?v=3.36.29` strings in index.html. These are inspected values, not evergreen release constants.

The existing [public asset owner](../fmr-public-assets.js#L53-L72) derives shell manifest entries from the rendered HTML and actual file bytes, and computes the manifest version from entries, policy and worker source. The [workspace path](../fmr-public-assets.js#L165-L180) independently derives its rendered shell and exact asset digests. [Public asset tests](../tests/fmr-public-assets.test.js#L141-L168) compare the served asset SHA-256 digests with the generated manifest; [offline worker tests](../tests/fmr-offline-worker.test.js#L37-L92) verify exact-version offline reuse, failed install preserving the previous release, and no mixed-version recovery. Preserve legacy/static references, script order and exceptions as well as unified/workspace asset integrity.

Use the existing source and focused tests as a preflight, not a second asset system:

1. For an authorized change affecting loaded scripts/styles or their references, inspect the changed paths and current index.html references. Locate every assertion and actual consumer of each affected prior pin (e.g. `git grep -n -F 'app.js?v=3.36.29'` and `git grep -n -F 'app\\.js\\?v=3\\.36\\.29'` for the inspected example; substitute the actual old pin). Inspect other pin spellings, generated shell variants and relevant cache tests. Do not blindly replace text or change an unrelated asset version.
2. Update only the owning asset references and affected assertions as required by the approved change. Preserve cache invalidation, digest verification, allowed asset paths, loading order, exact script queries and offline recovery behavior.
3. Use existing focused coverage when the asset boundary changes, e.g. `node --test tests/route-order-ui-cache-pin.test.js tests/fmr-public-assets.test.js tests/fmr-offline-worker.test.js` plus any actual affected cache-pin tests discovered. This example assumes the existing locked dependencies are available; it is not an instruction to run these for documentation or unrelated changes. Review the diff, then reuse the exact-final-head required CI rather than rerunning the full suite locally without cause.

Disposition: retain current digest-derived manifest as the existing single content-integrity authority. Literal cache pins and duplicated test expectations still exist; they are not made single-source by this review. A source-generation or test redesign would change verification/runtime ownership and must be separately scoped, preserve all current guarantees, and be authorized. No such change in this batch. The documented preflight reduces preventable version mismatch without weakening an assertion. Actual future preflight effectiveness has not yet been measured.

## D08 — Required verification and status visibility

Existing audit: PR #299 CI completed at 05:01:20 UTC, preservation at 05:04:41 UTC (3m 21s later), and merge at 05:08:50 UTC. The audit reported repeated manual status requests, not verifier failure. Subsequent GitHub reads during this batch returned the following exact-head successful CI runs, successful `frn/feature-preservation` combined statuses and confirmed merges:

| PR | Tested head | CI run | Opened → merged (UTC, Dec 8) |
| --- | --- | --- | --- |
| [#302](https://github.com/timbone72-CC/free-map-router/pull/302) | `14e164bffa54c4289c02ef832a3f04c3660ac3c8` | [48183877243](https://github.com/timbone72-CC/free-map-router/actions/runs/48183877243) | 23:09:32 → 23:16:28 (6m 56s) |
| [#303](https://github.com/timbone72-CC/free-map-router/pull/303) | `a7272ca3c630ed8eed49dc32d49e146ce23f4792` | [48186070962](https://github.com/timbone72-CC/free-map-router/actions/runs/48186070962) | 23:22:32 → 23:27:34 (5m 02s) |
| [#304](https://github.com/timbone72-CC/free-map-router/pull/304) | `958031c6e5e6e64e44cc2a92a979133946a7bfbe` | [48187518901](https://github.com/timbone72-CC/free-map-router/actions/runs/48187518901) | 23:31:33 → 23:36:21 (4m 48s) |

These durations include normal review/merge time; they are not verifier execution times. The connector combined response did not expose individual status publication timestamps or publisher identity. Existing trusted publisher/App 6059437 and exact-head protections are established in the Batch 1 and Batch 2 records; this review is not a new independent identity or cloud trigger audit.

Evaluate visibility through existing mechanisms first: GitHub PR checks and the existing event-driven independent verifier already expose the required completion state without any new worker or scheduler. The owner explicitly declined a follow-up checker during Batch 2. Respect that decision: no added automation, polling loop, notification system, webhook, parallel verifier or manual retrigger merely to advance a pending PR. Check on request or at a substantive authorized review point. Distinguish pending from failed; when blocked, report the specific mandatory gate and do not ask the owner to repeat approval/testing. Diagnose existing logs/recovery procedure only if concrete error or evidence of a stuck run warrants it. Merge only after both required checks succeed on the actual approved head and any required approval is satisfied. Preserve strict protected main; never replace independent preservation with CI or local tests.

Residual: no new automatic notification is requested; verifier latency is not eliminated or separately benchmarked. No fresh cloud execution, trigger identity or storage-isolation certification is claimed. Further visibility changes require a separately justified owner decision.

## Risk-matched operating procedure — reuse, not a new gate

- Documentation only: verify affected documents, contracts and diff; rely on the existing mandatory protected PR checks. No extra local full suite, runtime smoke, cloud deployment or laptop exercise.
- Runtime development: follow [TESTING_CONTRACT.md](../TESTING_CONTRACT.md) for focused test selection, final exact-head CI reuse and failure stops. Keep [CHANGE_CONTROL_CONTRACT.md](../CHANGE_CONTROL_CONTRACT.md), existing independent preservation, relevant live workflow checks and Level 3 approval. For workbook changes retain the integration reality gate; do not add it when the handoff is unaffected.
- Report evidence once in the existing PR/roadmap, separate established test results, observed operator acceptance and unresolved checks. Reuse Batch 1 release procedure only when authorized. No artificial deployment merely to gather evidence. Do not confuse successful main checks with a published candidate or accepted field workflow.

## Disposition and change record

- D04: existing operator-flow fixture inspected and mapped; documented historical CI and limited live feedback evidence retained. Unobserved live acceptance remains open.
- D07: existing digest ownership and literal-pin failure/preflight reconciled; no test weakened. Full single-source literal-pin redesign remains a proposed deferment, not completed work.
- D08: existing status path evaluated with three successful protected merges; retain it and the owner's no-follow-up-checker decision. No new infrastructure or latency improvement claimed.
- Batch 5 must review these residuals and all other audit findings for explicit owner acceptance where required. Batch 4 documentation merge is not a hold lift or blanket acceptance of deferred items.

Level 1 documentation-only; owner expressly requested this consolidated package. Files: this evidence record and the current checkpoint in FIELD_WORK_EXPANSION_PLAN.md. No workbook/router integration impact. No runtime, test, workflow, dependency, data, permissions, verifier or deployment change. Rollback via normal protected revert of these documentation changes to inspected main; do not revert the hold. Verify exact documentation diff and existing mandatory GitHub CI and independent preservation checks. No additional local tests, live operation, DC, or owner approval required for this unchanged Level 1 scope.
