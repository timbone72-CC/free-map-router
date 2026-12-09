# Free Map Router Agent Guardrails

This repository publishes the live app from `main`. Every human or automated
agent must use these guardrails before changing application behavior.

## Owner-directed development hold — released 2026-12-08

The owner accepted the recovery audit and its five documented deferments in
PR #306, then explicitly approved lifting the hold. PR #307 recorded that
decision in the [recovery audit](docs/2026-12-08_DEVELOPMENT_PROCESS_CONSISTENCY_AUDIT.md)
and the [roadmap](docs/FIELD_WORK_EXPANSION_PLAN.md). The temporary hold is
released only upon the protected merge of this isolated AGENTS.md amendment.

After that merge, resume the last approved roadmap scope under the existing
contracts. Review the current acceptance ledger and affected feature ownership
map before changing behavior. The five accepted deferments remain open work,
not proof of runtime acceptance or permission to waive a requirement. Reuse the
existing draft and verified release procedures rather than rebuilding them.

Existing risk classification, required approvals, independent preservation,
tests, protected merges, security, data protection and release safeguards
remain mandatory. Cite the owner's authorization and exact scope in the change
record; stop if scope or required evidence is missing. Ordinary application
use and urgent operational repairs remain available under these safeguards.
Limit emergency scope to restoring safe operation, without unrelated changes
or bypasses. This instruction authorizes no live release, production promotion,
new permission, service, feature removal, or automatic draft merge.

The historical hold and closure evidence remain in the audit and roadmap.
No technical merge protection or verifier authority is changed by this
documentation amendment.

## Engineering signature v1.0 — controlled adoption pilot

Owner-approved foundational principles (2026-12-05):

- Simplicity first: build the smallest useful, maintainable solution.
- Application independence: keep product boundaries and data ownership clear;
  integrations remain optional and authorized.
- Reuse before rebuilding: evaluate compatible, tested code and its licensing,
  security, dependencies and suitability before creating replacements.
- Preserve what works: protect existing functionality, contracts and required
  verification. Never weaken a gate to make a change pass.
- Evidence over assumptions: verify actual source, tests and observed results;
  report failures, unknowns and limitations accurately.
- Cost awareness: avoid unnecessary infrastructure, processing and repeated
  tests without sacrificing required verification.
- Security and recovery: protect permissions, data integrity and recoverability;
  keep secrets and private data out of shared files.
- Owner control: work within authorized scope and existing approval rules.
- Learn from failure: preserve verified corrections, regression evidence and
  reusable lessons.

Use meaningful, reviewable, verified batches. Preserve the existing inspection
workbook until a replacement is verified, reconciled, accepted and explicitly
authorized for transition. This does not authorize changes to the workbook.

These local instructions contain the approved foundational subset. All existing
FRN contracts, change classes, approvals, tests, independent preservation
verification and merge protections remain in force. No external repository
access, new service, new verification rule or code-library dependency is
required. If requirements conflict, stop the affected action and report the
conflict rather than weakening a protection. Do not treat planning documents
as authorization. A future shared-policy revision requires reviewed adoption.
Instruction adoption is not evidence of automatic enforcement.

## Mandatory contract read

Before changing runtime code, tests that define runtime behavior, deployment
configuration, or the app's data contract, read:

1. `CONTRACT.md`
2. `CHANGE_CONTROL_CONTRACT.md`
3. the relevant sections of `REGRESSION_CHECKLIST.md`
4. `TESTING_CONTRACT.md`
5. `INTEGRATION_CONTRACT.md` when the change may touch the workbook handoff
6. `SINGLE_OWNER_MULTI_DEVICE_CONTRACT.md`

Documentation-only edits must still read the document they change and the
change-class rules below. No one may treat `main` as an experiment surface.

## Choose the smallest honest change class

### Level 1 — low risk

Examples: documentation, comments, test wording, noninteractive copy, and
appearance-only changes that cannot alter state, controls, stored data, route
order, imports, or exports.

Use a short change record and a branch. Documentation-only changes require diff
and contract review, not runtime tests. A Level 1 runtime change uses focused
coverage while developing and one final runtime verification before merge. Do
not require Level 3 paperwork for a Level 1 change.

### Level 2 — normal feature or fix

Examples: route labels, numbering, controls, Garmin names, import parsing,
Google Maps behavior, and normal page interactions.

Record the problem, scope, owning files, protected behavior, focused tests,
rollback point, and affected smoke check. Run focused tests during development,
then the complete automated suite once on the final runtime head before merge.

