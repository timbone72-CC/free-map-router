# Stage 2G-Q — browser workspace connection controls

Date: 2026-11-30. Level 3.
Baseline: cea38726f714046781fb767c3a1432e0fd72f37f.
Previous: [Browser authentication controller](2026-11-30_WORKSPACE_BROWSER_AUTH.md).

Add actual DOM controls for sign-in, explicit registration, checking
approval, connection, sign-out, first-owner enrollment and recovery,
code acknowledgment and restricted replacement. Explicit mount only
through trusted startup; no automatic activation via client URL flags.
No index, existing startup, legacy controls, route/business storage or
deployment changes. The live page is unchanged until server composition
selects and mounts the panel. Add proof-cookie/device-bound read-only
installation inspection to return exact current version and stage; no
other identities, hashes, raw state or business access. No user-entered
internal version or device ID. Existing final mutation policy remains
authoritative. Normal connected state opens without a new OAuth prompt.
No polling or automatic registration. Text-only secret rendering,
explicit saved/lost confirmation, clear inputs and code DOM on disposal
and pagehide. Close browser controller permanently on disposal to reject
late results; already-dispatched network mutations may still commit and
must be reconciled by checking current state. Lost-code replacement clears
old display before new response. Leaving recovery requires confirmation
and remount/reload; no automatic redirect. No hardware protection claim.

Six new focused tests (store, HTTP, controller and DOM fixtures).
Prior CI 922/922, expected 928. Mocked DOM/browser/storage; actual UI,
native platform, secure startup and business endpoint integration still
need isolated acceptance. No independent local run claimed. Remaining:
trusted startup mounting with callback/resume handling, management UI,
actual acceptance/target delivery, provider/ingress configuration and
legacy retirement. No workbook/router integration impact. Revert before
activation; no live state rollback required. Explicit Level 3 pre-merge
approval pending.
