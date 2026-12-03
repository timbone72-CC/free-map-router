# Phase 2K — Separate field origin and Home destination

**Status:** Implementation slice 2K-A; no operator-facing replan action yet.
**Class:** Level 3 (routing request contract and shared routing primitives).
**Rollback baseline:** 7195068f305981a1add96e3d548a49ae9f589e06

## Problem and scope

Existing Basic order, distance and Maps section calculation assume Home at both
ends, as does the Google optimization backend. Allow an explicit field origin
without altering existing callers or their Home-to-Home results. This is the
endpoint foundation for the approved active-Day-only Replan Remaining From Here
feature, not the complete workflow.

- routing.js: optional origin in existing Basic optimization, distance and map
  section functions. Destination remains Home. Existing signatures remain valid.
- google-route-contract.js: optional coordinate-only origin, normalized and
  range checked; explicit invalid values fail closed. No origin field for legacy
  callers. Do not combine origin with the order-lock insertion flow.
- google-route-browser.js, google-route-server.js, google-route-provider.js:
  propagate origin through request validation and address resolution to the
  vehicle start; keep Home as the end. Existing auth, limits and traffic model
  remain unchanged.
- index.html: version pins for the three changed browser modules.

## Boundaries and risks

Reads request coordinates, stop selection and existing service/timing inputs.
Writes no route history, backup, planning assignments, completion, GPS or
workbook data. No storage schema or permission changes. Existing 100-stop
request ceiling, exact response ID validation, provider limits and authorization
remain in force. Origin is not a shipment or a stop. No new automatic requests.
No UI caller emits origin in this slice; stale-plan checks and actual departure
time, preview/apply, GPS choice, origin persistence, completion-safe map section
ownership and current-plan revision handling belong to the next integration
slice. Do not expose a replan action before those protections exist.

No workbook/router integration impact. No live data or credentials accessed.

## Verification and rollback

Focused coverage exercises unequal endpoints, unchanged legacy behavior,
coordinate rejection, insertion refusal, browser-to-server-to-provider
propagation with deterministic address resolution, exact stop coverage, and
connected map sections. Use local fixtures; no paid Google calls. Final full
suite and root syntax checks required on the exact PR head. Smoke ordinary
Basic and Google routing on the candidate before declaring the runtime usable;
field-origin live smoke is deferred until an operator action exists.

Revert the PR to the rollback baseline and deploy matching browser/backend
versions if necessary. No migration or data repair is needed. If any focused
test fails, stop before committing/pushing and correct the failure. Full CI and
explicit Level 3 pre-merge operator approval remain required.
