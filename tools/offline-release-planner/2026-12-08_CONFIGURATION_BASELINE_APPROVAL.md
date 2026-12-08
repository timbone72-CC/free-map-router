# Owner approval — candidate configuration-drift reference

Date: 2026-12-08 Central. Owner-directed Batch 1 consistency cleanup (D01/D10). No workbook/router integration impact. Development hold remains active.

## Explicit owner decision

The owner stated: **"Approve configuration baseline"** in the continued conversation after the limited scope and remaining security gaps were explained. The owner subsequently agreed to preserve the approval in GitHub and proceed with offline operational preparation.

Approved reference: the existing private December 7 recovery snapshot `frn-governance-recovery/20261207T223128Z/application-service.json` (candidate fmr-route-optimizer-pr294-eec4c75; project free-map-router, region us-central1, service fmr-route-optimizer). Approval applies only to use as a historical configuration-drift comparison reference for the existing candidate release procedure.

Supporting records on this branch:
- [Baseline comparison](2026-12-08_CONFIGURATION_BASELINE_EVIDENCE.md), Git blob ce09239c9900f93f1b0d52b180af14b7eb59102e.
- [Bounded security review](2026-12-08_CONFIGURATION_SECURITY_REVIEW.md), Git blob f2d5eeae9689856e08971d300991967ba9989643.

The earlier comparison found equality of the service spec after excluding container images, template revision name and the separately verified traffic list. Service labels matched; the operation-id annotation differed. Preserve independent exact image, named revision, traffic and applicable security checks. No private configuration values are published here.

## Boundaries and remaining stops

The owner has not authorized live deployment, rollback, traffic movement, permission changes, new infrastructure, a merge, or lifting the development hold by this decision. This approval does not certify IAM, external resource isolation, provider controls, exact authorized secret versions, or effective permissions. The private snapshot's cryptographic fingerprint and stable normalization version have not been established in this record: bind and verify the exact artifact before automated use, and stop on mismatch or missing evidence. Do not silently substitute a current snapshot for the approved historical reference.

Next consolidate the existing offline planner and evidence adapter into a bounded reusable procedure; authenticate live evidence and validate controlled execution and rollback separately before live use. Preserve existing protected-merge, CI and independent preservation requirements. Batch 1 remains open.

Documentation-only branch change. Revert this record on the branch if the decision is recorded incorrectly. No application, cloud, permission, or main-branch change.
