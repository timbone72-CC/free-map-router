# Shared synchronization workspace authorization — Level 3

Baseline: 8e3491227bef028de259213a1d82bd068f477bef.
Scope: extend the existing workspace metadata owner, not the six-file
resource shape, with an optional candidate-only sharedSyncFileId.
Existing workspace documents remain valid without it. Private operator
registration atomically adds the pin and globally unique resource claim
using the expected workspace revision and create-only claim precondition.
No replacement, automatic registration, public provisioning or release.
Actual Drive identity/owner grant verification is a prerequisite of the
private operator call; this PR does not perform live provisioning.

The existing business decision logic is reused for approved-device secret,
active membership, permanentSync entitlement and explicit category checks.
Read requires owner scope, addresses/pins/propertyNotes read grants and
own Home permission. Write/delete decisions add the corresponding write
and owner delete intents. The new decision additionally verifies the
exclusive resource claim and rechecks the workspace version. Existing
six-file business endpoints and resource mappings remain unchanged.

The internal shared sync access adapter binds trusted upstream session
identity/device and expiry, verifies all fixed resource pins, resolves
the existing renewable owner grant, rechecks grant generation and current
workspace policy and returns only the internal storage authorization
decision. Storage read rechecks authorization before disclosure. No
browser-controlled policy booleans, second login, new OAuth scope or
credential storage. This batch connects the actual workspace decision
to the storage read boundary in fixtures, not to an HTTP endpoint.
Write/delete role checks are implemented, but the storage write adapter
must not grant authorization until observed baseline proof and protected
reference evidence are implemented. Recovery remains trusted operator
only. Actual session authentication/revocation and CSRF must be composed
at the HTTP owner; adapter expiry is not a substitute for that.

Risk: cross-workspace file claim, revoked device, stale role or grant,
unauthorized property notes/Home disclosure and migration collision.
Focused 35/35 tests passed across access, workspace store, entitlement
and storage, including real store decision + storage transport fixtures.
No live data, configuration, cloud permission, resource claim, or device
change. Full exact-head CI and explicit Level 3 pre-merge approval pending.
Next: observed-baseline proof and actual HTTP/session wiring, then client
integration and approved provisioning. No workbook/router integration
impact. Rollback before activation: revert PR. After future registration,
do not roll back to a binary that rejects the added workspace field;
a separately reviewed metadata rollback/migration would be needed.
No deployment required for the unexposed service.
