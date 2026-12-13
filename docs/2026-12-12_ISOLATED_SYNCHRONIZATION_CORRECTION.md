# Isolated synchronization correction and verification — 2026-12-12

## Scope and authorization

Owner-authorized consolidated sandbox work package: correct the demonstrated
Field Route Navigator route-replacement and workbook-synchronization lifecycle
failures, preserve permanent information and genuine independent work, and
verify only against fictional isolated devices and backend state. No deploy,
merge, push, Cloud Run, IAM, repository-protection, Google Drive, workbook,
production database, or real account action was performed.

This is a Level 3 operational synchronization correction because it changes
automatic route adoption and recovery-boundary disposition. The prior working
commit and rollback point is `e1156751ffa893f25021a7c23e4117a682f747ce`.
No workbook/router integration impact: the correction changes internal active
route receipt and projection ordering; it does not change the workbook inbox,
export, route-order return, schema, file names, or handoff ownership.

## Baseline and reproduction

The checkout was detached at `e1156751ffa893f25021a7c23e4117a682f747ce`,
which is the revision identified by the incident and the current application
baseline. Existing sandbox evidence also records that this revision contains
the prior confirmed-address-receipt and route-supersession work.

The existing composed fixtures reproduced the relevant failure boundary:

- An interrupted or pending local route operation stopped a receiver before it
  evaluated a newer shared route, returning `ROUTE_DEVICE_LOCAL_BOUNDARY`.
- A confirmed address receipt could be held behind local writer recovery;
  the UI reconciled it only when the boundary kind was `route-slot`.
- The same actual configured runtime successfully published a fresh workbook
  replacement when the local boundary and pending preview were clean. This
  isolated the defect to lifecycle ordering and over-broad boundary gating,
  not to the shared transport or route publication endpoint.

The browser investigation remains limited by the sandbox: Chrome/Firefox were
present, but no Playwright/Puppeteer package was available and direct headless
Chrome exited with a restricted-container crashpad permission error. No live
browser profile, network, Drive file, workbook, or account was used.

## Correction

`fmr-active-route-runtime.js` now gives a receiver with a `route-slot`
boundary one opportunity to evaluate a newer route before replaying the old
write. If no newer route is available, the existing exact recovery path is
unchanged.

`fmr-unified-work-runtime.js` accepts this exception only when all of the
following are proven:

- the shared revision is newer;
- the incoming route has no pending preview and has a distinct active plan;
- the boundary before-image matches the acknowledged local basis, including
  the existing bounded superseded-workbook planning exception; and
- independent gig rows remain exact.

Only after that proof does the runtime dispose of the obsolete temporary
route-slot boundary and run the existing projection, authoritative readback,
generation checks, and commit. Other boundary kinds, unproven local changes,
pending work, changed completion, changed route identity, changed work
metadata, missing generations, and unresolved receipts remain review-gated.

`fmr-shared-sync-ui.js` now attempts the existing confirmed-address-receipt
reconciliation for any local writer boundary. That controller already
accepts only an exact confirmed receipt and keeps unconfirmed queue entries,
projection journals, permanent data, and unrelated route work protected.

## Evidence

Before correction, the targeted receiving-device path stopped at
`ROUTE_DEVICE_LOCAL_BOUNDARY` before the newer route was evaluated. After
correction, the configured three-device fixture passes with a receiver holding
an interrupted route-slot write; the fresh route is adopted automatically,
the obsolete boundary is cleared only after proof, and the existing receiver
readback assertions pass.

Focused final verification:

```text
node --test tests/fmr-active-route-storage.test.js tests/fmr-active-route-runtime.test.js tests/fmr-active-route-sync.test.js tests/fmr-shared-address-sync.test.js tests/fmr-shared-sync-ui.test.js tests/fmr-shared-sync-queue.test.js tests/frn-route-supersession.test.js
7 suites passed; 0 failed; 0 skipped.
```

The required complete `npm test` run was attempted once on the final runtime
head and stopped at `tests/avoid-tolls.test.js` because the sandbox checkout
does not contain the installed dependency `@simplewebauthn/server`. No network
or dependency installation was attempted. This is an environment limitation,
not a passing full-suite result.

The passing configured fixture verifies automatic fresh-route publication and
adoption across three isolated devices, old completion retirement, pending
preview handling, exact workbook IDs, route-order consistency, preservation
of unrelated manual gigs and planning records, stale-preview refusal, and
restart-safe route writer behavior. The new UI regression verifies confirmed
address receipt reconciliation behind a non-route-slot writer boundary.

The existing suite also covers queue durability, offline/reconnect behavior,
address generations, route timing invalidation, route supersession, and
protected independent work. No claim is made here that an actual browser UI
click sequence or the real workbook-to-Drive handoff was completed; those
remain live/integration acceptance work requiring an authorized environment.

Home-address independence was not newly exercised in a browser. The runtime
change does not read or write Home and preserves the existing Home/timing
guards; a no-Home versus configured-Home browser acceptance check remains
outstanding.

## Changed files

- `fmr-active-route-runtime.js` — order route-slot receiver evaluation ahead
  of obsolete route-write recovery.
- `fmr-unified-work-runtime.js` — add the bounded, acknowledged-basis proof
  and disposition for a superseded temporary route-slot boundary.
- `fmr-shared-sync-ui.js` — reconcile an exact confirmed address receipt for
  any existing local writer boundary.
- `tests/fmr-active-route-storage.test.js` — extend the configured three-device
  replacement scenario with an interrupted receiver route-slot write.
- `tests/fmr-shared-sync-ui.test.js` — cover receipt reconciliation behind a
  compound writer boundary.

No schema, permission, service, timer, infrastructure, workbook, permanent
address owner, gig identity, or backup format was changed.

## Scenario status

| Scenario | Sandbox result |
|---|---|
| First workbook route and automatic receiver adoption | Passed in existing configured three-device fixture; browser UI not available |
| Shared route progress | Passed by existing cross-device completion assertions |
| Replacement route with obsolete receiver route write | Passed after correction |
| Offline receiver reconnect | Existing durable/reconnect fixtures passed; no browser context |
| Pending local work versus newer route | Proven only for the bounded route-slot case; genuine unrelated work remains review-protected |
| Permanent information preservation | Existing gig/planning/address-generation preservation checks passed |
| Interrupted operation and restart | Existing writer-boundary and queue recovery checks passed |
| Home configured/unconfigured | Not newly browser-verified; remains an explicit limitation |

## Review and rollback

The correction is reviewable on the local branch `codex/isolated-sync-correction`.
The prior working commit is the rollback point. Revert the local patch or
restore `e1156751ffa893f25021a7c23e4117a682f747ce` in an owner-approved review
workflow; do not clear queues, boundaries, route state, backups, or shared
records to force acceptance.

The live application and infrastructure were not modified. No merge, push,
deployment, or production promotion was performed.
