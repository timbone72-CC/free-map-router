"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createHash } = require("node:crypto");
const { createRequestHandler } = require("../google-route-server.js");
const { createAuthHttpHandler, createConfiguredCandidateAuth, createLoginRateLimit, AUTH_START_LIMIT, AUTH_WINDOW_MS } = require("../fmr-auth-http.js");
const { createGoogleAuthorization, ORIGINS, DRIVE_SCOPE, OAuthError } = require("../fmr-google-authorization.js");
const { createGrantCoordinator } = require("../fmr-grant-coordinator.js");
const { createLoginTransactions } = require("../fmr-login-transaction.js");
const { createSessionService } = require("../fmr-server-session.js");

const origin = ORIGINS.candidate, host = new URL(origin).host;
const email = "company@example.com", scope = "openid email " + DRIVE_SCOPE;
function memory() {
    let version = 0;
    const rows = new Map();
    return {
        async read(key) { return structuredClone(rows.get(key) ?? null); },
        async create(key, record) {
            if (rows.has(key)) return false;
            rows.set(key, { record: structuredClone(record), version: String(++version) }); return true;
        },
        async replace(key, expected, record) {
            if (rows.get(key)?.version !== expected) return false;
            rows.set(key, { record: structuredClone(record), version: String(++version) }); return true;
        },
        async consume(key, expected) {
            if (rows.get(key)?.version !== expected) return false;
            rows.delete(key); return true;
        },
        async remove(key) { rows.delete(key); },
    };
}
async function fixture(t, businessReads = null, businessWrites = null, routeOperations = null, handoffOperations = null, backupOperations = null, environment = "candidate") {
    const origin = ORIGINS[environment], host = new URL(origin).host;
    let nonce, wrong = false, outage = false, clientRejected = false, refreshCalls = 0, connectCalls = 0, limits = 0;
    let row = null, version = 0;
    const secrets = new Map();
    const authorization = createGoogleAuthorization({ environment, allowedEmail: email,
        readClientSecret: async () => "fixture-secret",
        verifyIdentity: async () => ({ sub: "subject", email: wrong ? "wrong@example.com" : email, email_verified: true, nonce }),
        fetchImpl: async (url, options) => {
            if (outage) throw Error("sensitive failure");
            if (clientRejected) return { ok: false, status: 401, json: async () => ({ error: "invalid_client", error_description: "private-provider-detail" }) };
            const refresh = options.body.get("grant_type") === "refresh_token";
            if (refresh) refreshCalls++; else connectCalls++;
            return { ok: true, status: 200, json: async () => ({ access_token: "not-browser-access", token_type: "Bearer", expires_in: 3600,
                ...(refresh ? {} : { refresh_token: "not-browser-refresh", id_token: "identity", scope }) }) };
        },
    });
    let loginClockOffset = 0;
    const login = createLoginTransactions({ authorization, store: memory(), clock: () => Date.now() + loginClockOffset });
    const sessions = createSessionService({ store: memory(), allowedEmail: email });
    const grants = createGrantCoordinator({ allowedEmail: email, authorization,
        store: { async read() { return structuredClone(row); }, async compareAndSet(expected, state) {
            if ((row?.version ?? null) !== expected) return false;
            row = { version: String(++version), state: structuredClone(state) }; return true;
        } },
        vault: { async readGrant(v) { return structuredClone(secrets.get(v)); }, async appendGrant(g) {
            const v = String(secrets.size + 1); secrets.set(v, structuredClone(g)); return v;
        } },
    });
    const candidateAuth = createAuthHttpHandler({ origin, login, sessions, grants, businessReads, businessWrites, routeOperations, handoffOperations, backupOperations, limitStart: async () => { limits++; } });
    const server = http.createServer(createRequestHandler({
        candidateAuth, authOrigin: origin, optimize: async () => { throw Error("live optimization called"); },
        readInbox: async () => { throw Error("live inbox called"); },
        authenticate: async () => { throw Error("legacy auth called"); },
    }));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    function request(path, { method = "GET", headers = {}, body } = {}) {
        return new Promise((resolve, reject) => {
            const req = http.request({ hostname: "127.0.0.1", port: server.address().port, path, method,
                headers: { host, ...headers } }, res => {
                const chunks = [];
                res.on("data", chunk => chunks.push(chunk));
                res.on("end", () => {
                    const raw = Buffer.concat(chunks).toString("utf8");
                    resolve({ status: res.statusCode, headers: res.headers, raw, body: raw ? JSON.parse(raw) : null });
                });
            });
            req.on("error", reject);
            req.end(body);
        });
    }
    const post = (path, input = {}, headers = {}) => request(path, { method: "POST", body: JSON.stringify(input),
        headers: { origin, "content-type": "application/json", ...headers } });
    async function start() {
        const r = await post("/auth/start");
        assert.equal(r.status, 200);
        const u = new URL(r.body.url);
        nonce = u.searchParams.get("nonce");
        return { response: r, state: u.searchParams.get("state"), cookie: r.headers["set-cookie"][0].split(";")[0] };
    }
    async function finish(s) {
        return request("/auth/callback?code=fixture-code&state=" + s.state, { headers: { cookie: s.cookie } });
    }
    return { request, post, start, finish, grants, setWrong: value => { wrong = value; }, setOutage: value => { outage = value; }, setClientRejected: value => { clientRejected = value; }, expireLogin: () => { loginClockOffset = AUTH_WINDOW_MS + 1000; }, resetLoginClock: () => { loginClockOffset = 0; },
        counts: () => ({ refreshCalls, connectCalls, limits }) };
}

test("candidate HTTP completes real component flow, verifies renewal, exposes no credentials and disconnects only one device", async t => {
    const f = await fixture(t);
    const first = await f.start(), callback = await f.finish(first);
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.location, "/");
    assert.equal(callback.headers["referrer-policy"], "no-referrer");
    assert.equal(callback.headers["cache-control"], "no-store");
    assert.equal(callback.headers["set-cookie"].length, 2);
    const session = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie: session } });
    assert.equal(status.body.connected, true);
    assert.equal(status.body.email, email);
    assert.equal(status.body.csrfToken.length, 64);
    assert.equal(f.counts().refreshCalls, 1);
    assert.doesNotMatch(JSON.stringify([callback, status]), /not-browser-access|not-browser-refresh|fixture-secret|fixture-code/);
    const second = await f.finish(await f.start());
    const secondCookie = second.headers["set-cookie"][1].split(";")[0];
    assert.equal((await f.post("/auth/disconnect", {}, { cookie: session })).status, 403);
    assert.equal((await f.post("/auth/disconnect", {}, { cookie: session, "x-fmr-csrf": status.body.csrfToken })).status, 200);
    assert.equal((await f.request("/auth/status", { headers: { cookie: session } })).body.connected, false);
    assert.equal((await f.request("/auth/status", { headers: { cookie: secondCookie } })).body.connected, true);
});

