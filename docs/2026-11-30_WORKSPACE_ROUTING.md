# Stage 2G-V — existing routing UI workspace transport

Date: 2026-11-30. Level 3. Baseline 71122700f0704e28dec306b8775462942bbf8bae.

Reuse the actual index/settings, existing routing and record controls and
the existing connection adapters (digest verification, workbook receipt,
backup/restore). No per-button rewrite, new route schema, workbook payload
or automatic handoff. Account entry links to /app only with explicit
FMR_WORKSPACE_ROUTING_UI=owner-online, business mode configured and operator
FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED=confirmed. Existing origin-local
data must actually be checked to belong to the configured owner before use.
Server GET app-entry requires approved owner session, routing entitlement
and all shared category read permissions from the current snapshot.
No app scripts loaded before this gate under the existing exclusive
storage lock, including device and shared restore. No new legacy OAuth
or /auth or legacy business endpoint fallback. Existing account page
remains entry for management/signout. Reuse fixed existing transport
interface via one queued browser controller; no fresh OAuth for each
operation. Preserve expected digest/operation IDs and captured payload.
Shared restore uses verified workspace backup request. Existing Update App
query supported. No legacy index or offline worker served in workspace mode.
Candidate online-only, owner-only, deliberately no offline reopening until
bounded lease and safe worker transition are implemented. Offline and
expired operations fail closed; conceal on offline/failed foreground
verification; no data deletion. A session expiring while continuously
foregrounded is checked on operations/foreground return, not a local
tamper-proof restriction. Local UI access cannot be guaranteed against
hostile browser. No production configuration or deployment.
Same existing workbook files/schema and operators; isolated real artifact
acceptance remains required before activation. No workbook code changes.
Five focused fixtures (server asset, browser transport and 3 bridge tests).
Prior CI 952/952 expected 957; no independent local or real-browser run.
Actual router/phone acceptance, offline lease, old worker retirement,
production admission and verified local data ownership remain gates.
Revert before activation; no live data rollback. Explicit Level 3 approval
and exact-head CI pending.
