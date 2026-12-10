"use strict";
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { ORIGINS, createCredentialVault } = require("./fmr-google-authorization.js");
const { createFirestoreLoginStore } = require("./fmr-login-transaction.js");
const { createFirestoreWorkspaceSessionStore } = require("./fmr-server-session.js");
const { createWorkspaceGoogleAuthorization, createWorkspaceIdentityService, createFirestoreWorkspaceProofStore } = require("./fmr-workspace-identity.js");
const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const { createWorkspaceSessionService } = require("./fmr-workspace-session.js");
const { createWorkspacePasskeys, createFirestorePasskeyStore } = require("./fmr-workspace-passkeys.js");
const { createFirestorePrivilegedChallengeStore } = require("./fmr-privileged-proof.js");
const { createAuthRateLimiter, createFirestoreAuthRateStore } = require("./fmr-auth-rate-limit.js");
const { createWorkspaceDelivery, createFirestoreWorkspaceDeliveryStore } = require("./fmr-workspace-delivery.js");
const { createWorkspaceManagement } = require("./fmr-workspace-management.js");
const { createWorkspaceEnrollment } = require("./fmr-workspace-enrollment.js");
const { createWorkspaceAuthHttpHandler } = require("./fmr-workspace-auth-http.js");
const { createConfiguredWorkspaceBusiness } = require("./fmr-workspace-business.js");
const { serveWorkspaceRoutingAsset } = require("./fmr-public-assets.js");
const { createOfflineLeaseSigner } = require("./fmr-workspace-offline-signing.js");