test("candidate rejects foreign origins, alternate host, legacy bearer and business endpoints without touching providers", async t => {
    const f = await fixture(t);
    assert.equal((await f.request("/health")).body.ok, true);
    assert.equal((await f.post("/auth/start", {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await f.post("/auth/start", {}, { host: new URL(ORIGINS.production).host })).status, 403);
    assert.equal((await f.request("/auth/status", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await f.request("/workbook-inbox", { headers: { authorization: "Bearer legacy" } })).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await f.post("/optimize")).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await f.request("/auth/start")).status, 405);
    assert.equal((await f.post("/auth/start", { arbitrary: true })).status, 400);
    assert.equal((await f.post("/auth/start", { consent: "x".repeat(17000) })).status, 413);
    assert.deepEqual(f.counts(), { refreshCalls: 0, connectCalls: 0, limits: 0 });
});
test("duplicate callback parameters and wrong browser do not consume valid login; cancelled login is consumed", async t => {
    const f = await fixture(t), first = await f.start(), second = await f.start();
    const duplicate = await f.request("/auth/callback?code=a&code=b&state=" + second.state, { headers: { cookie: second.cookie } });
    assert.equal(duplicate.status, 400);
    assert.equal(duplicate.headers["set-cookie"], undefined);
    assert.equal((await f.finish({ ...second, cookie: first.cookie })).status, 400);
    const cancelled = await f.request("/auth/callback?error=access_denied&state=" + second.state, { headers: { cookie: second.cookie } });
    assert.equal(cancelled.body.code, "LOGIN_CANCELLED");
    assert.equal((await f.finish(second)).status, 400);
    assert.equal(f.counts().connectCalls, 0);
});
test("signed wrong-account login cannot poison shared grant; callback replay cannot reach Google", async t => {
    const f = await fixture(t);
    f.setWrong(true);
    const first = await f.start(), rejected = await f.finish(first);
    assert.equal(rejected.body.code, "ACCOUNT_NOT_ALLOWED");
    assert.equal(await f.grants.currentBinding(), null);
    assert.equal((await f.finish(first)).status, 400);
    f.setWrong(false);
    assert.equal((await f.finish(await f.start())).status, 303);
    assert.equal(f.counts().connectCalls, 2);
});
test("legacy remains default and exposed or invalid credential config cannot enable candidate", () => {
    assert.equal(createConfiguredCandidateAuth({}), null);
    assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "production" }), /readiness/);
    assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "invalid" }), /Unknown/);
    for (const v of [undefined, "1", "latest", "0"]) {
        assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "candidate", FMR_ALLOWED_EMAIL: email, FMR_AUTH_CLIENT_SECRET_VERSION: v }), /credential/);
        assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "production", FMR_AUTH_PRODUCTION_READY: "confirmed", FMR_ALLOWED_EMAIL: email, FMR_AUTH_CLIENT_SECRET_VERSION: v }), /credential/);
    }
});
test("distributed fixed-window start limit uses exact conditional metadata and resets window", async () => {
    let doc = null, counter = 0, now = 1700000000000;
    const request = async options => {
        assert.match(options.url, /\/databases\/fmr-auth\/documents\/fmr_auth_limits\/candidate/);
        if (options.method === "GET") {
            if (!doc) throw { response: { data: { error: { status: "NOT_FOUND" } } } };
            return structuredClone(doc);
        }
        assert.match(options.url, doc ? /currentDocument.updateTime=/ : /currentDocument.exists=false/);
        doc = { ...options.data, updateTime: String(++counter) };
        return doc;
    };
    const a = createLoginRateLimit({ environment: "candidate", request, clock: () => now });
    const b = createLoginRateLimit({ environment: "candidate", request, clock: () => now });
    for (let n = 0; n < AUTH_START_LIMIT; n++) await (n % 2 ? a : b)();
    await assert.rejects(a(), { code: "AUTH_RATE_LIMIT" });
    now += AUTH_WINDOW_MS;
    await b();
    assert.equal(doc.fields.count.integerValue, "1");
});

