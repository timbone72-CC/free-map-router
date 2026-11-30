"use strict";

const { timingSafeEqual } = require("node:crypto");
const { RouteContractError, buildBackendRequest, validateBackendResponse } = require("./google-route-contract.js");
const { WorkbookInboxError, MAX_INBOX_BYTES, WORKBOOK_FOLDER_ID } = require("./workbook-inbox-reader.js");
const { GoogleRouteProviderError } = require("./google-route-provider.js");
const { parseAddressInbox } = require("./inbox.js");
const { DriveRecordError, createGovernedDriveReader, createGovernedDriveWriter, createGovernedHandoffWriter, createFirestoreDriveSaveStore, validateHandoff, MAX_BYTES: DRIVE_MAX_BYTES } = require("./fmr-drive-records.js");
const { createRollingBackupCoordinator, createFirestoreRollingBackupStore, validateMutation: validateBackupMutation, validateReceipt: validateBackupReceipt } = require("./fmr-rolling-backup.js");
const { ORIGINS, OAuthError, createGoogleAuthorization, createCredentialVault } = require("./fmr-google-authorization.js");
const { createGrantCoordinator, createFirestoreGrantStore } = require("./fmr-grant-coordinator.js");
const { createLoginTransactions, createFirestoreLoginStore, readLoginCookie, clearLoginCookie } = require("./fmr-login-transaction.js");
const { createSessionService, createFirestoreSessionStore, readSessionCookie, clearSessionCookie, sessionCsrfToken } = require("./fmr-server-session.js");

const AUTH_MAX_BYTES = 16384;
const AUTH_WINDOW_MS = 600000;
const AUTH_START_LIMIT = 20;
const BASE = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_auth_limits/";

class AuthHttpError extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (status, code, message) => new AuthHttpError(status, code, message);
const HEADERS = Object.freeze({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
});

