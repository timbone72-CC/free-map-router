"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createGoogleAuthorization, createCredentialVault, DRIVE_SCOPE, ORIGINS, CLIENT_ID } = require("../fmr-google-authorization.js");
const email = "company@example.com";
const scope = "openid email " + DRIVE_SCOPE;
const time = 1700000000000;
function fixture() {
    const calls = [];
    let body = { access_token: "access", refresh_token: "refresh", token_type: "Bearer", expires_in: 3600, id_token: "identity", scope };
    let status = 200;
    let claims = {};
    const auth = createGoogleAuthorization({ environment: "candidate", allowedEmail: email,
        readClientSecret: async () => "client-secret", clock: () => time,
        verifyIdentity: async () => claims,
        fetchImpl: async (url, options) => { calls.push({ url, ...options }); return { ok: status === 200, status, json: async () => body }; } });
    const begin = auth.begin();
    claims = { sub: "subject", email, email_verified: true, nonce: begin.transaction.nonce };
    const exchange = (overrides = {}) => auth.exchange({ code: "code", state: begin.transaction.state, transaction: begin.transaction, ...overrides });
    return { auth, begin, calls, exchange, setBody: value => { body = value; }, setStatus: value => { status = value; }, setClaims: value => { claims = { ...claims, ...value }; } };
}
const grant = { subject: "subject", email, scope, generation: "g1", refreshToken: "old-refresh" };
test("authorization uses pinned callback, offline access, PKCE, nonce and approved scopes", () => {
    const f = fixture(), u = new URL(f.begin.url), p = u.searchParams;
    assert.equal(u.origin, "https://accounts.google.com");
    assert.equal(p.get("client_id"), CLIENT_ID);
    assert.equal(p.get("redirect_uri"), ORIGINS.candidate + "/auth/callback");
    assert.equal(p.get("access_type"), "offline");
    assert.equal(p.get("scope"), scope);
    assert.equal(p.get("include_granted_scopes"), "false");
    assert.equal(p.get("prompt"), null);
    assert.equal(p.get("state"), f.begin.transaction.state);
    assert.equal(p.get("nonce"), f.begin.transaction.nonce);
    assert.equal(p.get("code_challenge"), createHash("sha256").update(f.begin.transaction.verifier).digest("base64url"));
    assert.equal(p.get("code_challenge_method"), "S256");
    assert.ok(!f.begin.url.includes(f.begin.transaction.verifier));
    assert.equal(new URL(f.auth.begin({ consent: true }).url).searchParams.get("prompt"), "consent");
});
test("exchange verifies state before network, nonce, verified account and exact limited scope", async () => {
    const f = fixture();
    await assert.rejects(f.exchange({ state: "wrong" }), { code: "LOGIN_EXPIRED" });
    await assert.rejects(f.exchange({ transaction: { ...f.begin.transaction, expiresAt: time } }), { code: "LOGIN_EXPIRED" });
    assert.equal(f.calls.length, 0);
    const result = await f.exchange();
    assert.equal(result.email, email);
    assert.equal(result.refreshToken, "refresh");
    assert.equal(result.expiresAt, time + 3600000);
    assert.equal(f.calls[0].url, "https://oauth2.googleapis.com/token");
    assert.equal(f.calls[0].body.get("code_verifier"), f.begin.transaction.verifier);
    assert.equal(f.calls[0].redirect, "error");
    f.setClaims({ nonce: "wrong" });
    await assert.rejects(f.exchange(), { code: "IDENTITY_NOT_VERIFIED" });
    f.setClaims({ nonce: f.begin.transaction.nonce, email: "wrong@example.com" });
    await assert.rejects(f.exchange(), { code: "ACCOUNT_NOT_ALLOWED" });
    f.setClaims({ email, email_verified: false });
    await assert.rejects(f.exchange(), { code: "IDENTITY_NOT_VERIFIED" });
});
test("exchange rejects missing or broader scopes; omission of refresh token remains explicit", async () => {
    const f = fixture();
    const base = { access_token: "access", token_type: "Bearer", expires_in: 3600, id_token: "identity" };
    for (const denied of ["openid email", scope + " https://www.googleapis.com/auth/drive"]) {
        f.setBody({ ...base, scope: denied });
        await assert.rejects(f.exchange(), { code: "SCOPE_NOT_GRANTED" });
    }
    f.setBody({ ...base, scope: "openid https://www.googleapis.com/auth/userinfo.email " + DRIVE_SCOPE });
    assert.equal((await f.exchange()).refreshToken, null);
});
test("refresh retains old token if omitted, returns replacements explicitly and distinguishes revocation", async () => {
    const f = fixture(), base = { access_token: "next", token_type: "Bearer", expires_in: 3600 };
    f.setBody(base);
    const result = await f.auth.refresh(grant);
    assert.equal(result.refreshToken, grant.refreshToken);
    assert.equal(result.accessToken, "next");
    assert.equal(f.calls[0].body.get("grant_type"), "refresh_token");
    f.setBody({ ...base, refresh_token: "replacement", scope: DRIVE_SCOPE });
    assert.equal((await f.auth.refresh(grant)).refreshToken, "replacement");
    f.setBody({ ...base, scope: "https://www.googleapis.com/auth/drive" });
    await assert.rejects(f.auth.refresh(grant), { code: "SCOPE_NOT_GRANTED" });
    f.setStatus(400); f.setBody({ error: "invalid_grant", error_description: "sensitive" });
    await assert.rejects(f.auth.refresh(grant), { code: "REAUTHORIZATION_REQUIRED", message: "Reconnect the approved Google account." });
    f.setStatus(503);
    await assert.rejects(f.auth.refresh(grant), { code: "GOOGLE_UNAVAILABLE" });
    await assert.rejects(f.auth.refresh({ ...grant, email: "other@example.com" }), { code: "REAUTHORIZATION_REQUIRED" });
});
test("credential vault reads only pinned versions, appends bound refresh grant, rejects cross-environment grant", async () => {
    const calls = [];
    let stored;
    const request = async options => {
        calls.push(options);
        if (options.method === "POST") {
            stored = options.data.payload.data;
            return { name: "projects/123456/secrets/fmr-oauth-refresh-grant/versions/7" };
        }
        return { payload: { data: options.url.includes("fmr-oauth-client-secret") ? Buffer.from("client-secret").toString("base64") : stored } };
    };
    const vault = createCredentialVault({ environment: "candidate", clientSecretVersion: "2", request });
    assert.equal(await vault.readClientSecret(), "client-secret");
    assert.equal(await vault.appendGrant(grant), "7");
    assert.deepEqual(await vault.readGrant("7"), { ...grant, scope: scope.split(" ").sort().join(" "), environment: "candidate" });
    assert.match(calls[0].url, /fmr-oauth-client-secret\/versions\/2:access$/);
    assert.match(calls[1].url, /fmr-oauth-refresh-grant:addVersion$/);
    assert.match(calls[2].url, /fmr-oauth-refresh-grant\/versions\/7:access$/);
    await assert.rejects(vault.readGrant("latest"), /Exact secret version/);
    const prod = createCredentialVault({ environment: "production", clientSecretVersion: "2", request });
    await assert.rejects(prod.readGrant("7"), { code: "CREDENTIAL_UNAVAILABLE" });
    assert.throws(() => createCredentialVault({ environment: "candidate", clientSecretVersion: "latest", request }));
});
test("secret storage errors never expose provider response or payload", async () => {
    const vault = createCredentialVault({ environment: "candidate", clientSecretVersion: "1", request: async () => { throw new Error("secret material"); } });
    await assert.rejects(vault.readClientSecret(), { code: "CREDENTIAL_UNAVAILABLE", message: "Google credential storage is unavailable." });
});

test("client credential failures provide fixed diagnostics without exposing provider details", async () => {
    const f = fixture();
    f.setStatus(401);
    f.setBody({ error: "invalid_client", error_description: "private provider content" });
    await assert.rejects(f.exchange(), { code: "CREDENTIAL_UNAVAILABLE", diagnostic: "OAUTH_CLIENT_REJECTED", message: "Google client configuration is unavailable." });
    const auth = createGoogleAuthorization({ environment: "candidate", allowedEmail: email,
        readClientSecret: async () => { throw Error("private secret content"); },
        verifyIdentity: async () => { throw Error("must not verify"); },
        fetchImpl: async () => { throw Error("must not fetch"); }, clock: () => time });
    const { transaction } = auth.begin();
    await assert.rejects(auth.exchange({ code: "code", state: transaction.state, transaction }), {
        code: "CREDENTIAL_UNAVAILABLE", diagnostic: "CLIENT_SECRET_UNAVAILABLE", message: "Google credential storage is unavailable."
    });
});
