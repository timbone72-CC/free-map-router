# Phase 2K — Cross-device confirmed deletion projection

Level 3; operator approved correcting divergence (phone 512, laptop 389).
Base 054f4f6e392d1c7b5184f5dfef5f6e0a888cc828; candidate rollback
00137-qw2. Code diagnosis: incoming projection invokes local canRemove
and canProject for every removed address; either a local gig or a route
reference can block the entire snapshot. This is a proven code defect,
not a confirmed inspection of the phone's individual sync state.

## Scope and impact
All approved devices belong to the same owner's workspace. A deletion
already confirmed by the shared server is authoritative for its mapped
address. Apply exact tombstone-backed removals, including attached local
gig occurrences and route references, without a second confirmation or
clearing the entire plan. No address string matching, no delete by omission
without validated tombstones, no new shared write, no new storage owner.
Keep same-epoch, canonical ID, generation, tombstone address-key, revision,
authorization, proof, pending queue and before/target checks. A genuinely
untracked local edit, stale generation/re-add, unresolved queue, invalid
snapshot or active edit/mutation still requires its own safe resolution.
Do not silently discard local pending edits. Existing non-deletion route
and Home guards remain. Legacy browser deletion behavior unchanged.

Use the existing projection journal with an optional deletionsOnly flag:
the first target is exactly the old applied values minus proven deleted
IDs, with identical surviving mappings, Home and preference. Snapshot is
the verified canonical snapshot, with other applied values intentionally
not advanced yet. Validate this subset again on restart. Before writing
the target addresses, use the existing route-work-clear and manual gig
owners to detach ONLY the confirmed deleted local IDs and remove their
attached gigs. Operations are synchronous and idempotent; a restart
continues from the current matching before/target address state. Keep
unrelated Day/order/gig/completion work, recurrence, library, workbook
records and backup unchanged. Route selection is filtered by exact IDs.
After removals are durable, normal projection attempts remaining changes;
a protected unrelated edit no longer blocks deletion. Receipt retirement
continues to require verified application; no bypass of outgoing removal
checks. An old full projection journal can safely complete exact removal
when its remaining changes are allowed. Do not discard a mixed journal.

Expose local/shared address counts and actual sync error code in the
existing review panel; no new page or setup. Busy local draft deferral
automatically retries on the existing periodic lifecycle. Do not clear
browser storage, reset the device, or force a new join.

## Tests and rollback
Use real client controllers, canonical engine, distinct device mappings,
durable journals, actual app/gig/route owners. Reproduce 512 to 389
(123 exact removals in two server batches) with old local route/gig refs,
preserve unrelated work, prove no additional shared deletion writes,
test mixed unrelated edits, deferred drafts, incomplete journal restart,
untrusted/missing tombstone, revoked scope and local conflict. Preserve
existing outgoing and re-add safeguards. Exact-head full CI and explicit
merge approval required. Rollback revert PR and retag 00137-qw2 after
any deletion-only journal settles; older client does not recognize that
new optional journal variant. Neither rollback nor restore silently
revives tombstones. No live data read or modified during development.

## Implementation verification

Expanded focused regression: 268/268 passed; runtime syntax and diff checks passed.
Two distinct approved controllers converge from 512 to 389 addresses after
123 verified removals, including receiving-device attached gigs and route
references. Unrelated work and schedules survive. Incoming removal journal
restarts, missing tombstones, authorization, local conflicts and mixed
route edits tested. Outgoing receipts retire after verified removals.
An unrelated gig save no longer blocks deletion with verified empty
attachment membership; actual affected gig writes still defer. Full
exact-head CI and live phone acceptance remain outstanding.
