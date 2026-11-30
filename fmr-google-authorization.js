"use strict";

const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SCOPES = Object.freeze(["openid", "email", DRIVE_SCOPE]);
const ALLOWED_SCOPES = new Set([...SCOPES, "profile",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile"]);
const ORIGINS = Object.freeze({
    production: "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app",
    candidate: "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app",
});
const CLIENT_ID = "170117881136-v1k2p78ukleac3ep22b9rc3mpnsut4i8.apps.googleusercontent.com";
const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const VERSION = /^[1-9][0-9]{0,19}$/;
const SECRET_BASE = "https://secretmanager.googleapis.com/v1/projects/free-map-router/secrets/";
const CLIENT_SECRET = "fmr-oauth-client-secret";
const REFRESH_SECRET = "fmr-oauth-refresh-grant";

class OAuthError extends Error {
    constructor(code, message, diagnostic) {
        super(message);
        this.name = "OAuthError";
        this.code = code;
        if (diagnostic) this.diagnostic = diagnostic;
    }
}

function fail(code, message, diagnostic) { throw new OAuthError(code, message, diagnostic); }
function randomValue() { return randomBytes(32).toString("base64url"); }
function sha256(value) { return createHash("sha256").update(value).digest(); }
function same(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const first = Buffer.from(a), second = Buffer.from(b);
    return first.length === second.length && timingSafeEqual(first, second);
}
function credential(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 16384 &&
        !/[\x00-\x20\x7f]/.test(value);
}
function validateScope(value, requireIdentity = false) {
    if (typeof value !== "string" || value.length > 4096) {
        fail("SCOPE_NOT_GRANTED", "Google did not confirm the required access.");
    }
    const scopes = new Set(value.trim().split(/\s+/));
    if (!scopes.has(DRIVE_SCOPE) || [...scopes].some(s => !ALLOWED_SCOPES.has(s)) ||
        (requireIdentity && (!scopes.has("openid") ||
        !(scopes.has("email") || scopes.has("https://www.googleapis.com/auth/userinfo.email"))))) {
        fail("SCOPE_NOT_GRANTED", "Google did not grant the approved limited access.");
    }
    return [...scopes].sort().join(" ");
}

function defaultVerifier() {
    const { OAuth2Client } = require("google-auth-library");
    const client = new OAuth2Client(CLIENT_ID);
    return async token => (await client.verifyIdToken({ idToken: token, audience: CLIENT_ID })).getPayload();
}

function createGoogleAuthorization({ environment, allowedEmail, readClientSecret,
    fetchImpl = globalThis.fetch, verifyIdentity, clock = Date.now } = {}) {
    const origin = Object.hasOwn(ORIGINS, environment) ? ORIGINS[environment] : null;
    const approved = String(allowedEmail ?? "").trim().toLowerCase();
    if (!origin || !approved || typeof readClientSecret !== "function" || typeof fetchImpl !== "function") {
        throw new Error("Google authorization configuration is incomplete.");
    }
    const verify = verifyIdentity || defaultVerifier();
    const redirectUri = origin + "/auth/callback";

    async function tokenRequest(parameters, isRefresh) {
        let secret;
        try { secret = await readClientSecret(); }
        catch { fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable.", "CLIENT_SECRET_UNAVAILABLE"); }
        if (!credential(secret)) fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable.", "CLIENT_SECRET_UNAVAILABLE");
        let response, body;
        try {
            response = await fetchImpl("https://oauth2.googleapis.com/token", {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
                headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
                body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret, ...parameters }),
            });
            body = await response.json();
        } catch {
            fail("GOOGLE_UNAVAILABLE", "Google authorization is temporarily unavailable.");
        }
        if (!response.ok) {
            if (response.status === 400 && body?.error === "invalid_grant") {
                fail(isRefresh ? "REAUTHORIZATION_REQUIRED" : "LOGIN_EXPIRED",
                    isRefresh ? "Reconnect the approved Google account." : "Start Google sign-in again.");
            }
            if (body?.error === "invalid_client") fail("CREDENTIAL_UNAVAILABLE", "Google client configuration is unavailable.", "OAUTH_CLIENT_REJECTED");
            if (response.status === 429 || body?.error === "temporarily_unavailable") {
                fail("GOOGLE_RETRY_LATER", "Google authorization is temporarily unavailable.");
            }
            fail("GOOGLE_UNAVAILABLE", "Google authorization is temporarily unavailable.");
        }
        if (!credential(body?.access_token) || String(body.token_type ?? "").toLowerCase() !== "bearer" ||
            !Number.isSafeInteger(body.expires_in) || body.expires_in <= 0 || body.expires_in > 86400 ||
            (Object.hasOwn(body, "refresh_token") && !credential(body.refresh_token))) {
            fail("GOOGLE_RESPONSE_INVALID", "Google returned an invalid authorization response.");
        }
        return body;
    }

    return Object.freeze({
        // Caller persists the private transaction and consumes it exactly once before exchange.
        // Only url is sent to the browser; the verifier stays on the server.
        begin({ consent = false } = {}) {
            const transaction = {
                state: randomValue(), nonce: randomValue(), verifier: randomValue(),
                expiresAt: clock() + 10 * 60 * 1000,
            };
            const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
            url.search = new URLSearchParams({
                client_id: CLIENT_ID, redirect_uri: redirectUri, response_type: "code",
                scope: SCOPES.join(" "), access_type: "offline", include_granted_scopes: "false",
                login_hint: approved, state: transaction.state, nonce: transaction.nonce,
                code_challenge: sha256(transaction.verifier).toString("base64url"),
                code_challenge_method: "S256", ...(consent ? { prompt: "consent" } : {}),
            }).toString();
            return { url: url.toString(), transaction };
        },
        async exchange({ code, state, transaction } = {}) {
            if (!credential(code) || !OPAQUE.test(transaction?.state ?? "") ||
                !OPAQUE.test(transaction?.nonce ?? "") || !OPAQUE.test(transaction?.verifier ?? "") ||
                !same(state, transaction.state) || !Number.isSafeInteger(transaction.expiresAt) ||
                clock() >= transaction.expiresAt || transaction.expiresAt > clock() + 600000) {
                fail("LOGIN_EXPIRED", "Start Google sign-in again.");
            }
            const body = await tokenRequest({ grant_type: "authorization_code", code,
                redirect_uri: redirectUri, code_verifier: transaction.verifier }, false);
            if (!credential(body.id_token)) fail("IDENTITY_NOT_VERIFIED", "Google identity could not be verified.");
            let claims;
            try { claims = await verify(body.id_token); }
            catch { fail("IDENTITY_NOT_VERIFIED", "Google identity could not be verified."); }
            const email = typeof claims?.email === "string" ? claims.email.trim().toLowerCase() : "";
            if (claims?.email_verified !== true || !credential(claims.sub) || claims.sub.length > 255 ||
                !same(claims.nonce, transaction.nonce) ||
                (claims.at_hash !== undefined && !same(claims.at_hash, sha256(body.access_token).subarray(0, 16).toString("base64url")))) {
                fail("IDENTITY_NOT_VERIFIED", "Google identity could not be verified.");
            }
            if (email !== approved) fail("ACCOUNT_NOT_ALLOWED", "Use the approved company Google account.");
            const scope = validateScope(body.scope, true);
            return { subject: claims.sub, email, scope, accessToken: body.access_token,
                refreshToken: body.refresh_token ?? null, expiresAt: clock() + body.expires_in * 1000 };
        },
        // Caller owns durable grant serialization and must commit a returned replacement
        // refresh token before using the access token. Omission retains the exact prior token.
        async refresh(grant) {
            if (grant?.email !== approved || !credential(grant.subject) || !credential(grant.refreshToken)) {
                fail("REAUTHORIZATION_REQUIRED", "Reconnect the approved Google account.");
            }
            const originalScope = validateScope(grant.scope, true);
            const body = await tokenRequest({ grant_type: "refresh_token", refresh_token: grant.refreshToken }, true);
            const scope = body.scope === undefined ? originalScope : validateScope(body.scope);
            return { subject: grant.subject, email: approved, scope: originalScope,
                accessScope: scope, accessToken: body.access_token,
                refreshToken: body.refresh_token ?? grant.refreshToken,
                expiresAt: clock() + body.expires_in * 1000 };
        },
    });
}

function defaultSecretRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}

