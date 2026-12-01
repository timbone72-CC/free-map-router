# Stage 2G-P — browser authentication and recovery controls

Date: 2026-11-30. Level 3.
Baseline: a216f436b16ff32e26f9966f0f744305b746c9ff.
Previous: [Owner enrollment HTTP](2026-11-30_OWNER_ENROLLMENT_HTTP.md).

Add browser-side controller for pinned candidate/production origin, native
WebAuthn registration and possession, device registration, sign-in/session
status/sign-out, owner bootstrap/recovery and restricted code acknowledgment
or replacement. No index.html, legacy controls, service worker, business
storage or deployment changes. UI mounting remains part of the activation
work; this controller is not loaded by the live application.

Dedicated origin-local IndexedDB installation credential, create-only
transaction and cross-tab Web Lock on registration. Not hardware protected;
same-origin malicious script could read it. No localStorage, route backups,
business sync, cookies readable by JS or raw session token. All fetches use
exact named same-origin routes, no-store, no redirect, no-referrer, bounded
timeout; session CSRF kept only in memory, no silent retry. Google navigation
restricted to pinned authorization endpoint and exact callback. Sign-out
does not delete installation or business records. Browser storage loss or
an ambiguous registration response needs explicit device replacement;
never automatically create another installation or overwrite a credential.

Native WebAuthn JSON converters required; no insecure fallback. Restrict
RP and user verification, sign a separate possession challenge after
registration. Actual Android/laptop compatibility remains to be checked.
Recovery code set only in controller memory, one explicit reveal callback;
caller must render as text, clear DOM on acknowledgment/disposal/page
navigation, and never log, persist or sync it. Explicit saved confirmation
plus saved code and fresh passkey required. Lost receipt requires explicit
restricted replacement; no automatic retry. A callback may retain its
copy; UI must not persist it. Real browser layout, approval/device status
controls, management endpoints, secure target delivery and server mounting
remain necessary before release.

Six focused tests exercise controller and native adapter with fixtures.
Prior CI 916/916, expected 922. Actual IndexedDB and Web Locks behavior,
browser acceptance, ingress/service worker cache exclusion and live auth
composition remain release gates. No independent local run claimed.
Exact-head CI and syntax required. No workbook/router integration impact.
Revert before activation; no live state rollback required.
Explicit Level 3 pre-merge approval pending.
