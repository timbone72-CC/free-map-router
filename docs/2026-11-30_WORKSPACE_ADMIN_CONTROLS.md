# Stage 2G-R — administrator management controls

Date: 2026-11-30. Level 3.
Baseline: a1e030d7295e92a4a22b84ce96259f2fb31225a3.
Previous: [Workspace controls](2026-11-30_WORKSPACE_CONTROLS.md).

Add explicit mountable management panel and browser calls for device approval,
revocation and replacement, member role/departure, sharing/delegation and
owner authorization of administrator passkey enrollment (only when
configured). Scoped overview resolves actor from server session and
matches member/device snapshot versions. No role from browser claims.
Pending devices shown first; current device cannot be selected for
revocation/replacement. Explicit confirmation names target and action.
Fresh exact-action passkey and CSRF for every change, no reusable elevated
token. Server is authoritative for all roles, ceilings, device and capacity
checks; no automatic retry after stale or uncertain result. Display existing
verified subjects because no human-friendly member name is stored.
No arbitrary member invitation or enrollment completion UI yet: trusted
acceptance and target delivery still needed. No bulk deletion.

Correct additional owner-device UX: waiting for ordinary approval is
the default; lost access recovery requires separate explicit warning that
other owner devices are revoked. Recovery code screen provides explicit
Google verification refresh with warning, and recreates controls after
uncertain replacement. No silent authentication, no extra prompts for
routine route work. Existing live index/startup, legacy auth, routing,
business storage and deployment unchanged. Panel remains unmounted.

Five new focused tests (overview, browser proof binding and DOM approval/
failure). Prior CI 928/928; expected 933. Actual browser/permission editor
smoke checks, verified target delivery and member acceptance, startup,
server configuration and business authorization integration remain release
gates. No independent local run claimed. Exact-head CI and syntax required.
No workbook/router integration impact. Revert before activation; no live
state rollback. Explicit Level 3 pre-merge approval pending.
