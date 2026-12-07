# Level 3 impact record: reviewed legacy route recovery

Date 2026-12-06. Baseline 98539836062f10c25fbe035fe13564f84fddd3d5.
Operator requested recovery after PRs 285/286; explicit premerge approval required.

## Problem and evidence

Current rolling backup revision 5 has no routeIdentity. Actual audit found
one referenced address uniquely matching a current generation-2 shared
address with a generation-1 tombstone. The older backup cannot establish
its historical generation. Receiving A16 local baseline and mapping have
not been inspected. Latest workbook inbox contains 16 of the earlier 21
orders; omitted orders are OPEN, currently unchecked for Print. Export
selection at send time is not verified. No workbook producer change.

Codex independently confirmed the legacy refusal, added focused tests and
proposed an explicitly reviewed current binding. This branch implements
that path without treating the reviewed binding as historical provenance.

## Scope and controls

Existing automatic/provenance restore unchanged. Startup-only reviewed
fallback for missing provenance requires exact identity, unique current
shared and local match, equal current local and server address fields,
exact applied local record, matching prior/current server ID and
generation, verified earlier tombstone for same ID, no unrelated
overlapping tombstone, empty queue and no journal. Existing epoch,
authorization, mapping, home, identity and progress gates remain. Explicit
confirmation lists re-added addresses and makes clear that current
identity is used, not historical proof. Cancel fails closed. Fresh
authorized record, baseline, local addresses, Home, preference and queue
are rechecked after confirmation. Backup revision/digest rechecked before
route replacement; existing transactional rollback remains. Timing
invalidated. No proof persisted or generated in backup, no shared record
writes, no address create/delete/readd, no new storage/route archive.

Changed runtime owners: fmr-shared-address-sync.js (reviewed verifier),
fmr-shared-sync-ui.js (startup confirmation and error text),
fmr-rolling-backup-ui.js (re-read reviewed backup). Tests cover automatic
refusal, stale receiving generation refusal, cancel, current mapping
confirmation, concurrent change refusal, exact startup 21-stop Google
and Basic routes, order IDs, unchanged permanent data and queue; Codex
tests cover the legacy refusal and independent inbox exact-address import.

## Acceptance and rollback

Focused development suite and syntax/diff checks required; exact-head
GitHub full CI and independent preservation gate required. Runtime
rollback: retag candidate fmr-route-optimizer-pr286-9853983 and revert
this PR; no migration or permanent-data rollback necessary.
Operator sequence: Update App, Restore Now on existing revision 5, review
current re-added address if offered, confirm, verify both 21-stop route
slots. If receiving identity mapping is stale, recovery still refuses:
do not bypass or clear browser storage. Record exact code/address and
repair verified receiving baseline separately. A16 acceptance remains
unverified. No workbook handoff changes; no live writes or new backups.
