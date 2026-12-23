"use strict";

const { timingSafeEqual } = require("node:crypto");
const { ORIGINS } = require("./fmr-google-authorization.js");
const { WORKSPACE_COOKIE_NAME, readLoginCookie } = require("./fmr-login-transaction.js");
const { readWorkspaceProofCookie } = require("./fmr-workspace-identity.js");
const { readWorkspaceSessionCookie } = require("./fmr-workspace-session.js");
const { businessSpec, BusinessError } = require("./fmr-workspace-business.js");
const MAX_BYTES = 16384;
const MANAGEMENT_MAX_BYTES = 65536;
const enrollmentPaths = Object.freeze({
    "/workspace-auth/device/register": ["POST", "enrollment"],
    "/workspace-auth/device/inspect": ["POST", "enrollment"],
    "/workspace-auth/owner/bootstrap/begin": ["POST", "enrollment"],
    "/workspace-auth/owner/bootstrap/finish": ["POST", "enrollment"],
    "/workspace-auth/owner/recovery/begin": ["POST", "recovery"],
    "/workspace-auth/owner/recovery/finish": ["POST", "recovery"],
    "/workspace-auth/owner/codes/begin": ["POST", "delivery"],
    "/workspace-auth/owner/codes/finish": ["POST", "delivery"],
});
const managementPaths = Object.freeze({
    "/workspace-auth/manage/overview": ["GET", "privileged"],
    "/workspace-auth/manage/invite/prepare": ["POST", "privileged"],
    "/workspace-auth/manage/admin-enrollment/take": ["POST", "enrollment"],
    "/workspace-auth/manage/members": ["GET", "privileged"],
    "/workspace-auth/manage/devices": ["GET", "privileged"],
    "/workspace-auth/manage/permissions": ["POST", "privileged"],
    "/workspace-auth/manage/challenge": ["POST", "privileged"],
    "/workspace-auth/manage/change": ["POST", "privileged"],
    "/workspace-auth/manage/admin-enrollment/finish": ["POST", "enrollment"],
});
const paths = Object.freeze({
    "/workspace-auth/start": ["POST", "login"],
    "/workspace-auth/callback": ["GET", "login"],
    "/workspace-auth/session": ["POST", "session"],
    "/workspace-auth/status": ["GET", "session"],
    "/workspace-auth/sign-out": ["POST", "session"],
});
// Only the validated server-owned operation kind selects admission lanes.
function businessLane(kind) {
    if (["activeRouteRead", "activeRouteCombinedRead", "sharedSyncRead", "corrections", "manualWork", "inbox"].includes(kind)) return "syncRead";
    if (["activeRouteIntent", "activeRouteSave", "activeRouteRetire", "sharedSyncWrite", "saveCorrections", "saveManualWork"].includes(kind)) return "syncWrite";
    if (["optimize", "routeOrder", "gigHandoff"].includes(kind)) return "routing";
    return "session";
}
const headers = Object.freeze({
    "cache-control": "no-store", "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
});
class HttpBoundaryError extends Error {
    constructor(status, code) { super(code); this.httpStatus = status; this.httpCode = code; }
}
const fail = (status, code) => new HttpBoundaryError(status, code);
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const digest = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
function same(a, b) {
    return digest(a) && digest(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}
function json(response, status, payload, extra = {}) {
    response.writeHead(status, { ...headers, "content-type": "application/json; charset=utf-8", ...extra });
    response.end(JSON.stringify(payload));
}
function device(request) {
    const deviceId = request.headers["x-fmr-device-id"], secret = request.headers["x-fmr-device-secret"];
    if (!uuid(deviceId) || !token(secret)) throw fail(401, "DEVICE_REQUIRED");
    return Object.freeze({ deviceId, secret });
}
async function jsonBody(request, maxBytes = MAX_BYTES) {
    if (typeof request.headers["content-type"] !== "string" ||
        !/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"])) throw fail(415, "JSON_REQUIRED");
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > maxBytes) throw fail(413, "REQUEST_TOO_LARGE");
        chunks.push(bytes);
    }
    let input;
    try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { throw fail(400, "INVALID_REQUEST"); }
    if (!input || typeof input !== "object" || Array.isArray(input)) throw fail(400, "INVALID_REQUEST");
    return input;
}
const clearLogin = () => WORKSPACE_COOKIE_NAME + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0";
const errors = Object.freeze({
    WORKSPACE_IDENTITY_DENIED: [401, "IDENTITY_REQUIRED"],
    WORKSPACE_SESSION_DENIED: [401, "SESSION_REQUIRED"],
    LOGIN_EXPIRED: [401, "IDENTITY_REQUIRED"],
    AUTH_RATE_DENIED: [403, "AUTH_DENIED"],
    MANAGEMENT_DENIED: [403, "MANAGEMENT_DENIED"],
    ADMIN_ENROLLMENT_DENIED: [403, "MANAGEMENT_DENIED"],
    OWNER_BOOTSTRAP_DENIED: [403, "ENROLLMENT_DENIED"],
    OWNER_RECOVERY_DENIED: [403, "ENROLLMENT_DENIED"],
    OWNER_DELIVERY_DENIED: [403, "ENROLLMENT_DENIED"],
    ENROLLMENT_DENIED: [403, "ENROLLMENT_DENIED"],
    DELIVERY_DENIED: [403, "ENROLLMENT_DENIED"],
    PRIVILEGED_PROOF_DENIED: [403, "MANAGEMENT_DENIED"],
    PASSKEY_DENIED: [403, "MANAGEMENT_DENIED"],
    WORKSPACE_ACTION_DENIED: [403, "MANAGEMENT_DENIED"],
    WORKSPACE_DENIED: [403, "MANAGEMENT_DENIED"],
    DEVICE_DENIED: [403, "MANAGEMENT_DENIED"],
    WORKSPACE_POLICY_STALE: [409, "WORKSPACE_POLICY_STALE"],
    ENTITLEMENT_LIMIT: [403, "ENTITLEMENT_LIMIT"],
    ENTITLEMENT_INACTIVE: [403, "ENTITLEMENT_INACTIVE"],
    ENTITLEMENT_FEATURE: [403, "ENTITLEMENT_FEATURE"],
});

