# FRN Phase 2K Package 4A — Pause and Resume

## Implementation report

Status: implemented on branch `phase-2k-4a-pause-resume`. No deployment or
merge was performed.

### Authorization and scope

This work follows the owner-approved bounded Package 4 plan in
`docs/FIELD_WORK_EXPANSION_PLAN.md`, after PR #320 merged. It implements
Package 4A only. PR #320 and verifier optimization remain closed.

Package 4B, Package 4C, GPS tracking, new infrastructure, Google optimization
charges, workbook changes, deployment, and merge are out of scope.

### Delivered behavior

FRN now provides Pause Route and Resume Route controls for an unfinished active
route. Pause state persists across closing and reopening FRN through a
device-local preference containing only the preference version, active `planId`,
active `dayId`, and pause timestamp.

No route contents, stop copy, or obsolete navigation destination is stored.
Resume rereads the current authoritative Route History and uses its current
unfinished route.

While paused, FRN prevents new navigation launches, including single-route
Google Maps opening, Start Navigation, Done & Navigate Next, and numbered map
links. The UI explains that FRN cannot pause navigation already running in
external Google Maps. Deliberate Mark Map Complete actions remain available.

The local pause marker is discarded automatically when the active plan or Day
changes, the route is replaced, a route restore succeeds, or the active Day
has no remaining Google or Basic route stops. A failed restore leaves the
existing pause marker untouched.

### Ownership and preservation

`app.js` owns pause-state validation, navigation guards against the current
persisted Route History, and route presentation.
`index.html` owns the two controls. Existing Route History, Route Plan,
completion, Google/Basic route, Day, replan, Heading Here, synchronization, and
rolling-backup owners remain authoritative and unchanged.

There is no workbook/router integration impact. No workbook handoff, route
schema, backup schema, shared route store, permission, or infrastructure change
was introduced.

### Changed files

- `app.js`
- `index.html`
- `tests/phase-2k-pause-resume.test.js`
- this implementation report

### Verification

Focused verification passed:

- 10 affected test files, 10 passing;
- `node --check app.js`;
- root JavaScript syntax checks;
- `git diff --check`.

The complete repository suite was not repeated locally, consistent with the
requested focused development workflow. `tests/fmr-public-assets.test.js`
could not load because the worktree lacks the existing
`@simplewebauthn/server` dependency; no dependency or lockfile change was
authorized. Mandatory GitHub CI remains the final complete-verification gate.

### PR #321 corrective commit

GitHub Actions run `48673875489` reported 14 failures from the first PR head:
eight exact `app.js` asset-pin assertions still referenced `3.36.30`, and six
test harnesses did not provide the new pause helpers. The corrective commit
updates those eight assertions to `3.36.31`, adds `navigationRoutePaused() =>
false` to the five existing navigation harness paths, and adds the existing
no-op `clearNavigationPauseState` owner stub to the workbook-start harness.
No pause behavior or production route logic was bypassed or weakened.

The ten affected focused test files now pass, including the Package 4A
behavioral suite and the active-route storage path. Root JavaScript syntax
checks and `git diff --check` also pass. This corrective commit is the only
additional commit for the existing PR.

### Rollback

The rollback point is pre-change commit `2fdc3f5` (merged PR #320). Before
merge, abandon or revert this branch to that protected base. The new marker is
device-local and is ignored by the prior runtime.

### Operator acceptance

1. Open an unfinished route and tap **Pause Route**.
2. Close and reopen FRN; confirm **Resume Route** is available and navigation
   controls are blocked.
3. Confirm FRN states that external Google Maps navigation cannot be paused by
   FRN.
4. If needed, use **Mark Map Complete** as the deliberate completion-only
   action while paused.
5. Tap **Resume Route** and confirm FRN uses the current first unfinished stop.
6. Confirm changing Day, replacing/restoring the plan, and completing the
   route do not retain an obsolete pause state.
