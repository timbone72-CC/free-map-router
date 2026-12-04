# Independent reviewed route restoration
Level 3; baseline b50d53d75470174cadb38a8deefcd4d15c1c412f.
Operator requested one bounded corrective batch; explicit merge approval pending.

Live PR 278 deployment returned backup GET 200 and shared-sync GET 200
during the failed 10:47 and 10:50 Central restore sequences. The displayed
generic error is from local shared-address verification. An earlier shared
GET 503 occurred; the exact receiving-device failure code remains unknown.
Prior audit showed 389 physical addresses, 217 pin differences and nine
stops in each route of the inspected revision 3 backup.

Managed cloud restore now checks only references in both route slots, all
days, pending routes, plan work and standalone items, completion records
and backed-up gigs. Each must match exactly one receiving local identity
and its mapped, active, first-generation identity in the fresh authorized
shared snapshot and known baseline. Scope, epoch, monotonic snapshot,
tombstone and duplicate checks remain. Pending changes overlapping a route
address, or a projection journal that would change its identity, block.
Unrelated queued operations, extra or absent non-route addresses, pin or
metadata drift, newer unrelated shared revisions and preference differences
do not block a route-only restore. No queue dispatch/rebase, projection or
permanent-data write occurs in recovery. Current Home is retained and
required; timing is invalidated if Home, preference, route IDs or pins
differ. The reviewed cloud clear target and translated membership remain.
Gigs and planning are replaced as part of the explicitly reviewed backup
as before. Local-file verification, rollback journal and startup lock stay.
Expose specific restore verification codes rather than one generic message.

Existing synchronization writer, protected-route projection rules and
server reservation safeguards remain unchanged. This batch removes their
global prerequisite from restoration, not their protections on writes.
An intermittent server 503 is not proven to be the live restore cause;
no reservation is cleared or retried blindly. Automatic active-route
synchronization is a separate feature, not implemented in this correction.
No workbook/router integration impact, new schema, dependency, permission,
production or live data changes.

Integrated regression exercises the actual startup restore composition,
real scoped verifier, real queue and restore writer with different device
IDs, old unused addresses, pending unrelated edit, newer shared pin and
metadata, current Home and preference. Verify both route orders, workbook
IDs, unchanged permanent storage and unchanged queued operations. Separate
tests reject referenced pending and deleted/re-added identities and show
actionable failure code. Full exact-head CI required prior to merge.
Candidate acceptance: update app, restore reviewed backup on A16, check
both routes and preserved addresses; do not restore over a newer laptop
route. Any remaining failure must be diagnosed from its new specific code.
Rollback by retagging previous candidate and reverting PR if necessary;
preserve all local records, backup and queue.
