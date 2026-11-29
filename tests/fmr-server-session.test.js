"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createHash } = require("node:crypto");
const {
    IDLE_MS, ABSOLUTE_MS, COOKIE_NAME, readSessionCookie,
    createSessionService, createFirestoreSessionStore,
} = require("../fmr-server-session.js");

const grant = { subject: "verified-subject", email: "company@example.com", generation: "grant-1" };
const hash = value => createHash("sha256").update(value).digest("hex");

function fixture() {
    const data = new Map();
    let version = 0;
    let time = 1700000000000;
    const store = {
        async create(key, record) {
            if (data.has(key)) return false;
            data.set(key, { record: structuredClone(record), version: String(++version) });
            return true;
        },
        async read(key) { return structuredClone(data.get(key) ?? null); },
        async replace(key, expected, record) {
            if (data.get(key)?.version !== expected) return false;
            data.set(key, { record: structuredClone(record), version: String(++version) });
            return true;
        },
        async remove(key) { data.delete(key); },
    };
    const service = () => createSessionService({ store, allowedEmail: grant.email, clock: () => time });
    return { data, store, service, advance: delta => { time += delta; } };
}

test("session survives service reconstruction, stores only token hash and sets secure host-only cookie", async () => {
    const f = fixture();
    const { token, cookie } = await f.service().issue(grant, "Laptop");
    assert.equal(token.length, 43);
    assert.deepEqual([...f.data.keys()], [hash(token)]);
    assert.doesNotMatch(JSON.stringify([...f.data]), new RegExp(token));
    assert.match(cookie, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
    assert.doesNotMatch(cookie, /Domain=/i);
    assert.equal(readSessionCookie(cookie.split(";")[0]), token);
    const result = await f.service().authenticate(token, grant);
    assert.equal(result.subject, grant.subject);
    assert.equal(result.csrfToken.length, 64);
    assert.notEqual(result.csrfToken, hash(token));
    assert.equal(readSessionCookie(COOKIE_NAME + "=" + token + "; " + COOKIE_NAME + "=" + token), null);
    assert.equal(readSessionCookie(COOKIE_NAME + "=bad"), null);
});

test("wrong account, subject, grant generation and idle expiry fail closed", async () => {
    const f = fixture();
    await assert.rejects(f.service().issue({ ...grant, email: "other@example.com" }));
    const { token } = await f.service().issue(grant);
    assert.equal(await f.service().authenticate(token, { ...grant, subject: "other" }), null);
    assert.equal(await f.service().authenticate(token, { ...grant, generation: "grant-2" }), null);
    assert.equal(await f.service().authenticate(token, { ...grant, email: "other@example.com" }), null);
    f.advance(IDLE_MS);
    assert.equal(await f.service().authenticate(token, grant), null);
});

test("active sessions renew inactivity but never exceed absolute expiry", async () => {
    const f = fixture();
    const { token } = await f.service().issue(grant);
    const start = f.data.get(hash(token)).record.createdAt;
    for (let n = 0; n < 4; n++) {
        f.advance(20 * 86400000);
        const result = await f.service().authenticate(token, grant);
        assert.ok(result);
        assert.ok(result.expiresAt <= start + ABSOLUTE_MS);
    }
    f.advance(10 * 86400000);
    assert.equal(await f.service().authenticate(token, grant), null);
});

test("disconnect invalidates only one device, including concurrent renewal", async () => {
    const f = fixture();
    const first = await f.service().issue(grant);
    const second = await f.service().issue(grant);
    const replace = f.store.replace;
    f.store.replace = async (key, version, record) => {
        if (key === hash(first.token)) await f.service().revoke(first.token);
        return replace(key, version, record);
    };
    assert.equal(await f.service().authenticate(first.token, grant), null);
    assert.equal(f.data.has(hash(first.token)), false);
    assert.ok(await f.service().authenticate(second.token, grant));
    assert.match(await f.service().revoke(second.token), /Max-Age=0$/);
    assert.equal(await f.service().authenticate(second.token, grant), null);
});

test("store outage does not masquerade as expired authentication", async () => {
    const f = fixture();
    const { token } = await f.service().issue(grant);
    f.store.read = async () => { throw new Error("store unavailable"); };
    await assert.rejects(f.service().authenticate(token, grant), /store unavailable/);
});

test("Firestore adapter is pinned to dedicated database and separates candidate records", async () => {
    const requests = [];
    let document;
    const request = async options => {
        requests.push(options);
        if (options.method === "POST") document = { ...options.data, updateTime: "2026-11-29T05:00:00.123456Z" };
        if (options.method === "GET") return document;
        return {};
    };
    const store = createFirestoreSessionStore({ environment: "candidate", request });
    const service = createSessionService({ store, allowedEmail: grant.email, clock: () => 1700000000000 });
    const { token } = await service.issue(grant);
    assert.ok(await service.authenticate(token, grant));
    await service.revoke(token);
    assert.deepEqual(requests.map(r => r.method), ["POST", "GET", "PATCH", "DELETE"]);
    for (const r of requests) {
        assert.match(r.url, /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/free-map-router\/databases\/fmr-auth\/documents\/fmr_auth_candidate_sessions[/?]/);
        assert.ok(!r.url.includes(token));
    }
    assert.match(requests[2].url, /currentDocument\.updateTime=2026-11-29T05%3A00%3A00\.123456Z/);
    assert.ok(requests[0].data.fields.expiresAt.timestampValue);
    assert.ok(!JSON.stringify(requests).includes(token));
    const production = createFirestoreSessionStore({ environment: "production", request });
    await production.read(hash(token));
    assert.match(requests.at(-1).url, /\/fmr_auth_sessions\//);
    assert.throws(() => createFirestoreSessionStore({ environment: "other", request }));
});

test("Firestore conditional failures reject stale writes; unexpected errors are redacted", async () => {
    const requestError = status => ({ response: { data: { error: { status, message: "sensitive" } } } });
    const key = "a".repeat(64);
    const record = { ...grant, deviceLabel: "", createdAt: 1, lastActivityAt: 1, expiresAt: 2 };
    for (const status of ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]) {
        const store = createFirestoreSessionStore({ environment: "candidate", request: async () => { throw requestError(status); } });
        assert.equal(await store.replace(key, "version", record), false);
    }
    const collision = createFirestoreSessionStore({ environment: "candidate", request: async () => { throw requestError("ALREADY_EXISTS"); } });
    assert.equal(await collision.create(key, record), false);
    const denied = createFirestoreSessionStore({ environment: "candidate", request: async () => { throw requestError("PERMISSION_DENIED"); } });
    await assert.rejects(denied.read(key), { message: "Session storage unavailable." });
});