test("browser callback returns to Settings with fixed result and no sensitive query data", async t => {
    const f = await fixture(t), s = await f.start();
    const response = await f.request("/auth/callback?error=access_denied&state=" + s.state, {
        headers: { cookie: s.cookie, accept: "text/html" },
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.location, "/#google-connection=LOGIN_CANCELLED");
    const next = await f.start();
    const result = await f.request("/auth/callback?code=fixture-code&state=" + next.state, {
        headers: { cookie: next.cookie, accept: "text/html" },
    });
    assert.equal(result.status, 303);
    assert.equal(result.headers.location, "/#google-connection=CONNECTED");
    assert.doesNotMatch(result.headers.location, /fixture-code|state=/);
});

test("named Drive reads require a verified session and pass only the server-held access grant", async t => {
    const { createGovernedDriveReader } = require("../fmr-drive-records.js");
    const { WORKBOOK_FOLDER_ID, DRIVE_CORRECTIONS_NAME } = require("../google-drive.js");
    const { DRIVE_MANUAL_WORK_NAME } = require("../manual-work-drive.js");
    const { createCorrectionRecord } = require("../address-corrections.js");
    const { emptyLibrary } = require("../manual-work-library.js");
    const date = new Date("2026-11-29T12:00:00Z");
    const records = [
        { id: "corrections-fixture", name: DRIVE_CORRECTIONS_NAME, contents: JSON.stringify(createCorrectionRecord([], date)) },
        { id: "library-fixture", name: DRIVE_MANUAL_WORK_NAME, contents: JSON.stringify(emptyLibrary(date)) },
    ];
    const meta = file => ({ id: file.id, name: file.name, parents: [WORKBOOK_FOLDER_ID], mimeType: "application/json",
        trashed: false, version: "1", size: String(Buffer.byteLength(file.contents)) });
    let calls = 0, rejected = false;
    const reads = createGovernedDriveReader({ fileIds: { corrections: records[0].id, manualWork: records[1].id }, fetchImpl: async (target, options) => {
        calls++;
        const url = new URL(target);
        assert.equal(url.origin, "https://www.googleapis.com");
        assert.equal(options.method, "GET");
        assert.equal(options.headers.authorization, "Bearer not-browser-access");
        assert.equal(options.redirect, "error");
        if (rejected) return new Response("private provider detail", { status: 403 });
        if (url.pathname === "/drive/v3/files/" + WORKBOOK_FOLDER_ID) return Response.json({
            id: WORKBOOK_FOLDER_ID, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false,
        });
        if (url.pathname === "/drive/v3/files") {
            const file = records.find(r => url.searchParams.get("q") === "name = '" + r.name + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false");
            assert.ok(file);
            return Response.json({ files: [meta(file)] });
        }
        const file = records.find(r => url.pathname === "/drive/v3/files/" + r.id);
        assert.ok(file);
        return url.searchParams.get("alt") === "media" ? new Response(file.contents) : Response.json(meta(file));
    } });
    const f = await fixture(t, reads);
    const corrections = "/api/drive/address-corrections", library = "/api/drive/manual-work";
    assert.equal((await f.request(corrections, { headers: { authorization: "Bearer legacy" } })).body.code, "SESSION_REQUIRED");
    assert.equal(calls, 0);
    const loggedIn = await f.finish(await f.start());
    const cookie = loggedIn.headers["set-cookie"][1].split(";")[0];
    assert.equal((await f.request(library, { headers: { cookie, origin: "https://evil.example" } })).status, 403);
    assert.equal((await f.request(library + "?fileId=other", { headers: { cookie } })).status, 400);
    assert.equal((await f.post(corrections, {}, { cookie })).status, 405);
    assert.equal((await f.request("/api/drive/any-file", { headers: { cookie } })).status, 404);
    assert.equal(calls, 0);
    const a = await f.request(corrections, { headers: { cookie } });
    const b = await f.request(library, { headers: { cookie } });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.deepEqual(a.body, { contents: records[0].contents });
    assert.deepEqual(b.body, { contents: records[1].contents });
    assert.equal(a.headers["cache-control"], "no-store");
    assert.equal(calls, 8);
    assert.doesNotMatch(JSON.stringify([a,b]), /not-browser-access|not-browser-refresh|fixture-secret/);
    rejected = true;
    const failure = await f.request(corrections, { headers: { cookie } });
    assert.equal(failure.body.code, "DRIVE_ACCESS_REQUIRED");
    assert.doesNotMatch(failure.raw, /private provider detail/);
    const status = await f.request("/auth/status", { headers: { cookie } });
    assert.equal(status.body.connected, true);
    await f.post("/auth/disconnect", {}, { cookie, "x-fmr-csrf": status.body.csrfToken });
    const count = calls;
    assert.equal((await f.request(library, { headers: { cookie } })).status, 401);
    assert.equal(calls, count);
});

test("configured candidate without an isolated business reader rejects both named reads", async t => {
    const f = await fixture(t);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    for (const path of ["/api/drive/address-corrections", "/api/drive/manual-work"]) {
        assert.equal((await f.request(path, { headers: { cookie } })).body.code, "CANDIDATE_DATA_DISABLED");
    }
});


test("permanent record save boundary rejects wrong origin, missing CSRF, stale sessions and malformed input", async t => {
    const { createCorrectionRecord } = require("../address-corrections.js");
    const { DriveRecordError } = require("../fmr-drive-records.js");
    const record = createCorrectionRecord([], new Date("2026-11-29T12:00:00Z"));
    const input = { record, expectedDigest: "a".repeat(64) };
    let writes = 0, stale = false;
    const reads = { corrections: async () => ({ contents: null }), manualWork: async () => ({ contents: null }) };
    const write = async (token, actual) => {
        writes++;
        assert.equal(token, "not-browser-access");
        assert.deepEqual(actual, input);
        if (stale) throw new DriveRecordError(409, "DRIVE_SAVE_STALE", "Reload and review.");
        const contents = JSON.stringify(actual.record);
        return { contents, digest: createHash("sha256").update(contents).digest("hex") };
    };
    const f = await fixture(t, reads, { corrections: write, manualWork: write });
    const path = "/api/drive/address-corrections";
    assert.equal((await f.post(path, input, { authorization: "Bearer legacy" })).status, 401);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    assert.equal((await f.post(path, input, { ...headers, origin: "https://evil.example" })).status, 403);
    assert.equal((await f.post(path, input, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal((await f.post(path + "?fileId=other", input, headers)).status, 400);
    assert.equal((await f.post(path, { ...input, fileId: "other" }, headers)).body.code, "INVALID_SAVE");
    assert.equal(writes, 0);
    const saved = await f.post(path, input, headers);
    assert.equal(saved.status, 200);
    assert.deepEqual(JSON.parse(saved.body.contents), record);
    assert.equal(saved.body.digest, createHash("sha256").update(saved.body.contents).digest("hex"));
    assert.doesNotMatch(saved.raw, /not-browser-access|not-browser-refresh/);
    stale = true;
    assert.equal((await f.post(path, input, headers)).body.code, "DRIVE_SAVE_STALE");
    await f.post("/auth/disconnect", {}, headers);
    assert.equal((await f.post(path, input, headers)).status, 401);
    assert.equal(writes, 2);
});

test("configured candidate refuses permanent record writes even after verified login", async t => {
    const f = await fixture(t);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    for (const path of ["/api/drive/address-corrections", "/api/drive/manual-work"]) {
        const result = await f.post(path, { expectedDigest: "a".repeat(64), record: {} },
            { cookie, "x-fmr-csrf": status.body.csrfToken });
        assert.equal(result.body.code, "CANDIDATE_DATA_DISABLED");
    }
});


test("unified route endpoints authorize cookie and CSRF, preserve inbox and validate optimizer output", async t => {
    const { buildBrowserRequest } = require("../google-route-browser.js");
    const { parseAddressInbox } = require("../inbox.js");
    const input = buildBrowserRequest({ home: { latitude: 35.4, longitude: -99.4 },
        stops: [{ id: "a", address: "100 Main St, Elk City, OK" }, { id: "b", address: "200 Main St, Elk City, OK" }] }, "route-fixture");
    const inbox = { app: "free-map-router", inboxVersion: 1, source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-11-29T12:00:00Z", planningDate: "2026-12-01",
        addresses: [{ address: "100 Main St, Elk City, OK", source: "GIS", orderIds: ["ORDER-A"] }] };
    let optimized = 0, read = 0, invalid = false;
    const f = await fixture(t, null, null, {
        async optimize(request) {
            optimized++;
            assert.equal(request.requestId, input.requestId);
            assert.deepEqual(request.stops.map(x => x.id), ["a", "b"]);
            return { requestId: request.requestId, orderedStopIds: invalid ? ["a"] : ["b", "a"], skippedStopIds: [], totalDistanceMeters: 1000, totalDurationSeconds: 600 };
        },
        async readInbox() { read++; return inbox; },
    });
    assert.equal((await f.request("/workbook-inbox", { headers: { authorization: "Bearer old" } })).status, 401);
    assert.equal((await f.post("/optimize", input)).status, 401);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    assert.equal((await f.post("/optimize", input, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal((await f.post("/optimize", input, { ...headers, origin: "https://evil.example" })).status, 403);
    assert.equal((await f.request("/workbook-inbox?fileId=other", { headers })).status, 400);
    assert.equal((await f.post("/optimize", {}, headers)).status, 400);
    assert.equal(optimized, 0);
    assert.equal(read, 0);
    const result = await f.post("/optimize", input, headers);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.orderedStopIds, ["b", "a"]);
    const received = await f.request("/workbook-inbox", { headers });
    assert.equal(received.status, 200);
    assert.deepEqual(received.body, inbox);
    assert.equal(parseAddressInbox(received.raw).planningDate, "2026-12-01");
    assert.equal(received.headers["cache-control"], "no-store");
    assert.doesNotMatch(JSON.stringify([result, received]), /not-browser-access|not-browser-refresh|fixture-secret/);
    invalid = true;
    assert.equal((await f.post("/optimize", input, headers)).status, 400);
    await f.post("/auth/disconnect", {}, headers);
    assert.equal((await f.request("/workbook-inbox", { headers })).status, 401);
    assert.equal(read, 1);
    assert.equal(optimized, 2);
});


test("workbook handoff HTTP boundary requires current session, CSRF and exact validated same-send artifacts", async t => {
    const { buildGigHandoff } = require("../gig-handoff.js");
    const now = "2026-11-29T12:00:00.000Z";
    const gigHandoff = buildGigHandoff([{ id: "GIG-A", stopId: "a", source: "HNP", updatedAt: now }], [{ id: "a", address: "100 Main St" }], now);
    const routeOrder = { app: "free-map-router", routeOrderVersion: 2, routeScope: "active_day",
        target: "InspectorADE Repeat Job Predictor - LIVE", updatedAt: now, routeSlot: "google",
        optimizationStatus: "not_optimized", sourceUpdatedAt: null,
        routePlan: { planId: "plan-a", planRevision: 1, dayId: "day-a", dayRevision: 1, dayNumber: 1, dayCount: 1, routeDate: "2026-11-29" },
        stops: [{ stopNumber: 1, address: "100 Main St", orderIds: [], gigIds: ["GIG-A"] }] };
    const payload = { routeOrder, gigHandoff };
    let calls = 0;
    const f = await fixture(t, null, null, null, {
        async routeOrder(token, body) {
            assert.equal(token, "not-browser-access");
            assert.deepEqual(body, payload);
            calls++;
            return { ok: true, updatedAt: now, routeOrderSaved: true, gigHandoffSaved: true };
        },
        async gigHandoff(token, body) {
            assert.equal(token, "not-browser-access");
            assert.deepEqual(body, gigHandoff);
            calls++;
            return { ok: true, updatedAt: now, routeOrderSaved: false, gigHandoffSaved: true };
        },
    });
    const routePath = "/api/drive/route-order", gigPath = "/api/drive/gig-handoff";
    assert.equal((await f.post(routePath, payload)).status, 401);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    assert.equal((await f.post(gigPath, gigHandoff, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal((await f.post(routePath, payload, { ...headers, origin: "https://evil.example" })).status, 403);
    assert.equal((await f.post(routePath + "?fileId=other", payload, headers)).status, 400);
    assert.equal((await f.post(routePath, { routeOrder, gigHandoff: null }, headers)).body.code, "HANDOFF_INVALID");
    assert.equal((await f.post(routePath, { routeOrder, gigHandoff: { ...gigHandoff, updatedAt: "2026-11-29T11:00:00.000Z" } }, headers)).status, 400);
    assert.equal((await f.post(gigPath, { ...gigHandoff, fileId: "other" }, headers)).status, 400);
    assert.equal(calls, 0);
    const sent = await f.post(routePath, payload, headers);
    assert.equal(sent.status, 200);
    assert.deepEqual(sent.body, { ok: true, updatedAt: now, routeOrderSaved: true, gigHandoffSaved: true });
    assert.doesNotMatch(sent.raw, /not-browser-access|not-browser-refresh/);
    assert.equal((await f.post(gigPath, gigHandoff, headers)).status, 200);
    await f.post("/auth/disconnect", {}, headers);
    assert.equal((await f.post(routePath, payload, headers)).status, 401);
    assert.equal(calls, 2);
});

test("configured candidate denies live handoff sends", async t => {
    const f = await fixture(t);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    for (const path of ["/api/drive/route-order", "/api/drive/gig-handoff"]) {
        assert.equal((await f.post(path, {}, headers)).body.code, "CANDIDATE_DATA_DISABLED");
    }
});


test("configured rolling backup HTTP operations use verified session and actual revision coordinator, including exact route clear", async t => {
    const { createConfiguredBackupCoordinator, createConfiguredBackupOperations } = require("../fmr-auth-http.js");
    const { createBackup } = require("../backup.js");
    const { normalizeStopList, normalizeHome } = require("../contract.js");
    const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_BACKUP_NAME } = require("../google-drive.js");
    const stops = normalizeStopList([{ id: "a", address: "100 Main St, Elk City, OK" }]);
    const backup = JSON.parse(JSON.stringify(createBackup({ home: normalizeHome({ address: "Home, Cordell, OK" }),
        stops, gigs: [], planning: [], routeIds: ["a"] })));
    const p = backup.routes.activePlan, d = p.days.find(day => day.dayId === p.activeDayId);
    const target = { planId: p.planId, planRevision: p.revision, dayId: d.dayId, dayRevision: d.revision, slot: "google" };
    const op = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
    let row = null, revision = 0, fileVersion = 1, writes = 0, reads = 0, uncertain = false;
    let contents = JSON.stringify(backup);
    const store = {
        async read() { return structuredClone(row); },
        async compareAndSet(expected, state) {
            if ((row?.version ?? null) !== expected) return false;
            row = { version: String(++revision), state: structuredClone(state) };
            return true;
        },
    };
    const meta = () => ({ id: "backup-file", name: DRIVE_BACKUP_NAME, mimeType: "application/json",
        parents: [WORKBOOK_FOLDER_ID], trashed: false, version: String(fileVersion), size: String(Buffer.byteLength(contents)) });
    const config = { FMR_AUTH_ROLLING_BACKUP: "exclusive-writer", FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed",
        FMR_AUTH_BACKUP_FILE_ID: "backup-file", FMR_AUTH_CORRECTIONS_FILE_ID: "corrections",
        FMR_AUTH_MANUAL_WORK_FILE_ID: "library", FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox",
        FMR_AUTH_ROUTE_ORDER_FILE_ID: "route-file", FMR_AUTH_GIG_HANDOFF_FILE_ID: "gig-file" };
    let storeCalls = 0;
    const deps = { createStore: options => {
            assert.deepEqual(options, { environment: "candidate" });
            storeCalls++;
            return store;
        },
        fetchImpl: async (url, options) => {
            reads++;
            assert.equal(options.headers.authorization, "Bearer not-browser-access");
            const u = new URL(url);
            assert.equal(u.origin, "https://www.googleapis.com");
            if (u.pathname === "/drive/v3/files/" + WORKBOOK_FOLDER_ID) return Response.json({
                id: WORKBOOK_FOLDER_ID, name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder", trashed: false,
            });
            if (u.pathname === "/drive/v3/files") return Response.json({ files: [meta()] });
            assert.ok(u.pathname.endsWith("/backup-file"));
            if (options.method === "PATCH") {
                writes++;
                assert.ok(row.state.pending);
                contents = options.body; fileVersion++;
                if (uncertain) throw Error("provider response lost");
                return Response.json(meta());
            }
            return u.searchParams.get("alt") === "media" ? new Response(contents) : Response.json(meta());
        },
    };
    assert.equal(createConfiguredBackupOperations({}, deps), null);
    assert.throws(() => createConfiguredBackupOperations({ ...config, FMR_AUTH_ROLLING_BACKUP: "enabled" }, deps), /mode/);
    assert.throws(() => createConfiguredBackupOperations({ ...config, FMR_AUTH_LEGACY_WRITERS_QUIESCED: "false" }, deps), /isolation/);
    for (const fileId of [undefined, WORKBOOK_FOLDER_ID, "corrections", "library", "inbox", "route-file", "gig-file", "bad/id"]) {
        assert.throws(() => createConfiguredBackupOperations({ ...config, FMR_AUTH_BACKUP_FILE_ID: fileId }, deps), /file ID/);
    }
    assert.equal(storeCalls, 0);
    const operations = createConfiguredBackupOperations(config, deps);
    assert.deepEqual(Object.keys(operations), ["read", "save", "clear"]);
    assert.equal(storeCalls, 1);
    assert.equal(reads, 0);
    assert.equal(row, null);
    const f = await fixture(t, null, null, null, null, operations);
    const path = "/api/drive/backup", clearPath = path + "/clear";
    const input = { expectedRevision: 1, operationId: op(1), deviceLabel: "Laptop", backup };
    const before = reads;
    assert.equal((await f.request(path, { headers: { authorization: "Bearer old" } })).status, 401);
    assert.equal((await f.post(path, input)).status, 401);
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    assert.equal((await f.post(path, input, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal((await f.post(path, input, { ...headers, origin: "https://evil.example" })).status, 403);
    assert.equal((await f.request(path, { headers: { ...headers, "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await f.request(path + "?fileId=other", { headers })).status, 400);
    assert.equal((await f.request(clearPath, { headers })).status, 405);
    assert.equal((await f.post(path, { ...input, fileId: "other" }, headers)).body.code, "BACKUP_INVALID");
    assert.equal((await f.post(clearPath, { expectedRevision: 1, operationId: op(2), deviceLabel: "Phone", target: {} }, headers)).body.code, "BACKUP_INVALID");
    assert.equal((await f.post(path + "/initialize", {}, headers)).status, 404);
    assert.equal((await f.post(path + "/reconcile", {}, headers)).status, 404);
    assert.equal(reads, before);
    assert.equal(writes, 0);
    const uninitialized = await f.request(path, { headers });
    assert.equal(uninitialized.status, 409);
    assert.equal((await f.post(path, input, headers)).status, 409);
    assert.equal(reads, before);
    assert.equal(writes, 0);
    const coordinator = createConfiguredBackupCoordinator(config, deps);
    await coordinator.initialize("not-browser-access", { confirmedQuiescent: true });
    assert.equal(storeCalls, 2);
    const first = await f.request(path, { headers });
    assert.equal(first.body.revision, 1);
    assert.equal(first.headers["cache-control"], "no-store");
    assert.deepEqual(JSON.parse(first.body.contents), backup);
    assert.equal(first.body.digest, createHash("sha256").update(first.body.contents).digest("hex"));
    const saved = await f.post(path, input, headers);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.revision, 2);
    assert.deepEqual((await f.post(path, input, headers)).body, saved.body);
    assert.equal(writes, 1);
    const cleared = await f.post(clearPath, { expectedRevision: 2, operationId: op(2), deviceLabel: "Phone", target }, headers);
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.revision, 3);
    const current = await f.request(path, { headers });
    const actual = JSON.parse(current.body.contents);
    assert.deepEqual(actual.stops, backup.stops);
    assert.deepEqual(actual.home, backup.home);
    assert.ok(!actual.routes.activePlan.days[0].google?.routeIds.length);
    assert.equal(current.body.deviceLabel, "Phone");
    assert.equal((await f.post(path, { ...input, operationId: op(3) }, headers)).body.code, "BACKUP_STALE");
    uncertain = true;
    assert.equal((await f.post(path, { ...input, expectedRevision: 3, operationId: op(4) }, headers)).body.code, "BACKUP_RECOVERY_REQUIRED");
    assert.equal((await f.request(path, { headers })).body.code, "BACKUP_RECOVERY_REQUIRED");
    assert.doesNotMatch(JSON.stringify([first, saved, cleared, current]), /not-browser-access|not-browser-refresh|backup-file|requestDigest|pendingOperation/);
    await f.post("/auth/disconnect", {}, headers);
    assert.equal((await f.request(path, { headers })).status, 401);
    assert.equal(writes, 3);
});

test("rolling backup HTTP rejects unverified receipts and configured candidate denies live backup", async t => {
    const f = await fixture(t, null, null, null, null, {
        async read() { return { revision: 1, digest: "a".repeat(64), deviceLabel: "Phone",
            updatedAt: "2026-11-29T12:00:00.000Z", contents: "{}", fileId: "private" }; },
        async save() { throw Error("unexpected save"); },
        async clear() { return { revision: 5, digest: "a".repeat(64), deviceLabel: "Phone",
            updatedAt: "2026-11-29T12:00:00.000Z", operationId: "wrong" }; },
    });
    const callback = await f.finish(await f.start());
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    const read = await f.request("/api/drive/backup", { headers });
    assert.equal(read.body.code, "BACKUP_UNCONFIRMED");
    assert.doesNotMatch(read.raw, /private/);
    const clear = await f.post("/api/drive/backup/clear", {
        expectedRevision: 1, operationId: "00000000-0000-4000-8000-000000000001", deviceLabel: "Phone",
        target: { planId: "plan", planRevision: 1, dayId: "day", dayRevision: 1, slot: "google" },
    }, headers);
    assert.equal(clear.body.code, "BACKUP_UNCONFIRMED");
    const disabled = await fixture(t);
    const loggedIn = await disabled.finish(await disabled.start());
    const disabledCookie = loggedIn.headers["set-cookie"][1].split(";")[0];
    const s = await disabled.request("/auth/status", { headers: { cookie: disabledCookie } });
    const h = { cookie: disabledCookie, "x-fmr-csrf": s.body.csrfToken };
    assert.equal((await disabled.request("/api/drive/backup", { headers: h })).body.code, "CANDIDATE_DATA_DISABLED");
    for (const path of ["/api/drive/backup", "/api/drive/backup/clear"]) {
        assert.equal((await disabled.post(path, {}, h)).body.code, "CANDIDATE_DATA_DISABLED");
    }
});


test("configured candidate opts in only to pinned permanent record reads and keeps all writes disabled", async t => {
    const { createConfiguredPermanentReads } = require("../fmr-auth-http.js");
    const paths = ["/api/drive/address-corrections", "/api/drive/manual-work"];
    const pinned = { FMR_AUTH_PERMANENT_READS: "read-only", FMR_AUTH_CORRECTIONS_FILE_ID: "correction-fixture", FMR_AUTH_MANUAL_WORK_FILE_ID: "library-fixture" };
    assert.throws(() => createConfiguredPermanentReads({ FMR_AUTH_PERMANENT_READS: "enabled" }), /read mode/);
    assert.throws(() => createConfiguredPermanentReads({ FMR_AUTH_PERMANENT_READS: "read-only" }), /file IDs/);
    assert.throws(() => createConfiguredPermanentReads({ ...pinned, FMR_AUTH_MANUAL_WORK_FILE_ID: "correction-fixture" }), /file IDs/);
    assert.equal(createConfiguredPermanentReads({}), null);
    const disabled = await fixture(t, createConfiguredPermanentReads({}));
    const readOnly = await fixture(t, createConfiguredPermanentReads(pinned));
    async function request(f, path, method = "GET") {
        const result = method === "POST" ? await f.post(path) : await f.request(path);
        return { status: result.status, code: result.body.code };
    }
    for (const path of paths) {
        assert.deepEqual(await request(disabled, path), { status: 403, code: "CANDIDATE_DATA_DISABLED" });
        assert.deepEqual(await request(readOnly, path), { status: 401, code: "SESSION_REQUIRED" });
        assert.deepEqual(await request(readOnly, path, "POST"), { status: 405, code: "METHOD_NOT_ALLOWED" });
    }
    for (const [path, method] of [["/workbook-inbox", "GET"], ["/optimize", "POST"], ["/api/drive/backup", "GET"], ["/api/drive/backup", "POST"], ["/api/drive/backup/clear", "POST"], ["/api/drive/route-order", "POST"], ["/api/drive/gig-handoff", "POST"]]) {
        assert.deepEqual(await request(readOnly, path, method), { status: 403, code: "CANDIDATE_DATA_DISABLED" });
    }
});

test("configured permanent saves require explicit isolation and use the existing reserved writer through the session", async t => {
    const { createConfiguredPermanentReads, createConfiguredPermanentWrites } = require("../fmr-auth-http.js");
    const { createGovernedDriveReader } = require("../fmr-drive-records.js");
    const { WORKBOOK_FOLDER_ID, DRIVE_CORRECTIONS_NAME } = require("../google-drive.js");
    const { DRIVE_MANUAL_WORK_NAME } = require("../manual-work-drive.js");
    const { createCorrectionRecord } = require("../address-corrections.js");
    const { emptyLibrary, upsertPropertyFromStop } = require("../manual-work-library.js");
    const date = new Date("2026-11-30T12:00:00Z");
    const records = [
        { id: "correction-fixture", name: DRIVE_CORRECTIONS_NAME, contents: JSON.stringify(createCorrectionRecord([], date)), version: 1 },
        { id: "library-fixture", name: DRIVE_MANUAL_WORK_NAME, contents: JSON.stringify(emptyLibrary(date)), version: 1 },
    ];
    const pins = { corrections: records[0].id, manualWork: records[1].id };
    const config = { FMR_AUTH_PERMANENT_READS: "read-only", FMR_AUTH_PERMANENT_WRITES: "exclusive-writer",
        FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed", FMR_AUTH_CORRECTIONS_FILE_ID: pins.corrections, FMR_AUTH_MANUAL_WORK_FILE_ID: pins.manualWork };
    const rows = new Map();
    let rev = 0, writes = 0, storeCalls = 0, loseResponse = false;
    const store = {
        async read(kind) { return structuredClone(rows.get(kind) ?? null); },
        async compareAndSet(kind, version, pending) {
            if ((rows.get(kind)?.version ?? null) !== version) return false;
            rows.set(kind, { version: String(++rev), pending: structuredClone(pending) });
            return true;
        },
    };
    const meta = file => ({ id: file.id, name: file.name, parents: [WORKBOOK_FOLDER_ID], mimeType: "application/json",
        trashed: false, version: String(file.version), size: String(Buffer.byteLength(file.contents)) });
    const fetchImpl = async (target, options) => {
        const url = new URL(target);
        assert.equal(url.origin, "https://www.googleapis.com");
        assert.equal(options.headers.authorization, "Bearer not-browser-access");
        assert.equal(options.redirect, "error");
        if (url.pathname === "/drive/v3/files/" + WORKBOOK_FOLDER_ID) return Response.json({
            id: WORKBOOK_FOLDER_ID, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false,
        });
        if (url.pathname === "/drive/v3/files") return Response.json({ files: records.filter(file =>
            url.searchParams.get("q") === "name = '" + file.name + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false").map(meta) });
        const file = records.find(r => url.pathname.endsWith("/" + r.id));
        assert.ok(file);
        if (options.method === "PATCH") {
            assert.equal(url.pathname, "/upload/drive/v3/files/" + file.id);
            writes++;
            file.contents = options.body;
            file.version++;
            if (loseResponse) throw Error("fixture lost response");
            return Response.json(meta(file));
        }
        assert.equal(options.method, "GET");
        return url.searchParams.get("alt") === "media" ? new Response(file.contents) : Response.json(meta(file));
    };
    const deps = { fetchImpl, createStore: options => {
        assert.deepEqual(options, { environment: "candidate" });
        storeCalls++;
        return store;
    } };
    assert.equal(createConfiguredPermanentWrites({}, deps), null);
    assert.equal(createConfiguredPermanentWrites({ ...config, FMR_AUTH_PERMANENT_WRITES: "disabled" }, deps), null);
    assert.throws(() => createConfiguredPermanentWrites({ ...config, FMR_AUTH_PERMANENT_WRITES: "enabled" }, deps), /write mode/);
    assert.throws(() => createConfiguredPermanentWrites({ ...config, FMR_AUTH_PERMANENT_READS: "disabled" }, deps), /reads are required/);
    assert.throws(() => createConfiguredPermanentWrites({ ...config, FMR_AUTH_LEGACY_WRITERS_QUIESCED: "false" }, deps), /isolation/);
    assert.throws(() => createConfiguredPermanentWrites({ ...config, FMR_AUTH_MANUAL_WORK_FILE_ID: pins.corrections }, deps), /file IDs/);
    assert.equal(storeCalls, 0);
    assert.ok(createConfiguredPermanentReads(config));
    const writer = createConfiguredPermanentWrites(config, deps);
    assert.deepEqual(Object.keys(writer), ["corrections", "manualWork"]);
    assert.equal(storeCalls, 1);
    const f = await fixture(t, createGovernedDriveReader({ fetchImpl, fileIds: pins }), writer);
    const cookie = (await f.finish(await f.start())).headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    const correctionPath = "/api/drive/address-corrections";
    const libraryPath = "/api/drive/manual-work";
    const digest = contents => createHash("sha256").update(contents).digest("hex");
    const corrections = createCorrectionRecord([{ id: "a", address: "100 Main St, Elk City, OK", addressAliases: ["100 Mane St, Elk City, OK"] }], date);
    const old = { expectedDigest: digest((await f.request(correctionPath, { headers })).body.contents), record: corrections };
    assert.equal((await f.post(correctionPath, old, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal(writes, 0);
    const saved = await f.post(correctionPath, old, headers);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.digest, digest(records[0].contents));
    assert.equal(JSON.parse(saved.body.contents).corrections.length, 1);
    assert.equal((await f.post(correctionPath, old, headers)).body.code, "DRIVE_SAVE_STALE");
    const library = upsertPropertyFromStop(emptyLibrary(date), { id: "a", address: "100 Main St, Elk City, OK" }, { now: date, idFactory: () => "property-1" });
    const input = { expectedDigest: digest((await f.request(libraryPath, { headers })).body.contents), record: library };
    loseResponse = true;
    assert.equal((await f.post(libraryPath, input, headers)).body.code, "DRIVE_SAVE_RECOVERY_REQUIRED");
    assert.ok((await store.read("manualWork")).pending);
    assert.equal((await f.post(libraryPath, input, headers)).body.code, "DRIVE_SAVE_RECOVERY_REQUIRED");
    assert.equal(writes, 2);
    assert.equal((await f.post("/api/drive/reconcile", {}, headers)).status, 404);
    assert.equal((await f.post("/api/drive/backup", {}, headers)).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await f.post("/api/drive/route-order", {}, headers)).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await f.request("/workbook-inbox", { headers })).body.code, "CANDIDATE_DATA_DISABLED");
});

test("configured route providers independently gate billable optimization and pinned workbook reads", async t => {
    const { createConfiguredRouteOperations } = require("../fmr-auth-http.js");
    const { readWorkbookInbox, WORKBOOK_FOLDER_ID, WORKBOOK_INBOX_NAME, DRIVE_FILES_ENDPOINT } = require("../workbook-inbox-reader.js");
    const { buildBrowserRequest } = require("../google-route-browser.js");
    const input = buildBrowserRequest({ home: { latitude: 35.4, longitude: -99.4 },
        stops: [{ id: "a", address: "100 Main St, Elk City, OK" }, { id: "b", address: "200 Main St, Elk City, OK" }] }, "configured-route");
    const inbox = { app: "free-map-router", inboxVersion: 1, source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-11-30T12:00:00Z", planningDate: "2026-12-01",
        addresses: [{ address: "100 Main St, Elk City, OK", source: "GIS", orderIds: ["ORDER-A"] }] };
    const config = { GOOGLE_CLOUD_PROJECT: "free-map-router", FMR_AUTH_PERMANENT_READS: "read-only",
        FMR_AUTH_CORRECTIONS_FILE_ID: "corrections", FMR_AUTH_MANUAL_WORK_FILE_ID: "library",
        FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox-fixture" };
    let optimized = 0, reads = 0, wrong = false, incomplete = false;
    const providers = {
        async optimize(request) {
            optimized++;
            assert.equal(request.requestId, input.requestId);
            return { requestId: request.requestId, orderedStopIds: ["b", "a"], skippedStopIds: [], totalDistanceMeters: 1000, totalDurationSeconds: 600 };
        },
        readInbox: options => readWorkbookInbox({ ...options, driveClient: {
            async request(req) {
                reads++;
                assert.equal(req.method, "GET");
                if (req.url === DRIVE_FILES_ENDPOINT) {
                    assert.match(req.params.q, new RegExp(WORKBOOK_FOLDER_ID));
                    return { data: { ...(incomplete ? { nextPageToken: "another" } : {}), files: [{
                        id: wrong ? "substitute" : "inbox-fixture", name: WORKBOOK_INBOX_NAME, mimeType: "application/json",
                        parents: [WORKBOOK_FOLDER_ID], trashed: false,
                    }] } };
                }
                assert.equal(req.url, DRIVE_FILES_ENDPOINT + "/inbox-fixture");
                return { data: inbox };
            },
        } }),
    };
    assert.equal(createConfiguredRouteOperations({}, providers), null);
    assert.throws(() => createConfiguredRouteOperations({ FMR_AUTH_ROUTE_OPTIMIZE: "enabled" }, providers), /project/);
    assert.throws(() => createConfiguredRouteOperations({ ...config, FMR_AUTH_ROUTE_OPTIMIZE: "wrong" }, providers), /mode/);
    assert.throws(() => createConfiguredRouteOperations({ ...config, FMR_AUTH_WORKBOOK_INBOX: "wrong" }, providers), /mode/);
    assert.throws(() => createConfiguredRouteOperations({ ...config, FMR_AUTH_WORKBOOK_INBOX: "read-only", FMR_AUTH_PERMANENT_READS: "disabled" }, providers), /Permanent record/);
    assert.throws(() => createConfiguredRouteOperations({ ...config, FMR_AUTH_WORKBOOK_INBOX: "read-only", FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "library" }, providers), /file ID/);
    assert.equal(reads + optimized, 0);
    const readOnly = await fixture(t, null, null, createConfiguredRouteOperations({ ...config, FMR_AUTH_WORKBOOK_INBOX: "read-only" }, providers));
    const optimizer = await fixture(t, null, null, createConfiguredRouteOperations({ ...config, FMR_AUTH_ROUTE_OPTIMIZE: "enabled" }, providers));
    async function login(f) {
        const cookie = (await f.finish(await f.start())).headers["set-cookie"][1].split(";")[0];
        const status = await f.request("/auth/status", { headers: { cookie } });
        return { cookie, "x-fmr-csrf": status.body.csrfToken };
    }
    const readHeaders = await login(readOnly), optimizeHeaders = await login(optimizer);
    assert.equal((await readOnly.post("/optimize", input, readHeaders)).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await optimizer.request("/workbook-inbox", { headers: optimizeHeaders })).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await readOnly.request("/workbook-inbox")).status, 401);
    assert.equal((await optimizer.post("/optimize", input, { cookie: optimizeHeaders.cookie })).body.code, "CSRF_REQUIRED");
    assert.equal(reads + optimized, 0);
    const result = await readOnly.request("/workbook-inbox", { headers: readHeaders });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, inbox);
    assert.equal(reads, 2);
    wrong = true;
    assert.equal((await readOnly.request("/workbook-inbox", { headers: readHeaders })).body.code, "WORKBOOK_INBOX_LOOKUP_FAILED");
    wrong = false; incomplete = true;
    assert.equal((await readOnly.request("/workbook-inbox", { headers: readHeaders })).body.code, "WORKBOOK_INBOX_AMBIGUOUS");
    assert.equal(reads, 4);
    assert.deepEqual((await optimizer.post("/optimize", input, optimizeHeaders)).body.orderedStopIds, ["b", "a"]);
    assert.equal(optimized, 1);
    assert.equal((await optimizer.post("/api/drive/route-order", {}, optimizeHeaders)).body.code, "CANDIDATE_DATA_DISABLED");
});

test("configured workbook writer sends gigs first, verifies both files and blocks ambiguous retries", async t => {
    const { createConfiguredHandoffOperations } = require("../fmr-auth-http.js");
    const { buildGigHandoff } = require("../gig-handoff.js");
    const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_ROUTE_ORDER_NAME } = require("../google-drive.js");
    const { DRIVE_GIG_HANDOFF_NAME } = require("../gig-handoff.js");
    const prior = "2026-11-29T12:00:00.000Z", now = "2026-11-30T12:00:00.000Z";
    const route = updatedAt => ({ app: "free-map-router", routeOrderVersion: 2, routeScope: "active_day",
        target: "InspectorADE Repeat Job Predictor - LIVE", updatedAt, routeSlot: "google",
        optimizationStatus: "not_optimized", sourceUpdatedAt: null,
        routePlan: { planId: "plan-a", planRevision: 1, dayId: "day-a", dayRevision: 1, dayNumber: 1, dayCount: 1, routeDate: "2026-11-30" },
        stops: [{ stopNumber: 1, address: "100 Main St", orderIds: [], gigIds: ["GIG-A"] }] });
    const gig = updatedAt => buildGigHandoff([{ id: "GIG-A", stopId: "a", source: "HNP", updatedAt }], [{ id: "a", address: "100 Main St" }], updatedAt);
    const config = { FMR_AUTH_WORKBOOK_HANDOFF: "exclusive-writer", FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed",
        FMR_AUTH_WORKBOOK_INBOX: "read-only", FMR_AUTH_PERMANENT_READS: "read-only",
        FMR_AUTH_CORRECTIONS_FILE_ID: "corrections", FMR_AUTH_MANUAL_WORK_FILE_ID: "library",
        FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox", FMR_AUTH_ROUTE_ORDER_FILE_ID: "route-file", FMR_AUTH_GIG_HANDOFF_FILE_ID: "gig-file" };
    const records = [
        { id: "route-file", name: DRIVE_ROUTE_ORDER_NAME, contents: JSON.stringify(route(prior)), version: 1 },
        { id: "gig-file", name: DRIVE_GIG_HANDOFF_NAME, contents: JSON.stringify(gig(prior)), version: 1 },
    ];
    let row = null, version = 0, storeCalls = 0, loseRoute = false;
    const writes = [];
    const store = {
        async read(key) { assert.equal(key, "handoff"); return structuredClone(row); },
        async compareAndSet(key, expected, pending) {
            assert.equal(key, "handoff");
            if ((row?.version ?? null) !== expected) return false;
            row = { version: String(++version), pending: structuredClone(pending) };
            return true;
        },
    };
    const meta = file => ({ id: file.id, name: file.name, mimeType: "application/json",
        parents: [WORKBOOK_FOLDER_ID], trashed: false, version: String(file.version), size: String(Buffer.byteLength(file.contents)) });
    const deps = { createStore: options => {
        assert.deepEqual(options, { environment: "candidate" });
        storeCalls++;
        return store;
    }, fetchImpl: async (target, options) => {
        const url = new URL(target);
        assert.equal(url.origin, "https://www.googleapis.com");
        assert.equal(options.headers.authorization, "Bearer not-browser-access");
        assert.equal(options.redirect, "error");
        if (url.pathname === "/drive/v3/files/" + WORKBOOK_FOLDER_ID) return Response.json({
            id: WORKBOOK_FOLDER_ID, name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder", trashed: false,
        });
        if (url.pathname === "/drive/v3/files") return Response.json({ files: records.filter(file =>
            url.searchParams.get("q") === "name = '" + file.name + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false").map(meta) });
        const file = records.find(r => url.pathname.endsWith("/" + r.id));
        assert.ok(file);
        if (options.method === "PATCH") {
            assert.equal(url.pathname, "/upload/drive/v3/files/" + file.id);
            assert.equal(row.pending.fileId, file.id);
            writes.push(file.id);
            file.contents = options.body;
            file.version++;
            if (loseRoute && file.id === "route-file") throw Error("fixture lost route response");
            return Response.json(meta(file));
        }
        assert.equal(options.method, "GET");
        return url.searchParams.get("alt") === "media" ? new Response(file.contents) : Response.json(meta(file));
    } };
    assert.equal(createConfiguredHandoffOperations({}, deps), null);
    assert.throws(() => createConfiguredHandoffOperations({ ...config, FMR_AUTH_WORKBOOK_HANDOFF: "enabled" }, deps), /mode/);
    assert.throws(() => createConfiguredHandoffOperations({ ...config, FMR_AUTH_LEGACY_WRITERS_QUIESCED: "false" }, deps), /isolation/);
    assert.throws(() => createConfiguredHandoffOperations({ ...config, FMR_AUTH_WORKBOOK_INBOX: "disabled" }, deps), /read configuration/);
    assert.throws(() => createConfiguredHandoffOperations({ ...config, FMR_AUTH_ROUTE_ORDER_FILE_ID: "inbox" }, deps), /distinct/);
    assert.equal(storeCalls, 0);
    const writer = createConfiguredHandoffOperations(config, deps);
    assert.deepEqual(Object.keys(writer), ["routeOrder", "gigHandoff"]);
    const f = await fixture(t, null, null, null, writer);
    const cookie = (await f.finish(await f.start())).headers["set-cookie"][1].split(";")[0];
    const status = await f.request("/auth/status", { headers: { cookie } });
    const headers = { cookie, "x-fmr-csrf": status.body.csrfToken };
    const path = "/api/drive/route-order", gigPath = "/api/drive/gig-handoff";
    const payload = { routeOrder: route(now), gigHandoff: gig(now) };
    assert.equal((await f.post(path, payload, { cookie })).body.code, "CSRF_REQUIRED");
    assert.equal((await f.post(path, { ...payload, gigHandoff: null }, headers)).body.code, "HANDOFF_INVALID");
    assert.deepEqual(writes, []);
    const sent = await f.post(path, payload, headers);
    assert.deepEqual(sent.body, { ok: true, updatedAt: now, routeOrderSaved: true, gigHandoffSaved: true });
    assert.deepEqual(writes, ["gig-file", "route-file"]);
    assert.deepEqual(JSON.parse(records[0].contents), payload.routeOrder);
    assert.deepEqual(JSON.parse(records[1].contents), payload.gigHandoff);
    assert.equal(row.pending, null);
    const later = "2026-11-30T13:00:00.000Z";
    loseRoute = true;
    const next = { routeOrder: route(later), gigHandoff: gig(later) };
    assert.equal((await f.post(path, next, headers)).body.code, "HANDOFF_PARTIAL");
    assert.equal(row.pending.fileId, "route-file");
    assert.equal((await f.post(gigPath, next.gigHandoff, headers)).body.code, "DRIVE_SAVE_RECOVERY_REQUIRED");
    assert.deepEqual(writes, ["gig-file", "route-file", "gig-file", "route-file"]);
    assert.equal((await f.post("/api/drive/reconcile", {}, headers)).status, 404);
    assert.equal((await f.post("/api/drive/backup", {}, headers)).body.code, "CANDIDATE_DATA_DISABLED");
});

test("production origin uses its exact OAuth callback and rejects candidate host, origin and session", async t => {
    const { configuredAuthEnvironment } = require("../fmr-auth-http.js");
    const production = { FMR_AUTH_MODE: "production", FMR_AUTH_PRODUCTION_READY: "confirmed" };
    assert.equal(configuredAuthEnvironment({}), null);
    assert.equal(configuredAuthEnvironment({ FMR_AUTH_MODE: "candidate" }), "candidate");
    assert.equal(configuredAuthEnvironment(production), "production");
    const candidate = await fixture(t);
    const f = await fixture(t, null, null, null, null, null, "production");
    assert.equal((await f.post("/auth/start", {}, { host: new URL(ORIGINS.candidate).host })).status, 403);
    assert.equal((await f.post("/auth/start", {}, { origin: ORIGINS.candidate })).status, 403);
    const first = await f.start();
    assert.equal(new URL(first.response.body.url).searchParams.get("redirect_uri"), ORIGINS.production + "/auth/callback");
    const callback = await f.finish(first);
    assert.equal(callback.status, 303);
    const cookie = callback.headers["set-cookie"][1].split(";")[0];
    assert.match(callback.headers["set-cookie"][1], /; Path=\/; Secure; HttpOnly; SameSite=Lax/);
    assert.doesNotMatch(callback.headers["set-cookie"][1], /Domain=/i);
    const status = await f.request("/auth/status", { headers: { cookie } });
    assert.equal(status.body.connected, true);
    assert.equal((await candidate.request("/auth/status", { headers: { cookie } })).body.connected, false);
    assert.equal((await f.post("/optimize", {}, { cookie, "x-fmr-csrf": status.body.csrfToken })).body.code, "CANDIDATE_DATA_DISABLED");
    assert.equal((await f.post("/api/drive/backup", {}, { cookie, "x-fmr-csrf": status.body.csrfToken })).body.code, "CANDIDATE_DATA_DISABLED");
    assert.doesNotMatch(JSON.stringify([callback,status]), /not-browser-access|not-browser-refresh|fixture-secret/);
});

test("production writer factories select production stores only with confirmed release and isolation", () => {
    const { createConfiguredPermanentWrites, createConfiguredHandoffOperations, createConfiguredBackupCoordinator } = require("../fmr-auth-http.js");
    const config = { FMR_AUTH_MODE: "production", FMR_AUTH_PRODUCTION_READY: "confirmed", FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed",
        FMR_AUTH_PERMANENT_READS: "read-only", FMR_AUTH_PERMANENT_WRITES: "exclusive-writer",
        FMR_AUTH_WORKBOOK_INBOX: "read-only", FMR_AUTH_WORKBOOK_HANDOFF: "exclusive-writer", FMR_AUTH_ROLLING_BACKUP: "exclusive-writer",
        FMR_AUTH_CORRECTIONS_FILE_ID: "corrections", FMR_AUTH_MANUAL_WORK_FILE_ID: "library", FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox",
        FMR_AUTH_ROUTE_ORDER_FILE_ID: "route", FMR_AUTH_GIG_HANDOFF_FILE_ID: "gig", FMR_AUTH_BACKUP_FILE_ID: "backup" };
    const environments = [];
    const deps = { createStore: ({ environment }) => { environments.push(environment); return {}; } };
    for (const factory of [createConfiguredPermanentWrites, createConfiguredHandoffOperations, createConfiguredBackupCoordinator]) {
        assert.throws(() => factory({ ...config, FMR_AUTH_PRODUCTION_READY: "false" }, deps), /readiness/);
        assert.throws(() => factory({ ...config, FMR_AUTH_LEGACY_WRITERS_QUIESCED: "false" }, deps), /isolation/);
        assert.ok(factory(config, deps));
        assert.ok(factory({ ...config, FMR_AUTH_MODE: "candidate" }, deps));
    }
    assert.deepEqual(environments, ["production","candidate","production","candidate","production","candidate"]);
});

test("existing credential version 1 requires explicit server-side risk acceptance in either environment", () => {
    const { configuredCredentialSettings } = require("../fmr-auth-http.js");
    for (const mode of ["candidate", "production"]) {
        const env = { FMR_AUTH_MODE: mode, FMR_AUTH_PRODUCTION_READY: "confirmed", FMR_ALLOWED_EMAIL: email, FMR_AUTH_CLIENT_SECRET_VERSION: "1" };
        for (const value of [undefined, "true", "yes", "false"]) {
            assert.throws(() => configuredCredentialSettings({ ...env, FMR_AUTH_RETAIN_EXPOSED_V1: value }), /explicit acceptance/);
        }
        const accepted = { ...env, FMR_AUTH_RETAIN_EXPOSED_V1: "accepted" };
        assert.deepEqual(configuredCredentialSettings(accepted), { environment: mode, allowedEmail: email, clientSecretVersion: "1" });
        for (const version of [undefined, "latest", "0", "01", "-1"]) {
            assert.throws(() => configuredCredentialSettings({ ...accepted, FMR_AUTH_CLIENT_SECRET_VERSION: version }), /numeric credential/);
        }
        assert.throws(() => configuredCredentialSettings({ ...accepted, FMR_ALLOWED_EMAIL: "" }), /credential/);
        assert.equal(configuredCredentialSettings({ ...env, FMR_AUTH_CLIENT_SECRET_VERSION: "2" }).clientSecretVersion, "2");
    }
    assert.throws(() => configuredCredentialSettings({ FMR_AUTH_MODE: "production", FMR_ALLOWED_EMAIL: email,
        FMR_AUTH_CLIENT_SECRET_VERSION: "1", FMR_AUTH_RETAIN_EXPOSED_V1: "accepted" }), /readiness/);
});

test("browser callback preserves safe credential rejection diagnostic and leaves no pending grant", async t => {
    const f = await fixture(t);
    f.setClientRejected(true);
    const start = await f.start();
    const rejected = await f.request("/auth/callback?code=fixture-code&state=" + start.state, {
        headers: { cookie: start.cookie, accept: "text/html" }
    });
    assert.equal(rejected.status, 303);
    assert.equal(rejected.headers.location, "/#google-connection=OAUTH_CLIENT_REJECTED");
    assert.doesNotMatch(JSON.stringify(rejected), /private-provider-detail|fixture-code|fixture-secret/);
    assert.equal(await f.grants.currentBinding(), null);
    f.setClientRejected(false);
    assert.equal((await f.finish(await f.start())).status, 303);
});

test("provider callback distinguishes cancellation, policy, temporary, client and unknown errors without exposing details", async t => {
    const f = await fixture(t);
    for (const [error, expected] of [
        ["access_denied", "LOGIN_CANCELLED"],
        ["server_error", "GOOGLE_RETRY_LATER"],
        ["temporarily_unavailable", "GOOGLE_RETRY_LATER"],
        ["admin_policy_enforced", "GOOGLE_POLICY_BLOCKED"],
        ["org_internal", "GOOGLE_POLICY_BLOCKED"],
        ["unauthorized_client", "OAUTH_CLIENT_REJECTED"],
        ["invalid_client", "OAUTH_CLIENT_REJECTED"],
        ["unknown_private_error", "GOOGLE_UNAVAILABLE"],
        ["constructor", "GOOGLE_UNAVAILABLE"],
    ]) {
        const start = await f.start();
        const result = await f.request("/auth/callback?error=" + error + "&error_description=private-provider-detail&state=" + start.state, {
            headers: { cookie: start.cookie, accept: "text/html" }
        });
        assert.equal(result.status, 303);
        assert.equal(result.headers.location, "/#google-connection=" + expected);
        assert.equal(result.headers["set-cookie"].length, 1);
        assert.match(result.headers["set-cookie"][0], /__Host-fmr-login=;/);
        assert.doesNotMatch(JSON.stringify(result), /private-provider-detail|unknown_private_error/);
        assert.equal((await f.finish(start)).body.code, "LOGIN_EXPIRED");
    }
    assert.equal(await f.grants.currentBinding(), null);
    assert.equal(f.counts().connectCalls, 0);
    assert.equal(f.counts().refreshCalls, 0);
});

test("missing, expired and wrong-browser callbacks recover to Settings without clearing a newer login", async t => {
    const f = await fixture(t), first = await f.start();
    const path = "/auth/callback?code=fixture-code&state=" + first.state;
    const headers = { accept: "text/html" };
    const missing = await f.request(path, { headers });
    f.expireLogin();
    const expired = await f.request(path, { headers: { ...headers, cookie: first.cookie } });
    f.resetLoginClock();
    const newer = await f.start();
    const wrongBrowser = await f.request(path, { headers: { ...headers, cookie: newer.cookie } });
    for (const result of [missing, expired, wrongBrowser]) {
        assert.equal(result.status, 303);
        assert.equal(result.headers.location, "/#google-connection=LOGIN_EXPIRED");
        assert.equal(result.headers["set-cookie"], undefined);
        assert.doesNotMatch(JSON.stringify(result), /fixture-code|state=/);
    }
    const wrongHost = await f.request(path, { headers: { ...headers, host: new URL(ORIGINS.production).host, cookie: newer.cookie } });
    assert.equal(wrongHost.status, 403);
    assert.equal(wrongHost.headers.location, undefined);
    assert.equal(wrongHost.headers["set-cookie"], undefined);
    const wrongMethod = await f.request(path, { method: "POST", headers });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.location, undefined);
    assert.equal(f.counts().connectCalls, 0);
    assert.equal(f.counts().refreshCalls, 0);
    assert.equal(await f.grants.currentBinding(), null);
    const accepted = await f.finish(newer);
    assert.equal(accepted.status, 303);
    const session = accepted.headers["set-cookie"][1].split(";")[0];
    const later = await f.start();
    const failed = await f.request("/auth/callback?error=admin_policy_enforced&state=" + later.state, {
        headers: { ...headers, cookie: later.cookie + "; " + session }
    });
    assert.equal(failed.headers.location, "/#google-connection=GOOGLE_POLICY_BLOCKED");
    assert.equal(failed.headers["set-cookie"].length, 1);
    assert.match(failed.headers["set-cookie"][0], /__Host-fmr-login=;/);
    assert.equal((await f.request("/auth/status", { headers: { cookie: session } })).body.connected, true);
});
