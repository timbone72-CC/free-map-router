# PR #299 candidate release and rollback evidence

Date: 2026-12-08 Central. Batch 1 consistency cleanup (D01/D10), explicitly authorized by the owner in the continued conversation. Development hold remains active. This is an evidence record, not authorization to execute a release, move a tag, or lift the hold. No workbook/router integration impact.

## Observed historical release

- PR #299 merged at 05:08:50 UTC; tested PR head `a933731a97156512aaa18798912f9184f3dd506f`, merged commit `e8103e0afdc6ef2251b32eda190d2e86697e4b6f`. GitHub returned successful CI run 47990911673 and preservation success for the tested head.
- Cloud Build `6cd6eedc-75ee-49b3-8dee-8cd58b6578a6` succeeded for the merged commit, finished 05:11:09 UTC. Build results.images was empty; the commit-tag registry lookup is required.
- Cloud Run audit records at 05:19:48–05:20:07 UTC show creation of named revision `fmr-route-optimizer-pr299-e8103e0` using immutable digest `sha256:0e823462504257f41d9c79879d4def780d7f64969a141af5fc6cd39704a00a1e`, then transfer of the `auth-candidate` tag from `fmr-route-optimizer-pr298-7df936d`. Production remained 100% on `fmr-route-optimizer-00098-ln5`.
- A prior PR #294 release log showed a safe stop on unapproved configuration drift, not a successful release.

## Subsequent read-only Cloud checks

Project free-map-router; region us-central1; service fmr-route-optimizer. These are observed results from the earlier read-only queries on December 8, not raw authenticated exports or a current authorization.

- Exact merged-commit Artifact Registry tag resolved to the recorded digest; named PR #299 revision reported Ready and the same resolved image.
- Comparing previous/current candidate revision specs after removing container image fields returned equality, with no differing top-level spec keys or revision annotation values. This establishes continuity of the compared fields, not independent approval of the entire configuration or IAM.
- Both named revisions reported Ready. The previous candidate had an immutable resolved digest, independently found in Artifact Registry. No direct previous-revision tag existed.
- HTTP GET of the current auth-candidate tagged URL's /health returned 200 and the expected service/ok response. The response did not identify the exact revision; before/after Cloud Run traffic queries associated the same URL with PR #299. This is not direct revision identity in the HTTP payload.
- Before and after the health probe, production was 100% on the original production revision, and auth-candidate remained on PR #299 at zero percent. No tag change, deployment, permission change or rollback was performed. No direct previous-candidate application health check was possible with the existing routing.

## Offline rollback verification

On the local isolated runner, `python3 -m unittest -v` in this tool directory passed 5/5 test methods (planner 3, identity adapter 2), including all modeled release phases, failed activation followed by modeled rollback, rejection of incorrect rollback tag or failed rollback health, and identity/stop conditions. All six original files were matched to their GitHub blob hashes on this branch before recording this evidence. Tests use simulated configuration, image and health inputs; the identity adapter uses selected captured historical fields. No Cloud command or actual rollback is exercised by these tests.

## Outstanding stops

- Obtain independent owner-approved canonical configuration baseline, and establish an authenticated, fresh evidence source with exact-head check provenance and chronology.
- Integrate live evidence acquisition/normalization safely, including exact revision health evidence; a tag-only health response is not equivalent to a self-identifying revision response. Do not substitute Ready for application health.
- Establish complete rollback prerequisites, guard against concurrent routing/configuration changes, and verify a controlled rollback in a separately approved safe environment before use on the live candidate. Do not add a tag or move production traffic merely to collect evidence.
- No executor exists; current code is an offline planner and identity-normalization prototype. Do not treat the record as an executable or accepted release utility. Batch 1 is not closed, and the development hold remains active.

This step adds only this evidence record to the dedicated branch; rollback of this documentation change is removal/revert of this record on that branch. No main merge, live deployment or DC calls in this step.