function json(response, status, payload, headers = {}) {
    response.writeHead(status, { ...HEADERS, "content-type": "application/json; charset=utf-8", ...headers });
    response.end(JSON.stringify(payload));
}
function redirect(response, cookies, location = "/") {
    response.writeHead(303, { ...HEADERS, location, ...(cookies.length ? { "set-cookie": cookies } : {}) });
    response.end();
}
function same(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== 64 || b.length !== 64) return false;
    const first = Buffer.from(a), second = Buffer.from(b);
    return first.length === second.length && timingSafeEqual(first, second);
}
function checkOrigin(request, origin, write) {
    const actual = request.headers.origin;
    const site = request.headers["sec-fetch-site"];
    if ((write ? actual !== origin : actual !== undefined && actual !== origin) ||
        (site !== undefined && site !== "same-origin" && site !== "none")) {
        throw bad(403, "ORIGIN_NOT_ALLOWED", "Use Free Map Router from its authorized address.");
    }
}
async function body(request, maxBytes = AUTH_MAX_BYTES) {
    if (!/^application\/json(?:\s*;|$)/i.test(String(request.headers["content-type"] ?? ""))) {
        throw bad(415, "JSON_REQUIRED", "Content-Type must be application/json.");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > maxBytes) throw bad(413, "REQUEST_TOO_LARGE", "Request body is too large.");
        chunks.push(chunk);
    }
    try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error();
        return parsed;
    } catch { throw bad(400, "INVALID_JSON", "A valid JSON object is required."); }
}
function requireMethod(request, method) {
    if (request.method !== method) throw bad(405, "METHOD_NOT_ALLOWED", "Request method is not allowed.");
}
function defaultRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}
function createLoginRateLimit({ environment, request, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment)) throw Error("Rate limit environment is required.");
    const url = BASE + environment;
    const send = request || defaultRequest();
    async function call(options, conflicts) {
        try { return { data: await send(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw bad(503, "AUTH_UNAVAILABLE", "Google sign-in is temporarily unavailable.");
        }
    }
    return async function reserveStart() {
        for (let attempt = 0; attempt < 4; attempt++) {
            const time = clock();
            const window = Math.floor(time / AUTH_WINDOW_MS);
            const previous = await call({ method: "GET", url }, ["NOT_FOUND"]);
            const f = previous?.data?.fields;
            const priorWindow = Number(f?.window?.integerValue);
            const priorCount = Number(f?.count?.integerValue);
            const version = previous?.data?.updateTime;
            if (previous && (!Number.isSafeInteger(priorWindow) || priorWindow > window ||
                !Number.isSafeInteger(priorCount) || priorCount < 1 || priorCount > AUTH_START_LIMIT ||
                typeof version !== "string" || !version)) {
                throw bad(503, "AUTH_UNAVAILABLE", "Google sign-in is temporarily unavailable.");
            }
            const count = previous && priorWindow === window ? priorCount : 0;
            if (count >= AUTH_START_LIMIT) throw bad(429, "AUTH_RATE_LIMIT", "Too many sign-in attempts. Try again later.");
            const condition = previous ? "currentDocument.updateTime=" + encodeURIComponent(version) : "currentDocument.exists=false";
            const result = await call({ method: "PATCH", url: url + "?" + condition, data: { fields: {
                window: { integerValue: String(window) }, count: { integerValue: String(count + 1) },
            } } }, ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
            if (result) return;
        }
        throw bad(503, "AUTH_UNAVAILABLE", "Google sign-in is temporarily unavailable.");
    };
}

const ERROR_STATUS = Object.freeze({
    LOGIN_EXPIRED: 400, ACCOUNT_NOT_ALLOWED: 403, IDENTITY_NOT_VERIFIED: 401,
    SCOPE_NOT_GRANTED: 403, REAUTHORIZATION_REQUIRED: 401,
    GOOGLE_RETRY_LATER: 503, GOOGLE_UNAVAILABLE: 503, GOOGLE_RESPONSE_INVALID: 503,
    CREDENTIAL_UNAVAILABLE: 503, CREDENTIAL_BUSY: 503, CREDENTIAL_RECOVERY_REQUIRED: 503,
});

// Provider error names are untrusted; map only fixed recognized values.
const PROVIDER_CALLBACK_ERRORS = Object.freeze({
    access_denied: [400, "LOGIN_CANCELLED", "Google sign-in was cancelled."],
    server_error: [503, "GOOGLE_RETRY_LATER", "Google authorization is temporarily unavailable."],
    temporarily_unavailable: [503, "GOOGLE_RETRY_LATER", "Google authorization is temporarily unavailable."],
    admin_policy_enforced: [403, "GOOGLE_POLICY_BLOCKED", "Google administrator policy blocked authorization."],
    org_internal: [403, "GOOGLE_POLICY_BLOCKED", "Google organization policy blocked authorization."],
    unauthorized_client: [503, "OAUTH_CLIENT_REJECTED", "Google client configuration is unavailable."],
    invalid_client: [503, "OAUTH_CLIENT_REJECTED", "Google client configuration is unavailable."],
});
const CALLBACK_NOTICE_CODES = new Set([...Object.keys(ERROR_STATUS), "LOGIN_CANCELLED", "GOOGLE_POLICY_BLOCKED",
    "OAUTH_CLIENT_REJECTED", "CLIENT_SECRET_UNAVAILABLE", "AUTH_UNAVAILABLE"]);

const DRIVE_READ_PATHS = Object.freeze({
    "/api/drive/address-corrections": "corrections",
    "/api/drive/manual-work": "manualWork",
});

function createAuthHttpHandler({ origin, login, sessions, grants, limitStart, businessReads = null, businessWrites = null, routeOperations = null, handoffOperations = null, backupOperations = null } = {}) {
    if (!Object.values(ORIGINS).includes(origin) || !login || !sessions || !grants || typeof limitStart !== "function") {
        throw Error("Unified authentication configuration is incomplete.");
    }
    if (businessReads && Object.values(DRIVE_READ_PATHS).some(name => typeof businessReads[name] !== "function")) {
        throw Error("Named business read handlers are incomplete.");
    }
    if (businessWrites && (!businessReads || Object.values(DRIVE_READ_PATHS).some(name => typeof businessWrites[name] !== "function"))) {
        throw Error("Named business write handlers are incomplete.");
    }
    if (routeOperations && (!["optimize", "readInbox"].some(name => typeof routeOperations[name] === "function") ||
        Object.keys(routeOperations).some(name => !["optimize", "readInbox"].includes(name) || typeof routeOperations[name] !== "function"))) throw Error("Route operations are incomplete.");
    if (handoffOperations && (typeof handoffOperations.routeOrder !== "function" || typeof handoffOperations.gigHandoff !== "function")) throw Error("Handoff operations are incomplete.");
    if (backupOperations && ["read","save","clear"].some(name => typeof backupOperations[name] !== "function")) throw Error("Rolling backup operations are incomplete.");
    return async function handle(request, response, url) {
        // Providers are supplied by trusted server configuration only; no live fallback.
        const callback = url.pathname === "/auth/callback";
        const browserCallback = callback && request.method === "GET" && String(request.headers.accept ?? "").includes("text/html");
        let consumed = false, callbackEligible = false;
        try {
            if (request.headers.host !== new URL(origin).host) {
                throw bad(403, "ORIGIN_NOT_ALLOWED", "Use the authorized application address.");
            }
            if (request.url.length > AUTH_MAX_BYTES) throw bad(413, "REQUEST_TOO_LARGE", "Request is too large.");
            if (!callback && url.search) throw bad(400, "INVALID_REQUEST", "Unexpected query parameters.");
            if (url.pathname === "/auth/start") {
                requireMethod(request, "POST");
                checkOrigin(request, origin, true);
                const input = await body(request);
                if (Object.keys(input).some(key => key !== "consent") ||
                    (input.consent !== undefined && typeof input.consent !== "boolean")) {
                    throw bad(400, "INVALID_REQUEST", "Invalid sign-in request.");
                }
                await limitStart();
                const start = await login.begin({ consent: input.consent === true });
                return json(response, 200, { url: start.url }, { "set-cookie": start.cookie });
            }
            if (callback) {
                requireMethod(request, "GET");
                callbackEligible = true;
                const states = url.searchParams.getAll("state"), codes = url.searchParams.getAll("code"), errors = url.searchParams.getAll("error");
                if (states.length !== 1 || !readLoginCookie(request.headers.cookie) ||
                    !((codes.length === 1 && errors.length === 0) || (errors.length === 1 && codes.length === 0))) {
                    throw bad(400, "LOGIN_EXPIRED", "Start Google sign-in again.");
                }
                const transaction = await login.consume({ state: states[0], cookieHeader: request.headers.cookie });
                consumed = true;
                if (errors.length) {
                    const details = Object.hasOwn(PROVIDER_CALLBACK_ERRORS, errors[0]) ? PROVIDER_CALLBACK_ERRORS[errors[0]] :
                        [503, "GOOGLE_UNAVAILABLE", "Google authorization did not complete."];
                    throw bad(...details);
                }
                const grant = await grants.connect({ code: codes[0], state: states[0], transaction });
                // Prove the renewable grant before claiming connected; never send the access token.
                await grants.access(grant);
                const previous = readSessionCookie(request.headers.cookie);
                const issued = await sessions.issue(grant);
                if (previous) await sessions.revoke(previous);
                return redirect(response, [clearLoginCookie(), issued.cookie], browserCallback ? "/#google-connection=CONNECTED" : "/");
            }
            if (url.pathname === "/auth/status") {
                requireMethod(request, "GET");
                checkOrigin(request, origin, false);
                const token = readSessionCookie(request.headers.cookie);
                if (!token) return json(response, 200, { connected: false });
                const grant = await grants.currentBinding();
                const session = grant ? await sessions.authenticate(token, grant) : null;
                if (!session) return json(response, 200, { connected: false }, { "set-cookie": clearSessionCookie() });
                try { await grants.access(grant); }
                catch (e) {
                    if (e instanceof OAuthError && e.code === "REAUTHORIZATION_REQUIRED") {
                        return json(response, 200, { connected: false }, { "set-cookie": clearSessionCookie() });
                    }
                    throw e;
                }
                return json(response, 200, { connected: true, email: session.email, expiresAt: session.expiresAt, csrfToken: session.csrfToken });
            }
            if (url.pathname === "/auth/disconnect") {
                requireMethod(request, "POST");
                checkOrigin(request, origin, true);
                const input = await body(request);
                if (Object.keys(input).length) throw bad(400, "INVALID_REQUEST", "Invalid disconnect request.");
                const token = readSessionCookie(request.headers.cookie);
                if (token && !same(request.headers["x-fmr-csrf"], sessionCsrfToken(token))) {
                    throw bad(403, "CSRF_REQUIRED", "Refresh the connection status and try again.");
                }
                // Independent local disconnect does not revoke the shared Google grant.
                const cleared = token ? await sessions.revoke(token) : clearSessionCookie();
                return json(response, 200, { connected: false }, { "set-cookie": [cleared, clearLoginCookie()] });
            }
            if (Object.hasOwn(DRIVE_READ_PATHS, url.pathname)) {
                const write = request.method === "POST";
                if (!write) requireMethod(request, "GET");
                checkOrigin(request, origin, write);
                if (request.url !== url.pathname) throw bad(400, "INVALID_REQUEST", "Use the exact named Drive operation.");
                const handlers = write ? businessWrites : businessReads;
                // Writes require a separately configured exclusive writer.
                if (!handlers) {
                    if (write && businessReads) throw bad(405, "METHOD_NOT_ALLOWED", "Permanent record saves are not enabled.");
                    throw bad(403, "CANDIDATE_DATA_DISABLED", "Business operations are not enabled on this candidate.");
                }
                const token = readSessionCookie(request.headers.cookie);
                if (!token) throw bad(401, "SESSION_REQUIRED", "Connect Google in Settings first.");
                if (write && !same(request.headers["x-fmr-csrf"], sessionCsrfToken(token))) {
                    throw bad(403, "CSRF_REQUIRED", "Refresh the connection status and try again.");
                }
                const grant = await grants.currentBinding();
                const session = grant ? await sessions.authenticate(token, grant) : null;
                if (!session) return json(response, 401, { ok: false, code: "SESSION_REQUIRED", message: "Connect Google in Settings first." }, { "set-cookie": clearSessionCookie() });
                const input = write ? await body(request, DRIVE_MAX_BYTES) : undefined;
                if (write && (Object.keys(input).length !== 2 || typeof input.expectedDigest !== "string" ||
                    !/^[a-f0-9]{64}$/.test(input.expectedDigest) || !input.record || typeof input.record !== "object" || Array.isArray(input.record))) {
                    throw bad(400, "INVALID_SAVE", "A record and its last observed digest are required.");
                }
                const access = await grants.access(grant);
                const handler = handlers[DRIVE_READ_PATHS[url.pathname]];
                const result = write ? await handler(access.accessToken, input) : await handler(access.accessToken);
                if (!result || (result.contents !== null && typeof result.contents !== "string")) throw Error("Invalid Drive result.");
                if (write) {
                    if (typeof result.contents !== "string" || !/^[a-f0-9]{64}$/.test(result.digest ?? "")) throw Error("Invalid save result.");
                    return json(response, 200, { contents: result.contents, digest: result.digest });
                }
                return json(response, 200, { contents: result.contents });
            }
            if (["/api/drive/backup", "/api/drive/backup/clear"].includes(url.pathname)) {
                if (!backupOperations) throw bad(403, "CANDIDATE_DATA_DISABLED", "Business operations are not enabled on this candidate.");
                const clear = url.pathname === "/api/drive/backup/clear";
                const read = !clear && request.method === "GET";
                requireMethod(request, read ? "GET" : "POST");
                checkOrigin(request, origin, !read);
                if (request.url !== url.pathname) throw bad(400, "INVALID_REQUEST", "Use the exact backup operation.");
                const token = readSessionCookie(request.headers.cookie);
                if (!token) throw bad(401, "SESSION_REQUIRED", "Connect Google in Settings first.");
                if (!read && !same(request.headers["x-fmr-csrf"], sessionCsrfToken(token))) throw bad(403, "CSRF_REQUIRED", "Check connection status and retry.");
                const grant = await grants.currentBinding();
                const session = grant ? await sessions.authenticate(token, grant) : null;
                if (!session) return json(response, 401, { ok: false, code: "SESSION_REQUIRED", message: "Connect Google in Settings first." }, { "set-cookie": clearSessionCookie() });
                const kind = read ? "read" : clear ? "clear" : "save";
                const input = read ? undefined : await body(request, clear ? AUTH_MAX_BYTES : DRIVE_MAX_BYTES);
                if (!read) validateBackupMutation(kind, input);
                const access = await grants.access(grant);
                const result = read ? await backupOperations.read(access.accessToken) : await backupOperations[kind](access.accessToken, input);
                return json(response, 200, validateBackupReceipt(kind, result, input));
            }
            if (["/api/drive/route-order", "/api/drive/gig-handoff"].includes(url.pathname)) {
                if (!handoffOperations) throw bad(403, "CANDIDATE_DATA_DISABLED", "Business operations are not enabled on this candidate.");
                requireMethod(request, "POST");
                checkOrigin(request, origin, true);
                if (request.url !== url.pathname) throw bad(400, "INVALID_REQUEST", "Use the exact workbook send operation.");
                const token = readSessionCookie(request.headers.cookie);
                if (!token) throw bad(401, "SESSION_REQUIRED", "Connect Google in Settings first.");
                if (!same(request.headers["x-fmr-csrf"], sessionCsrfToken(token))) throw bad(403, "CSRF_REQUIRED", "Check connection status and retry.");
                const grant = await grants.currentBinding();
                const session = grant ? await sessions.authenticate(token, grant) : null;
                if (!session) return json(response, 401, { ok: false, code: "SESSION_REQUIRED", message: "Connect Google in Settings first." }, { "set-cookie": clearSessionCookie() });
                const input = await body(request, DRIVE_MAX_BYTES);
                const kind = url.pathname === "/api/drive/route-order" ? "routeOrder" : "gigHandoff";
                let entries;
                try { entries = validateHandoff(kind, input); }
                catch { throw bad(400, "HANDOFF_INVALID", "The workbook send has invalid or mismatched data. Nothing was sent."); }
                const access = await grants.access(grant);
                const result = await handoffOperations[kind](access.accessToken, input);
                const expected = { ok: true, updatedAt: entries.at(-1).record.updatedAt,
                    routeOrderSaved: kind === "routeOrder", gigHandoffSaved: entries.some(entry => entry.kind === "gigHandoff") };
                if (!result || Object.keys(expected).some(key => result[key] !== expected[key])) {
                    throw bad(503, "HANDOFF_UNCONFIRMED", "The workbook send could not be confirmed. Keep local work and verify before retrying.");
                }
                return json(response, 200, expected);
            }
            if (["/optimize", "/workbook-inbox"].includes(url.pathname)) {
                const optimize = url.pathname === "/optimize";
                if (typeof routeOperations?.[optimize ? "optimize" : "readInbox"] !== "function") throw bad(403, "CANDIDATE_DATA_DISABLED", "Business operations are not enabled on this candidate.");
                requireMethod(request, optimize ? "POST" : "GET");
                checkOrigin(request, origin, optimize);
                if (request.url !== url.pathname) throw bad(400, "INVALID_REQUEST", "Use the exact route operation.");
                const token = readSessionCookie(request.headers.cookie);
                if (!token) throw bad(401, "SESSION_REQUIRED", "Connect Google in Settings first.");
                if (optimize && !same(request.headers["x-fmr-csrf"], sessionCsrfToken(token))) throw bad(403, "CSRF_REQUIRED", "Check connection status and retry.");
                const grant = await grants.currentBinding();
                const session = grant ? await sessions.authenticate(token, grant) : null;
                if (!session) return json(response, 401, { ok: false, code: "SESSION_REQUIRED", message: "Connect Google in Settings first." }, { "set-cookie": clearSessionCookie() });
                const input = optimize ? buildBackendRequest(await body(request, 256 * 1024)) : null;
                await grants.access(grant);
                // Keep the existing optimizer and read-only inbox service identity.
                if (optimize) {
                    const result = await routeOperations.optimize(input);
                    validateBackendResponse(input, result);
                    return json(response, 200, result);
                }
                const inbox = await routeOperations.readInbox();
                const raw = JSON.stringify(inbox);
                if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_INBOX_BYTES) throw bad(413, "WORKBOOK_INBOX_TOO_LARGE", "The workbook route inbox is too large.");
                try { parseAddressInbox(raw); }
                catch { throw bad(502, "WORKBOOK_INBOX_INVALID", "The workbook route inbox has an invalid structure."); }
                return json(response, 200, inbox);
            }
            throw bad(404, "NOT_FOUND", "Route not found.");
        } catch (e) {
            if (e instanceof RouteContractError) return json(response, e.code === "HOME_BY_CONFLICT" ? 422 : 400, { ok: false, code: e.code, message: e.message });
            if (e instanceof WorkbookInboxError || e instanceof GoogleRouteProviderError) return json(response, e.statusCode, { ok: false, code: e.code, message: e.message });
            const known = e instanceof AuthHttpError || e instanceof DriveRecordError || (e instanceof OAuthError && Object.hasOwn(ERROR_STATUS, e.code));
            const status = e instanceof AuthHttpError || e instanceof DriveRecordError ? e.status : known ? ERROR_STATUS[e.code] : 503;
            // Only fixed internally assigned diagnostics can refine credential errors.
            const diagnostic = e instanceof OAuthError && e.code === "CREDENTIAL_UNAVAILABLE" &&
                ["CLIENT_SECRET_UNAVAILABLE", "OAUTH_CLIENT_REJECTED"].includes(e.diagnostic) ? e.diagnostic : null;
            const code = diagnostic ?? (known ? e.code : "AUTH_UNAVAILABLE");
            const message = known ? e.message : "Google connection is temporarily unavailable.";
            const headers = { ...(consumed ? { "set-cookie": clearLoginCookie() } : {}), ...(status === 429 ? { "retry-after": "600" } : status === 503 ? { "retry-after": "5" } : {}) };
            if (browserCallback && callbackEligible) {
                // Only fixed application codes cross the redirect. An unconsumed callback may
                // belong to an older attempt: preserve the current login and session cookies.
                const result = CALLBACK_NOTICE_CODES.has(code) ? code : "AUTH_UNAVAILABLE";
                return redirect(response, consumed ? [clearLoginCookie()] : [], "/#google-connection=" + result);
            }
            return json(response, status, { ok: false, code, message }, headers);
        }
    };
}

function createConfiguredPermanentReads(env) {
    // Default remains data-disabled. Only trusted configuration can enable reads.
    const permanentReads = env.FMR_AUTH_PERMANENT_READS ?? "disabled";
    if (!["disabled", "read-only"].includes(permanentReads)) throw Error("Unknown permanent record read mode.");
    return permanentReads === "read-only" ? createGovernedDriveReader({
        fileIds: { corrections: env.FMR_AUTH_CORRECTIONS_FILE_ID, manualWork: env.FMR_AUTH_MANUAL_WORK_FILE_ID },
    }) : null;
}

// Never choose the auth namespace from an incoming Host header.
function configuredAuthEnvironment(env) {
    const mode = env.FMR_AUTH_MODE ?? "legacy";
    if (mode === "legacy") return null;
    if (!Object.hasOwn(ORIGINS, mode)) throw Error("Unknown FMR authentication mode.");
    if (mode === "production" && env.FMR_AUTH_PRODUCTION_READY !== "confirmed") {
        throw Error("Production cutover readiness must be explicitly confirmed.");
    }
    return mode;
}

function writerEnvironment(env) {
    // Existing direct factory fixtures default to candidate, not production.
    const environment = configuredAuthEnvironment({ ...env, FMR_AUTH_MODE: env.FMR_AUTH_MODE ?? "candidate" });
    if (!environment) throw Error("Unified writer environment required.");
    return environment;
}

function createConfiguredPermanentWriter(env, { fetchImpl, createStore = createFirestoreDriveSaveStore } = {}) {
    const mode = env.FMR_AUTH_PERMANENT_WRITES ?? "disabled";
    if (mode === "disabled") return null;
    if (mode !== "exclusive-writer") throw Error("Unknown permanent record write mode.");
    if (env.FMR_AUTH_PERMANENT_READS !== "read-only") throw Error("Verified permanent record reads are required before writes.");
    // This is an operator-attested release gate, not proof of quiescence.
    // Cached legacy clients and other writers must actually be excluded first.
    if (env.FMR_AUTH_LEGACY_WRITERS_QUIESCED !== "confirmed") throw Error("Exclusive legacy writer isolation must be confirmed.");
    createConfiguredPermanentReads(env); // Validate identical, distinct pinned IDs before initializing storage.
    return createGovernedDriveWriter({
        fetchImpl,
        store: createStore({ environment: writerEnvironment(env) }),
        fileIds: { corrections: env.FMR_AUTH_CORRECTIONS_FILE_ID, manualWork: env.FMR_AUTH_MANUAL_WORK_FILE_ID },
    });
}

function createConfiguredPermanentWrites(env, dependencies) {
    const writer = createConfiguredPermanentWriter(env, dependencies);
    // Do not expose internal reconciliation as an HTTP handler.
    return writer ? Object.freeze({ corrections: writer.corrections, manualWork: writer.manualWork }) : null;
}

function createConfiguredRouteOperations(env, { optimize, readInbox } = {}) {
    const optimizeMode = env.FMR_AUTH_ROUTE_OPTIMIZE ?? "disabled";
    const inboxMode = env.FMR_AUTH_WORKBOOK_INBOX ?? "disabled";
    if (!["disabled", "enabled"].includes(optimizeMode)) throw Error("Unknown route optimization mode.");
    if (!["disabled", "read-only"].includes(inboxMode)) throw Error("Unknown workbook inbox mode.");
    const operations = {};
    if (optimizeMode === "enabled") {
        if (env.GOOGLE_CLOUD_PROJECT !== "free-map-router" || typeof optimize !== "function") throw Error("Approved optimizer project and provider required.");
        operations.optimize = optimize;
    }
    if (inboxMode === "read-only") {
        if (env.FMR_AUTH_PERMANENT_READS !== "read-only") throw Error("Permanent record reads are required before workbook inbox access.");
        createConfiguredPermanentReads(env);
        const pin = env.FMR_AUTH_WORKBOOK_INBOX_FILE_ID;
        if (typeof pin !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(pin) ||
            [env.FMR_AUTH_CORRECTIONS_FILE_ID, env.FMR_AUTH_MANUAL_WORK_FILE_ID, WORKBOOK_FOLDER_ID].includes(pin) ||
            typeof readInbox !== "function") throw Error("Verified workbook inbox file ID and reader required.");
        operations.readInbox = () => readInbox({ expectedFileId: pin });
    }
    return Object.keys(operations).length ? Object.freeze(operations) : null;
}

function createConfiguredHandoffWriter(env, { fetchImpl, createStore = createFirestoreDriveSaveStore } = {}) {
    const mode = env.FMR_AUTH_WORKBOOK_HANDOFF ?? "disabled";
    if (mode === "disabled") return null;
    if (mode !== "exclusive-writer") throw Error("Unknown workbook handoff mode.");
    if (env.FMR_AUTH_LEGACY_WRITERS_QUIESCED !== "confirmed") throw Error("Exclusive legacy writer isolation must be confirmed.");
    if (env.FMR_AUTH_WORKBOOK_INBOX !== "read-only" || env.FMR_AUTH_PERMANENT_READS !== "read-only") {
        throw Error("Permanent record and workbook inbox read configuration is required before handoff.");
    }
    const ids = [env.FMR_AUTH_CORRECTIONS_FILE_ID, env.FMR_AUTH_MANUAL_WORK_FILE_ID,
        env.FMR_AUTH_WORKBOOK_INBOX_FILE_ID, env.FMR_AUTH_ROUTE_ORDER_FILE_ID, env.FMR_AUTH_GIG_HANDOFF_FILE_ID];
    if (ids.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(id) || id === WORKBOOK_FOLDER_ID) ||
        new Set(ids).size !== ids.length) throw Error("Verified distinct workbook and permanent file IDs are required.");
    return createGovernedHandoffWriter({
        fetchImpl, store: createStore({ environment: writerEnvironment(env) }),
        fileIds: { routeOrder: env.FMR_AUTH_ROUTE_ORDER_FILE_ID, gigHandoff: env.FMR_AUTH_GIG_HANDOFF_FILE_ID },
    });
}

