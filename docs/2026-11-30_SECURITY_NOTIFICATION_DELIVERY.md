# Stage 2G-K — owner recovery security notification delivery

Date: 2026-11-30. Level 3.
Baseline: 3673c3a14cc0d44d0faa9b257b97bf1687f2304a.
Previous: [Administrator factor enrollment](2026-11-30_ADMIN_FACTOR_ENROLLMENT.md).

Use the existing recovery transaction's create-only notification event,
already committed with recovery, audit and device/factor changes.
Add a private single-event delivery worker and conditional Firestore adapter.
No change to the recovery transaction, browser or business data. A trusted
worker discovers pending events (scheduler/discovery not implemented).
Only exact owner.recover events with matching environment are accepted.
The trusted resolver must obtain an independently verified, pinned owner
channel for the exact owner/workspace/environment. No login-email fallback,
request destination, recovery code, device secret, identity details or
business data in the fixed notification message. Opaque provider routing
handle is not persisted. Candidate/production use the existing shared outbox
collection with strict environment checks; provider/channel isolation must
also be verified before activation.

Resolve the channel before claiming; absent/unavailable channel leaves
pending. Conditional pending -> sending reserves the single send attempt.
Only explicit provider acceptance permits sent; this is not recipient
receipt. Rejection or uncertain delivery becomes reviewRequired. A crash,
unknown final write or failure to persist leaves sending for manual review.
No blind retries or automatic claim expiration/requeue, to prevent duplicate
security notifications. A trusted operator reconciliation path, pending
event discovery, independent channel verification/configuration and a real
provider with bounded timeouts and no implicit retries are release gates.
Channel resolution is not a transactional contact-change fence; pin verified
channels before activation and avoid changing them during delivery. Provider
acceptance must not gate or undo completed owner recovery. No real messages
sent, email service chosen, provider credentials or cloud configuration.

Six focused fixtures cover durable single delivery, concurrent claims,
invalid channel, uncertain provider response, ambiguous final write and
Firestore version/environment/transition constraints. Prior 889/889;
expected 895. Exact-head CI and syntax required. Simulated provider and
storage only; no independent local execution claimed. Verify real delivery,
provider isolation, monitoring/reconciliation and retention before activation.
No workbook/router integration impact. Revert PR before activation;
no live data rollback required. Explicit Level 3 pre-merge approval pending.
