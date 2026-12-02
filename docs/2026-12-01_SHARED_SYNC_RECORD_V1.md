# Shared permanent data — schema and merge contract v1

Status: proposed implementation specification for the next synchronization gate.
Baseline: e96ef30062217866dc24688067678118c93a8e02.
Parent: 2026-11-30_SHARED_DATA_ACCESS_CONTRACT.md. Current CONTRACT.md remains
the runtime authority. This document does not authorize provisioning, migration,
live writes, new permissions or production cutover.

## 1. Storage and access

Reuse the isolated candidate owner workspace and its existing server-side
Drive grant. Add one proposed, explicitly pinned JSON file named Field Route
Navigator Shared Data.json in that workspace folder, never selected by a
browser or created on demand. The initial owner-only implementation may keep
owner-private fields inside this file because only that owner is authorized
to read it; no employee or other member gets raw file or backup access.
Before named-user rollout, partition private and restricted records or prove
a server-only storage boundary. Firestore stores coordination metadata, not
business payloads. Existing correction and manual-work files remain their
respective authoritative records; do not duplicate their entire content in
the new file. Existing workbook handoff and rolling backup remain separate.

## 2. Exact proposed v1 record

The following TypeScript notation describes JSON, not executable code.
All fields are required unless marked optional; unknown fields/versions fail
closed. Maps are keyed by immutable IDs; keys cannot be prototype properties.

    Revision = nonnegative safe integer
    Versioned<T> = { value: T, revision: Revision }
    Pin = { latitude: number|null, longitude: number|null,
            placeId: string, pinStatus: "unverified"|"geocoded"|"manual" }
    AddressIdentity = { address: string, addressAliases: string[] }
    Stop = {
      id: string, generation: positive safe integer,
      identity: Versioned<AddressIdentity>,
      pin: Versioned<Pin>, label: Versioned<string>,
      source: Versioned<""|"GIS"|"DCFS">,
      notes: Versioned<string>
    }
    Home = { identity: AddressIdentity, pin: Pin }
    Tombstone = { id: string, generation: positive safe integer,
                  addressKeys: string[], deletedRevision: Revision }
    Receipt = { requestDigest: lowercase SHA256 hex, revision: Revision,
                outcome: "applied"|"unchanged" }
    SharedData = {
      schemaVersion: 1, workspaceId: string, epoch: UUID,
      revision: Revision, stops: map<Stop>,
      tombstones: map<Tombstone>,
      ownerPrivate: {
        subject: string, home: Versioned<Home|null>,
        preferences: map<Versioned<boolean|number|string>>
      },
      receipts: map<Receipt>
    }

Initial empty revision is 0. The server assigns record/field revisions, epoch,
canonical stop ID and generation, resolves the workspace and verified subject
and validates the pinned file before use. A new record starts at generation 1.
Every accepted batch increments the global revision exactly once if it changes
data; fields touched receive that revision. No-op receipts do not increment the
business revision. A receipt is stored atomically with the result, including
no-ops. Identity keys are derived using contract.js addressKey; not trusted
from callers. Stop and Home projection uses existing normalizeStop/normalizeHome
semantics, with strict validation before normalization. Coordinates must be a
valid pair or both null; null pair requires unverified, manual requires a valid
pair. Existing local stop schemaVersion, addressKey and Home role are derived,
not new competing storage fields. Existing GIS/DCFS source is not company identity.

Read/write categories: identity, label and source use addresses; pin uses pins;
notes uses propertyNotes. Corrections, street rules, manualWork,
recurringSchedules and expectedPay stay in their existing governed files and
must receive baseline-aware deltas before automatic writes are enabled. Home
and preferences are private to the authenticated subject. Preference allowlist
initially empty: explicitly inventory actual durable general preference owners
and validate each setting before enabling it; no arbitrary browser keys.
Home-by active-day timing, selected stops, current gigs/progress, route slots,
GPS, UI state, credentials and API keys are never in this schema.

## 3. Operation contract

One persisted client operation per intentional batch. Request has exactly
{schemaVersion:1, epoch, operationId:UUID, baseRevision, changes:Change[]}.
Change variants:
- create: {kind:"create", localId, identity, pin, label, source, notes}
- edit: {kind:"edit", id, generation, fields: map<{baseFieldRevision, value}>}
- delete: {kind:"delete", id, generation, baseRecordRevision}
- readd: {kind:"readd", id, generation, deletedRevision, identity, pin,
          label, source, notes}
- private: {kind:"private", field:"home" or allowlisted preference key,
            baseFieldRevision, value}

No raw snapshot write, deletion by absence, caller-selected file ID, subject,
role or workspace in the request. An authenticated read returns only allowed
categories and the subject's own private projection, with the epoch/revisions
needed for edits. Unknown/unauthorized fields reject the entire batch. A create
requires all affected field permissions. Delete/re-add require explicit owner
authorization and protected-reference checks; bulk deletion is not in v1.
The receipt key is server-derived from actor/device scope plus operationId;
hash a canonical validated request. Same ID/same digest returns the verified
original outcome; same ID/different digest rejects. A retry still requires
current authorization; no unauthorized cached result disclosure.
Create response returns local-to-canonical ID mapping; store it in the
durable receipt if applicable (receipt optional idRemap: map<string>).
Client persists its pending request before dispatch and removes it only after
a verified receipt and safe local application. Never regenerate an operation
ID after an ambiguous send.

