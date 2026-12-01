# Stage 2G-Z — isolated candidate Drive providers

Date: 2026-11-30. Level 3. Baseline 825a0ce0d2994ec2738e8409a8483ee71c9cf0fc.

Workspace-only provider composition requires FMR_WORKSPACE_DRIVE_FOLDER_ID
(not live folder), six distinct exact file pins, isolation attestation and
existing feature/write flags. Each operation checks current workspace folder,
file pins, device, category policy, entitlement, and verified owner grant.
Use existing governed Drive transport with exact candidate parent and
existing file names, JSON parsers, unique search, size and post-read metadata
verification. Candidate inbox uses owner token rather than ambient service
account. No browser-selected resource. Legacy provider defaults and
production paths unchanged. Candidate permanent and rolling backup
reservation documents separately scoped by hash of workspace identity.
Existing candidate grant remains single-owner and shared with legacy
candidate grant coordination; do not enable legacy candidate simultaneously.
No automatic grant adoption, backup initialization or recovery; private
operator must initialize/reconcile exact isolated backup/reservation scope
before writes are enabled. Existing write quiescence remains necessary.
Folder must have existing expected name Free Map Router; only exact IDs
distinguish it. Actual candidate resource membership, owner grant access
and producer/consumer acceptance remain unverified.

Integration: inspected named upstream repository main bf05a40b (available
source lacks current FMR handoff implementation). No changes to live
workbook destination or payloads; no companion live workbook change
proposed. Isolated workbook copy must explicitly target candidate folder
before real cross-system acceptance. Do not connect production workbook
to candidate. Operator sequence: isolated workbook sends jobs to its
candidate inbox; owner receives, plans, sends route order/gig handoff
back to isolated files; isolated workbook imports, verifies Order/Gig IDs.
No live artifact inspected or mutated. Cross-system reality gate remains
pending; source changes remain disabled by default.

Initial CI run 46564316952: 971/973 passed. Both new inbox fixtures used an
invalid source marker; the existing inbox parser correctly rejected them.
Correct fixtures to the established workbook source marker; no runtime
parser or provider changes.

Three focused new tests plus existing fixture for wrong folder, expected
973 tests (prior 970). Exact-head CI pending; no independent local run.
No cloud deployment, credentials, file creation or live configuration.
Rollback before activation: revert. After activation freeze isolated
writers and inspect exact reservation scope before reconciling; never
replay uncertain writes. Explicit Level 3 pre-merge approval required.
