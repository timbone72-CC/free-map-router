# FRN verifier storage isolation — security closeout

**Date:** 2026-12-07

**Disposition:** Accepted controlled IAM replacement; automatic GitHub push-trigger acceptance remains open.

## Level 1 documentation change record

Record the separately authorized cloud security correction and its observed acceptance results. This PR changes only this document. It changes no runtime code, permissions, protection, workflows, deployment configuration, data, or integrations. No workbook/router integration impact. Review the exact documentation diff and required existing PR checks. Baseline main: `eec4c75545be946a8af355f275e7719dfbbee41d`. Revert this documentation-only commit if the record is inaccurate; such a revert does not change cloud IAM.

## Accepted correction

The application build-source bucket is US multi-region. The verifier ledger and verifier image repository are in us-central1. Correcting the bucket lookup resolved the location error, but deny-policy creation was unavailable to both existing project owners. The deny-policy attempt was rolled back. No organization restructuring or additional owner grant was authorized.

The approved alternative replaced only the legacy Cloud Build service account's project-level `roles/cloudbuild.builds.builder` membership with `projects/free-map-router/roles/frnLegacyBuildInitiator`, containing exactly `cloudbuild.builds.create`. The old role had 78 permissions at review time; the replacement has one. This preserves the documented build-initiation dependency without the old role's direct verifier-storage authority.

The first cutover was rolled back after verification exceeded the Policy Troubleshooter quota. The corrected procedure limits request starts to 10 per minute, retains successful results, backs off on rate limits, retries only unresolved checks and retains the original rollback requirement.

The authorized second cutover completed successfully:

- Exact simulated replacement overlay and unchanged unrelated project bindings verified.
- 26/26 selected effective-permission checks passed: legacy build initiation retained, selected legacy verifier repository and ledger permissions denied, and selected application builder positive/negative permissions preserved.
- Earlier project-scoped policy analysis identified no service-account impersonation or protected job/secret control grants for the legacy principal within the analyzed scope. This is not proof of isolation across every possible external resource or indirect workflow.
- Existing build trigger manually invoked against the approved source with an isolated test-image tag. Build ID `109bf3c1-c9a4-48fe-a60d-567cf6ae82ad`, SUCCESS, application verification and build steps passed.
- Test image digest `sha256:660c7b96dc54562905d311b1cacc905da9e86fdcd67af2161c80d7b2217c184e`.
- Before/after snapshots confirmed unchanged protected resource configuration, original commit image digest, Cloud Run release/traffic, existing trigger and GitHub protection (including independent App 6059437 preservation status requirement). No production deployment, repository deletion or rollback on the accepted attempt.

Evidence: owner's private recovery bundle `frn-governance-recovery/20261207T223128Z/`, including `legacy-cutover-rate-limited.SEcECP/`, with authorization record, original/applied/final IAM, per-check results, build record and resource snapshots. Do not publish private snapshots or credentials. This document records previously observed acceptance; it is not a new live cloud audit.

## Open acceptance and housekeeping

A real automatic GitHub push-trigger run after the replacement has not yet been observed. Verify the next legitimate protected merge's exact commit, automatic trigger provenance, approved execution identity, successful build and preservation gate. Manual invocation alone does not close this gate. No artificial runtime change or additional trigger is needed. The existing verifier runtime was not separately exercised by this cutover; unchanged configuration and earlier access analysis are not substitutes for actual future independent verification.

Retain the custom role, Cloud Resource Manager API and private recovery records. Policy Simulator API remains enabled; review necessity separately. The simulator reported no detected historical changes but 105 unsupported permissions, so it was not sufficient acceptance evidence. The isolated test image is eligible for separately authorized cleanup; do not delete a repository. Failed deny-policy approach is superseded.

If a subsequent verified regression is attributable to the replacement, stop dependent release work and seek owner-authorized recovery using the saved exact original membership. Restoring the broad role reopens the security exposure; do not restore unrelated policy bindings or discard recovery evidence. No new IAM change is authorized by this documentation.

## Roadmap handoff

The single planning source remains [FIELD_WORK_EXPANSION_PLAN.md](FIELD_WORK_EXPANSION_PLAN.md). Main includes merged PR #294 (workbook reception/generation reconciliation); prior controlled acceptance records identify candidate `fmr-route-optimizer-pr294-eec4c75`. Its documented producer/receiver and real-device acceptance requirements must be reconciled with actual owner evidence before claiming Batch 2 complete. Preserve exact Order IDs, current-inbox freshness checks, explicit Start New Route confirmation, and independent rolling backup. Do not invent missing jobs or deploy a companion workbook change merely to finish paperwork.

After the preceding affected boundary is accepted, the next roadmap implementation slice is Batch 3, active-plan and gig sync. Existing draft PR #284 contains the inactive Stage 2A storage/reservation foundation. Reconcile it with current main, single-owner multi-device contract and any already completed later work before authorizing Stage 2B; do not rebuild or activate a competing plan owner. Phases 3–5 remain preparation-only. No roadmap runtime implementation, production cutover, new cloud build or permission change is authorized by this record.