### Level 3 — high risk

Examples: storage schemas, migrations, deletion, automatic writes, Drive or API
permissions, route-algorithm replacement, deployment changes, and anything that
could broadly lose data or disable the app.

Use a detailed impact record, realistic fixtures or a safe test environment,
explicit rollback steps, focused development tests, one final complete automated
verification, and explicit pre-merge operator approval.

When uncertain between two levels, use the higher level. Do not classify a
change as high risk merely because it is important.

## Authorization without repeated permission loops

- The user's request and approval authorize the documented scope.
- Do not ask for the same approval again after implementation when the scope has
  not changed.
- Ask again only when scope expands, assumptions prove false, or Level 3
  pre-merge approval is required.
- Contract findings and adjacent defects are not automatic authorization.

## Periodic scope resynchronization

Owner-approved 2026-12-09. Use a lightweight scope checkpoint:

- At the beginning of each new development conversation.
- After each consolidated work package, before starting the next.
- After three consecutive correction attempts on the same issue, before
  another attempt.
- Before expanding scope or introducing another component.
- When an unexpected blocker changes the development direction.

At each checkpoint, reconcile the current AGENTS.md, authoritative roadmap
(`docs/FIELD_WORK_EXPANSION_PLAN.md`), applicable contracts, current acceptance
ledger and exact work checkpoint against the owner's authorized objective.
Confirm protected behavior, accepted deferments, completed evidence, outstanding
gates, and tool/resource limits. Reuse current verified evidence; refresh only
what is stale, missing, or affected by the next action. Briefly record the
current objective, remaining authorized action, and any scope mismatch in the
existing work record or conversation. If the scope no longer matches, stop
the affected action and report the mismatch; do not silently expand it.

The roadmap determines what to build; the contracts determine how to build it.
A technical blocker does not authorize changing either. Resynchronization is
not a new approval, test, or release gate and cannot waive an existing one.
No duplicate approvals, repeated passing tests, new scheduled jobs, parallel
governance documents, or Desktop Commander calls solely for this checkpoint.
Continue within the existing authorization when the scope and evidence agree.

## Connected-workflow check

The InspectorADE workbook is the upstream source for the app's Drive inbox.
Apply `INTEGRATION_CONTRACT.md` only when a proposed change can affect that
handoff. When the handoff is not affected, record `No workbook/router
integration impact.` and continue with the normal risk-matched process; do not
open the other repository or add cross-project tests merely as paperwork.

When the handoff is affected, satisfy the **Cross-System Reality Gate** in
`INTEGRATION_CONTRACT.md` before calling the change ready, mergeable, or
publishable. Trace the real operator action through the actual handoff state or
file to the receiving system, verify the target environment prerequisites, and
do not assume that a workbook named Sandbox means the shared Free Map Router
handoff resources are isolated.

## Live-app protection

- Never make an intentional behavior change directly on `main`.
- Create a branch and use a pull request. `main` is a deployment surface, not a
  workbench.
- A direct-to-`main` emergency action may only restore a previously working
  version. It may not add a feature, refactor, rename, or redesign.
- Do not load an experimental JavaScript file from `index.html`.
- Do not use a post-load script to rewrite another module's rendered UI. Change
  the owning render function instead.
- A first-party `MutationObserver`, polling loop, or timer that can rewrite an
  app surface requires a documented runtime exception and a bounded,
  idempotent regression test.

## Ownership and narrow scope

- Change the module that owns the behavior.
- State which surfaces are read and which are written.
- Preserve unrelated pages, controls, data, routes, and exports.
- Report adjacent defects separately.
- Do not turn a fix into cleanup, redesign, refactoring, renaming, relocation,
  or feature expansion without approval.

## Verification

`TESTING_CONTRACT.md` owns test selection, timing, reuse, and failure-stop
behavior.

- During development, run only the focused tests that cover the changed behavior.
- After fixing a focused failure, rerun that focused test before unrelated tests.
- For runtime changes, run the complete suite and syntax checks once on the final
  runtime head before merge; successful CI on that exact head satisfies this.
- Documentation-only changes do not require runtime tests or syntax checks.
- A test failure must stop any automated command sequence before commit, push,
  merge, publication, or deployment.

Final runtime commands are:

```bash
npm test
for file in *.js; do node --check "$file"; done
```

Inspect every changed block, remove unrelated changes, and identify the prior
working commit for runtime changes. Do not claim a published fix is complete
until its required live check passes.
