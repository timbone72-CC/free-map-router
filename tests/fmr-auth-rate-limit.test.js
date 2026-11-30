"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { POLICIES, createAuthRateLimiter, createFirestoreAuthRateStore } = require("../fmr-auth-rate-limit.js");
const source = "a".repeat(64);
const identity = { environment: "candidate", workspaceId: "workspace", subject: "verified-owner" };
const start = Date.parse("2026-11-30T12:00:00Z");
function fixture() {
    const rows = new Map();
    let time = start, seq = 0, failWrite = false;
    const store = {
        async read(key) { return structuredClone(rows.get(key) ?? null); },
        async write(key, version, record) {
            if ((rows.get(key)?.version ?? null) !== version) return false;
            rows.set(key, { version: new Date(start + ++seq).toISOString(), record: structuredClone(record) });
            if (failWrite) throw Error("ambiguous transport");
            return true;
        },
    };
    const make = (environment = "candidate") => createAuthRateLimiter({ environment, store, clock: () => time });
    return { rows, make, advance: ms => { time += ms; }, fail: () => { failWrite = true; } };
}
test("actor throttling survives service reconstruction and resets only at expiry", async () => {
    const f = fixture(), policy = POLICIES.privileged;
    for (let i = 0; i < policy.actor; i++) await f.make().consumeActor("privileged", identity);
    await assert.rejects(f.make().consumeActor("privileged", identity),
        { code: "AUTH_RATE_LIMITED", retryAfterSeconds: policy.windowMs / 1000 });
    f.advance(policy.windowMs - 1);
    await assert.rejects(f.make().consumeActor("privileged", identity),
        { code: "AUTH_RATE_LIMITED", retryAfterSeconds: 1 });
    f.advance(1);
    await f.make().consumeActor("privileged", identity);
    assert.equal([...f.rows.values()][0].record.count, 1);
});
test("trusted source and verified actor buckets are distinct and environment and lane scoped", async () => {
    const f = fixture();
    for (let i = 0; i < POLICIES.login.source; i++) await f.make().consumeSource("login", source);
    await assert.rejects(f.make().consumeSource("login", source), { code: "AUTH_RATE_LIMITED" });
    await f.make().consumeActor("login", identity);
    await f.make().consumeSource("delivery", source);
    await f.make().consumeSource("login", "b".repeat(64));
    await f.make("production").consumeSource("login", source);
    await f.make().consumeActor("login", { ...identity, workspaceId: "other" });
    assert.equal(f.rows.size, 6);
    const serialized = JSON.stringify([...f.rows]);
    assert.ok(!serialized.includes(source));
    assert.ok(!serialized.includes(identity.subject));
});
test("concurrent requests cannot exceed a nearly exhausted bucket", async () => {
    const f = fixture();
    for (let i = 0; i < POLICIES.recovery.actor - 1; i++) await f.make().consumeActor("recovery", identity);
    const result = await Promise.allSettled(Array.from({ length: 8 }, () => f.make().consumeActor("recovery", identity)));
    assert.equal(result.filter(x => x.status === "fulfilled").length, 1);
    assert.ok(result.filter(x => x.status === "rejected").every(x => x.reason.code === "AUTH_RATE_LIMITED"));
    assert.equal([...f.rows.values()][0].record.count, POLICIES.recovery.actor);
});
test("unknown lanes, malformed selectors and wrong-environment identity deny admission", async () => {
    const f = fixture(), limiter = f.make();
    assert.throws(() => limiter.consumeSource("login", "caller-ip"), { code: "AUTH_RATE_DENIED" });
    await assert.rejects(limiter.consumeSource("constructor", source), { code: "AUTH_RATE_DENIED" });
    assert.throws(() => limiter.consumeActor("login", { ...identity, environment: "production" }), { code: "AUTH_RATE_DENIED" });
    assert.equal(f.rows.size, 0);
});
test("ambiguous commit, corrupt state, backward clock and exhausted CAS fail closed", async () => {
    const f = fixture();
    f.fail();
    await assert.rejects(f.make().consumeSource("login", source), { code: "AUTH_RATE_UNAVAILABLE" });
    assert.equal([...f.rows.values()][0].record.count, 1);
    const g = fixture();
    await g.make().consumeSource("login", source);
    g.advance(-1);
    await assert.rejects(g.make().consumeSource("login", source), { code: "AUTH_RATE_UNAVAILABLE" });
    g.advance(1);
    [...g.rows.values()][0].record.count = -1;
    await assert.rejects(g.make().consumeSource("login", source), { code: "AUTH_RATE_UNAVAILABLE" });
    let writes = 0;
    const limiter = createAuthRateLimiter({ environment: "candidate", clock: () => start,
        store: { read: async () => null, write: async () => { writes++; return false; } } });
    await assert.rejects(limiter.consumeSource("login", source), { code: "AUTH_RATE_UNAVAILABLE" });
    assert.equal(writes, 5);
});
test("Firestore adapter uses fixed isolated paths, timestamp TTL and conditional writes", async () => {
    const calls = [], record = { startedAt: start, expiresAt: start + 300000, count: 1 };
    const store = createFirestoreAuthRateStore({ environment: "candidate", request: async options => {
        calls.push(options);
        if (options.method === "GET") throw { response: { data: { error: { status: "NOT_FOUND" } } } };
        return { name: options.url.split("/v1/")[1].split("?")[0],
            updateTime: new Date(start).toISOString(), fields: options.data.fields };
    } });
    assert.equal(await store.read(source), null);
    assert.equal(await store.write(source, null, record), true);
    assert.equal(await store.write(source, new Date(start).toISOString(), record), true);
    assert.ok(calls.every(c => c.url.includes("/databases/fmr-auth/documents/fmr_auth_rate_candidate/")));
    assert.ok(calls[1].url.endsWith("?currentDocument.exists=false"));
    assert.ok(calls[2].url.includes("?currentDocument.updateTime="));
    assert.equal(calls[1].data.fields.count.integerValue, "1");
    assert.equal(calls[1].data.fields.expiresAt.timestampValue, new Date(record.expiresAt).toISOString());
    const conflict = createFirestoreAuthRateStore({ environment: "production", request: async options => {
        assert.ok(options.url.includes("/documents/fmr_auth_rate/"));
        throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } };
    } });
    assert.equal(await conflict.write(source, null, record), false);
});
test("Firestore ambiguous or unconfirmed responses never admit requests", async () => {
    const record = { startedAt: start, expiresAt: start + 300000, count: 1 };
    const malformed = createFirestoreAuthRateStore({ environment: "candidate", request: async () => ({}) });
    await assert.rejects(malformed.read(source), { code: "AUTH_RATE_UNAVAILABLE" });
    await assert.rejects(malformed.write(source, null, record), { code: "AUTH_RATE_UNAVAILABLE" });
    const failure = createFirestoreAuthRateStore({ environment: "candidate", request: async () => {
        throw { response: { data: { error: { status: "UNAVAILABLE" } } } };
    } });
    await assert.rejects(failure.write(source, null, record), { code: "AUTH_RATE_UNAVAILABLE" });
});