function createConfiguredHandoffOperations(env, dependencies) {
    const writer = createConfiguredHandoffWriter(env, dependencies);
    return writer ? Object.freeze({ routeOrder: writer.routeOrder, gigHandoff: writer.gigHandoff }) : null;
}

// Trusted server-side composition only. Initialization and recovery are
// explicit internal operations; startup never adopts or changes a backup.
function createConfiguredBackupCoordinator(env, { fetchImpl, createStore = createFirestoreRollingBackupStore } = {}) {
    const mode = env.FMR_AUTH_ROLLING_BACKUP ?? "disabled";
    if (mode === "disabled") return null;
    if (mode !== "exclusive-writer") throw Error("Unknown rolling backup mode.");
    if (env.FMR_AUTH_LEGACY_WRITERS_QUIESCED !== "confirmed") throw Error("Exclusive legacy writer isolation must be confirmed.");
    const fileId = env.FMR_AUTH_BACKUP_FILE_ID;
    const otherIds = [env.FMR_AUTH_CORRECTIONS_FILE_ID, env.FMR_AUTH_MANUAL_WORK_FILE_ID,
        env.FMR_AUTH_WORKBOOK_INBOX_FILE_ID, env.FMR_AUTH_ROUTE_ORDER_FILE_ID, env.FMR_AUTH_GIG_HANDOFF_FILE_ID];
    if (typeof fileId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(fileId) ||
        fileId === WORKBOOK_FOLDER_ID || otherIds.includes(fileId)) throw Error("Verified distinct existing backup file ID is required.");
    return createRollingBackupCoordinator({ fileId, fetchImpl, store: createStore({ environment: writerEnvironment(env) }) });
}

