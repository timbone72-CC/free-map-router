# Candidate configuration baseline evidence — proposed, not approved

Date: 2026-12-08 Central. Owner-authorized Batch 1 consistency cleanup (D01/D10). No workbook/router integration impact. Ordinary development hold remains active.

## Historical reference recovered

The private recovery bundle identified in the December 7 verifier storage isolation closeout contains application-service.json, captured with candidate fmr-route-optimizer-pr294-eec4c75. It is a historical service snapshot, not an independently established approval of every configuration field. Target: free-map-router / us-central1 / fmr-route-optimizer.

Existing candidate transition and provisioning documents define staged authorization, isolated resources, protected owner identity, provider flags and version pins. They do not by themselves identify a complete approved configuration snapshot for PR #299. No separate exact configuration approval record was located in the searched private recovery records or retrieved earlier conversation evidence.

## Read-only comparison on December 8

The saved service and current PR #299 service matched in all compared service spec fields after excluding only container image fields, template revision name, and the separately compared traffic list. No differing spec paths were returned. Service labels matched; the only differing service annotation key was run.googleapis.com/operation-id. Production traffic was 100% on fmr-route-optimizer-00098-ln5 in both records, and the auth-candidate tag moved from PR #294 to PR #299. The comparison did not include IAM policy or effective permissions, external resource state, or independent approval of configuration values. No raw configuration or secrets were copied to GitHub.

## Disposition

Retain the private December 7 snapshot as a proposed historical reference, not a newly approved baseline. Review the exact private configuration against the applicable current candidate authorization and security requirements; separately account for IAM and external resource dependencies; establish a stable normalization/version and exact identity for owner review before recording approval. Do not substitute historical equality for approval or fabricate missing evidence.

No cloud mutation, tag movement, deployment, or merge. This record is documentation on the dedicated branch only; revert this record to undo the documentation change. Batch 1 remains open.
