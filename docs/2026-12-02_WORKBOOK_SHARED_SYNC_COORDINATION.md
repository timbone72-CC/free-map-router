# Workbook refresh and shared synchronization coordination

Level 3, base ee422dc82ba5fc1481372d4abe0c71579bc820ef.
Candidate acceptance: laptop still paused at route/work review after PR 251.
The diagnostic reported a busy operation. Source inspection identified a
circular guard: the foreground workbook inbox refresh holds
driveInboxSyncPromise while saveStops may recover a shared projection; the
projection guard rejects any active inbox promise. saveSharedStopList also
requested resume before the inbox operation released that guard.

Scope and implementation:
- Separate the read-only inbox fetch/preflight from actual apply/stage.
- Await the existing shared synchronization owner before deriving imported
  stops; if review is required, defer the workbook route and show the reason.
- Preserve offline durable intents for an inbox already fetched before
  connectivity is lost; never proceed through a paused or unverified state.
- Preserve the guard during actual apply and route staging. Existing exact
  expected-data checks, receipts, journal, stale-export protections and
  manual-pin safeguards remain authoritative. No shared write bypass.
- Release the apply guard in finally, including on rejection. Request a fresh
  sync after any in-flight pass settles, not its obsolete busy result.
- Return actual sync status to callers; distinguish individual busy operations.
- Preserve explicit Start New Route, exact Order IDs, selected planning date,
  both route versions, manual gigs and separate rolling backup.
- No workbook script, schema, permission, key, or production configuration
  changes. Existing candidate shared data and device sessions remain intact.

Focused tests exercise the real app inbox path and controller: protected
route blocks import without writes, explicit local plan retirement preserves
export watermark, interrupted shared projection recovers with a read-only
inbox promise active, and the same retired export does not recreate a route.
Existing offline durable-import failure and exact handoff identity tests
remain. UI test verifies actual preflight result and fresh post-import pass.
58 focused tests passed. Complete suite and exact-head CI required.

Rollback: revert this PR's code, then redeploy the prior candidate image only
if needed. Do not revert or clear data, pending intents or local work.
Acceptance: Update App on laptop, Sync now, Review pending changes if
needed. Verify actual affected addresses instead of generic busy notice;
confirm obsolete plan disposal only if needed, verify 509 saved addresses and
Shared data synced, then check workbook route and remaining phone.
Explicit premerge approval required. Production traffic stays unchanged.
