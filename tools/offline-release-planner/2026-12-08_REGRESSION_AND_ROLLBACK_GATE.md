# Full offline regression and controlled rollback gate

Tested commit: da4b368dabc43827dd4a1305f84b9cc62fa53814.

On December 8, 2026, the isolated Python runner reconstructed the eight Python modules/test files plus the rehearsal test module and approved configuration reference from the GitHub connector. All ten local Git blob hashes matched the tested commit tree. The command `python3 -m unittest -v` ran 23 test methods, with zero failures or errors: planner 3, identity 4, reconciliation 3, combined procedure 6, rehearsal 7. No DC or Cloud calls. This covers the existing offline unittest suite, not execution of the authenticated Cloud collector against live infrastructure.

## Controlled rollback gate

No live action is authorized by this record. Before a separately approved controlled rollback in an isolated safe environment:

1. Collect fresh authenticated GitHub and Cloud evidence, including source/installation binding, exact head and merge checks, immutable images, and approved service configuration fingerprint; independently verify permissions and external isolation.
2. Establish exact-revision application health for both rollback targets; Ready and a generic tagged health response are insufficient.
3. Establish a real concurrency guard supported by the Cloud API, and a recovery path if the expected state changes. The in-memory generation guard is only a model.
4. Capture initial production revision and routing, and the candidate target; require 100% unchanged production and candidate-only zero-percent traffic throughout.
5. Only after independent approval, test candidate-only rollback and restoration with fresh state checks before each mutation, revision-specific health afterward, and stop on unexpected state or health failure. Preserve actual audit evidence. Do not change production routing, IAM or service configuration to make the test pass.

Remaining blockers: no live executor or controlled live rollback proven; current Cloud state and exact rollback target health are unverified in this step. Do not lift the development hold or close Batch 1 based on these offline tests alone.
