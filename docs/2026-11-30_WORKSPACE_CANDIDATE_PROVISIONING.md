# Stage 2G-Y — private candidate provisioning

Date: 2026-11-30. Level 3. Baseline fb14b6ae4ed43caf92083ba5e801b068b7b30c04.

Private one-shot candidate account-only command:
`node fmr-workspace-provision.js inspect` (read-only) or
`node fmr-workspace-provision.js provision` (explicit approved create).
Use an authorized private Cloud Run Job with pinned approved image,
runtime identity, restricted execution, no task retry, one task and
parallelism one. Do not expose command as HTTP or accept browser input.
No IAM grants or job created by this change.

Trusted private environment: FMR_AUTH_MODE=candidate,
FMR_WORKSPACE_AUTH_MODE=candidate, FMR_WORKSPACE_ADMIN_JOB=confirmed,
FMR_WORKSPACE_ID and FMR_WORKSPACE_PROVISIONING JSON (workspaceId,
ownerSubject verified independently, isolated folderId, six distinct
fileIds, explicit valid active entitlements, explicit ownerGrants from
role policy, operatorId). Business and routing modes disabled.
Mutating command additionally requires FMR_WORKSPACE_PROVISION_APPROVED,
FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED and FMR_ADMIN_QUIESCENT all
confirmed. Verify actual exclusive resources and operator authorization;
attestations are not an access fence. Do not use existing live workbook
folder, copy live customer records, invent Google subjects or provision
from an unverified email. Keep configuration private. No credential,
file contents, recovery code or raw owner subject printed.

Provision creates initial workspace, six file claims and folder claim,
explicit owner grants, active license and license audit in one atomic
create-only Firestore transaction. No overwrite, delete or adoption; on
collision or uncertain commit inspect, never retry blindly. Existing
unlicensed provisioning remains unchanged. Inspect validates configured
owner/resource pins, reports version, license validity and approved/pending
counts; only when exactly one eligible pending owner installation and no
prior approved/revoked history exist does it return the pending device ID
for the separate private bootstrap approval. Never generates or displays
approval secret. User verifies first-device enrollment in browser.

Known release blocker: current legacy business provider is pinned to the
live workbook folder. Isolated candidate files cannot be used through
that provider as-is. Do not enable candidate file operations or claim
the live folder. Account-only acceptance remains possible; separate
explicit provider pin/isolation correction is needed before workbook or
Drive acceptance. No automatic production promotion.

Four focused tests: atomic store creation, private config denial,
read-only receipt/collision and sanitized failure. Prior 966/966 expected
970. No independent local test; exact-head CI pending. No live Cloud Run
or Firestore access via this connector, provisioning not performed,
no secrets retrieved or configuration changed. Rollback before execution:
revert PR. After uncertain or successful creation, inspect claims and
workspace; do not delete or reuse claims automatically. Explicit Level 3
pre-merge approval and actual private operator authorization required.