// The permanent account-entry surface, not a second business app. All
// files are exact, public source assets. No repository path resolution.
const assets = Object.freeze({
    "/": ["fmr-workspace-account.html", "text/html; charset=utf-8"],
    "/fmr-workspace-browser.js?v=1.0.0": ["fmr-workspace-browser.js", "text/javascript; charset=utf-8"],
    "/fmr-workspace-controls.js?v=1.0.0": ["fmr-workspace-controls.js", "text/javascript; charset=utf-8"],
    "/fmr-workspace-admin.js?v=1.0.0": ["fmr-workspace-admin.js", "text/javascript; charset=utf-8"],
    "/fmr-workspace-startup.js?v=1.0.0": ["fmr-workspace-startup.js", "text/javascript; charset=utf-8"],
    "/styles.css?v=1.0.0": ["styles.css", "text/css; charset=utf-8"],
});
const headers = Object.freeze({
    "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
    "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
});
function respond(response, status, value, type = "application/json; charset=utf-8", head = false) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    response.writeHead(status, { ...headers, "content-type": type, "content-length": body.length });
    response.end(head ? undefined : body);
}
function createWorkspaceApplication({ auth, environment = "candidate", routing = false, offlinePublicKey = null, routeTest = false, readAsset = file => readFile(path.join(__dirname, file)) } = {}) {
    if (environment !== "candidate" || typeof auth !== "function" || typeof readAsset !== "function")
        throw Error("Candidate workspace application configuration required.");
    if(routeTest&&(!routing||!offlinePublicKey))throw Error("Isolated route test requires offline workspace routing.");
    const host = new URL(ORIGINS[environment]).host;
    return async function handle(request, response) {
        if (request.headers.host !== host) return respond(response, 403, { ok: false, code: "ORIGIN_NOT_ALLOWED" });
        const target = request.url;
        if (typeof target !== "string" || target.length > 16384)
            return respond(response, 400, { ok: false, code: "INVALID_REQUEST" });
        if (target.startsWith("/workspace-auth/")) return auth(request, response);
        if (routing && await serveWorkspaceRoutingAsset(request, response, ORIGINS[environment], offlinePublicKey, routeTest)) return;
        // The existing Update App command navigates to a network-only
        // numeric query after unregistering the old worker. Preserve that
        // path on the account root without accepting arbitrary selectors.
        const accountEntry = target === "/" || /^\/\?update=[0-9]{1,16}$/.test(target);
        const asset = accountEntry ? assets["/"] : Object.hasOwn(assets, target) ? assets[target] : null;
        if (!asset) return respond(response, 404, { ok: false, code: "NOT_FOUND" });
        if (!["GET", "HEAD"].includes(request.method)) return respond(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
        try {
            let content = await readAsset(asset[0]);
            if (routing && accountEntry) content = Buffer.from(content.toString("utf8").replace(
                '<p id="workspaceRoutingNotice">Route and shared-record operations are not enabled on this candidate account entry yet.</p>',
                '<p><a id="workspaceOpenApp" href="/app" hidden>Open Field Route Navigator</a></p>'));
            return respond(response, 200, content, asset[1], request.method === "HEAD");
        }
        catch { return respond(response, 503, { ok: false, code: "AUTH_UNAVAILABLE" }); }
    };
}
function configuredWorkspaceSettings(env) {
    const mode = env.FMR_WORKSPACE_AUTH_MODE ?? "disabled";
    if (mode === "disabled") return null;
    if (mode !== "candidate" || env.FMR_AUTH_MODE !== "candidate" || env.FMR_WORKSPACE_AUTH_READY !== "confirmed")
        throw Error("Workspace authentication is restricted to explicitly approved candidate configuration.");
    const workspaceId = env.FMR_WORKSPACE_ID, clientSecretVersion = env.FMR_AUTH_CLIENT_SECRET_VERSION,
        sourceBucket = env.FMR_WORKSPACE_CANDIDATE_SOURCE_BUCKET;
    if (typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) ||
        typeof clientSecretVersion !== "string" || !/^[1-9][0-9]{0,19}$/.test(clientSecretVersion) ||
        (clientSecretVersion === "1" && env.FMR_AUTH_RETAIN_EXPOSED_V1 !== "accepted") ||
        typeof sourceBucket !== "string" || !/^[a-f0-9]{64}$/.test(sourceBucket))
        throw Error("Pinned workspace, credential version and candidate admission bucket required.");
    let approval = null;
    if (env.FMR_WORKSPACE_BOOTSTRAP_APPROVAL !== undefined) {
        try { approval = JSON.parse(env.FMR_WORKSPACE_BOOTSTRAP_APPROVAL); } catch { throw Error("Invalid pinned bootstrap approval."); }
        if (approval?.identity?.environment !== "candidate" || approval.identity.workspaceId !== workspaceId)
            throw Error("Bootstrap approval must match configured workspace.");
    }
    return { environment: "candidate", workspaceId, clientSecretVersion, sourceBucket, approval };
}
function createConfiguredWorkspaceApplication(env = process.env, { request, credentialRequest, fetchImpl, verifyIdToken, clock = Date.now, providers = {} } = {}) {
    const config = configuredWorkspaceSettings(env);
    if (!config) return null;
    const { environment, workspaceId, clientSecretVersion, sourceBucket, approval } = config;
    const vault = createCredentialVault({ environment, clientSecretVersion, request: credentialRequest });
    const workspaceStore = createFirestoreWorkspaceStore({ environment, request, clock });
    const delivery = createWorkspaceDelivery({ environment, clock, store: createFirestoreWorkspaceDeliveryStore({ environment, request }) });
    const authorization = createWorkspaceGoogleAuthorization({ environment, clock, fetchImpl, verifyIdToken,
        readClientSecret: () => vault.readClientSecret() });
    const identity = createWorkspaceIdentityService({ environment, workspaceId, clock, authorization, workspaceStore,
        loginStore: createFirestoreLoginStore({ environment, request, workspace: true }),
        proofStore: createFirestoreWorkspaceProofStore({ environment, request }), invitations: delivery });
    const sessions = createWorkspaceSessionService({ environment, clock, workspaceStore, verifyLogin: identity.verifyLogin,
        store: createFirestoreWorkspaceSessionStore({ environment, request }) });
    const passkeys = createWorkspacePasskeys({ environment, factors: createFirestorePasskeyStore({ environment, request }) });
    const challengeStore = createFirestorePrivilegedChallengeStore({ environment, request });
    const management = createWorkspaceManagement({ environment, clock, sessions, passkeys, challengeStore, delivery,
        workspaceOptions: { request, allowDeviceRegistration: true, allowMembershipChanges: true },
        adminEnrollment: { verifyIdentity: identity.verifyIdentity, deliver: delivery.deliver } });
    const enrollment = createWorkspaceEnrollment({ environment, clock, identity, passkeys, challengeStore, request, approval, enabled: true });
    const rateLimiter = createAuthRateLimiter({ environment, clock, store: createFirestoreAuthRateStore({ environment, request }) });
    // Candidate-only conservative shared source bucket. No untrusted header
    // or client IP controls admission. Not a per-source production solution.
    const routing = env.FMR_WORKSPACE_ROUTING_UI ?? "disabled";
    const offlineSigner = routing === "owner-offline" ? createOfflineLeaseSigner({
        privateKey: env.FMR_WORKSPACE_OFFLINE_PRIVATE_KEY,
        durationMs: Number(env.FMR_WORKSPACE_OFFLINE_MINUTES) * 60000, clock }) : null;
    const business = createConfiguredWorkspaceBusiness(env, { workspaceStore, workspaceId, vault, request, fetchImpl, providers, clock, offlineSigner });
    const auth = createWorkspaceAuthHttpHandler({ environment, identity, sessions, rateLimiter,
        sourceKey: async () => sourceBucket, management, enrollment, invitations: delivery, business });
    if (!["disabled", "owner-online", "owner-offline"].includes(routing) || (routing !== "disabled" &&
        (!business || env.FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED !== "confirmed")))
        throw Error("Owner routing UI requires configured business operations and verified local owner data.");
    return createWorkspaceApplication({ environment, auth, routing: routing !== "disabled", offlinePublicKey: offlineSigner?.publicKey ?? null, routeTest:business?.routeOwner===true?"owner":business?.routeTest===true });
}
module.exports = { createConfiguredWorkspaceApplication, createWorkspaceApplication, configuredWorkspaceSettings };
