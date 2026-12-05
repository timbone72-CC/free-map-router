# Candidate backup version verification
Level 3; baseline 109f8d8a10bd6d8c06cb85ac4bc3167adada0db2.
Operator authorized focused implementation; explicit pre-merge approval pending.

On the candidate deployed revision pr275-109f8d8, backup GET returned 200
at 15:25:46 UTC, POST returned 200 at 15:26:08, and GET returned 409
at 15:26:22. Authenticated console read returned BACKUP_EXTERNAL_CHANGE.
The pinned Drive SHA-256 matched Firestore revision 3; registered Drive
version was 5. Current provider version was not available through the
operator metadata interface. Identical-content version advance is the
leading cause, not independently proven by a version read.

Only the isolated candidate workspace backup coordinator opts into accepting
a strictly newer provider version with the exact registered SHA-256 after
existing pinned file, folder, unique name, type, size, stable-read and parser
checks. A read does not write metadata or change the logical revision, label,
timestamp or receipt. Save/clear bind the observed version in the existing
conditional reservation, then retain strict version/digest checks within
the reservation and existing confirmation/recovery rules. Older versions,
changed bytes, pending operations, concurrent reservations, stale revisions
and uncertain writes remain blocked. Legacy/default coordinator stays strict.
No schema, permissions, OAuth, dependency, route data, device registry,
file pin, or backup format changes. The routing bridge displays the specific
external-change message; its asset pin changes for offline cache integrity.
No workbook/router integration impact. Shared sync HTTP 503 is separate and
is not addressed here. No real Drive writes in tests or during preparation.

Focused fixtures: version-only advance, read-only restore access, idempotent
receipt, save/clear, changed bytes, rollback version, in-reservation version
change, existing reservation and recovery cases, and exact error display.
Complete exact-head CI required before merge. After authorized candidate
deployment, first confirm authenticated backup read and matching checksum;
review actual route contents before approving any restore, and verify
addresses, both route slots, gigs, planning and pending work are preserved.
Do not overwrite the laptop route with an older backup. If the candidate
fails, repoint to the prior image/revision and revert the PR if necessary;
preserve all stored records and pending operations. No production deployment.
