# Stage 2G-N — member activation and administrator enrollment integration

Date: 2026-11-30. Level 3.
Baseline: 709d6f21b809d2752ca2fb070b86ee261337ef12.
Previous: [Management HTTP](2026-11-30_WORKSPACE_MANAGEMENT_HTTP.md).

Extend the existing unmounted management service rather than change the
normal member login rule. Member activation is available only with an
explicit trusted consumeMemberAcceptance provider. It must independently
verify and consume the named target's accepted enrollment bound to the
exact environment, workspace, actor, device, action and version. No raw
acceptance proof or client asserted identity is accepted; the existing
policy store calls that provider inside the passkey-verified mutation.
New member starts as ordinary user, no permissions or approved device.
Provider and actual target consent ceremony remain deployment gates; no
public invitation creation or unknown-member login is enabled here.

Admin factor enrollment composes the existing ceremony with actual
privileged challenge and workspace store. Owner-only proof and exact
target device/version are enforced in the owning store. A trusted delivery
adapter must deliver the ceremony to the exact target installation; no
registration material in the owner's HTTP response, URLs, logs or public
notifications. Adapter must confirm acceptance explicitly; unknown delivery
is not automatically retried and a challenge may remain until expiry.
The owner sees pending, never enrolled, before the target completes.
Target finish requires current device-bound session, CSRF, enrollment rate
limits and fresh verified identity proof from HttpOnly cookie; it rejects
loginProof in JSON. Existing ceremony checks both signed registration
and possession; existing atomic factor/version/audit commit applies.
Trusted delivery retrieval/storage and browser ceremony still needed.
No active factor replacement, no owner recovery, no legacy auth changes.

Four focused tests cover real store composition with simulated providers,
member acceptance mismatch, target identity and approved device, signed
possession, no duplicate install, uncertain delivery and HTTP proof-cookie
admission. Prior CI 908/908; expected 912. Exact-head CI and syntax required.
No independent local run or real provider/browser verification claimed.
No live configuration, deployment, or workbook/router integration impact.
Revert this PR before activation; no live data rollback required.
Explicit Level 3 pre-merge approval pending.
