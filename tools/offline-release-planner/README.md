# FRN candidate release utility — Batch 1

**Status (2026-12-08):** normal release entry point and in-transaction rollback integrated and offline-tested on the dedicated cleanup branch. Not merged, not accepted for live execution. Development hold remains active; ordinary development is not authorized. No workbook/router integration impact. Historical planner-only records remain evidence, not current execution instructions.

## Current entry point and boundaries

Use Python 3 standard library on the designated Linux laptop, with existing authenticated `gh` and `gcloud`. The owner supplies the designated release account and exact scope; no credentials in the repository. All copies under that OS account share the same private advisory lock. The utility does not select or enforce a persistent designated account across computers. No new IAM, alerting, monitoring, or Cloud infrastructure.

`python3 -m unittest -v` from this directory is the offline regression command. `python3 release_cli.py --help` describes the entry point.

For a **future separately authorized new candidate release**, the arguments are `--pr`, `--build-id`, `--production`, `--previous` (current tagged candidate), and `--account`. The candidate revision and immutable image are derived from authenticated evidence. Without `--execute`, the command performs read-only preflight and prints the plan; it cannot create a revision or change routing. The optional `--execute` path requires interactive confirmation of the exact displayed scope, not a JSON approval flag. Do not use that option during this hold unless the governing urgent repair exception or later explicit release authorization applies and all required acceptance gates are met.

The entry point reuses the existing identity adapter, approved configuration fingerprint, collector, planner, transaction coordinator, transport and lock. It checks current main protection, exact-head CI and independent preservation publisher, merge ancestry, matching Cloud Build and registry digest. It stages a named revision without production traffic, verifies configuration and readiness, moves the zero-percent candidate tag only, and checks exact-revision health against correlated request logs. If a known candidate health failure occurs and the previous revision's prior exact health and protected state are established, the transaction restores the old tag and checks restored health. Unknown operation outcomes or drift stop without blind retries. A rolled-back release exits nonzero. No production promotion.

The supported topology is one named 100% production revision and one distinct zero-traffic auth-candidate tag. A new release requires the current template to correspond to the previous candidate and the proposed revision not to exist; a previously staged or rolled-back template requires separate review. The CLI does not implement standalone historical rollback or resume after uncertain outcomes. For a separately authorized standalone recovery, reuse the proven traffic-only rollback procedure and its live evidence; do not treat this CLI as supporting it. Historical rollback execution through the coordinator has no authenticated historical-receipt provider in the CLI. Do not create new infrastructure to fill this gap.

## Evidence and test status

Exact tested code commit: `e58285ee325464f80d2b4018c7d729054c6a1119`. In the isolated runner, all 20 Python files and the approved configuration JSON were reconstructed with matching Git blob fingerprints. The full `python3 -m unittest -q` suite ran **55 tests, zero failures/errors**, including the original 23 tests, lock 6, coordinator 8, transport 6, backend 5, CLI 7. CLI --help and syntax compilation also succeeded. No authenticated network operations or Cloud writes were performed by these tests. Cloud/GitHub external responses in the integration tests are simulated; the actual owner's CLI, current API response shapes, log arrival and live combined transaction have not been accepted.

- [Live rollback evidence](2026-12-08_LIVE_ROLLBACK_EVIDENCE.md): actual PR299 → PR298 → PR299 exact revision HTTP 200, original production routing/configuration verified, stale v2 ETag accepted. Do not repeat the successful live rollback just to close documentation.
- [Owner concurrency decision](2026-12-08_RELEASE_CONCURRENCY_DECISION.md): host-local lock plus existing checks/logs; no additional monitoring or atomic ETag gate. Lock implemented and tested; it cannot prevent bypass by the owner credentials or another host. Before/after comparisons are not atomic.
- [Configuration baseline approval](2026-12-08_CONFIGURATION_BASELINE_APPROVAL.md) and pinned approved_configuration_reference.json remain the authoritative drift reference, not security certification.
- [Historical PR299 release evidence](2026-12-08_PR299_RELEASE_EVIDENCE.md): exact commit-tag digest required; Cloud Build results.images was empty; latestReadyRevision is not proof of a named candidate's readiness.

## Remaining before Batch 1 acceptance

Review real authenticated read-only compatibility (the GitHub connector returned 403 on the branch-protection endpoint; existing owner CLI must establish the required read, without granting new permissions). Record designated account/host in the private operating procedure. Review standalone recovery disposition and tooling reproducibility (D12). The owner must separately approve any live release, Level 3 execution integration, and protected merge as applicable. Do not deploy just to obtain a test result. No ordinary development, release activation, merge, hold lift, or new permissions authorized by this README.

The branch contains no application runtime changes. No DC calls, live Cloud writes, or permission changes in this CLI integration step.
