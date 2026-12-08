# Proposed candidate baseline — bounded security review

Date: 2026-12-08 Central. Owner-authorized Batch 1 consistency cleanup. No workbook/router integration impact. Development hold remains active. This record neither approves a deployment nor changes existing security policy.

## Reviewed evidence

The December 7 private application-service snapshot, previously compared with the current PR #299 service, was inspected locally without publishing raw configuration, resource identifiers, or secret values. Requirements were taken from the candidate transition/provisioning records and verifier storage isolation closeout.

Observed in that historical snapshot:

- Candidate authentication and workspace authentication modes matched candidate; workspace authentication readiness matched confirmed.
- Workspace identifier was present; candidate source bucket setting matched the documented 64-hex format.
- Auth client secret version was a numeric pin other than version 1. The exact authorized version was not independently established by this check.
- Business mode was owner-migration, routing mode owner-offline, local owner attestation confirmed, and offline duration within the documented 1–1440 minute range.
- Offline private signing key and shared-sync key were configured through numeric-version Secret Manager references, not literal environment values. No literal value under the inspected credential-name patterns was found. This is a bounded name-pattern inspection, not an exhaustive secret scan.
- A runtime service account was configured; no duplicate environment variable names were found. Its identity and effective permissions were not certified by this inspection.
- Existing provider controls for permanent reads/writes, workbook inbox/handoff, rolling backup, resource isolation and legacy writer quiescence were present as names. Their values, effective enforcement and underlying resource isolation were not evaluated in this pass.

## Disposition and limitations

The selected static settings are consistent with documented candidate mode, offline lease bounds and secret-pinning requirements. This supports using the recovered snapshot as a proposed configuration-drift reference, not as an independent certification of the service's security or an authorization to release. The owner has not yet approved that exact reference. The previous comparison excluded container image, template revision name and separately checked traffic; existing IAM and external resource checks remain separate. No IAM, OAuth registration, Firestore ownership, Drive file claims, secret contents or provider resource isolation was tested in this pass. No security failure was established by the untested items.

Do not recreate the previously accepted verifier IAM correction or repeat its full 26-check suite merely to choose a drift reference. Before live execution, reconcile existing approval evidence for provider controls, runtime identity and resource isolation; investigate only missing or changed evidence. Preserve all existing security gates and the prohibition on production traffic changes. A controlled rollback and authenticated live evidence adapter remain unverified.

One read-only Desktop Commander call inspected the saved snapshot; no Cloud query, secret access, tag movement, deployment, permission change or merge occurred in this step. This record is documentation only on the dedicated branch; revert the record to undo it.
