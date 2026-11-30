"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { IDLE_MS, ABSOLUTE_MS, createFirestoreWorkspaceSessionStore, readSessionCookie } = require("../fmr-server-session.js");
const { COOKIE_NAME, readWorkspaceSessionCookie, createWorkspaceSessionService } = require("../fmr-workspace-session.js");

const start = Date.parse("2026-11-30T12:00:00.000Z");
const identity = { environment: "candidate", workspaceId: "first", subject: "verified-user" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const other = { deviceId: "00000000-0000-4000-8000-000000000002", secret: "b".repeat(43) };
const hash = value => createHash("sha256").update(value).digest("hex");
const denied = { code: "WORKSPACE_SESSION_DENIED" };
const unavailable = { code: "WORKSPACE_SESSION_UNAVAILABLE" };

function fixture({ verifyLogin, environment = "candidate" } = {}) {
    const data = new Map();
    let time = start, serial = 0, calls = 0, active = true, approved = true;
    const devices = {
        async authenticateDevice(who, proof) {
            calls++;
            if (!active || !approved || who.environment !== identity.environment ||
                who.workspaceId !== identity.workspaceId || who.subject !== identity.subject ||
                ![credential, other].some(value => value.deviceId === proof.deviceId && value.secret === proof.secret)) return null;
            return { deviceId: proof.deviceId, subject: who.subject, status: "approved" };
        },
    };
    const store = {
        async create(key, record) {
            if (data.has(key)) return false;
            data.set(key, { record: structuredClone(record), version: String(++serial) });
            return true;
        },
        async read(key) { return structuredClone(data.get(key) ?? null); },
        async replace(key, expected, record) {
            if (data.get(key)?.version !== expected) return false;
            data.set(key, { record: structuredClone(record), version: String(++serial) });
            return true;
        },
        async remove(key) { data.delete(key); },
    };
    const service = () => createWorkspaceSessionService({ environment, store, workspaceStore: devices,
        verifyLogin: verifyLogin ?? (async proof => proof === "verified-login" ? { ...identity } : null),
        clock: () => time });
    return { data, store, devices, service, advance: delta => { time += delta; },
        revokeDevice: () => { approved = false; }, revokeMember: () => { active = false; }, calls: () => calls };
}

test("verified login and independently approved device issue a hash-only workspace session with separate secure cookie", async () => {
    const f = fixture();
    const issued = await f.service().issue("verified-login", credential);
    assert.equal(issued.token.length, 43);
    assert.deepEqual([...f.data.keys()], [hash(issued.token)]);
    const row = f.data.get(hash(issued.token)).record;
    assert.deepEqual(row, { ...identity, deviceId: credential.deviceId, createdAt: start, lastActivityAt: start, expiresAt: start + IDLE_MS });
    assert.ok(!JSON.stringify([...f.data]).includes(issued.token));
    assert.ok(!JSON.stringify([...f.data]).includes(credential.secret));
    assert.match(issued.cookie, /^__Host-fmr-workspace-session=.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
    assert.equal(readWorkspaceSessionCookie(issued.cookie.split(";")[0]), issued.token);
    assert.equal(readSessionCookie(issued.cookie.split(";")[0]), null);
    assert.equal(readWorkspaceSessionCookie("__Host-fmr-session=" + issued.token), null);
    assert.equal(readWorkspaceSessionCookie(issued.cookie.split(";")[0] + "; " + issued.cookie.split(";")[0]), null);
    const receipt = await f.service().authenticate(issued.token, credential);
    assert.equal(receipt.subject, identity.subject);
    assert.equal(receipt.workspaceId, identity.workspaceId);
    assert.equal(receipt.deviceId, credential.deviceId);
    assert.equal(receipt.csrfToken.length, 64);
    assert.ok(!Object.hasOwn(receipt, "role"));
    assert.ok(!Object.hasOwn(receipt, "secret"));
});

test("ordinary login cannot issue a session for pending, unknown or revoked device or unverified identity", async () => {
    const f = fixture();
    await assert.rejects(f.service().issue("verified-login", { ...credential, secret: "x".repeat(43) }), denied);
    await assert.rejects(f.service().issue("verified-login", { deviceId: credential.deviceId }), denied);
    await assert.rejects(f.service().issue(identity, credential), denied);
    f.revokeDevice();
    await assert.rejects(f.service().issue("verified-login", credential), denied);
    const otherEnv = fixture({ environment: "production" });
    await assert.rejects(otherEnv.service().issue("verified-login", credential), denied);
    const forged = fixture({ verifyLogin: async () => ({ ...identity, role: "owner" }) });
    await assert.rejects(forged.service().issue("verified-login", credential), denied);
    assert.equal(f.data.size, 0);
});

test("copied session token without exact device credential or on another approved installation fails closed", async () => {
    const f = fixture(), { token } = await f.service().issue("verified-login", credential);
    for (const proof of [undefined, other, { ...credential, secret: other.secret }, { ...credential, workspaceId: "other" }]) {
        assert.equal(await f.service().authenticate(token, proof), null);
    }
    assert.ok(await f.service().authenticate(token, credential));
});

test("workspace and subject binding survive reconstruction and reject foreign environment or corrupted session", async () => {
    const f = fixture(), { token } = await f.service().issue("verified-login", credential);
    const row = f.data.get(hash(token));
    assert.ok(await f.service().authenticate(token, credential));
    for (const change of [{ environment: "production" }, { workspaceId: "foreign" }, { subject: "foreign" }, { role: "owner" }]) {
        f.data.set(hash(token), { ...row, record: { ...row.record, ...change } });
        assert.equal(await f.service().authenticate(token, credential), null);
    }
});

test("device revocation or membership departure prevents subsequent session use without sign-in", async () => {
    for (const revoke of ["revokeDevice", "revokeMember"]) {
        const f = fixture(), { token } = await f.service().issue("verified-login", credential);
        assert.ok(await f.service().authenticate(token, credential));
        f[revoke]();
        assert.equal(await f.service().authenticate(token, credential), null);
        await assert.rejects(f.service().issue("verified-login", credential), denied);
    }
});

test("session renews after ordinary activity without fresh Google login but respects idle and absolute expiry", async () => {
    let logins = 0;
    const f = fixture({ verifyLogin: async () => { logins++; return { ...identity }; } });
    const { token } = await f.service().issue("verified-login", credential);
    for (let i = 0; i < 4; i++) {
        f.advance(20 * 86400000);
        const result = await f.service().authenticate(token, credential);
        assert.ok(result);
        assert.ok(result.expiresAt <= start + ABSOLUTE_MS);
    }
    assert.equal(logins, 1);
    f.advance(10 * 86400000);
    assert.equal(await f.service().authenticate(token, credential), null);
    const idle = fixture(), issued = await idle.service().issue("verified-login", credential);
    idle.advance(IDLE_MS);
    assert.equal(await idle.service().authenticate(issued.token, credential), null);
});

test("revocation during issuance or renewal stops authorization; concurrent sign-out cannot recreate a session", async () => {
    const f = fixture();
    const create = f.store.create;
    f.store.create = async (...args) => { const result = await create(...args); f.revokeDevice(); return result; };
    await assert.rejects(f.service().issue("verified-login", credential), denied);
    assert.equal(f.data.size, 0);
    const g = fixture(), { token } = await g.service().issue("verified-login", credential);
    const replace = g.store.replace;
    g.store.replace = async (...args) => { const result = await replace(...args); g.revokeMember(); return result; };
    assert.equal(await g.service().authenticate(token, credential), null);
    const h = fixture(), issued = await h.service().issue("verified-login", credential);
    const oldReplace = h.store.replace;
    h.store.replace = async (...args) => { await h.service().revoke(issued.token, credential); return oldReplace(...args); };
    assert.equal(await h.service().authenticate(issued.token, credential), null);
    assert.equal(h.data.size, 0);
});

test("sign-out revokes only the matching session and copied token cannot sign out another device", async () => {
    const f = fixture(), first = await f.service().issue("verified-login", credential);
    const second = await f.service().issue("verified-login", other);
    assert.match(await f.service().revoke(first.token, other), /Max-Age=0$/);
    assert.ok(await f.service().authenticate(first.token, credential));
    assert.match(await f.service().revoke(first.token, credential), /Max-Age=0$/);
    assert.equal(await f.service().authenticate(first.token, credential), null);
    assert.ok(await f.service().authenticate(second.token, other));
});

test("session and device store outages are sanitized and do not masquerade as a normal denial", async () => {
    const f = fixture(), { token } = await f.service().issue("verified-login", credential);
    f.devices.authenticateDevice = async () => { throw Error("private credential details"); };
    await assert.rejects(f.service().authenticate(token, credential), error =>
        error.code === unavailable.code && !error.message.includes("private credential"));
    f.store.read = async () => { throw Error("private session details"); };
    await assert.rejects(f.service().authenticate(token, credential), error =>
        error.code === unavailable.code && !error.message.includes("private session"));
});

test("workspace Firestore adapter persists exact isolated session fields with TTL timestamp and conditional renewal", async () => {
    const requests = [], docs = new Map();
    const request = async options => {
        requests.push(options);
        const url = new URL(options.url);
        const name = url.pathname.slice("/v1/".length);
        if (options.method === "POST") {
            docs.set(name + "/" + url.searchParams.get("documentId"), { ...options.data,
                name: name + "/" + url.searchParams.get("documentId"), updateTime: "2026-11-30T12:00:00.123456Z" });
            return {};
        }
        if (options.method === "GET") return docs.get(name);
        return {};
    };
    const f = fixture(), store = createFirestoreWorkspaceSessionStore({ environment: "candidate", request });
    const service = createWorkspaceSessionService({ environment: "candidate", store, workspaceStore: f.devices,
        verifyLogin: async () => ({ ...identity }), clock: () => start });
    const { token } = await service.issue("verified-login", credential);
    assert.ok(await service.authenticate(token, credential));
    await service.revoke(token, credential);
    assert.deepEqual(requests.map(row => row.method), ["POST", "GET", "PATCH", "GET", "DELETE"]);
    assert.ok(requests.every(row => row.url.includes("/fmr_workspace_candidate_sessions")));
    assert.ok(!JSON.stringify(requests).includes(token));
    assert.ok(!JSON.stringify(requests).includes(credential.secret));
    assert.ok(requests[0].data.fields.expiresAt.timestampValue);
    assert.match(requests[2].url, /currentDocument\.updateTime=2026-11-30T12%3A00%3A00\.123456Z/);
    const production = createFirestoreWorkspaceSessionStore({ environment: "production", request: async options => {
        assert.match(options.url, /\/fmr_workspace_sessions\//);
        return { ...docs.values().next().value };
    } });
    await assert.rejects(production.read(hash(token)), /Invalid session document/);
});
