# Android PWA installability — Level 2

Chrome on the approved primary phone opened the workspace routing page but reported that the application could not be installed. Candidate /app served a restrictive default-src 'none' policy without manifest-src; the reachable manifest declared only an SVG icon.

Approved scope: permit same-origin manifests in the existing document policy; retain the existing icon and add 192 and 512 pixel PNGs rendered from that SVG. Keep the existing manifest identity, start URL, scope, worker registration and authentication gates. Only exact icon URLs are added to the public allowlist. PNGs are installation assets, not new runtime offline shell dependencies.

Owners: fmr-public-assets.js, manifest.webmanifest, icons, and the existing public asset/workspace application tests. Reads are static public resources; no user data writes, schema changes, credentials or permissions to external origins. No workbook/router integration impact.

Risk: an incorrect manifest or asset response could prevent installation; an overbroad policy could weaken the shell. Focused tests verify same-origin manifest policy, exact PNG MIME and dimensions, unlisted path rejection, manifest identity and existing offline shell integrity. Final gate: complete CI on the exact PR head. Candidate smoke: check response headers and icon files, reload /app in Chrome and install; reopen without renewed sign-in. No live publication until required checks pass.

Rollback: revert the correction to baseline 55b67a247abbf091dfedd33cbf5268654d586719 and restore the prior candidate revision if a live regression occurs. No data migration or cleanup.
