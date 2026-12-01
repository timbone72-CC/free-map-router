# Stage 2G-W — bounded offline authorization and separate shell

Date: 2026-11-30. Level 3. Baseline bc141e12182bfa3117b0fa6ec063e7c1c7e8778d.

Explicit candidate owner-offline routing mode; default owner-online and
legacy behavior retained. Operator provides P-256 private key through
secret configuration and duration in minutes (1–1440). Public verification
key in generated routing HTML only. Owner/device and all category/license
checks on current app-entry issue a signed lease capped by both session
and entitlement expiry. Exact device ID and secret digest binding. Verify
signature, scope, duration, expiry and observed clock rollback on local
reopen; store only lease metadata, not Google credentials. Clear lease
on explicit server denial/signout attempt or invalid lease. A blocked
document must reload rather than silently obtaining another lease. Local work remains
available with valid offline lease; cloud operations require online session,
never automatically replay. Recheck online/foreground, check expiry on
minute timer. No offline recovery/restore. Do not reveal app if connection
was invalidated during startup. Browser UI enforcement is not tamper-proof;
revocation while offline is bounded by lease expiry, not immediate.
Navigator-reported offline required, so unreachable server while browser
claims online is fail-closed rather than a bypass. No cloud write retry.

Separate /app-scoped digest-verified shell worker and cache namespace.
Only static exact release assets, no identity/account/business requests,
no forced activation or legacy cache deletion. Legacy worker remains a
blocker: use existing Update App with all other tabs closed to remove
the old root worker and caches before candidate cutover. No automatic
worker removal, no localStorage deletion. Account root stays online-only;
install/open /app for offline fieldwork. Actual installed PWA start URL
migration and browser update/rollback verification remain release gates.
No key generation or secret/configuration change in live environment.
No workbook payload or route calculation change. Five focused new tests
(two signing/browser lease, one bridge, one shell and one exact asset
manifest check); prior 957/957 expected 962. No independent local or real-device run. Real browser
offline/reconnect, worker retirement and policy denial acceptance required.
Explicit Level 3 approval and exact-head CI pending. Revert before
activation; after activation retire candidate worker and leases explicitly.
