# Live candidate rollback evidence — 2026-12-08

Status: rollback and restoration demonstrated; concurrency acceptance FAILED. Batch 1 remains open. Development hold remains active.

## Scope and source

Owner authorized the temporary tag test and subsequently the live candidate rollback test. Evidence below is from owner-supplied terminal output from authenticated gcloud/API commands. This record does not claim an independent fresh cloud read by the assistant. No additional Cloud writes, DC calls, deployment, or merge are authorized by this record.

Target: free-map-router / us-central1 / fmr-route-optimizer. Production revision fmr-route-optimizer-00098-ln5 at 100%; candidate tag auth-candidate normally points to fmr-route-optimizer-pr299-e8103e0. Rollback target fmr-route-optimizer-pr298-7df936d.

Approved normalized service configuration SHA-256: 325beff4fb1358c1c582efb0b8871532e1538e4ce859d92983f6d454dcfb3820.

## Temporary tag test

Initial validateOnly operation polling returned HTTP 404. Validation success was not established; subsequent traffic read showed original routing. Owner approved proceeding without that dry-run step. The real traffic-only temporary tag test succeeded and the tag was removed. Original traffic and configuration checks passed.

- Tag/probe: rollback-test-0db14e46
- Add operation: 30bc5d30-e8d1-4a28-8fed-21b4c69caea7
- Remove operation: 6cd905bc-b7ce-4d4d-b019-fbd50003b230
- Request log: 2026-12-08T20:55:36.577467Z, fmr-route-optimizer-pr298-7df936d, HTTP 200.

## Actual rollback and restoration

Probe: rollback-88b2809b4511. API requests used updateMask=traffic and allowMissing=false.

| Phase | UTC request log timestamp | Exact revision | HTTP |
| --- | --- | --- | --- |
| Before | 2026-12-08T20:59:28.723919Z | fmr-route-optimizer-pr299-e8103e0 | 200 |
| Rolled back | 2026-12-08T20:59:46.911075Z | fmr-route-optimizer-pr298-7df936d | 200 |
| Restored | 2026-12-08T21:00:03.719147Z | fmr-route-optimizer-pr299-e8103e0 | 200 |

Rollback operation: 0649ceb6-9286-43a7-81a1-f99309c91ba8.
Restoration operation: 7bcd04c8-43a3-44ed-b3f8-a6b97604528b.

The script verified desired and observed routing at each checkpoint, approved configuration fingerprint, unchanged template and service identity, and HTTP application health. It reported original candidate restored, production traffic unchanged at 100%, configuration verified. These are sampled checkpoints, not proof of uninterrupted traffic or full functional coverage.

## Failed concurrency gate — binding stop for this proposed method

The restoration request intentionally submitted the pre-rollback ETag after observing a different current ETag. The API accepted the request and restoration completed. The script correctly exited with failed overall acceptance. This establishes that the tested traffic-only request cannot be relied upon to reject stale ETags; it does not establish behavior of every Cloud Run API operation or the cause of non-enforcement.

Do not repeat the successful rollback/restoration or use the proposed ETag-only method as an accepted concurrency guard. Prior offline simulations and procedural proposals do not override this live finding. Determine whether an existing release authority can serialize all relevant writers, or whether another documented and demonstrably enforced precondition is available. Read-only review first; no new infrastructure or IAM changes authorized. Any actual concurrency trial must be separately scoped and approved. Do not replace an atomic precondition with a mere read-then-write comparison and claim equivalent protection.

Exact revision health, rollback and restoration are demonstrated within the tested scope; full application functionality, concurrency safety, and overall Batch 1 acceptance remain unverified. Do not lift the development hold.
