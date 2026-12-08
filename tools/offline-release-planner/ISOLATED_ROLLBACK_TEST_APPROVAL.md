# Isolated rollback test — target and execution requirements

Status: requirements defined; no target selected, no execution approval or resource creation. Development hold remains active.

## Reuse findings

- Main's cloudbuild.yaml explicitly builds and verifies only; Cloud Run release is separate. The GitHub verify workflow is also not a Cloud executor. Do not convert either into a deployment pipeline to satisfy this trial.
- The December 7 verifier isolation closeout records an isolated test image, not an isolated running Cloud Run service. Do not reuse the verifier, its service accounts, storage, or FRN candidate service as the rollback trial environment.
- No suitable existing isolated service is confirmed by the reviewed GitHub records. A read-only Cloud inventory is the next action; do not assume that absence from GitHub means absence from Cloud.

## Target acceptance

Reuse an existing approved non-FRN-project Cloud Run service if one qualifies. Require two known healthy, immutable, separately identifiable and reachable test revisions plus an unchanged 100% baseline revision and a zero-percent movable test tag. Use synthetic data only; no production users, secrets, service identity, data stores, Drive/workbook, or external write access. Verify effective permissions, isolation and cost/cleanup boundaries. If no target qualifies, stop and request separate approval before creating anything. Do not use an existing unrelated application's test service without its own authorization.

## Execution channel

Recommended: owner-operated Google Cloud Shell with explicit project/resource selection and a verified least-privilege test-only principal. No new persistent credentials, GitHub deployment workflow, service account, IAM change, or Desktop Commander required just to inventory existing resources. A Cloud Shell session is not currently connected to this assistant. The owner must run the read-only inventory themselves or provide a separately authorized execution channel. Do not paste tokens or private configuration into chat.

The Cloud Run API requires service get/update permissions for the respective operations; additionally verify only the necessary revision/operation reads and authorized health invocation. An owner account is not intrinsically a test-scoped principal. Do not run mutation commands under a broadly privileged identity as a substitute for proving the execution boundary.

## Approval boundary

Next: read-only inventory and selection of a qualifying existing service. Once the exact project, region, service, principal, revision identities and cost/cleanup scope are known, request one explicit approval for the bounded stale-ETag test and candidate-tag rollback/restoration sequence in CONTROLLED_ROLLBACK_EXECUTION.md. No deployment, IAM mutation, production write, infrastructure creation or FRN hold release is authorized here.

References: https://docs.cloud.google.com/shell/docs/auth ; https://docs.cloud.google.com/run/docs/reference/iam/permissions .
