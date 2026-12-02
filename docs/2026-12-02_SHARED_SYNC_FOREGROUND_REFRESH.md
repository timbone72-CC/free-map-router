# Shared data foreground refresh correction

Level 3; baseline d369f0c897d12153b4ed094a557dbbb736d63f74.
Observed: laptop saved a temporary address note, A16 did not receive it
automatically, but Refresh Workspace retrieved it. The deployed candidate
00123-gow serves byte-identical queue and UI modules to this baseline.
Lifecycle currently reacts only to startup, connection notifications and
visibility changes. A still-visible app or page change can miss all three.
The exact device event sequence is not captured.

Scope: extend the existing lifecycle owner with foreground window focus and
explicit top-level page-menu navigation. Both trigger the existing full resume
only when visible and connected; connection/startup semantics remain intact.
Coalesce overlapping triggers; unregister on disposal. No polling, timer,
background work, automatic conflict resolution or new request types. Idle
open devices are not real-time subscribers. Existing projection, route/edit,
durable operation, library/correction and scope guards remain authoritative.

Read/write surfaces: existing shared snapshot and permanent records, existing
guarded local projection/queue and pending intent dispatch only. Required
data: existing approved device scope and initialized managed baseline; no new
optional data, schema, permissions, secret, storage or authentication changes.
No new workbook/router integration impact; no handoff is initiated. Existing
workbook preflight remains unchanged. Risks: foreground event bursts,
unnecessary requests and stale results during edits. Use single in-flight
lifecycle owner; ignore hidden focus/page events and offline events; all
existing stale-result checks retained. Explicit Sync now remains available.
Version both changed candidate assets and offline shell manifest references.

Validation: focused lifecycle fixtures for focus, page navigation, hidden,
offline, overlapping events, disposal and existing startup/reconnect; UI
fixture verifies actual window and page menu wiring; candidate asset version
tests and existing scope/route protection tests. Full exact-head CI expected
green; no merge or deploy before explicit Level 3 operator approval.

Rollback: revert the PR and redeploy a compatible prior candidate revision
only if needed; retain all managed markers, queues, journals and device data.
Do not clear browser storage or switch to legacy unmanaged writers.
Candidate smoke: close/reopen and switch apps; save laptop test note then
open Addresses on A16 without manual refresh, repeat in reverse and primary
phone; verify 509 addresses and 53 properties, unchanged route/selection,
no sign-in prompt, no duplicate writes, and responsiveness during edit.
Live device acceptance pending. Production traffic unchanged.
