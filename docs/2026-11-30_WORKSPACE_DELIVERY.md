# Stage 2G-S — durable invitation and administrator enrollment delivery

Date: 2026-11-30. Level 3.
Baseline: 75b461a2f817080c895a2d468df55073038bbc52.

Add private environment-separated Firestore CAS delivery mailbox. Invite
preparation requires existing device-bound administrator passkey and policy
checks, but creates no member/seat. Target is exact independently known
Google subject, not email. Target signs in through existing verified OAuth,
receives short identity-only proof only if a live invitation exists, and
explicitly accepts. Normal membership/session checks unchanged. Final
activation requires same administrator, device, revision and a new exact
action passkey (distinct from the preparation intent); accepted record consumed before atomic member mutation.
A conflicting commit requires new invitation/consent, no auto retry.
Invitation expires after 24 hours; any workspace revision change requires
re-preparation and target acceptance. No public subject discovery, email
delivery, or automatic membership. Operator must know verified subject
and tell recipient to sign in. Friendly-name/email invitation UX is not
implemented. Two separately confirmed administrative actions are intentional.

Administrator enrollment uses one-time CAS mailbox for exact approved target
device and current workspace revision; separate five-minute signed ceremony
still verifies target fresh identity and possession before atomic factor
installation. Claim requires active admin role, approved device, current
session/CSRF and fresh Google identity proof. Uncertain/abandoned claim
requires owner reauthorization, never automatic retry. No public URLs,
Google tokens, raw recovery codes, logging or export. Mailbox data is
server-private, not encrypted beyond provider storage protection; TTL
configuration and writer isolation remain deployment gates.
Add browser actions and existing explicit-mount UI controls; no startup
mount, legacy changes, live config or deployment. No workbook integration
impact. Seven focused fixtures (five mailbox, one invited identity and one
distinct-action management integration); prior 933/933, expected 940. No independent local run; exact-head CI
and syntax required. Actual provider/browser end-to-end validation remains.
Rollback: revert this PR before activation; no live data rollback.
Explicit Level 3 pre-merge approval pending.
