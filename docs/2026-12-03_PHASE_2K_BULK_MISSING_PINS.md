# Phase 2K-H — bulk missing map pins

**Class:** Level 3 — explicit batch operation saving automatically resolved
pin fields through the existing shared-address mutation path.
**Baseline:** 3ee8743087b5aae078f7a52b8e6bfe9b534d7f91.
**Candidate baseline:** fmr-route-optimizer-00132-dkt.

## Operator request and scope

After accepting the nearby-address picker and map-pin filters, the operator
requested a way to locate multiple missing pins without editing every saved
address individually. The operator authorized implementation of a separate
bulk pin selection and lookup flow using existing Geoapify and shared saves.

Saved Addresses has Find Missing Pins. Its dialog includes only addresses
needing automatically eligible pins within the current address filters.
Selection is independent of route checkboxes. Select individual addresses,
select all (up to 100), or clear. Explicit Find and save selected pins
authorizes the batch. Cancel during lookup discards staged address updates;
once a save starts, cancellation is disabled until its result is known.
Progress and the final result are visible in the dialog and on Saved Addresses.

## Data and safety boundaries

- The 100-address limit matches the existing shared operation limit. Larger
  lists can be processed in further explicit batches. Nothing is selected
  automatically on opening the dialog.
- A saved Geoapify key and internet connection are required. Use the existing
  rate-limited sequential Geoapify lookup, with no automatic retries.
  Strict requests use a 15-second abort timeout where the browser supports
  AbortSignal.timeout. Provider unavailability stops further requests;
  successful staged matches can still be saved.
- Require a building-level US result, matching house number, full-match
  rank and overall confidence of at least 0.95. When supplied, building,
  street and city confidence must also meet that threshold. These are
  deliberately conservative operator-workflow thresholds, not a guarantee
  of rooftop accuracy. Reject missing or invalid coordinates, weak matches,
  street-only results and unsupported address forms for manual review.
  Geoapify fields are documented at
  https://apidocs.geoapify.com/docs/geocoding/
- Legacy cached coordinates lack match evidence and are not used for strict
  automatic acceptance. Accepted lookups use the existing geocoder cache;
  cancel discards saved-stop changes, not provider requests already made or
  ordinary geocoder cache entries. Geoapify requests consume its normal
  allowance, not Google routing requests.
- Valid pins and all manual pins (including malformed manual records) are
  never eligible. Recheck exact original address record before lookup and
  again before staging the save. Recheck current persisted address list
  before submitting. A changed or removed record is not overwritten.
- Normalize only the accepted latitude/longitude/pinStatus update. Preserve
  IDs, aliases, addresses, sources, labels, notes, route selection, pending
  work, day assignments, completion status and exact Order/Gig IDs.
- Use one existing saveSharedStopList call with the expected complete
  previous list. Its existing shared controller performs revision/field
  checks and durable queueing; the legacy local-only path remains intact.
  No new shared schema, permissions, storage owner, route operation or
  background task. Pause automatic projection while a lookup is running
  and resume through the existing sync queue after the save attempt.
  A local save is not a claim of remote synchronization; existing protected
  route and pending-review behavior remains unchanged.
- Uncertain results remain available in Needs pin. Save failures are
  explicitly unconfirmed and direct the operator to existing sync review;
  do not automatically retry or overwrite a concurrent manual correction.

No workbook/router integration impact: only existing saved-stop pin fields
are changed; no workbook handoff producer/consumer or work identity changes.
No actual provider requests or live address mutations during implementation.

## Ownership and verification

app.js owns selection/dialog state and the existing save boundary;
geocoder.js owns strict match validation and existing provider throttling;
index.html owns markup; fmr-public-assets.js and cache-pin test updates
protect consistent online/offline releases. No new runtime dependencies.

Focused initial checks 42/42, final targeted bulk/geocoder/shared-controller
checks 42/42, expanded focused checks 152/152, changed runtime syntax and
diff checks passed. Tests use synthetic addresses and mocked providers;
shared-controller test uses the actual queue and sync engine, checks one
pin-only operation with two updates, and verifies manual pin protection
and work references. Full exact-head CI and live device verification remain
required. Baseline full suite 1147 tests, expected 1155 after eight new tests.

Smoke: on a device with the updated candidate and Geoapify configured,
filter Needs pin, open Find Missing Pins, select two known missing-pin
addresses, verify route selection is untouched, confirm lookup and compare
returned pins to the actual properties. Check the successful/remaining
counts, existing sync status and second device after sync; ensure uncertain
results still need review and manually saved pins are unchanged. Test
cancellation using synthetic or safe records before committing a batch.

Rollback: revert this PR and deploy the previous compatible candidate
00132-dkt. Reverting code does not undo successful address saves. Review and
correct individual erroneous pins through the existing edit workflow;
never blindly restore a stale shared-address snapshot. If lookup or save
fails, stop the batch and inspect existing sync status before another attempt.

Explicit Level 3 pre-merge approval: outstanding.
