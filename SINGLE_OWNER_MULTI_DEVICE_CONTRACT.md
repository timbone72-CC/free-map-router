# Field Route Navigator — Single-Owner, Multi-Device Operating Contract

Version 1.0 — proposed for owner adoption, 2026-12-06.

## 1. Purpose and authority

FRN must be simple to operate as one person using multiple approved devices.
The owner's laptop, primary phone, and A16 are clients of one workspace, not
three independent owners of the same business records.

This contract defines the intended operating model and acceptance criteria.
It does not assert that every requirement is implemented in the current build.
Adoption does not authorize a migration, storage redesign, permission change,
workbook change, production rollout, or removal of an existing safeguard.

CONTRACT.md owns existing application behavior; INTEGRATION_CONTRACT.md owns
the workbook handoff; CHANGE_CONTROL_CONTRACT.md and TESTING_CONTRACT.md own
approval and verification. AGENTS.md and the independent preservation gate
remain in force. If a target requirement conflicts with existing behavior,
record the conflict and obtain approval for a narrowly scoped reconciliation
before changing that behavior. Do not bypass an existing gate.

## 2. Operating assumptions

1. The active operating mode is one authenticated owner on approved devices
   in the same authorized workspace. Device identity identifies the source of
   an operation, not a separate user's ownership of business data.
2. Do not infer common ownership from an address, device label, email text,
   or client-supplied flag. Verify it from the existing trusted session and
   workspace authority.
3. Devices may be offline, have different cache revisions, or be used
   concurrently. These are synchronization conditions, not evidence of
   different business owners.
4. Existing account/device approval, revocation, recovery, offline leases,
   role boundaries, and limited Drive permissions remain intact. Defer
   expansion of multi-user features unless separately authorized.
5. No new user role, mode toggle, storage service, or identity system is
   required merely to implement this operating model.

## 3. Data ownership and retention

| Data | Authoritative owner and retention |
| --- | --- |
| Saved addresses, pins, notes, labels, Home and shared preferences | Existing shared-address record; devices hold synchronized local copies. |
| Permanent address corrections and Manual Work Library | Existing dedicated permanent-record owners, including their approved archive semantics. |
| Workbook inspection assignments | Latest valid authorized Address Inbox; workbook owns job eligibility, status and exact Order IDs. |
| Current route | One logical active Route Plan, including its Days, Google and Basic versions, exact work identities and temporary completion progress. |
| Incoming route | At most one latest pending workbook route; not a historical route. |
| Recovery | One shared rolling backup, overwritten by a verified explicit backup save. Retain approved whole-app download/recovery capability. |

No accumulated route database, completed-route archive, per-device cloud
backup collection, or second durable route owner is permitted. A local cache,
current pending route, generation marker, operation receipt or recovery journal
is not a historical route archive. Do not retain route contents in such
metadata beyond what is needed for the current authorized operation.

Existing legacy files are not authorized for deletion by this contract.
Retention changes to safety metadata require a separate proven stale-device
and replay safety design. Do not purge tombstones simply to resolve a conflict.

The one logical shared current plan is the target for coordinated active-route
synchronization. Its server implementation is not assumed complete. Any
future implementation must reuse the existing authorized owners and avoid
adding competing active-plan stores. A rolling recovery copy is not a live
route synchronization service.

## 4. Address identity and deletion

1. A physical address is not a work order. The workbook's exact Order ID
   identifies the inspection; a stable saved address identity identifies
   the location. Keep these separate.
2. Normalize complete addresses and use approved correction aliases. Do not
   guess an identity by approximate street text, ZIP alone, or geographic
   proximity. Ambiguous matches and conflicting verified pins require review.
3. Confirm an intentional destructive action once at the initiating device,
   with its actual affected route and manual-gig consequences. Other approved
   devices automatically apply the verified canonical deletion to the
   affected local references; do not ask the same owner to approve it again.
4. Do not delete unrelated stops, recurring-work library records, workbook
   jobs, permanent corrections or the entire route to resolve one deletion.
5. A verified, newly accepted workbook assignment at a previously deleted
   address is a legitimate reason to re-add that address. The intended
   behavior is to resolve or recreate it through the existing authorized
   generation/receipt owner automatically when identity is unambiguous.
   Preserve exact Order IDs and approved corrections. Do not restore obsolete
   pins, notes, or work from the deleted generation without evidence.
6. A stale cache, replayed export, obsolete queued edit, or background
   refresh must never resurrect an address. Distinguish fresh explicit
   assignment intent from replay. Generation and revision checks remain
   internal safeguards, not routine user tasks.
7. A device that missed a verified deletion and re-addition should reconcile
   the generation transition safely through targeted retirement/remapping.
   Never silently reuse an obsolete generation or discard unresolved edits.

## 5. Synchronization and conflict handling

