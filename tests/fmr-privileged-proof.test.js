"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { TTL_MS, createPrivilegedProofService, createFirestorePrivilegedChallengeStore } = require("../fmr-privileged-proof.js");

const start = Date.parse("2026-11-30T12:00:00.000Z");
const version = new Date(start).toISOString();
const identity = { environment: "candidate", workspaceId: "first", subject: "owner" };
const token = "s".repeat(43), otherToken = "t".repeat(43);
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const other = { deviceId: "00000000-0000-4000-8000-000000000002", secret: "b".repeat(43) };
const intent = { action: "member.revoke", targetSubject: "employee", reason: "departure" };
const expected = { identity, actorDeviceId: credential.deviceId, intent, version };
const hash = value => createHash("sha256").update(value).digest("hex");
const denied = { code: "PRIVILEGED_PROOF_DENIED" };
const unavailable = { code: "PRIVILEGED_PROOF_UNAVAILABLE" };

function fixture({ verifier = async ({ assertion }) => assertion.fixtureVerified === true } = {}) {
    let time = start, active = true, role = "owner", currentVersion = version;
    const data = new Map(), verified = [];
    const sessions = {
        async authenticate(sessionToken, proof) {
            if (!active || ![token, otherToken].includes(sessionToken) ||
                ![credential, other].some(device => device.deviceId === proof.deviceId && device.secret === proof.secret)) return null;
            return { ...identity, deviceId: proof.deviceId, expiresAt: start + 86400000 };
        },
    };
    const workspaceStore = {
        async listMembers(who, proof) {
            assert.deepEqual(who, identity);
            if (!active) return { version: currentVersion, members: [] };
            assert.ok([credential.deviceId, other.deviceId].includes(proof.deviceId));
            return { version: currentVersion, members: [{ subject: identity.subject, role, status: "active" }] };
        },
    };
    const store = {
        async create(key, record) {
            if (data.has(key)) return false;
            data.set(key, { version, record: structuredClone(record) });
            return true;
        },
        async read(key) { return structuredClone(data.get(key) ?? null); },
        async consume(key, expectedVersion) {
            if (data.get(key)?.version !== expectedVersion) return false;
            return data.delete(key);
        },
    };
    const service = () => createPrivilegedProofService({ environment: "candidate", sessions, workspaceStore, store,
        clock: () => time, verifyAssertion: verifier === null ? null : async input => {
            verified.push(input);
            return verifier(input);
        } });
    return { data, verified, store, sessions, workspaceStore, service, advance: ms => { time += ms; },
        role: value => { role = value; }, revoke: () => { active = false; },
        changeVersion: () => { currentVersion = new Date(start + 1000).toISOString(); } };
}

const proof = issued => ({ challenge: issued.challenge, assertion: { fixtureVerified: true } });
const begin = f => f.service().begin(token, credential, intent, version);
const verify = (f, issued, request = expected) => f.service().verify(token, credential, request, proof(issued));

test("action challenge persists only hashes, expires in five minutes and is consumed by exactly one proof", async () => {
    const f = fixture(), issued = await begin(f);
    assert.equal(issued.challenge.length, 43);
    assert.equal(issued.expiresAt, start + TTL_MS);
    assert.deepEqual([...f.data.keys()], [hash(issued.challenge)]);
    assert.deepEqual(Object.keys(f.data.get(hash(issued.challenge)).record).sort(), ["binding", "createdAt", "expiresAt"]);
    const encoded = JSON.stringify([...f.data]);
    for (const secret of [token, credential.secret, issued.challenge]) assert.ok(!encoded.includes(secret));
    assert.equal(await verify(f, issued), true);
    assert.equal(f.data.size, 0);
    assert.deepEqual(f.verified[0], { identity, challenge: issued.challenge, assertion: { fixtureVerified: true } });
    await assert.rejects(verify(f, issued), denied);
});

test("session, device, identity, action, target, reason and workspace version cannot be substituted", async () => {
    const f = fixture(), issued = await begin(f), service = f.service();
    for (const [session, device, request] of [
        [otherToken, credential, expected],
        [token, other, { ...expected, actorDeviceId: other.deviceId }],
        [token, credential, { ...expected, identity: { ...identity, workspaceId: "other" } }],
        [token, credential, { ...expected, identity: { ...identity, subject: "other" } }],
        [token, credential, { ...expected, intent: { ...intent, targetSubject: "other" } }],
        [token, credential, { ...expected, intent: { ...intent, reason: "security" } }],
        [token, credential, { ...expected, intent: { action: "member.invite", targetSubject: "employee" } }],
        [token, credential, { ...expected, version: new Date(start + 1000).toISOString() }],
    ]) await assert.rejects(service.verify(session, device, request, proof(issued)), denied);
    assert.equal(f.verified.length, 0);
    assert.equal(await verify(f, issued), true);
});