function createConfiguredBackupOperations(env, dependencies) {
    const coordinator = createConfiguredBackupCoordinator(env, dependencies);
    return coordinator ? Object.freeze({ read: coordinator.read, save: coordinator.save, clear: coordinator.clear }) : null;
}

function configuredCredentialSettings(env) {
    const environment = configuredAuthEnvironment(env);
    if (!environment) return null;
    const allowedEmail = String(env.FMR_ALLOWED_EMAIL ?? "").trim().toLowerCase();
    const clientSecretVersion = env.FMR_AUTH_CLIENT_SECRET_VERSION;
    if (!allowedEmail || typeof clientSecretVersion !== "string" || !/^[1-9][0-9]{0,19}$/.test(clientSecretVersion)) {
        throw Error("Unified authentication requires an explicitly configured numeric credential version.");
    }
    // Version 1 was previously exposed. Retention is an explicit operator
    // risk decision, never the default and never a browser-controlled option.
    if (clientSecretVersion === "1" && env.FMR_AUTH_RETAIN_EXPOSED_V1 !== "accepted") {
        throw Error("Unified authentication requires a replacement credential or explicit acceptance of version 1 risk.");
    }
    return Object.freeze({ environment, allowedEmail, clientSecretVersion });
}

function createConfiguredCandidateAuth(env = process.env, providers = {}) {
    const settings = configuredCredentialSettings(env);
    if (!settings) return null;
    const { environment, allowedEmail, clientSecretVersion } = settings;
    const businessReads = createConfiguredPermanentReads(env);
    const routeOperations = createConfiguredRouteOperations(env, providers);
    const businessWrites = createConfiguredPermanentWrites(env);
    const handoffOperations = createConfiguredHandoffOperations(env);
    const backupOperations = createConfiguredBackupOperations(env);
    const vault = createCredentialVault({ environment, clientSecretVersion });
    const authorization = createGoogleAuthorization({ environment, allowedEmail, readClientSecret: () => vault.readClientSecret() });
    const grants = createGrantCoordinator({ store: createFirestoreGrantStore({ environment }), vault, authorization, allowedEmail });
    const login = createLoginTransactions({ store: createFirestoreLoginStore({ environment }), authorization });
    const sessions = createSessionService({ store: createFirestoreSessionStore({ environment }), allowedEmail });
    return createAuthHttpHandler({ origin: ORIGINS[environment], login, sessions, grants, businessReads, businessWrites, routeOperations, handoffOperations, backupOperations, limitStart: createLoginRateLimit({ environment }) });
}

module.exports = { AUTH_MAX_BYTES, AUTH_WINDOW_MS, AUTH_START_LIMIT, createLoginRateLimit, createAuthHttpHandler, createConfiguredCandidateAuth, createConfiguredPermanentReads, createConfiguredPermanentWrites, createConfiguredRouteOperations, createConfiguredHandoffOperations, createConfiguredBackupCoordinator, createConfiguredBackupOperations, configuredAuthEnvironment, configuredCredentialSettings, createConfiguredPermanentWriter, createConfiguredHandoffWriter };
