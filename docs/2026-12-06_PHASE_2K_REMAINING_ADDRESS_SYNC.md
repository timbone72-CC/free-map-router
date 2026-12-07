# Phase 2K — Combined remaining shared-address synchronization

## Scope and risk

Level 3. Owner authorized a coherent combined batch after accepting PR #291
on the devices. Baseline main: 96ca21db7ffc6cde6f329642def21d16872e261d.
Existing route-reference guard still blocks ordinary canonical Home, Home By
and identity-correction updates, forcing route review even when the exact
same owner, generation, source and prior keys are verified. Local intent
paths also need to invalidate stale derived route facts before changing
these inputs. This is not authorization for new route synchronization or
a production release.

## Owners and protected behavior

- fmr-shared-address-sync.js: derive qualifying same-generation correction
  IDs and private-field classifications only from validated mapped
  snapshots/journal targets. Require unchanged source, all former address
  keys retained, no conflicting identity, and unchanged or valid stronger
  pin. Keep existing duplicate, generation, stale-revision, proof, receipt,
  authorization and pending-operation guards. No Home clear or manual-pin
  downgrade authorized. Canonical Home may be address-only as permitted by
  the existing Home editor. Home By is the existing general boolean, not
  the individual Day's saved times.
- route-history.js: reuse PR #291's exact-plan invalidation owner. Clear
  optimization status and schedule only in affected nonempty slots:
  corrected address/pin -> slots containing exact stop ID; Home -> both
  slots on all affected Days; general Home By -> Google slots only. Preserve
  order, work identity, field start, pending route, Day assignments and
  completion. Alias-only and unrelated edits leave timing unchanged. Save
  and verify derived-fact invalidation before persisting new inputs.
- app.js: local queued intents and incoming journal recovery share the
  existing local writers; retain busy guards and protect unsaved Home draft.
  Refresh displayed Home/preference/routes after verified writes. Retain
  genuine conflict review; use the existing bounded foreground/reconnect/
  periodic lifecycle to retry transient edit blocks. No new poll or service.
- google-route-browser.js: exact Home location and Home By flag join the
  existing in-flight freshness comparison; no extra paid requests.
- index.html / fmr-public-assets.js: exact cache versions; matching existing
  assertions only. Tests use the actual controller, app callbacks and
  route-history owners with independent approved-device fixtures.

No schema, new storage, identity, permissions, infrastructure, workbook
payload, producer, consumer, handoff ownership, API, dependency, retention,
or automatic optimization changes. Existing permanent correction record
sync and workbook alias resolution are unchanged; only the verified local
saved-address projection of a correction changes. No workbook/router
integration impact to the handoff contract or import/return implementation.
Fresh workbook reception, generation transition and unrelated conflict
isolation remain the next separate batch. Do not claim cross-system live
acceptance from these focused tests.

## Verification and rollback

Prior exact full CI 1250/1250. Initial focused run 160/162; one fixture
cloned an obsolete preference instead of reading the authoritative local
owner, and one conditional cache assertion retained the old pin. Corrected
both, reran the affected shared-address/UI files 86/86, then two further
edge tests passed. Final grouped focused tests passed 224/224 with zero
failures or skips; syntax and diff review passed; full exact-head CI, independent preservation
and explicit operator pre-merge approval remain mandatory.

On invalidation failure no changed input is persisted. On interrupted
input write after invalidation, keep conservative Not Optimized status and
durable pending intent/journal; retry idempotently. Ambiguous identity,
source change, pin downgrade, unresolved competing edits and lost authority
remain blocked. A transient open edit/replan preview does not require
clearing the plan. No forced automatic Google optimization.

Candidate device acceptance: use a disposable routed test address and
reversible settings. On one approved device correct its address retaining
old alias and pin, change Home By, and on a disposable test Home setup
change Home. Sync second device; verify both orders, exact work IDs, Day
context and completion retained, only affected timing withheld. Restore
test inputs explicitly. Do not alter a real work address or delete work
merely for testing. Previous verified candidate pr291-41f9519 is rollback
point; revert through the existing protected PR path, or restore that
verified candidate image if needed. Production traffic stays unchanged.

## Exact-head CI correction

Initial complete CI run 47733258331: 1258/1259 passed; the
route-originated shared address save test did not resume synchronization.
Reproduced the failure locally. Its VM harness omitted the now-required
route-history owner and did not persist an actual Route Plan. Supply the
real module and an optimized two-slot fixture, retaining every original
editor/navigation/membership assertion and additionally verifying that
both orders and work identities survive and stale optimization is cleared.
Focused route-card suite 7/7 passed. No production runtime changes in
this correction; exact corrected-head full CI and preservation remain
mandatory.
