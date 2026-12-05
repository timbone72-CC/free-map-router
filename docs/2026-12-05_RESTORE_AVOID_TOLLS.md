# Restore Avoid Tolls — Batch 1, slice A

Level 2 restoration of operator-approved PR #140 behavior, adapted to current route and field-origin contracts. Baseline: 2ca27cf2b98c8506084b545fa67bcd7629b562bf.

- Restore the existing device-local fmr_avoid_tolls setting, default ON, without rewriting route state.
- Carry both choices through browser, request validation, address resolution, Google vehicle modifiers and validated response acknowledgement.
- Keep Google map section, single-route, Start and Done/Next/Home links consistent with the setting; preserve field origins and section boundaries.
- Include choice in schedule freshness and guarded replan context. No silent reoptimization, route replacement, shared-storage migration, new permissions or paid calls.
- Preserve Basic ordering, locked insertion, exact work identity, completed work, backup/restore, deletion and synchronization.
- Owning files: settings, app, routing, Google browser/contract/provider/server, remaining-replan, HTML and asset version mapping; associated tests.
- Evidence: 127 existing focused tests, 9 restoration tests and 1221/1221 complete local suite passed.
- Rollback: redeploy the previous verified candidate or revert this change via protected PR. Acceptance: toggle OFF/ON, reload, confirm map links and an operator-approved Google calculation; no extra paid test route needed.
- Field-origin Garmin restoration and roadmap reconciliation are separate Batch 1 slices. The current independent Garmin probe supplies a field-mode flag but no confirmed field origin; it cannot establish valid origin provenance. Correct the independent fixture separately before relying on that check for the restored feature.
