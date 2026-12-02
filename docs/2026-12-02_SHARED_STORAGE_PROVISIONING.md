# Private shared storage provisioning — candidate batch

Level 3; baseline f371cbb5e20ddf628e6cbd6e06e64aae3864e13c. The existing
workspace provisioning job supports initial workspace creation only.
The approved batch needs a seventh private Drive record and atomic
workspace/claim registration without touching the existing six records.

Scope: private one-shot operator command fmr-shared-provision.js, candidate
workspace-store preflight, focused tests and this record. No browser route,
automatic creation, new OAuth scope, permission grant, production update,
existing-file write, secret replacement or workbook/router integration impact.

Use the approved runtime identity, exact image digest, restricted Cloud Run
job, one task, parallelism one, no retries and no concurrent execution.
Use a private read-only mounted seed at /mnt/fnr-migration/shared-record.json;
verify the seed SHA-256 and the exact currently reviewed governed library
SHA-256. Never put private record contents in GitHub, image layers, job
environment variables, or logs. Staging storage permissions and cleanup
must be separately verified before transfer. Limit seed and provider
responses to the existing 10 MiB record limit and v1 schema bounds.
No raw device recovery file is uploaded. The command requires candidate
account-only operator mode, existing approved owner grant, active
permanentSync entitlement, owner-only active membership, exact existing
folder/six resource pins, and explicit approval/isolation/quiescence
attestations. Verify the actual legacy/candidate writer isolation and
quiescence before execution; flags do not prove it. The operator must
prevent concurrent provisioning jobs or external Drive writers.

Command: node fmr-shared-provision.js provision
Configuration: FMR_AUTH_MODE=candidate, FMR_WORKSPACE_AUTH_MODE=candidate,
FMR_WORKSPACE_ADMIN_JOB=confirmed, FMR_WORKSPACE_BUSINESS_MODE=disabled,
FMR_WORKSPACE_ROUTING_UI=disabled, FMR_WORKSPACE_SHARED_SYNC_MODE=disabled,
FMR_WORKSPACE_PROVISION_APPROVED=confirmed,
FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED=confirmed,
FMR_ADMIN_QUIESCENT=confirmed, FMR_WORKSPACE_ID, FMR_ALLOWED_EMAIL,
existing FMR_AUTH_CLIENT_SECRET_VERSION, FMR_SHARED_PROVISIONING JSON
(workspaceId, ownerSubject, folderId, fileIds, seedDigest, libraryDigest).
No actual configuration values belong in the repo.

Preflight checks private owner-only metadata for the folder and six files,
library digest, grant binding, empty reservations and no existing exact-name
shared file. Recheck workspace version, grant and library before creation
and registration. Create only the new JSON with a provider-generated ID,
read it through the existing pinned transport and verify checksum and
privacy; register via the existing create-only claim plus conditional
workspace commit. Report aggregate count and digest only. No retry,
adoption, overwrite, or delete following an uncertain creation or commit;
inspect actual folder, file identity/hash and Firestore claim privately.
If an orphan exists, stop for reviewed recovery, not a second file.

Focused fixtures cover config/seed denial, private metadata, owner binding,
stale library and workspace, pending reservations, collision, failed
readback, uncertain registration and repeat invocation. Exact-head full
CI and syntax required; explicit Level 3 pre-merge approval pending.
Before execution recheck current device changes and source digests.
After execution independently verify registered pin, claim, file bytes,
owner permissions and unchanged six records. Shared sync remains disabled
until the separate governed library migration and compatible server config
are ready. Then verify three-device join, local route/gig protection and
real isolated workbook exchange. No cloud execution or data write in this PR.
Rollback before execution: revert PR. After creation/registration keep
the file, claims and originals; no deletion or rollback to a binary that
rejects the new workspace field. Resolve ambiguous outcomes before
activation. Preserve known-good production revision.
