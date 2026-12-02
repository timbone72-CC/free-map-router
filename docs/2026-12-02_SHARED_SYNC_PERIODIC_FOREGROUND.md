# Shared synchronization — bounded foreground check

Level 3. Base 48fa2c314849cd7a5cb4ae3cb74b7fabd83f027e.
Candidate live test: laptop-to-A16 automatic refresh passed after PR 253;
reverse required manual refresh. Same-page search is purely local; focus,
visibility and page navigation may not fire while an app stays open.
Approved: check every 30 seconds while visible and connected.

One lifecycle timer per initialized managed document; no new endpoint,
service worker background task, auth flow, data schema, permission, or
provider credentials. Reuse the existing serialized resume owner. Timer
ticks skip hidden/offline/disposed documents, active route/address/library
editing, pending operations or unresolved review. A read-only stale snapshot or temporarily reserved shared record
may be checked again; no pending write is dispatched by the timer.
Temporary busy-route pauses may retry when safe; protected route review
and ambiguous writes require existing explicit review/retry. Ordinary
startup, foreground, save, reconnect and manual triggers remain available.
No remote writes on the periodic path, no queued timer backlog, no auto-conflict
resolution. A normal save or foreground trigger arriving during a periodic
read receives one coalesced normal follow-up so pending work is not stranded. Existing scope, receipt, route, work-ID and projection guards
remain authoritative. No workbook/router integration impact.

The periodic address controller inspects but never drains the write queue;
correction refresh skips pending intents, library refresh never POSTs
local deltas or hydrates missing shared addresses. Existing save and
manual/foreground paths own those operations. Library projection waits for
matching incoming addresses if a property arrives before its address.
Periodic correction and library refreshes avoid unchanged persistence and
list rendering. Library schedule/gig edit guards also recheck after async
reads and before local adoption. If an edit starts in flight, defer
projection; retain local work and retry after edit closes. Normal explicit
library refresh behavior remains unchanged. Only existing authorized
records/observed baselines are read and written through their owners.
Required: joined managed scope and current authorized connection.
No optional data or migration. Version all changed workspace assets.

Cost bound: at most two periodic starts/minute per visible connected app
document, no overlap or catch-up. A clean full pass ordinarily invokes
three existing application reads (addresses, corrections, library): up to
360 application reads/hour/device, 1,080/hour across three continuously
visible documents, plus existing event/save triggers and provider-side
operations. No measured bill or latency claim; validate cost and
responsiveness in candidate before production. Unchanged snapshots use
existing no-projection path. Existing timers/auth unchanged. Document
timer exception in RUNTIME_EXCEPTIONS.json.

Focused fixtures cover same-page remote change, no overlap, hidden/offline,
review/edit gates, lifecycle teardown, normal-save follow-up, no-op library
and correction writes/renders and
actual candidate shell versions. Full exact-head CI required; baseline
PR 253 passed. Explicit Level 3 merge approval pending. Candidate smoke:
fresh bidirectional note edits on same page without manual refresh;
wait for periodic check, verify route and counts, no sign-in prompt, no
flicker, no lost schedule draft, hide/restore and offline/reconnect.
Rollback compatible prior candidate 00122-fxc/revert this PR; keep local
data, pending operations and managed markers. Production stays unchanged.
