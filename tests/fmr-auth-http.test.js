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
async function fixture(t) {
    let nonce, wrong = false, outage = false, refreshCalls = 0, connectCalls = 0, limits = 0;
    let row = null, version = 0;
    const secrets = new Map();
    const authorization = createGoogleAuthorization({ environment: "candidate", allowedEmail: email,
        readClientSecret: async () => "fixture-secret",
        verifyIdentity: async () => ({ sub: "subject", email: wrong ? "wrong@example.com" : email, email_verified: true, nonce }),
        fetchImpl: async (url, options) => {
            if (outage) throw Error("sensitive failure");
            const refresh = options.body.get("grant_type") === "refresh_token";
            if (refresh) refreshCalls++; else connectCalls++;
            return { ok: true, status: 200, json: async () => ({ access_token: "not-browser-access", token_type: "Bearer", expires_in: 3600,
                ...(refresh ? {} : { refresh_token: "not-browser-refresh", id_token: "identity", scope }) }) };
        },
    });
    const login = createLoginTransactions({ authorization, store: memory() });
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
    const candidateAuth = createAuthHttpHandler({ origin, login, sessions, grants, limitStart: async () => { limits++; } });
    const server = http.createServer(createRequestHandler({
        candidateAuth, optimize: async () => { throw Error("live optimization called"); },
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
    return { request, post, start, finish, grants, setWrong: value => { wrong = value; }, setOutage: value => { outage = value; },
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
    assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "production" }), /Unknown/);
    for (const v of [undefined, "1", "latest", "0"]) {
        assert.throws(() => createConfiguredCandidateAuth({ FMR_AUTH_MODE: "candidate", FMR_ALLOWED_EMAIL: email, FMR_AUTH_CLIENT_SECRET_VERSION: v }), /replacement credential/);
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