test("missing verifier, ordinary member, missing session and owner-only action reject challenge issuance", async () => {
    const disabled = fixture({ verifier: null });
    await assert.rejects(begin(disabled), denied);
    const f = fixture();
    f.role("user");
    await assert.rejects(begin(f), denied);
    f.role("admin");
    await assert.rejects(f.service().begin(token, credential,
        { action: "member.assignRole", targetSubject: "employee", role: "admin" }, version), denied);
    f.revoke();
    await assert.rejects(begin(f), denied);
    assert.equal(f.data.size, 0);
});

test("challenge cannot authorize stale, revoked or demoted actor after issuance", async () => {
    for (const change of [f => f.changeVersion(), f => f.revoke(), f => f.role("user")]) {
        const f = fixture(), issued = await begin(f);
        change(f);
        await assert.rejects(verify(f, issued), denied);
        assert.equal(f.verified.length, 0);
    }
});

test("expired challenge fails and expiration or revocation during assertion verification blocks success", async () => {
    const f = fixture(), issued = await begin(f);
    f.advance(TTL_MS);
    await assert.rejects(verify(f, issued), denied);
    assert.equal(f.verified.length, 0);
    let g;
    g = fixture({ verifier: async () => { g.advance(TTL_MS); return true; } });
    const second = await begin(g);
    await assert.rejects(verify(g, second), denied);
    assert.equal(g.data.size, 0);
    let h;
    h = fixture({ verifier: async () => { h.revoke(); return true; } });
    await assert.rejects(verify(h, await begin(h)), denied);
});

test("concurrent proof consumption permits at most one verification", async () => {
    const f = fixture(), issued = await begin(f);
    const results = await Promise.allSettled([verify(f, issued), verify(f, issued)]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.code, denied.code);
    assert.equal(f.verified.length, 1);
});

test("failed or throwing assertion consumes challenge and does not leak provider details", async () => {
    for (const verifier of [async () => false, async () => ({ verified: true }), async () => { throw Error("private passkey data"); }]) {
        const f = fixture({ verifier }), issued = await begin(f);
        await assert.rejects(verify(f, issued), error => error.code === denied.code && !error.message.includes("private"));
        assert.equal(f.data.size, 0);
        await assert.rejects(verify(f, issued), denied);
        assert.equal(f.verified.length, 1);
    }
});

test("grant order normalizes to existing permission store intent but unexpected fields and unsupported actions deny", async () => {
    const f = fixture(), service = f.service();
    const grants = { action: "sharing.manage", targetSubject: "employee", grants: ["write:addresses", "read:addresses"] };
    const issued = await service.begin(token, credential, grants, version);
    assert.equal(await service.verify(token, credential,
        { ...expected, intent: { ...grants, grants: [...grants.grants].reverse() } }, proof(issued)), true);
    for (const value of [{ ...intent, confirmed: true }, { action: "shared.deleteAll" },
        { ...grants, grants: ["owner"] }, { ...grants, grants: ["read:addresses", "read:addresses"] }])
        await assert.rejects(service.begin(token, credential, value, version), denied);
});

test("uncertain challenge consumption stops before signature verification and is not retried", async () => {
    const f = fixture(), issued = await begin(f);
    let attempts = 0;
    f.store.consume = async () => { attempts++; throw Error("private provider details"); };
    await assert.rejects(verify(f, issued), error => error.code === unavailable.code && !error.message.includes("private"));
    assert.equal(attempts, 1);
    assert.equal(f.verified.length, 0);
});

test("Firestore challenge storage is environment isolated, hash keyed, timestamped and consumed conditionally", async () => {
    const requests = [], docs = new Map();
    const store = createFirestorePrivilegedChallengeStore({ environment: "candidate", request: async options => {
        requests.push(options);
        const url = new URL(options.url), name = url.pathname.slice("/v1/".length);
        if (options.method === "POST") {
            const id = name + "/" + url.searchParams.get("documentId");
            docs.set(id, { ...options.data, name: id, updateTime: version });
            return {};
        }
        if (options.method === "GET") return docs.get(name);
        return {};
    } });
    const key = hash("fixture challenge"), record = { binding: hash("fixture binding"), createdAt: start, expiresAt: start + TTL_MS };
    assert.equal(await store.create(key, record), true);
    assert.deepEqual(await store.read(key), { record, version });
    assert.equal(await store.consume(key, version), true);
    assert.ok(requests.every(request => request.url.includes("/fmr_privileged_candidate_challenges")));
    assert.ok(requests[0].data.fields.expiresAt.timestampValue);
    assert.match(requests[2].url, /currentDocument\.updateTime=2026-11-30T12%3A00%3A00\.000Z/);
    const production = createFirestorePrivilegedChallengeStore({ environment: "production", request: async options => {
        assert.match(options.url, /\/fmr_privileged_challenges\//);
        return docs.values().next().value;
    } });
    await assert.rejects(production.read(key), unavailable);
    const conflict = createFirestorePrivilegedChallengeStore({ environment: "candidate", request: async () => {
        throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } };
    } });
    assert.equal(await conflict.consume(key, version), false);
});
