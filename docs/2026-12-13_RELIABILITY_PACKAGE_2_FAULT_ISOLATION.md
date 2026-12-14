# Reliability Package 2 — fault isolation and recovery independence

## Scope and baseline

This package continues the isolated candidate at `7df1bbd` and is reconciled
with protected `main` baseline `502080c`. Browser Package 1 remains partially
completed; its harness and collected evidence are unchanged. No workbook
router handoff impact, production access, infrastructure change, deployment,
merge, or push is included.

The correction is limited to the existing `app.js` shared-address projection
owner and its focused regression fixture. It addresses an unrelated Manual Job
save being blocked while the operator has an unapplied **Replan Remaining**
preview open.

## Reproduced failure

The existing composed shared-address fixture set `pendingRemainingReplan`,
then attempted to add a previously unknown saved property through the actual
shared owner. The call path was:

`manual-gigs.js:submitManualGig` → `findOrCreateStop` →
`FMRSharedAddressControls.ensureLibraryStop`.

Before this package, `ensureLibraryStop` treated every
`routeProjectionBusyReason()` as a reason to reject the save, returning:
`Finish the current edit and connect before adding work.` The new Manual Job
was not part of either route, pending route, Day assignment, or protected
address set. This was an application coupling defect, not a fixture failure.

## Correction

`ensureLibraryStop` may now pass one previously unknown property through the
existing shared address controller while a replan preview is pending. The
owner grants a short-lived exact-stop authorization only around that new save;
existing address edits and deleted-address re-adds remain behind the normal
busy fence. `canProject` also requires the exact authorized ID to be outside
the protected route set, with no Home or workday-preference change.

Therefore:

- the independent permanent address/property save can proceed;
- protected route-address changes remain blocked;
- Home, preference, destructive route clearing, other busy operations and
  genuine route dependencies remain protected;
- no new coordinator, queue, recovery owner, schema, permission, or retry
  system was introduced.

## Focused evidence

The existing shared-address fixture now exercises the real controller with an
unknown independent Manual Job address during the pending preview. It verifies
the address is published, the local property remains present, and the preview
remains pending. The same fixture still verifies a protected route address and
route clearing are blocked during that preview.

Passing focused runs on this candidate:

- `tests/fmr-shared-address-sync.test.js`: 107/107
- `tests/manual-gig-ui.test.js`: 12/12
- `tests/manual-work-library-ui.test.js`: 11/11
- `tests/route-selection-clarity.test.js`: 4/4
- `tests/phase-2k-operator-replan.test.js`: 21/21

## Rollback and acceptance

Rollback is protected `main` at `502080c`. Before merge, run the complete
repository suite and syntax checks on the exact final head, then perform the
existing operator smoke check for: pending field-start replan, independent
Manual Job save, protected route-address conflict, and resume/cancel of the
replan preview. Browser Package 1 remains a separate partial evidence item;
this package does not claim browser or live-device acceptance.
