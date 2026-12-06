# Active route synchronization — Stage 1 foundation

Level 3 design and isolated engine; baseline
cb6b6020a488dae9bd61245afeabcf4147ecdbec (accepted PR 282).
Owner authorized Stage 1 and PCL review. Explicit pre-merge approval remains
required. No runtime activation or storage provisioning in this batch.

## Problem and boundaries

Approved devices currently share permanent address data, but active Google
and Basic routes, pending workbook routes and completion progress remain
device-local. Manual backup/restore is the existing cross-device recovery
path. It must remain independent, including its existing pinned Drive file,
revision protections, local download and explicit reviewed restoration.
Automatic sync must not overwrite or depend upon that recovery backup.

This record describes a proposed addition to the device-local route policy
in the existing shared-data contract, not a claim that the policy has
already changed. Only the isolated Node engine fmr-active-route-sync.js,
its tests and this impact record are added. No existing runtime file,
API, browser asset, manual backup, permanent sync, workbook handoff,
Firestore document, Drive file, permission, secret or service is changed.

## Stage 1 record and revision rules

One future private current-route record per authorized owner/workspace,
separate from permanent data and backup. The engine accepts a schema-1
record containing workspace/subject, route epoch, shared-address epoch,
server revision, a canonical v7 route history, exact referenced canonical
stop IDs/generations and last-operation metadata. Existing FRN route-plan
validation is authoritative. Both route slots, every day, pending route,
exact work IDs, route order, plan/day identity, day context and temporary
completion records are retained when the canonical model accepts them.
No completed-route archive, Home/address record, location trace, token,
manual backup contents or unrelated permanent information is copied.

A future trusted request adapter must authenticate a licensed approved
owner device and resolve the workspace/subject and current shared-address
record server-side; this pure function's injected authorization predicate
is not a security boundary. Never take authorization or the authoritative
address snapshot from request input. Check epoch, exact current expected
revision and exact current generations; a stale competing write or clear
must fail closed and retain both device copies for review. No automatic
merge, timestamp-winner rule or implicit deletion/recreation. A returning
address must be referenced by its new active generation. A current
intentional clear prepares an empty current record, not an archive.

An operation ID is bound to its base revision and UUID, and its last
receipt metadata is bound to the initiating device and exact JSON request
bytes. An exact latest retry is read-only; an altered or cross-device
retry fails. Older operations are stale; unchanged submissions need no
write. A prepared outcome is not a committed receipt. Bounds: 1 MiB
serialized input/record, depth 32, 200000 JSON values, at most the existing
5000 shared-address reference limit. All inputs are trusted JSON-shaped
data after transport parsing and size enforcement, not hostile JS objects.
A malformed or silently normalized route is refused, not partially saved.
No schedule basis is accepted at this stage because it can carry
device-specific data; later canonical projection/revalidation must retain
route order and reconcile timing explicitly. Manual gig IDs in routes are
retained; gig occurrence data and work-item planning projection, validation
and atomic application are not implemented in Stage 1.

The future adapter must atomically check the observed route revision AND
the authoritative address record revision/epoch at commit, bind the same
scope and validated bytes, and return a verified receipt. It must handle
address deletion versus active shared references, uncertain writes,
initial device selection, explicit destructive intent, offline queueing,
concurrent navigation, and independent backup/restore conflicts before
activation. No storage adapter or atomic cross-device commit is claimed
by this isolated pure engine. A storage allocation/ownership and
coordination design must be approved before provisioning. Read/projection
must reverify references and never auto-apply stale or unconfirmed work.
An old latest receipt may be replayed without a write, but is not evidence
that the recorded route still has valid current address references.

## PCL compatibility review

Private approved catalog: timbone72-CC/proven-code-library, revision
4f4ea62969ba18cc0045791f94bad3c337e92f16; all 23 catalog titles/summaries
screened. No approved component implements route revisions, canonical
stop-generation checks or atomic route synchronization. PCL-0003 is flat
record validation; PCL-0016–0019 are backup/integrity/review helpers, not
route or concurrent-write owners. Reuse existing FRN route-history,
route-plan and shared-sync validators rather than duplicating them.

PCL-0022 v0.1.0 is compatible as an offline exact changed-file diagnostic:
Node ESM, no runtime dependencies, internal reuse approved by owner.
Verify pinned source SHA-256
ad3ec3d4157062e9359b2a47df96b4659f90e5652ce824f843a5728f28dbe1de
and test SHA-256
cad6cd8c8d089cdc9d8ea8270f758b340046b96161ca8d870d75733e4ce4b669,
run its existing tests and compare complete base/staged Git trees
(including executable modes) against exactly the three intended paths.
PCL stays outside the FRN repository and runtime. PCL-0020/21/23 are
review-only candidates for later exact-target evidence, not authentication
or trusted status. Do not alter the independent verifier, branch
protections or approval process. No new PCL component admission in this
batch; this engine is FRN-specific and has not yet been independently
verified or generalized.

## Verification and release

Focused synthetic tests exercise the existing route producer and actual
completion transition, two competing devices, stale clear, exact retry,
wrong scope/epoch, actual shared-address delete/re-add, malformed input,
limits and explicit current clear. Verify exact-head full CI and existing
independent preservation status before merge. No live user data,
workbook writes, storage mutations, or candidate deployment are needed
for this inactive batch. No workbook/router integration impact.

Stage 2 requires reviewed storage and atomic commit integration, not
merely calling this function from a browser or HTTP handler. Later stages
cover canonical device mapping and local protected projection, offline
queue/triggering, route-specific manual work and timing, and cross-device
acceptance. Do not activate any synchronization until those gates pass.
Rollback: revert the isolated additions. Existing device routes and
manual backup are unchanged; no live migration to roll back.
