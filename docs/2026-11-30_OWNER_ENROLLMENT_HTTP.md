# Stage 2G-O — owner and device enrollment HTTP integration

Date: 2026-11-30. Level 3.
Baseline: 3c8a8a33e7997c8274503d713f21589d2a787598.
Previous: [Member and administrator enrollment HTTP](2026-11-30_WORKSPACE_ENROLLMENT_HTTP.md).

Add optional unmounted enrollment service to existing HTTP boundary.
POST device/register, owner/bootstrap/begin and finish, owner/recovery/begin
and finish, owner/codes/begin and finish under /workspace-auth.
Reuse pinned origin/host, exact method/path, bounded JSON, no-store,
source and verified actor rate admission. Proof cookie is the sole
identity authority. Device headers required except new pending registration.
No ordinary business session is needed or issued. Pending and restricted
owner devices remain blocked from normal access by existing store.
Private owner provisioning and pinned out-of-band bootstrap approval
remain operator-only; no public approval creation. New store context
checks actual pending owner credential and exact version before issuing
bootstrap/recovery challenges. Final owning mutations independently verify
all proofs, entitlement, workspace version and atomic commit.
Recovery code checking remains in the durable attempt reservation path.
One-time new device secret and recovery codes returned only over exact
same-origin protected no-store response; never URL, log, backup or sync.
Existing acknowledgement and restricted replacement ceremony applies.
Browser must display codes once, require saved confirmation and handle
lost receipt via restricted replacement. No automatic retry.
No live mounting or credential creation. Trusted proxy/source derivation,
browser secret storage/display, live provider configuration, verified
notification delivery and acceptance are still release gates.
Four new boundary tests; existing owner store/ceremony tests retained.
Prior 912/912, expected 916. Mocked HTTP/provider fixtures; no independent
local run or real browser/cloud verification claimed. Exact-head CI and
syntax required. No workbook/router integration impact. Revert before
activation; no live state rollback. Level 3 pre-merge approval pending.
