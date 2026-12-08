# Phase 2K — visible manual route insertion entry

Date: 2026-12-07 (Central). Level 2, approved manual-insertion usability scope, first narrowly bounded slice. Rollback baseline: `31784e3ba34be500d5c95c59abc43f2cf76d7c3b`.

## Problem and scope

The owner could not readily add a job during an active route. Existing saved-address insertion was buried inside Route tools & maintenance. Move its exact existing controls, once, into a native **Add Job to Current Route** disclosure in the existing driving actions. Explain the required Google Route selection, search/selection, Optimize New Stop Only, review/Continue/Cancel, and existing address/gig entry paths. The existing routeStatus already receives optimization feedback. Do not introduce a second handler or optimization algorithm. New address and exact manual-gig entry from the same flow remain separate follow-up work; do not imply address-only insertion creates a gig.

## Ownership and boundaries

- index.html: move the existing search, City/County, select and insertion button as an intact block; add only the disclosure and instructions. Other maintenance and driving controls, original IDs, default disabled state, scripts, cache pins and handlers remain unchanged.
- tests/google-route-insertion-ui.test.js and tests/google-insert-stop-filters.test.js: relocate only layout assertions to the new owner surface, enforce one of each original ID and preserve the default disabled state, separate whole-route optimization and existing status. All actual calculation, stale, field-origin, preview, cancel, commit, exact identity and filter behavior assertions unchanged.
- Reads/writes: no new runtime state, storage, API request, permission, service, workbook action or data owner. Existing explicit insertion continues to call the existing guarded writer. Opening the disclosure itself has no storage or route effects. No workbook/router integration impact.
- Risk: mobile discoverability, layout and control bindings; explicit text distinguishes Google/address-only eligibility from existing Manual Gigs. No change to Basic route, other Days, existing order, completion, current route identity, paid optimization behavior, or workbook handoff.

## Verification

Focused source/markup preflight checks performed before commit: exact moved control content (ignoring indentation), reconstruction of original HTML, unchanged existing IDs, unique controls, disabled guard, proper placement in driving section, original maintenance optimizer/feedback, driving status, filters and guidance. This is source-level verification only; Node focused/full suite and syntax checks on exact head remain required, as does independent preservation verification. No local Node checkout available; no Desktop Commander calls. No claim of live acceptance.

Affected smoke after approved candidate deployment: while parked with an existing Google route, open Add Job to Current Route on phone, search/filter/select eligible saved address, confirm the existing Optimize New Stop Only control; review then Cancel and verify no route write; use an authorized real new stop for Continue and verify existing relative order and progress. Basic must not silently switch or insert. New-address and paid-gig instructions must remain truthful. Do not use fabricated live work. Rollback by reverting this scoped PR and publishing the matching approved candidate; no data migration.