## 4. Conflict and deletion rules

Use per-field observed revisions, not timestamps or a whole-file last-writer
wins rule. Reject future/unknown bases. If a field changed since the observed
revision, an identical value is a no-op; different value creates an explicit
conflict and leaves the batch unchanged. Disjoint fields merge. Identity and
pin are atomic field groups; two incompatible manual pins or address changes
require review. An automatic geocode cannot replace a manual pin even with a
current baseline. Explicit user pin correction uses the existing manual path.
Exact normalized address/approved alias matching only; ambiguous alias claims,
different nonempty notes/source/label and incompatible pins are reviewed,
not silently resolved. Duplicate creates return a canonical mapping only
when all fields are compatible; otherwise review.

Delete requires the maximum of current field revisions to equal the observed
baseRecordRevision and no protected active reference on the requesting device;
other devices must stage remote deletion until their local references can be
reconciled. No route/work item may be silently dropped. Tombstones retain
canonical ID, generation and all exact address/alias keys; ordinary imports,
library hydration, restore and stale edits cannot resurrect them.
Explicit re-add checks the tombstone revision, advances generation, preserves
the deletion history and rejects old-generation edits. Tombstone map keys are
ID plus generation; a subsequent deletion adds another tombstone. Existing
manual-work archive and protected deletion rules remain. A current explicit
re-add may use its own historical keys but no other identity's claimed keys.

## 5. Bounded durability and transport

Proposed initial limits: 10 MiB UTF-8 record (existing governed Drive ceiling),
64 KiB operation, 100 changes per operation, 5,000 active stops, 10,000
tombstones and 10,000 receipts per epoch. Validate finite safe revisions,
nonempty IDs (max 128 characters), address/alias strings (max 512 characters),
max 64 aliases, label/placeId max 512, notes max 4096, with no silent truncation.
Existing data exceeding any bound blocks migration until reviewed. Never
evict receipts or tombstones to make room; at capacity reject new writes and
preserve local pending work. No automatic compaction in v1. Future compaction
requires a separately approved epoch change and full device resnapshot,
including revoked/expired device and old backup handling. Proposed limits
must be accepted before runtime implementation; verify against actual snapshots.
Conflict responses return authorized current field values and revisions, not
other categories; rejected batches are not successful receipts.

Reuse fmr-drive-records.js exact identity checks, digest verification and
workspace-scoped reservation CAS. These are cooperative serialization, not
Drive-native CAS. Hold one durable reservation per governed file; re-read
after acquiring; dispatch only with verified base; read back exact result
before acknowledging; persist receipt/mapping with data. If dispatch outcome
is uncertain retain reservation; trusted recovery proves writer quiescence
and either exact target or exact unchanged base. Never take over by elapsed
time. New sync writer needs exclusive control, no legacy/browser writer or
raw member Drive access. Provider or policy failure leaves pending work intact.

## 6. Client and initial consolidation

Reuse actual contract.js normalize/addressKey and existing route-history.js
remapRouteStopIds and gig-contract.js remapGigStopIds owners; prove that
canonical remap retains exact route, Day, schedule, completion and work IDs.
Do not apply remote changes over active navigation or unresolved local edits.
Persist pending deltas in a durable owner/device-bound queue; sync on authorized
startup, relevant save, reconnect and foreground return, with bounded coalescing
and no repeated consent or unbounded polling. Do not automatically send routes.
Backup/restore must filter shared payload through current authorized epoch
and tombstones before local application; never upload the old snapshot as
truth. Offline lease and device policy continue to govern access.

Compare the three existing private recovery snapshots and authoritative
correction/library files locally. Laptop's previously confirmed 506 addresses
are a starting set, not a winner. Phone counts, actual conflicts, Home and
reference mappings remain unverified. Dry-run exact match/alias consolidation;
report counts and conflict categories without dumping addresses or notes.
Resolve conflicts explicitly; prove all local route/work references map
without loss. Preserve original snapshots and pin proposed isolated storage.
No production changes, raw recovery upload or first-sync overwrite. Obtain
explicit approval of the consolidation result and storage before real writes.

## 7. Ordered implementation and acceptance

1. Pure schema validator, revision/merge and tombstone engine with synthetic
   fixtures, no provider or browser wiring.
2. Governed server record transport and durable receipts/reservations; prove
   identity, grants, isolation and lost-response recovery. Add correction and
   library baseline-aware delta writers before enabling their auto-sync.
3. Durable client queue and actual save/reconnect/foreground owners; stage
   local route remaps and conflicts. Integrate backup/restore protection and
   explicitly allowlisted preferences.
4. Private three-device dry run, approved isolated provisioning/consolidation,
   then actual cross-device edit, conflict, delete/stale restore, offline
   reconnect, revoked-device and independent route acceptance. Verify workbook
   handoff remains explicit before any cutover.

Each runtime batch is Level 3, requires its own impact record, focused tests,
exact-head full CI, explicit pre-merge approval and affected candidate smoke.
No workbook format changes proposed; read INTEGRATION_CONTRACT.md before
runtime changes that affect the handoff. This specification-only PR has no
workbook/router integration impact, runtime tests or deployment. Roll back
by reverting this document. Existing live application and data unchanged.
