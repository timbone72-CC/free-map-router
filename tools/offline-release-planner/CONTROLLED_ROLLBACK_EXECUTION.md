# Controlled rollback execution method

Status: prepared, not executed. Development hold remains active. This procedure is for a separately approved, isolated Cloud Run test service only. It is not authorization to modify FRN, create infrastructure, or change IAM. No isolated target has been selected or verified. Reuse an existing approved isolated target if available.

## Actual API operations

Use authenticated Cloud Run v2 GET on `projects/{test-project}/locations/{region}/services/{test-service}`. Before any request that could persist, confirm the exact approved test target and reject the FRN project/service. Confirm no production credentials, data, external write access, or production users; bind the operator identity to the test service only. Capture the service ETag, generation, observed generation, template, IAM evidence, immutable images, desired traffic and observed traffic. Require reconciliation complete and successful.

Use the existing zero-percent tag on a test revision and two already reachable, independently healthy test revisions. Establish exact application revision identity from the health response (e.g. K_REVISION) or authenticated request-correlated logs. Neither Ready nor an uncorrelated generic health response qualifies. If no independently reachable rollback target exists, stop; do not add tags or deploy merely to obtain evidence without separate approval.

For each move, GET again and compare all protected state with the expected state. Prepare a complete traffic array copied from that GET, altering only the revision field of the test candidate tag. Keep the baseline revision at 100%, both candidate targets at zero, all other entries identical, and use explicit revision allocation rather than latest. Retain the exact resource ETag.

Validate the following request first, without persisting:
```
PATCH https://run.googleapis.com/v2/{approved-test-service-resource}?updateMask=traffic&validateOnly=true&allowMissing=false
Content-Type: application/json

{
  "name": "{approved-test-service-resource}",
  "etag": "{fresh-etag}",
  "traffic": "{complete modified traffic array, as JSON array}"
}
```
The placeholders above describe the wire contract; the traffic member must be an actual array, not a string. Never send the template or an empty traffic array. Check the validation operation result. Before a separately authorized real move, GET again, recheck all state and use the same narrow mask with validateOnly=false and the fresh ETag. Never retry a failed/ambiguous mutation automatically; inspect the operation and resource first.

## Acceptance sequence

1. With fresh ETag E0, validate the rollback request. Confirm no change. Prove a deliberately stale ETag is rejected in a separately approved isolated test; do not assume validation-only exercises the same preconditions as persistence. If the real stale-ETag trial is accepted or changes routing, stop and mark the concurrency gate failed. Use only a candidate-only harmless reversal in this trial; no baseline traffic changes.
2. From known healthy initial candidate B, move only its zero-percent tag to known healthy A with a fresh ETag. Wait for operation completion and reconciliation. Require identical baseline routing, configuration and protected state; confirm tag target A and its exact application health.
3. With new evidence and fresh ETag, restore B. Repeat all checks. Keep A as a verified recovery option, but never automatically overwrite a concurrent change or an unknown outcome.
4. Preserve redacted operation IDs, ETag conflict result, revision-specific health, initial/intermediate/final desired and observed routing and authenticated audit events. Mark success only if both moves and stale-write rejection are proven and initial routing is restored.

A successful isolated trial would prove the mechanism only; it would not establish production rollback health or grant authority to change the live candidate. A separate review of fresh FRN evidence remains necessary.

## Execution availability

The existing GitHub workflow on main is verify.yml (contents read only, Node regression and syntax checks); it is not a Cloud executor. No new workflow or Cloud resource was created. A previously authorized Cloud execution channel and an approved isolated target are required before any live test. Desktop Commander remains prohibited without an explicit exception; do not use it to obtain this evidence.

## API references

- https://docs.cloud.google.com/run/docs/reference/rest/v2/projects.locations.services/patch
- https://docs.cloud.google.com/run/docs/reference/rest/v2/projects.locations.services
- https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration
- https://docs.cloud.google.com/run/docs/container-contract

The API documents ETag conflict detection, traffic-only update masks, and validateOnly. The actual stale-ETag enforcement and revision-specific health are unverified. No live test, deployment, merge, or additional offline suite was performed for this method.
