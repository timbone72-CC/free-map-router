# Reliability Packages 2–3 — consolidated release proposal

## Candidate and scope

This proposal contains the existing synchronization correction represented by
current `main` (the original `7df1bbd` change is superseded there),
the accepted fault-isolation correction `416f73a`, and the bounded field-start
mapping correction in the current working head. The protected `main` baseline
is `502080c`. Browser Package 1 remains partially completed and is preserved but
is not a prerequisite for this package.

No browser harness work, production access, workbook handoff change, new
infrastructure, new coordinator, new recovery system, permission change,
merge, or deployment is included.

## Package 2 result

`app.js` now allows one previously unknown Manual Job property to use the
existing shared address controller while a Replan Remaining preview is pending.
The authorization is scoped to that exact new stop and only for the duration of
its save. It still
blocks protected route addresses, Home/preferences, destructive route actions,
and every other active busy condition. The existing shared-address fixture
proved the former Manual Job save failure and the corrected independent save.

## Package 3 finding and correction

The existing route-device adapter rejected `fieldStart` unconditionally in
`references()`, including the `allowWork=true` path used by the unified route
runtime. A valid field-start route therefore failed with
`ROUTE_DEVICE_FEATURE_REVIEW` before its work-capable route payload could be
captured. An interrupted writer boundary then remained durable, so later
ordinary writes correctly failed closed with `LOCAL_WRITER_RECOVERY_REQUIRED`.

The correction allows `fieldStart` only through the existing work-capable
mapping path, while requiring `schedule === null` and retaining all existing
work identity validation. The legacy route-only mapping path continues to
reject field-start routes rather than silently dropping unsupported route
features.

## Changed surfaces

- `app.js`: Package 2 independent-address isolation.
- `fmr-device-route-sync.js`: Package 3 work-capable field-start mapping.
- Focused synchronization tests and the existing Package 2/3 records.

Permanent addresses, corrections, pins, Manual Work properties, independent
gigs, route work identities, pending queues, writer boundaries, receipts,
workspace scope and recovery evidence remain owned by their existing modules.

## Verification

Focused Package 3 suites pass, including the field-start mapping regression,
interrupted route/work recovery, shared-address synchronization, Manual Work,
and remaining-replan fixtures. The final complete repository suite and syntax
checks must pass once on the exact proposed head before review.

## Acceptance and rollback

Rollback is protected `main` at `502080c`. Field acceptance should use
fictional data in the approved candidate environment: apply a field-start
replan, allow the route write to be interrupted and resumed, confirm the route
converges without a feature-review error, save an unrelated Manual Job during
the recovered state, and confirm its address/property and independent gig
remain present. Verify route work IDs and writer-boundary state before and
after each interruption.