function createCredentialVault({ environment, clientSecretVersion, request } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || typeof clientSecretVersion !== "string" || !VERSION.test(clientSecretVersion)) {
        throw new Error("Credential vault configuration is incomplete.");
    }
    const send = request || defaultSecretRequest();
    async function call(options) {
        try { return await send(options); }
        catch { fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable."); }
    }
    async function read(name, version) {
        if (typeof version !== "string" || !VERSION.test(version)) throw new Error("Exact secret version required.");
        const response = await call({ method: "GET", url: SECRET_BASE + name + "/versions/" + version + ":access" });
        const payload = response?.payload?.data;
        if (typeof payload !== "string" || payload.length > 65536 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
            fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable.");
        }
        return Buffer.from(payload, "base64").toString("utf8");
    }
    function validateGrant(value) {
        if (value?.environment !== environment || !credential(value.subject) || value.subject.length > 255 ||
            !credential(value.email) || !credential(value.refreshToken) ||
            typeof value.generation !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value.generation) ||
            (value.operationId !== undefined && (typeof value.operationId !== "string" || !OPAQUE.test(value.operationId)))) {
            fail("CREDENTIAL_UNAVAILABLE", "Google credential binding is invalid.");
        }
        return { environment, subject: value.subject, email: value.email,
            generation: value.generation, scope: validateScope(value.scope, true), refreshToken: value.refreshToken,
            ...(value.operationId === undefined ? {} : { operationId: value.operationId }) };
    }
    return Object.freeze({
        async readClientSecret() {
            const secret = await read(CLIENT_SECRET, clientSecretVersion);
            if (!credential(secret)) fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable.");
            return secret;
        },
        async readGrant(version) {
            let decoded;
            const raw = await read(REFRESH_SECRET, version);
            try { decoded = JSON.parse(raw); }
            catch { fail("CREDENTIAL_UNAVAILABLE", "Google credential storage is unavailable."); }
            return validateGrant(decoded);
        },
        async appendGrant(grant) {
            const value = validateGrant({ ...grant, environment });
            const response = await call({ method: "POST", url: SECRET_BASE + REFRESH_SECRET + ":addVersion",
                data: { payload: { data: Buffer.from(JSON.stringify(value)).toString("base64") } } });
            // Secret Manager can return the numeric project number instead of the project ID.
            const match = /^projects\/(?:free-map-router|[0-9]+)\/secrets\/fmr-oauth-refresh-grant\/versions\/([1-9][0-9]{0,19})$/.exec(response?.name ?? "");
            if (!match) fail("CREDENTIAL_UNAVAILABLE", "Google credential version could not be confirmed.");
            return match[1];
        },
    });
}

module.exports = { DRIVE_SCOPE, SCOPES, ORIGINS, CLIENT_ID, OAuthError,
    createGoogleAuthorization, createCredentialVault };
