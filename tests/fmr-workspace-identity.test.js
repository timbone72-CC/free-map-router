"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createWorkspaceGoogleAuthorization, createWorkspaceIdentityService, createFirestoreWorkspaceProofStore,
    readWorkspaceProofCookie, PROOF_COOKIE, PROOF_MS } = require("../fmr-workspace-identity.js");
const { createFirestoreLoginStore } = require("../fmr-login-transaction.js");
const { createWorkspaceSessionService } = require("../fmr-workspace-session.js");
const { ORIGINS, CLIENT_ID } = require("../fmr-google-authorization.js");
const start = Date.parse("2026-11-30T12:00:00Z"), version = new Date(start).toISOString();
const identity = { environment: "candidate", workspaceId: "first", subject: "employee" };
const denied = { code: "WORKSPACE_IDENTITY_DENIED" };
const hash = value => createHash("sha256").update(value).digest("hex");

function storage() {
    const rows = new Map();
    return { rows,
        async create(key, record) { if (rows.has(key)) return false; rows.set(key, { record: structuredClone(record), version }); return true; },
        async read(key) { return structuredClone(rows.get(key) ?? null); },
        async consume(key, expected) { return rows.get(key)?.version === expected && rows.delete(key); },
    };
}
function fixture(invitations = null, owner = false, hostEnvironment = "candidate") {
    let time = start, active = true, subject = "employee", claims = {}, response = {}, lastNonce, calls = [];
    const loginStore = storage(), proofStore = storage();
    const authorization = createWorkspaceGoogleAuthorization({
        environment: hostEnvironment, clock: () => time, readClientSecret: async () => "fixture-secret",
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return { ok: true, json: async () => ({ access_token: "fixture-access", id_token: "fixture-id",
                token_type: "Bearer", scope: "openid https://www.googleapis.com/auth/userinfo.email", ...response }) };
        },
        verifyIdToken: async () => ({ sub: subject, email: "employee@example.com", email_verified: true, nonce: lastNonce, ...claims }),
    });
    const workspaceStore = { async readAccessSnapshot(who) {
        if (who.subject !== "employee" || who.workspaceId !== "first" || who.environment !== "candidate") return null;
        return { workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: owner ? "employee" : "owner", status: "active" },
            membership: { workspaceId: "first", subject: "employee", role: owner ? "owner" : "user", status: active ? "active" : "revoked" },
            resources: {} };
    } };
    const service = () => createWorkspaceIdentityService({ environment: "candidate", hostEnvironment, workspaceId: "first",
        authorization, loginStore, proofStore, workspaceStore, clock: () => time, invitations });
    async function begin() {
        const issued = await service().begin(), url = new URL(issued.url);
        lastNonce = url.searchParams.get("nonce");
        return { issued, url, input: { code: "fixture-code", state: url.searchParams.get("state"), cookieHeader: issued.cookie } };
    }
    async function login() {
        const { input } = await begin();
        const result = await service().finish(input);
        return { ...result, proof: readWorkspaceProofCookie(result.cookie) };
    }
    return { service, begin, login, authorization, loginStore, proofStore, calls, workspaceStore,
        advance: ms => { time += ms; }, revoke: () => { active = false; }, subject: value => { subject = value; },
        claims: value => { claims = value; }, response: value => { response = value; } };
}

test("workspace Google login requests only identity, uses separate PKCE callback and verifies the original nonce", async () => {
    const f = fixture(), { issued, url, input } = await f.begin();
    assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
    assert.equal(url.searchParams.get("scope"), "openid email");
    assert.equal(url.searchParams.get("access_type"), "online");
    assert.equal(url.searchParams.get("redirect_uri"), ORIGINS.candidate + "/workspace-auth/callback");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.match(issued.cookie, /^__Host-fmr-workspace-login=/);
    const record = f.loginStore.rows.get(hash(input.state)).record;
    assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(record.verifier).digest("base64url"));
    const result = await f.service().finish(input);
    const proof = readWorkspaceProofCookie(result.cookie);
    assert.ok(proof);
    assert.match(result.cookie, /Secure; HttpOnly; SameSite=Lax; Max-Age=300$/);
    assert.deepEqual(await f.service().verifyIdentity(proof), identity);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].options.body.get("code_verifier"), record.verifier);
    assert.equal(f.loginStore.rows.size, 0);
    assert.deepEqual([...f.proofStore.rows.keys()], [hash(proof)]);
    for (const value of [proof, "fixture-access", "fixture-id", "fixture-secret", "fixture-code"]) {
        assert.ok(!JSON.stringify([...f.proofStore.rows]).includes(value));
    }
    await assert.rejects(f.service().finish(input));
    assert.equal(f.calls.length, 1);
});

