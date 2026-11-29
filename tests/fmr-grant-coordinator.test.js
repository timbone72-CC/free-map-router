"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGrantCoordinator, createFirestoreGrantStore } = require("../fmr-grant-coordinator.js");
const { OAuthError } = require("../fmr-google-authorization.js");
const email = "company@example.com", subject = "subject", scope = "openid email https://www.googleapis.com/auth/drive.file";
const clone = structuredClone;
function fixture() {
    let row = null, version = 0, secretVersion = 0, time = 1700000000000;
    const secrets = new Map();
    const counts = { exchange: 0, refresh: 0, append: 0 };
    const store = {
        async read() { return clone(row); },
        async compareAndSet(expected, state) {
            if ((row?.version ?? null) !== expected) return false;
            row = { version: String(++version), state: clone(state) };
            return true;
        },
    };
    const vault = {
        async readGrant(v) { if (!secrets.has(v)) throw Error("missing"); return clone(secrets.get(v)); },
        async appendGrant(g) { counts.append++; const v = String(++secretVersion); secrets.set(v, clone(g)); return v; },
    };
    const authorization = {
        async exchange() { counts.exchange++; return { subject, email, scope, refreshToken: "first-secret" }; },
        async refresh(g) { counts.refresh++; return { ...g, accessToken: "short-lived-token", expiresAt: time + 3600000 }; },
    };
    const service = () => createGrantCoordinator({ store, vault, authorization, allowedEmail: email, clock: () => time });
    return { service, store, vault, authorization, counts, secrets, advance: delta => { time += delta; } };
}
test("a grant survives reconstruction; Firestore holds metadata only and device login retains generation", async () => {
    const f = fixture(), a = f.service(), first = await a.connect({});
    const b = f.service();
    assert.deepEqual(await b.currentBinding(), first);
    f.authorization.exchange = async () => ({ subject, email, scope, refreshToken: null });
    assert.deepEqual(await b.connect({}), first);
    const token = await b.access(first);
    assert.equal(token.accessToken, "short-lived-token");
    await b.access(first);
    assert.equal(f.counts.refresh, 1);
    assert.equal(f.counts.append, 1);
    assert.doesNotMatch(JSON.stringify(await f.store.read()), /first-secret|short-lived-token/);
});
test("two instances cannot refresh or connect simultaneously", async () => {
    const f = fixture(), a = f.service(), b = f.service(), g = await a.connect({});
    let entered, release;
    const started = new Promise(r => { entered = r; }), gate = new Promise(r => { release = r; });
    const original = f.authorization.refresh;
    f.authorization.refresh = async grant => { entered(); await gate; return original(grant); };
    const pending = a.access(g);
    await started;
    await assert.rejects(b.access(g), { code: "CREDENTIAL_BUSY" });
    await assert.rejects(b.connect({}), { code: "CREDENTIAL_BUSY" });
    f.advance(120001);
    await assert.rejects(b.access(g), { code: "CREDENTIAL_RECOVERY_REQUIRED" });
    release();
    assert.equal((await pending).accessToken, "short-lived-token");
    assert.equal(f.counts.refresh, 1);
});
test("rotation commits exact version before access; existing device bindings survive", async () => {
    const f = fixture(), a = f.service(), g = await a.connect({});
    const old = f.authorization.refresh;
    f.authorization.refresh = async grant => ({ ...await old(grant), refreshToken: "rotated-secret" });
    await a.access(g);
    const state = (await f.store.read()).state;
    assert.equal(state.active.version, "2");
    assert.equal(state.active.generation, g.generation);
    assert.equal((await f.vault.readGrant("2")).refreshToken, "rotated-secret");
    assert.ok(state.pending === null);
    assert.deepEqual(await f.service().currentBinding(), g);
});
test("explicit retry rejection unlocks; invalid grant requires reconnect and changes generation", async () => {
    const f = fixture(), a = f.service(), g = await a.connect({});
    f.authorization.refresh = async () => { throw new OAuthError("GOOGLE_RETRY_LATER", "retry"); };
    await assert.rejects(a.access(g), { code: "GOOGLE_RETRY_LATER" });
    assert.deepEqual(await a.currentBinding(), g);
    f.authorization.refresh = async () => { throw new OAuthError("REAUTHORIZATION_REQUIRED", "reconnect"); };
    await assert.rejects(a.access(g), { code: "REAUTHORIZATION_REQUIRED" });
    assert.equal(await f.service().currentBinding(), null);
    const next = await f.service().connect({});
    assert.notEqual(next.generation, g.generation);
    await assert.rejects(a.access(g), { code: "REAUTHORIZATION_REQUIRED" });
});
test("interrupted append preserves old pointer and only exact operation-bound recovery can promote", async () => {
    const f = fixture(), a = f.service(), g = await a.connect({});
    const old = f.authorization.refresh;
    f.authorization.refresh = async grant => ({ ...await old(grant), refreshToken: "rotated-secret" });
    const append = f.vault.appendGrant;
    f.vault.appendGrant = async grant => { await append(grant); throw Error("ambiguous append"); };
    await assert.rejects(a.access(g), /ambiguous append/);
    const state = (await f.store.read()).state;
    assert.equal(state.active.version, "1");
    assert.equal(state.pending.phase, "running");
    f.advance(120001);
    await assert.rejects(f.service().access(g), { code: "CREDENTIAL_RECOVERY_REQUIRED" });
    const recovery = { operationId: state.pending.id, secretVersion: "2", confirmedQuiescent: true };
    await assert.rejects(a.recoverInterrupted({ ...recovery, confirmedQuiescent: false }), { code: "CREDENTIAL_RECOVERY_REQUIRED" });
    await assert.rejects(a.recoverInterrupted({ ...recovery, secretVersion: "1" }), { code: "CREDENTIAL_RECOVERY_REQUIRED" });
    assert.deepEqual(await a.recoverInterrupted(recovery), g);
    assert.equal((await f.store.read()).state.active.version, "2");
});
test("a staged version is finalized after process interruption without another Google call", async () => {
    const f = fixture(), a = f.service(), g = await a.connect({});
    const old = f.authorization.refresh;
    f.authorization.refresh = async grant => ({ ...await old(grant), refreshToken: "rotated-secret" });
    const cas = f.store.compareAndSet;
    f.store.compareAndSet = async (version, state) => {
        if (!state.pending && state.active?.version === "2") throw Error("commit interrupted");
        return cas(version, state);
    };
    await assert.rejects(a.access(g), /commit interrupted/);
    assert.equal((await f.store.read()).state.pending.phase, "staged");
    f.store.compareAndSet = cas;
    assert.deepEqual(await f.service().currentBinding(), g);
    assert.equal((await f.store.read()).state.active.version, "2");
    assert.equal(f.counts.refresh, 1);
});
test("missing first refresh token and different bound subject do not replace grant", async () => {
    const f = fixture(), a = f.service();
    f.authorization.exchange = async () => ({ subject, email, scope, refreshToken: null });
    await assert.rejects(a.connect({}), { code: "REAUTHORIZATION_REQUIRED" });
    f.authorization.exchange = async () => ({ subject, email, scope, refreshToken: "valid" });
    const g = await a.connect({});
    f.authorization.exchange = async () => ({ subject: "other", email, scope, refreshToken: "other" });
    await assert.rejects(a.connect({}), { code: "ACCOUNT_NOT_ALLOWED" });
    assert.deepEqual(await a.currentBinding(), g);
    assert.equal(f.counts.append, 1);
});
test("Firestore adapter uses environment-specific fixed metadata and conditional writes", async () => {
    const calls = [];
    const store = createFirestoreGrantStore({ environment: "candidate", request: async options => { calls.push(options); return {}; } });
    const state = { active: null, reconnect: false, pending: null, refreshToken: "must-not-store" };
    assert.ok(await store.compareAndSet(null, state));
    assert.ok(await store.compareAndSet("2026-11-29T05:00:00.123456Z", state));
    assert.match(calls[0].url, /\/databases\/fmr-auth\/documents\/fmr_auth_grants\/candidate\?currentDocument.exists=false$/);
    assert.match(calls[1].url, /currentDocument.updateTime=2026-11-29T05%3A00%3A00.123456Z$/);
    assert.doesNotMatch(JSON.stringify(calls), /must-not-store/);
    const conflict = createFirestoreGrantStore({ environment: "production", request: async () => { throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } }; } });
    assert.equal(await conflict.compareAndSet(null, state), false);
    const denied = createFirestoreGrantStore({ environment: "production", request: async () => { throw Error("secret details"); } });
    await assert.rejects(denied.read(), { code: "CREDENTIAL_UNAVAILABLE" });
});

test("unknown provider outcome cannot be stolen; explicit quiescent recovery requires new grant", async () => {
    const f = fixture(), a = f.service(), g = await a.connect({});
    f.authorization.refresh = async () => { throw new OAuthError("GOOGLE_UNAVAILABLE", "ambiguous"); };
    await assert.rejects(a.access(g), { code: "GOOGLE_UNAVAILABLE" });
    const state = (await f.store.read()).state;
    await assert.rejects(a.abandonInterrupted({ operationId: state.pending.id }), { code: "CREDENTIAL_RECOVERY_REQUIRED" });
    await a.abandonInterrupted({ operationId: state.pending.id, confirmedQuiescent: true });
    assert.equal(await a.currentBinding(), null);
    assert.equal((await f.store.read()).state.active.version, "1");
    const next = await a.connect({});
    assert.notEqual(next.generation, g.generation);
});
