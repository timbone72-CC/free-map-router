# Cloud Build locked dependency installation — Level 3

Date: 2026-11-30. Baseline and rollback: 1638526b0669ba9fd2fb0fc72ad56f943b704eca.

Evidence: operator supplied Cloud Build 3cdef19a-5bd4-4249-a2f1-7a671bec7242
logs, step verify-contract-and-app, 846/857 pass and 11 failures, all
MODULE_NOT_FOUND for @simplewebauthn/server. GitHub CI installs locked
dependencies before testing; Cloud Build omitted that operation. This
establishes the cause of this build's failures, not all earlier builds.

Scope: insert the same npm ci --ignore-scripts --engine-strict command
used by GitHub CI into cloudbuild.yaml before npm test, within existing
fail-fast verification step. Extend existing configuration regression to
assert exact installation and test ordering. Existing lockfile unchanged.
Build reads locked package metadata and writes dependency installation in
the isolated build workspace. No application behavior, storage, credentials,
IAM, deployment or traffic changes. Existing exact-commit image publication
continues only after verification; no automatic Cloud Run deployment.
No workbook/router integration impact.

Risks: registry unavailability, install errors or unsupported engine stop
build before image publication. No fallback, dependency updates or script
execution. Expected full suite remains 973. Final exact-head GitHub CI,
then authorized merge and successful corresponding Cloud Build image
publication required. No local or cloud run independently executed.
Rollback: revert this PR if build repair fails; production revision
00098-ln5 and candidate tag 00106-mif remain unchanged. Do not deploy
until exact image digest is confirmed. Explicit Level 3 pre-merge
approval pending.
