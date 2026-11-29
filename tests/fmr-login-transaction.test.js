"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, createHash } = require("node:crypto");
const { createLoginTransactions, createFirestoreLoginStore, COOKIE_NAME, LOGIN_MS, readLoginCookie, clearLoginCookie } = require("../fmr-login-transaction.js");
const token = () => randomBytes(32).toString("base64url");
const hash = value => createHash("sha256").update(value).digest("hex");
const cookie = result => result.cookie.split(";")[0];

function fixture() {
    const data = new Map();
    let time = 1700000000000, version = 0;
    const authorization = { begin() {
        const transaction = { state: token(), nonce: token(), verifier: token(), expiresAt: time + LOGIN_MS };
        return { url: "https://accounts.google.com/o/oauth2/v2/auth?state=" + transaction.state, transaction };
    } };
    const store = {
        async create(key, record) {
            if (data.has(key)) return false;
            data.set(key, { record: structuredClone(record), version: String(++version) }); return true;
        },
        async read(key) { return structuredClone(data.get(key) ?? null); },
        async consume(key, expected) {
            if (data.get(key)?.version !== expected) return false;
            data.delete(key); return true;
        },
    };
    const service = () => createLoginTransactions({ store, authorization, clock: () => time });
    return { service, store, data, advance: delta => { time += delta; } };
}
function stateOf(result) { return new URL(result.url).searchParams.get("state"); }

test("browser receives only redirect and secure short-lived cookie; private state survives reconstruction", async () => {
    const f = fixture(), start = await f.service().begin(), state = stateOf(start);
    const browser = readLoginCookie(cookie(start));
    assert.match(start.cookie, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
    assert.doesNotMatch(start.cookie, /Domain=/i);
    assert.deepEqual(Object.keys(start).sort(), ["cookie", "url"]);
    const record = f.data.get(hash(state)).record;
    assert.equal(record.browserHash, hash(browser));
    assert.ok(!JSON.stringify([...f.data]).includes(browser));
    assert.ok(!JSON.stringify([...f.data]).includes(state));
    assert.ok(!JSON.stringify(start).includes(record.verifier));
    const result = await f.service().consume({ state, cookieHeader: cookie(start) });
    assert.deepEqual(result, { state, nonce: record.nonce, verifier: record.verifier, expiresAt: record.expiresAt });
    assert.equal(f.data.size, 0);
    assert.match(clearLoginCookie(), /Max-Age=0$/);
});

test("wrong browser, malformed or duplicate cookies, and wrong state cannot consume valid transaction", async () => {
    const f = fixture(), a = f.service(), first = await a.begin(), second = await a.begin(), state = stateOf(first);
    for (const cookieHeader of [undefined, COOKIE_NAME + "=bad", cookie(second), cookie(first) + "; " + cookie(first)]) {
        await assert.rejects(a.consume({ state, cookieHeader }), { code: "LOGIN_EXPIRED" });
    }
    await assert.rejects(a.consume({ state: token(), cookieHeader: cookie(first) }), { code: "LOGIN_EXPIRED" });
    assert.equal(f.data.size, 2);
    assert.ok(await a.consume({ state, cookieHeader: cookie(first) }));
});

test("two server instances can consume a callback only once", async () => {
    const f = fixture(), a = f.service(), b = f.service(), start = await a.begin();
    const input = { state: stateOf(start), cookieHeader: cookie(start) };
    const results = await Promise.allSettled([a.consume(input), b.consume(input)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.find(r => r.status === "rejected").reason.code, "LOGIN_EXPIRED");
    await assert.rejects(a.consume(input), { code: "LOGIN_EXPIRED" });
});

test("expiry is enforced even if cleanup has not run", async () => {
    const f = fixture(), a = f.service(), start = await a.begin();
    f.advance(LOGIN_MS);
    await assert.rejects(a.consume({ state: stateOf(start), cookieHeader: cookie(start) }), { code: "LOGIN_EXPIRED" });
    assert.equal(f.data.size, 1);
});

test("uncertain conditional delete never returns exchange credentials", async () => {
    const f = fixture(), a = f.service(), start = await a.begin();
    const consume = f.store.consume;
    f.store.consume = async (...args) => { await consume(...args); throw Error("storage unavailable"); };
    await assert.rejects(a.consume({ state: stateOf(start), cookieHeader: cookie(start) }), /storage unavailable/);
    await assert.rejects(a.consume({ state: stateOf(start), cookieHeader: cookie(start) }), { code: "LOGIN_EXPIRED" });
});

test("Firestore store pins namespace, serializes only required fields and consumes by updateTime", async () => {
    const requests = [];
    let doc;
    const store = createFirestoreLoginStore({ environment: "candidate", request: async options => {
        requests.push(options);
        if (options.method === "POST") doc = { ...options.data, updateTime: "2026-11-29T05:00:00.123456Z" };
        return options.method === "GET" ? doc : {};
    } });
    const key = hash(token()), record = { browserHash: hash(token()), nonce: token(), verifier: token(), expiresAt: 1700000600000 };
    assert.ok(await store.create(key, { ...record, refreshToken: "must-not-store" }));
    const read = await store.read(key);
    assert.deepEqual(read.record, record);
    assert.ok(await store.consume(key, read.version));
    assert.match(requests[0].url, /\/databases\/fmr-auth\/documents\/fmr_auth_candidate_logins\?documentId=/);
    assert.match(requests[2].url, /currentDocument.updateTime=2026-11-29T05%3A00%3A00\.123456Z$/);
    assert.doesNotMatch(JSON.stringify(requests), /must-not-store/);
    const prod = createFirestoreLoginStore({ environment: "production", request: async options => { requests.push(options); return doc; } });
    await prod.read(key);
    assert.match(requests.at(-1).url, /\/fmr_auth_logins\//);
    const conflict = createFirestoreLoginStore({ environment: "candidate", request: async () => { throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } }; } });
    assert.equal(await conflict.consume(key, "version"), false);
    const denied = createFirestoreLoginStore({ environment: "candidate", request: async () => { throw Error("sensitive provider response"); } });
    await assert.rejects(denied.read(key), { code: "CREDENTIAL_UNAVAILABLE", message: "Google sign-in storage is unavailable." });
});
