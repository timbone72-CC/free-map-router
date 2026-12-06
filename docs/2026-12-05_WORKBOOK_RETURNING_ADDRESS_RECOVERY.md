# Workbook returning address recovery

Level 3: shared-address restoration and workbook route intake.
Base and rollback reference: 47bf92e201b3e28a7f1a201a4db5153612768350.

## Evidence and approved scope

The live operator sent a route from the workbook, then selected Check Workbook
Route in the candidate. The real inbox read returned 21 jobs; the real receiver
preview kept all 389 saved addresses, proposed 393 and removed none.
The shared record identified one of four new physical addresses as previously
deleted. The actual save rejected with SYNC_DELETION_REVIEW. The operator
authorized fixing the ability to delete addresses and later resubmit them.

Change the receiving app's workbook import owner in app.js only. Reuse the
existing explicit re-add operation, tombstone/generation proof, receipt,
projection and normal shared save. Bump the app.js asset pin in index.html.
No schema, backend, deletion policy, workbook exporter, handoff filename,
permission, key, identity, infrastructure, or production configuration change.

## Actual workflow and boundaries

Workbook Send to FMR -> existing Free Map Router Address Inbox.json in the
configured Drive handoff -> authenticated workbookInbox read -> Check Workbook
Route -> corrected inbox preview -> explicit named returning-address approval ->
existing sharedSync re-add operation and acknowledged receipt -> recompute
import using receipt-projected local IDs -> normal guarded save -> pending
New Route Available -> existing explicit Start New Route.

Only a newer workbook export and explicit Check Workbook Route may offer
restoration. Automatic refresh, same/older exports, offline restore, cancelled
approval, missing receipts, conflicting generations and other save protections
remain fail-closed. The ordinary save retains its 100-change limit; re-adds
are individually acknowledged by the existing controller. A confirmed re-add
can succeed before a later ordinary save fails; it is an approved shared
address restoration, not a published route. Retry uses the acknowledged record.
If a receipt is uncertain, use normal shared sync review; never clear or bypass
the baseline or restore stale identities. No previous saved address is removed
to resolve this issue. Existing route snapshots, pins, exact Order IDs, pay,
planning date, manual gigs and Start New Route remain protected.

The observed real candidate inbox and shared state are live operator evidence;
the fix's receiver fixture exercises actual import owner and shared controller
with synthetic addresses, with no writes to the live workbook or Drive file.
Workbook remains compatible: input and output schemas are unchanged. Inspect
upstream exporter and live artifact/target prerequisites before calling this
change merge-ready under the integration reality gate; the audited upstream
repository tree did not expose an obvious route-export module.

## Verification and rollback

Focused test: actual workbook receiver with deleted, retained and new
addresses, denied automatic restoration, cancelled confirmation, approved
generation re-add, exact order IDs, planning date and preserved manual pin,
and repeated pending export without duplicate writes. Existing actual inbox,
projection/recovery and explicit deletion tests remain authoritative.
Four targeted tests passed on the local candidate branch, plus app.js syntax.
Final exact-head full suite, syntax, independent preservation and applicable
integration evidence are required before merge. The live 21-job route is
the affected acceptance check after candidate deployment. Do not create any
synthetic live Drive handoff or modify workbook rows. Pre-merge approval is
required and not yet recorded for this Level 3 change.

Rollback: revert the PR and redeploy the prior working candidate if necessary;
do not roll back shared data, tombstones, route backups or pending intents.
