# Release concurrency decision — 2026-12-08

Status: owner-approved residual-risk disposition and implementation scope; local execution lock not yet implemented. Batch 1 and development hold remain open.

## Decision and rationale

The owner agreed to the proportionate approach of a standardized reusable release/rollback utility, one designated release account, a local execution lock, before/after configuration checks, existing Google Cloud audit logs, and existing independent GitHub preservation checks. The owner expressly stated that application customers would not be given Cloud administrative permissions and that additional protection can be reconsidered if an actual incident warrants it.

Do not create alerting, extra monitoring, a parallel release service, new infrastructure, IAM changes, or additional live rollback/concurrency trials solely to address this finding. Do not switch to the broader v1 service-replacement operation to obtain resourceVersion protection. Do not claim that a fresh v2 ETag enforces an atomic precondition: the observed stale-ETag test failed.

## Evidence

- [Live rollback evidence](2026-12-08_LIVE_ROLLBACK_EVIDENCE.md): exact revision HTTP 200 before rollback, on previous candidate, and after restoration; production traffic and protected configuration verified at sampled checkpoints. Stale ETag was accepted.
- Owner-provided authenticated IAM Policy Analyzer output: project free-map-router, exact service //run.googleapis.com/projects/free-map-router/locations/us-central1/services/fmr-route-optimizer, permission run.services.update, expandGroups=true; fullyExplored=true in the returned analysis. Only the two existing project-owner user identities were returned, with roles/owner. No automated service account appeared. This describes the analyzed IAM allow bindings, not proof against credential compromise, delegated credentials, or subsequent permission changes.
- Main cloudbuild.yaml explicitly separates build/verification from Cloud Run release. Existing protected merge and independent verifier remain mandatory.

## Required implementation boundary

Reuse the existing release-planner branch and its identity, configuration and planning checks. The current release_procedure.py is offline only; it cannot perform a live release or rollback. Put the execution lock around the future actual mutation procedure, not merely around offline plan generation. Use a nonblocking OS advisory lock held for the full release/rollback transaction, including preflight, health checks, verification and any authorized recovery. Use one stable, owner-private lock location shared by all copies on the designated laptop; never unlink a lock file while another process may hold it. Document the designated account and execution host without embedding credentials. Stop if lock acquisition, identity or preflight checks fail. Test overlapping invocations and lock release after completion/failure offline, without Cloud writes. Preserve exact commit/build/digest binding, existing independent preservation, traffic/configuration checks and stop-on-uncertainty behavior.

Retain existing Admin Activity audit logs for investigation if needed. No new alert or continuous audit-log reconciliation requirement. An unexplained change discovered during routine verification is a stop requiring review. Reassess stronger protection if there is evidence of overlapping/bypassed release activity, additional administrative writers, or a change in operating arrangements.

## Explicit residual risk

A local advisory lock serializes cooperating utility invocations on the designated host only. It does not prevent a Cloud Console/API change, a different computer, or an agent using owner credentials outside the utility. Before/after comparisons are not atomic and cannot guarantee detection of every intervening change. The owner accepts this residual risk for the current operating model. Ordinary application users have no Cloud administrative permissions by design; this decision does not authorize granting any.

This owner decision supersedes the earlier requirement for a successful atomic stale-ETag rejection trial in the proposed rollback method, not the observed failure itself. Historical records remain intact. Read the earlier gate documents together with this disposition. Actual live rollback/restoration does not need repeating solely to establish already demonstrated behavior. Implementation and offline testing of the agreed local guard, reusable execution readiness, tooling reproducibility review and overall Batch 1 acceptance remain outstanding. No live release, merge, ordinary development resumption, or hold lift is authorized by this record.
