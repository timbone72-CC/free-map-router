# Cross-device route restore repair — 2026-12-05

## Level 3 impact record

Problem: managed cross-device route restore had no authoritative generation
provenance in backup v5. A route carrying a local address ID could not prove
which workspace epoch, server address ID, or active generation it represented.
The affected recovery path is `backup.js` → rolling shared backup capture →
startup restore → `fmr-shared-address-sync.js`.

Scope: repaired backup v5 captures an optional route-identity record containing the
exact workspace/address epoch, source-device local route ID, server address ID,
and active server generation. Managed capture obtains those values from the
authorized shared snapshot and checks the local mapping, current generation,
and tombstone history before the backup is submitted. Managed restore passes
the record to the existing verifier, which requires exact epoch, server ID,
and generation matches. Field-less v5 and older backups remain readable as
legacy evidence and are accepted only for first-generation, non-tombstoned
identities.

Protected behavior: both Google and Basic routes, all Route Plan Days, pending
workbook work, completion state, exact workbook Order IDs, manual Gig IDs,
pins, aliases, Home, preferences, permanent library data, and unrelated local
pending operations remain untouched. Restore still performs no cloud mutation,
blind projection, ID invention, pending-work discard, or offline verification.

Owning files: `backup.js`, `fmr-rolling-backup-ui.js`, `fmr-device-recovery.js`,
`fmr-shared-address-sync.js`, `fmr-shared-sync-ui.js`, `app.js`, and their
focused tests. No workbook file, workbook schema, handoff file, permission,
infrastructure, or live data was changed. No workbook/router integration
impact.

PCL review: exact approved PCL revision `4f4ea62969ba18cc0045791f94bad3c337e92f16`.
PCL-0020 v0.1.0, PCL-0021 v0.1.0, PCL-0022 v0.1.0, and PCL-0023 v0.1.0 were
inspected at their approved manifests, sources, limitations, and tests.
PCL-0020/0021/0023 remain review-only diagnostics; PCL-0022 is an exact
changed-file diagnostic. Existing FRN route-history, shared-sync, backup, and
identity validators remain runtime authority.

Prior working commit / rollback: `b3a58b4` (PR283 merge, current isolated
baseline). If this repair fails review or live verification, restore that
commit/revision and retain the existing backup and device-local data; do not
run a migration or clear operation. No publication, merge, or deployment is
authorized by this record.

## Evidence plan and result

Focused evidence covers repaired v5 provenance round-trip, field-less legacy
v5 compatibility,
generation-2 workbook/manual re-add across devices, forged/stale/missing
provenance, ambiguous identity, pending overlap, deleted identity, offline
verification, route preservation, and rollback-safe startup restore.

Final evidence is recorded from the exact committed head: focused tests,
`npm test`, and `for file in *.js; do node --check "$file"; done`. A failed
required command stops the change before commit.


Follow-up: the legacy identity failure can also occur when a route contains an
earlier corrected address. Resolve only a unique current local match whose
verified server identity retains every historical address key. Require the
same current identity in the receiving baseline and fresh server record.
Reject missing, ambiguous, partially overlapping, pending or deleted
identities; retain the original broad tombstone protection for legacy
backups. Recompute timing on identity changes. Both actual startup restore
and verifier regressions cover corrected addresses. Keep first-save support
for existing empty v5 files and discard unused provenance on route clear.
No additional files, backup revisions, archive, database or service are
created by the runtime change. Revision 5 on the A16 still requires a live
acceptance check; its actual mismatch was not inspected.