test("workspace login rejects legacy login cookie, mismatched browser and duplicate cookie", async () => {
    const f = fixture(), { input } = await f.begin();
    for (const cookieHeader of [input.cookieHeader.replace("__Host-fmr-workspace-login", "__Host-fmr-login"),
        "__Host-fmr-workspace-login=" + "x".repeat(43), input.cookieHeader + "; " + input.cookieHeader]) {
        await assert.rejects(f.service().finish({ ...input, cookieHeader }));
    }
    assert.equal(f.calls.length, 0);
    assert.equal(f.proofStore.rows.size, 0);
});

test("Google identity rejects unverified email, nonce substitution, broader scope and wrong access-token hash", async () => {
    for (const [claims, response] of [[{ email_verified: false }, {}], [{ nonce: "wrong" }, {}],
        [{}, { scope: "openid email https://www.googleapis.com/auth/drive.file" }], [{ at_hash: "wrong" }, {}]]) {
        const f = fixture(); f.claims(claims); f.response(response);
        await assert.rejects(f.login(), denied);
        assert.equal(f.proofStore.rows.size, 0);
    }
});

test("valid Google sign-in cannot create a membership or select another workspace; subject not email is authority", async () => {
    const f = fixture(); f.subject("unknown");
    await assert.rejects(f.login(), denied);
    assert.equal(f.proofStore.rows.size, 0);
    const g = fixture(); g.claims({ email: "changed@example.com" });
    const { proof } = await g.login();
    assert.deepEqual(await g.service().verifyIdentity(proof), identity);
    g.revoke();
    await assert.rejects(g.service().verifyIdentity(proof), denied);
});

