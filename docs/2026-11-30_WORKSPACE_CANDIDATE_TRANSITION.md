# Stage 2G-X — transition and candidate acceptance preparation

Date: 2026-11-30. Level 3. Baseline 6564a509013a283d3988a28c0ba5c8496d662e85.

Correct offline lease renewal independently of session expiry. Renew five
minutes before long lease expiry or halfway through short leases; periodic
check every 15 seconds does not dispatch network work before due; concurrent
checks coalesce. Reconnect checks current session and policy without Google
prompt. A queued offline event after reconnect rechecks instead of revoking.
No write retries, no additional UI confirmation. New offline manifest uses
/app start URL and explicit original implicit identity /; existing legacy
manifest unchanged. Actual installed browser manifest update must be verified.
Numeric existing Update App account-root query supported; arbitrary queries
denied. Old worker must be retired explicitly before new startup; no forced
worker activation or local data deletion.

## Candidate release sequence (operator approval required)

1. Pin approved merged source and corresponding successful Cloud Build image
   digest. Record production revision/traffic and candidate tag. Build only;
   do not move production traffic. Candidate initially account-only:
   FMR_AUTH_MODE=candidate, FMR_WORKSPACE_AUTH_MODE=candidate,
   FMR_WORKSPACE_AUTH_READY=confirmed, FMR_WORKSPACE_ID,
   FMR_AUTH_CLIENT_SECRET_VERSION (exact approved version),
   FMR_WORKSPACE_CANDIDATE_SOURCE_BUCKET (64-hex private configuration).
   If version 1 retained, existing explicit accepted-risk gate applies.
   Verify dedicated Firestore workspace namespace, OAuth exact candidate
   /workspace-auth/callback URI, verified owner Google subject, role and
   licensed capacity, private bootstrap approval pinned to pending device.
   Initial provisioning and entitlement writes require a separately authorized
   private operator action; no public provisioning endpoint. Do not enter
   credentials or private approval secrets in chat/logs.
2. Verify isolated candidate file identities and renewable owner grant before
   enabling file operations. Do not point candidate writes at live shared
   files. Existing global file claims and writer-quiescence restrictions
   remain. Account-only mode can be tested without live business writes.
3. After provisioning and first-device ceremony, save all recovery codes and
   acknowledge one. Verify owner session, approve the other intended devices.
   Configure owner-online first with FMR_WORKSPACE_BUSINESS_MODE=owner-migration,
   FMR_WORKSPACE_ROUTING_UI=owner-online and actual verified per-device local
   ownership attestation FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED=confirmed.
   Existing provider flags/pins are mandatory; confirm independent test
   resources before enabling read/write providers. No automatic sends.
4. Enable owner-offline only with separately approved candidate configuration,
   P-256 private signing key injected via Secret Manager, chosen bounded
   FMR_WORKSPACE_OFFLINE_MINUTES (1–1440). No plaintext private key in
   repository or command history. Existing app's Update App removes old
   shell after pending saves are completed and other tabs closed; if old
   installed launch stays at root, open /app online and verify updated
   manifest/worker or recreate shortcut without clearing site data.
5. One bounded acceptance pass: laptop, primary Android, Samsung A16.
   Existing sessions reopen without Google prompt, local route and Home
   preserved, one Basic route and isolated optimize, one isolated workbook
   receive/send and backup/restore/clear receipt; online shell completes,
   close/reopen offline with valid lease, local plan/edit, cloud sends denied,
   reconnect without Google prompt; test explicit signout and expired/revoked
   device using isolated fixture. No repeated full device test loop absent
   a specific regression. Real acceptance evidence required.
6. Production remains blocked: trusted ingress per-source admission,
   production configuration and origin-specific keys, production workspace
   provisioning, resource isolation/claim migration, security notification
   provider, recovery/TTL policies, actual acceptance and authorized cutover.
   Owner-migration is not multiuser category-isolated release. Do not claim
   completion from CI alone. Rollback before activation: revert PR. After
   candidate activation, retire candidate worker and leases using approved
   online update; preserve local data and reconcile uncertain writes.
   Production rollback must use previously verified revision/traffic, not
   blindly replay provider writes.

Initial exact-head CI run 46562841020: 964/965 passed. The expired-session
fixture expected no status recheck, but renewal deliberately performs one.
Assert exact calls and no business dispatch instead. Review also identified
a renewal-to-offline transition that could dispatch a cloud operation after
local-only authorization; recheck connected state immediately before dispatch
and add focused regression. Four new fixtures (renewal, reconnect race,
launch/update manifest and renewal-to-offline write denial); prior 962/962
expected 966. Existing exact offline asset manifest test also
covers generated manifest. No route/workbook payload changes, live
configuration, IAM/secret creation, provisioning or deployment. No
independent local or real browser test performed. Exact-head CI and
explicit Level 3 pre-merge approval pending.
