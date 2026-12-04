# Phase 2K — Recover an empty Google or Basic route version

Level 3: local Route Plan mutation; explicit pre-merge approval required.
Operator verified Google 0/not_optimized and Basic 9/basic_optimized.
Empty-slot disablement dates to 49a62ba (August 11); PR #131 / df5f6b2
(November 8) hid the inactive optimizer. The event that emptied the
operator's Google snapshot is not known. Base 116f10dc; deployed runtime
0b5b11f; rollback candidate 00138-vxj.

## Scope

Keep the existing selector and selected-only optimizer. Populated
versions switch without a route write. A missing/empty version is labeled
Create from Basic or Google; choosing it explicitly copies the counterpart's
exact remaining-work snapshot, including order/gig IDs, pay, source time,
standalone stops and order. Mark the new version Not Optimized. No automatic
paid API call or optimization. Both empty: no copy. Never overwrite a
populated target. Preserve completed work, other Days, assignments, pending
inbox, source snapshot and Google schedule. New target has no copied
field-start marker or schedule; choose Replan Remaining explicitly for a
field origin. Preserve a still-valid transient replan origin of the source
when the only change is creation of the other slot. No saved GPS.

app.js owns labels, selection, busy guards and presentation.
route-history.js owns validation and one guarded local commit. Read actual
saved stops and exact plan basis; refuse missing addresses, changed plan or
Day, occupied target, empty source or invalid pair. Reuse the existing
final plan-basis storage guard and preserve the newest pending inbox.
No new schema, storage key, limits, permissions or service. No address,
gig, deletion, recurrence, shared-sync, optimizer or backup owner changes.
No workbook/router integration impact: existing exact source snapshot
and existing serializer unchanged; no new file, field, handoff or live
workbook send. Scope is local route-version creation only.

## Verification and recovery

Test both directions through real storage owner and selector callbacks,
including completed work, multiple exact Order IDs and Gig IDs, locked
standalone stop, other Day, pay, source timestamp, pending inbox, stale
basis, missing saved addresses, occupied target and empty source. Verify
source schedule and field marker, transient origin, no write on ordinary
switch, no optimizer request. Existing route return, completion and
deletion regression coverage retained. Full exact-head CI (baseline
1188 tests) and separate merge approval required.
Smoke on candidate: select Google Create from Basic on existing nine-stop
route, check nine stops and Not Optimized; switch back and check original
Basic; then explicitly request Google replan preview. If failure stop
and preserve source. Revert PR and retag 00138-vxj; both valid saved
versions remain readable by the old schema. No live data accessed or
modified; deployment is separate.

Focused regression: 207/207 passed, syntax and diff checks passed.
Full exact-head CI and live candidate smoke remain outstanding.

## CI follow-up

Initial full CI run 47247819683: 1188/1192 passed. Four failures were
legacy selector tests with obsolete source boundaries or missing busy-guard
fixture state. Corrected tests execute the actual busy-guard helper and
retain confirmation, cancellation, immediate populated switching and
no-write assertions. Added explicit busy-path regression. No runtime
change in this correction. Focused rerun passed; final full CI required.