test("identity proof expires and session issuance consumes it once even across concurrent service instances", async () => {
    const f = fixture(), { proof } = await f.login();
    assert.deepEqual(await f.service().verifyIdentity(proof), identity);
    assert.deepEqual(await f.service().verifyIdentity(proof), identity);
    const results = await Promise.allSettled([f.service().verifyLogin(proof), f.service().verifyLogin(proof)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    await assert.rejects(f.service().verifyIdentity(proof), denied);
    const g = fixture(), issued = await g.login();
    g.advance(PROOF_MS);
    await assert.rejects(g.service().verifyIdentity(issued.proof), denied);
    assert.equal(readWorkspaceProofCookie(issued.cookie + "; " + issued.cookie), null);
    assert.equal(readWorkspaceProofCookie("__Host-fmr-session=" + issued.proof), null);
});

test("identity proof connects to existing device-bound session issuance without any owner Drive grant", async () => {
    const f = fixture(), { proof } = await f.login();
    const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
    const sessions = createWorkspaceSessionService({ environment: "candidate", clock: () => start,
        verifyLogin: f.service().verifyLogin, workspaceStore: { authenticateDevice: async (who, device) =>
            who.subject === identity.subject && device.secret === credential.secret
                ? { status: "approved", deviceId: credential.deviceId, subject: who.subject } : null },
        store: { create: async () => true, read: async () => null, replace: async () => false, remove: async () => {} } });
    const issued = await sessions.issue(proof, credential);
    assert.match(issued.cookie, /^__Host-fmr-workspace-session=/);
    assert.equal(f.proofStore.rows.size, 0);
    await assert.rejects(sessions.issue(proof, credential), { code: "WORKSPACE_SESSION_DENIED" });
});

test("Firestore identity proof adapter isolates environments and consumes exact document version", async () => {
    const requests = [], docs = new Map();
    const store = createFirestoreWorkspaceProofStore({ environment: "candidate", request: async options => {
        requests.push(options);
        const url = new URL(options.url), name = url.pathname.slice("/v1/".length);
        if (options.method === "POST") {
            const id = name + "/" + url.searchParams.get("documentId");
            docs.set(id, { name: id, updateTime: version, fields: options.data.fields });
            return {};
        }
        if (options.method === "GET") return docs.get(name);
        return {};
    } });
    const key = hash("fixture"), record = { ...identity, createdAt: start, expiresAt: start + PROOF_MS };
    assert.equal(await store.create(key, record), true);
    assert.deepEqual(await store.read(key), { record, version });
    assert.equal(await store.consume(key, version), true);
    assert.ok(requests.every(r => r.url.includes("/fmr_workspace_candidate_identity_proofs")));
    assert.match(requests[2].url, /currentDocument\.updateTime=/);
    const other = createFirestoreWorkspaceProofStore({ environment: "production", request: async () => docs.values().next().value });
    await assert.rejects(other.read(key), { code: "WORKSPACE_IDENTITY_UNAVAILABLE" });
    const loginRequests = [];
    const login = createFirestoreLoginStore({ environment: "candidate", workspace: true, request: async options => { loginRequests.push(options); return {}; } });
    await login.create(key, { browserHash: key, nonce: "a".repeat(43), verifier: "b".repeat(43), expiresAt: start + 600000 });
    assert.match(loginRequests[0].url, /\/fmr_workspace_candidate_logins\?/);
});

test("trusted callback admission runs after verified Google identity and before durable identity proof", async () => {
    const f = fixture(), { input } = await f.begin();
    let observed;
    await assert.rejects(f.service().finish(input, async actor => {
        observed = actor;
        assert.equal(f.proofStore.rows.size, 0);
        throw Object.assign(Error("limited"), { code: "AUTH_RATE_LIMITED" });
    }), { code: "AUTH_RATE_LIMITED" });
    assert.deepEqual(observed, identity);
    assert.equal(f.proofStore.rows.size, 0);
    assert.equal(f.loginStore.rows.size, 0);
});

test("invited nonmember receives identity-only proof; regular session remains denied until membership", async () => {
    const f = fixture({ canAccept: async who => who.subject === "invited" });
    f.subject("invited");
    const { proof } = await f.login();
    assert.equal((await f.service().verifyInvitation(proof)).subject, "invited");
    await assert.rejects(f.service().verifyIdentity(proof), denied);
    await assert.rejects(f.service().verifyLogin(proof), denied);
    f.subject("uninvited");
    await assert.rejects(f.login(), denied);
});

test("candidate owner setup proof survives five minutes, expires at 30 minutes and still consumes once", async () => {
    const f = fixture(null, true), issued = await f.login();
    assert.match(issued.cookie, /Max-Age=1800$/);
    f.advance(6 * 60000);
    assert.deepEqual(await f.service().verifyIdentity(issued.proof), identity);
    await assert.rejects(f.service().verifyInvitation(issued.proof), denied);
    assert.deepEqual(await f.service().verifyLogin(issued.proof), identity);
    await assert.rejects(f.service().verifyLogin(issued.proof), denied);
    const g = fixture(null, true), second = await g.login();
    g.advance(30 * 60000);
    await assert.rejects(g.service().verifyIdentity(second.proof), denied);
    const h = fixture(null, true), third = await h.login();
    h.revoke();
    await assert.rejects(h.service().verifyIdentity(third.proof), denied);
});

test("production sign-in binds the canonical callback and short proof to the existing owner identity", async () => {
    const f = fixture(null, true, "production");
    const { url, input } = await f.begin();
    assert.equal(url.searchParams.get("redirect_uri"), ORIGINS.production + "/workspace-auth/callback");
    const result = await f.service().finish(input);
    assert.equal(f.calls[0].options.body.get("redirect_uri"), ORIGINS.production + "/workspace-auth/callback");
    assert.match(result.cookie, /Max-Age=300$/);
    const proof = readWorkspaceProofCookie(result.cookie);
    assert.deepEqual(await f.service().verifyIdentity(proof), identity);
    f.advance(PROOF_MS);
    await assert.rejects(f.service().verifyIdentity(proof), denied);
});
test("canonical proof storage uses the production collection without changing workspace identity", async () => {
    const requests = [];
    const store = createFirestoreWorkspaceProofStore({ environment: "candidate", hostEnvironment: "production",
        request: async options => { requests.push(options); return {}; } });
    const key = "a".repeat(64);
    await store.create(key, { ...identity, createdAt: start, expiresAt: start + PROOF_MS });
    assert.match(requests[0].url, /\/fmr_workspace_identity_proofs\?/);
    assert.equal(requests[0].data.fields.environment.stringValue, "candidate");
    await assert.rejects(store.create(key, { ...identity, createdAt: start, expiresAt: start + 1800000 }), denied);
});