1. Use the existing authoritative revision and receipt checks; do not use
   device clocks alone or unconditionally choose the last device to write.
2. Automatically apply verified newer shared changes and safely merge
   independent changes. Retain durable offline intent until acknowledged,
   definitively rejected or explicitly resolved.
3. Do not block an entire route or unrelated workbook import because a
   different address, note, label, library item or preference needs review.
   Isolate the affected record or dependency. Continue unrelated work when
   its identity, required data and authorization can be verified.
4. Ordinary notes and labels must not invalidate route membership or timing.
   Verified pin, Home, correction, and workday changes should invalidate
   only affected derived timing/optimization where necessary. Preserve
   route order, exact work IDs, completion and other Days unless an explicit
   approved operation changes them.
5. Defer a change while its affected record is actively being edited or used
   in an in-flight route action. Retry automatically at a safe boundary
   using existing lifecycle owners, not a new polling service.
6. Require review only for a genuine unresolved conflict, ambiguous address,
   changed generation without reliable evidence, disputed pending write,
   unauthorized device, or destructive action not previously approved.
   Show the affected item, reason and safe resolution. Do not require
   clearing all local work to resolve an isolated conflict.
7. Never disguise an unverified operation as synchronized. Distinguish
   pending, synchronized, and actionable review states.

## 6. Workbook reception

An authorized Check Workbook Route action should read the latest inbox,
validate its exact source and timestamp, apply approved corrections, resolve
the required address identities, and stage the result as New Route Available.
Retain existing Start New Route confirmation and preserve both usable route
versions until that action is approved. Keep the existing date, pay,
manual-gig, and exact Order ID contracts.

An old export must not replace newer work. Re-reading the same export must
not create a duplicate route or erase completion progress. A legitimate
newer export replaces only the previous pending route. Do not fabricate
missing assignments, merge an earlier route into the latest inbox, or write
workbook job status to repair FRN synchronization.

The known 16-job export versus 21-job backup discrepancy remains a separate
producer-selection investigation; the router must not invent the five
omitted jobs.

## 7. Route recovery

Restore Now is an explicit recovery operation. Verify the current rolling
backup revision and integrity, preserve the receiving workspace's permanent
data, and restore the reviewed route's membership, both orders, exact work
IDs, planning and valid completion state. Recalculate derived timing where
current verified inputs differ.

Use current unambiguous address bindings, never silently recreate deleted
addresses from obsolete backup contents. Retain the existing reviewed
legacy-recovery path where historical generation proof is unavailable.
Do not overwrite the source backup during restore, fabricate provenance,
or demand that the owner clear the whole plan because unrelated permanent
data needs synchronization.

Keep backup saving, route synchronization and route clearing conceptually
distinct. The current conditional shared-backup clear behavior must be
reviewed separately before any change: clearing local or shared current
work must not silently destroy the only recovery copy, while a stale
recovery copy must not automatically resurrect deliberately cleared work.
Do not change existing Clear Route semantics without approved reconciliation.

## 8. Acceptance evidence for implementation

Future changes must demonstrate the affected workflows using realistic
fixtures and the existing verification gates:

- One owner deletes an address on device A; B and C reconcile without repeated
  confirmation, without deleting unrelated route work or library records.
- A fresh authorized workbook export includes that property again; its exact
  work order is staged without an unnecessary identity-review prompt.
- An offline device skips the delete/re-add transition; reconnect safely
  reconciles it, and a stale write cannot undo the new generation.
- An unrelated notes or preference update does not block a valid new route;
  genuine conflicts remain isolated, visible and recoverable.
- Both Google and Basic route orders, Days, exact Order IDs, pins, manual
  gigs and valid completion progress survive applicable sync/recovery.
- Saving another rolling backup replaces the one current file; recovery
  reads the latest verified copy, with no route archive or extra backup.
- The real operator workflow passes on the affected devices before the
  change is declared accepted. Synthetic tests alone are not live proof.

Do not weaken the independent preservation check. Follow the required
cross-system reality gate when a change affects the workbook handoff.

## 9. Adoption and implementation boundaries

This is a documentation-only change record: establish the single-owner
operating model; change this contract only; preserve all current runtime,
data, permissions, integrations, deployment and verification behavior.
Review this document against existing contracts and inspect the PR diff.
No workbook/router integration impact from this documentation-only change.

The owner must review the target model before implementation. On adoption,
add this contract to the mandatory-read instructions in AGENTS.md and
reconcile any conflicting existing behavior through the established
change-control process. A roadmap or contract does not itself authorize
runtime work, migration, deletion, deployment, or relaxation of protection.

Prioritize targeted address synchronization and legitimate fresh-work
reception before broader active-route synchronization. Keep each change
independently reviewable; verify the actual failure case before declaring
it repaired.