// This is a private composition boundary, not mounted by the live server.
// sourceKey MUST come from a trusted ingress adapter with keyed canonical
// source derivation. No IP, forwarding header or caller selector fallback.
function createWorkspaceAuthHttpHandler({ environment, hostEnvironment = environment, identity, sessions, rateLimiter, sourceKey, management = null, enrollment = null, invitations = null, business = null } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || !Object.hasOwn(ORIGINS, hostEnvironment) ||
        ["begin", "finish", "verifyIdentity", "clearProofCookie"].some(k => typeof identity?.[k] !== "function") ||
        ["issue", "authenticate", "revoke"].some(k => typeof sessions?.[k] !== "function") ||
        ["consumeSource", "consumeActor"].some(k => typeof rateLimiter?.[k] !== "function") ||
        typeof sourceKey !== "function" || (management !== null && typeof management.handle !== "function") ||
        (enrollment !== null && typeof enrollment.handle !== "function") ||
        (invitations !== null && (typeof invitations.accept !== "function" || typeof identity.verifyInvitation !== "function")) ||
        (business !== null && typeof business.handle !== "function"))
        throw Error("Workspace HTTP configuration incomplete.");
    const origin = ORIGINS[hostEnvironment], host = new URL(origin).host;
    async function chargeActor(lane, who) {
        if (!who || who.environment !== environment ||
            typeof who.workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(who.workspaceId) ||
            typeof who.subject !== "string" || !who.subject || who.subject.length > 255 ||
            who.subject.trim() !== who.subject || /[\x00-\x20\x7f]/.test(who.subject))
            throw fail(401, "IDENTITY_REQUIRED");
        await rateLimiter.consumeActor(lane, { environment, workspaceId: who.workspaceId, subject: who.subject });
    }
    return async function handle(request, response) {
        try {
            if (typeof request.url !== "string" || request.url.length > MAX_BYTES)
                throw fail(413, "REQUEST_TOO_LARGE");
            if (!request.url.startsWith("/") || request.url.startsWith("//") || /[\\#]/.test(request.url))
                throw fail(400, "INVALID_REQUEST");
            const url = new URL(request.url, origin);
            if (url.origin !== origin || request.headers.host !== host)
                throw fail(403, "ORIGIN_NOT_ALLOWED");
            const managed = Object.hasOwn(managementPaths, url.pathname);
            const enrolling = Object.hasOwn(enrollmentPaths, url.pathname);
            const accepting = url.pathname === "/workspace-auth/invite/accept" && invitations !== null;
            const operation = business && businessSpec(url.pathname, request.method);
            const spec = operation ? [request.method, businessLane(operation.kind)] : accepting ? ["POST", "enrollment"] : enrolling && enrollment ? enrollmentPaths[url.pathname] :
                managed && management ? managementPaths[url.pathname] :
                Object.hasOwn(paths, url.pathname) ? paths[url.pathname] : null;
            if (!spec) throw fail(404, "NOT_FOUND");
            const [method, lane] = spec;
            if (request.method !== method) throw fail(405, "METHOD_NOT_ALLOWED");
            const callback = url.pathname === "/workspace-auth/callback";
            if (request.url.split("?")[0] !== url.pathname || (!callback && request.url !== url.pathname))
                throw fail(400, "INVALID_REQUEST");
            if (!callback) {
                const actual = request.headers.origin, site = request.headers["sec-fetch-site"];
                if ((method === "POST" ? actual !== origin : actual !== undefined && actual !== origin) ||
                    (site !== undefined && site !== "same-origin" && site !== "none"))
                    throw fail(403, "ORIGIN_NOT_ALLOWED");
            }
            const source = await sourceKey(request);
            if (!digest(source)) throw fail(503, "AUTH_UNAVAILABLE");
            await rateLimiter.consumeSource(lane, source);
            // Large business writes are not parsed until session and CSRF
            // checks succeed. Authentication bodies keep their smaller caps.
            const input = method === "POST" && !operation ? await jsonBody(request, managed || enrolling ? MANAGEMENT_MAX_BYTES : MAX_BYTES) : null;
            if (!managed && !enrolling && input && Object.keys(input).length) throw fail(400, "INVALID_REQUEST");
            const cookies = request.headers.cookie;
            if (url.pathname === "/workspace-auth/start") {
                const result = await identity.begin();
                return json(response, 200, { url: result.url }, { "set-cookie": result.cookie });
            }
            if (callback) {
                const state = url.searchParams.getAll("state"), code = url.searchParams.getAll("code");
                if (state.length !== 1 || code.length !== 1 || !token(state[0]) ||
                    !code[0] || url.searchParams.has("error") || !readLoginCookie(cookies, WORKSPACE_COOKIE_NAME))
                    throw fail(401, "IDENTITY_REQUIRED");
                const result = await identity.finish({ code: code[0], state: state[0], cookieHeader: cookies },
                    who => chargeActor("login", who));
                // Fixed redirect only; never put proofs, Google code or state in it.
                response.writeHead(303, { ...headers, location: environment === "candidate" ? "/?update=1#workspace-identity=VERIFIED" : "/#workspace-identity=VERIFIED",
                    "set-cookie": [clearLogin(), result.cookie] });
                return response.end();
            }
            if (accepting) {
                const proof = readWorkspaceProofCookie(cookies);
                if (!proof) throw fail(401, "IDENTITY_REQUIRED");
                const actor = await identity.verifyInvitation(proof);
                await chargeActor(lane, actor);
                return json(response, 200, await invitations.accept(actor));
            }
            if (enrolling) {
                // No normal session is required or issued for a pending or
                // recovery-restricted installation. Exact origin, source and
                // verified actor admission still apply.
                const loginProof = readWorkspaceProofCookie(cookies);
                if (!loginProof) throw fail(401, "IDENTITY_REQUIRED");
                const actor = await identity.verifyIdentity(loginProof);
                await chargeActor(lane, actor);
                const credential = url.pathname === "/workspace-auth/device/register" ? null : device(request);
                const result = await enrollment.handle(url.pathname, { actor, credential, loginProof, input });
                return json(response, 200, result);
            }
            const credential = device(request);
            const sessionToken = readWorkspaceSessionCookie(cookies);
            if (url.pathname === "/workspace-auth/session") {
                const proof = readWorkspaceProofCookie(cookies);
                if (!proof) throw fail(401, "IDENTITY_REQUIRED");
                const who = await identity.verifyIdentity(proof);
                await chargeActor(lane, who);
                const issued = await sessions.issue(proof, credential);
                // The consumed identity proof is cleared, and the session token
                // is delivered only as an HttpOnly cookie, never JSON.
                if (sessionToken) await sessions.revoke(sessionToken, credential);
                return json(response, 200, { connected: true, expiresAt: issued.expiresAt },
                    { "set-cookie": [issued.cookie, identity.clearProofCookie()] });
            }
            const session = sessionToken ? await sessions.authenticate(sessionToken, credential) : null;
            if (!session) {
                if (url.pathname === "/workspace-auth/status") return json(response, 200, { connected: false });
                throw fail(401, "SESSION_REQUIRED");
            }
            if (session.deviceId !== credential.deviceId || !digest(session.csrfToken) || !Number.isSafeInteger(session.expiresAt))
                throw fail(401, "SESSION_REQUIRED");
            await chargeActor(lane, session);
            if (url.pathname === "/workspace-auth/status") return json(response, 200,
                { connected: true, expiresAt: session.expiresAt, csrfToken: session.csrfToken });
            if (operation) {
                if (method === "POST" && !same(request.headers["x-fmr-csrf"], session.csrfToken))
                    throw fail(403, "CSRF_REQUIRED");
                const body = method === "POST" ? await jsonBody(request, operation.maxBytes) : null;
                const actor = Object.freeze({ environment, workspaceId: session.workspaceId, subject: session.subject });
                const revalidateSession = async () => {
                    const current = await sessions.authenticate(sessionToken,credential);
                    return Boolean(current && current.environment === actor.environment &&
                        current.workspaceId === actor.workspaceId && current.subject === actor.subject &&
                        current.deviceId === credential.deviceId && same(current.csrfToken,session.csrfToken));
                };
                return json(response, 200, await business.handle(url.pathname, method, { actor, credential, input: body,
                    ...(operation.kind === "appEntry" || operation.sharedSync || operation.activeRoute ? { sessionExpiresAt: session.expiresAt } : {}),
                    ...(operation.sharedSync || operation.activeRoute ? { revalidateSession } : {}) }));
            }
            if (managed) {
                if (method === "POST" && !same(request.headers["x-fmr-csrf"], session.csrfToken))
                    throw fail(403, "CSRF_REQUIRED");
                const actor = Object.freeze({ environment, workspaceId: session.workspaceId, subject: session.subject });
                const finishEnrollment = ["/workspace-auth/manage/admin-enrollment/finish", "/workspace-auth/manage/admin-enrollment/take"].includes(url.pathname);
                const loginProof = finishEnrollment ? readWorkspaceProofCookie(cookies) : null;
                if (finishEnrollment && !loginProof) throw fail(401, "IDENTITY_REQUIRED");
                const result = await management.handle(url.pathname, { actor, credential, sessionToken, input,
                    ...(finishEnrollment ? { loginProof } : {}) });
                return json(response, 200, result);
            }
            if (!same(request.headers["x-fmr-csrf"], session.csrfToken)) throw fail(403, "CSRF_REQUIRED");
            const cleared = await sessions.revoke(sessionToken, credential);
            return json(response, 200, { connected: false }, { "set-cookie": [cleared, identity.clearProofCookie()] });
        } catch (e) {
            if (e?.code === "AUTH_RATE_LIMITED" && Number.isSafeInteger(e.retryAfterSeconds) &&
                e.retryAfterSeconds > 0 && e.retryAfterSeconds <= 900)
                return json(response, 429, { ok: false, code: "AUTH_RATE_LIMITED" }, { "retry-after": String(e.retryAfterSeconds) });
            if (e instanceof BusinessError) return json(response, e.status, { ok: false, code: e.code, message: e.message });
            const known = Object.hasOwn(errors, e?.code) ? errors[e.code] : null;
            const status = known?.[0] ?? (e instanceof HttpBoundaryError ? e.httpStatus : 503);
            const code = known?.[1] ?? (e instanceof HttpBoundaryError ? e.httpCode : "AUTH_UNAVAILABLE");
            return json(response, status, { ok: false, code });
        }
    };
}

module.exports = { createWorkspaceAuthHttpHandler };
