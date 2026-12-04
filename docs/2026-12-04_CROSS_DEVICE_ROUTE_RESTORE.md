# Cross-device route restore correction
Level 3. Baseline 5b6a7257ba2894c637613d274edc5da31942e3bf.
Operator requested diagnosis and correction; explicit merge approval pending.

Live candidate backup reads now return 200. Actual verified revision 3
backup contains 389 addresses, nine Basic and nine Google stops, no gigs,
planning or pending route; the shared record contains the same 389 physical
addresses, 217 different pins (six routed), matching Home, no tombstone
overlap and all active generations 1. The existing managed verifier
requires full equality of device-local IDs and pin data. This proves a
real backup/shared-record incompatibility; exact A16 local state has not
been inspected. Do not assume a 14-stop route is present in this backup.

Only the reviewed candidate cloud route restore accepts exact one-to-one
current identity matches; verified synchronized local projection, scope,
Home, current server snapshot and empty queue/journal still required.
Unknown, ambiguous, deleted or re-added addresses block the restore,
including unrelated missing backup addresses. Never silently drop a stop.
Keep permanent addresses, pins, Home, library, preferences intact. Remap
route, pending and completion references and gigs using existing helpers;
discard Google schedules when IDs or pins change (route order retained).
The original shared revision and plan/day clear target are retained with
translated local membership references. No cloud mutation during restore.
The strict local-file restore path remains unchanged. Show both actual
route counts before confirmation. No schema, permissions, dependencies,
workbook handoff contract or production changes.
No workbook/router integration impact. Separate sync 503 is out of scope.

Focused tests for exact matching, pin mismatch, cross-device remapping,
stale server rejection, preserved route and permanent records, and
cloud clear target. Full exact-head CI before merge. Live candidate
smoke: verify review count, restore on receiving device only, compare
Google/Basic order and saved addresses/pins; do not overwrite newer
laptop route. Roll back by retagging prior candidate and reverting PR;
keep backups and local data. No deployment during PR preparation.
