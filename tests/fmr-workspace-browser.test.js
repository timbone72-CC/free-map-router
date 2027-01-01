"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceBrowserAuth, createNativePasskeys } = require("../fmr-workspace-browser.js");
const origin = "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app";
const deviceId = "00000000-0000-4000-8000-000000000001", secret = "a".repeat(43);
const version = "2026-11-30T12:00:00Z", now = Date.parse(version);
const codes = Array.from({ length: 8 }, (_, i) => String(i).repeat(43));
const challenge = "b".repeat(43), possession = "c".repeat(43);
function fixture({ installed = true, handler = null } = {}) {
    let saved = installed ? { deviceId, secret } : null;
    const calls = [], navigated = [];
    const api = createWorkspaceBrowserAuth({ origin, clock: () => now,
        vault: { async read() { return saved; }, async add(value) { assert.equal(saved, null); saved = value; } },
        locks: { async request(name, opts, work) { return work(); } },
        navigate: url => navigated.push(url),
        passkeys: { async enroll() { return { registrationChallenge: challenge, possessionChallenge: possession, registration: {}, assertion: {} }; },
            async assertion() { return { signed: true }; } },
        fetchImpl: async (url, options) => {
            const path = url.slice(origin.length + "/workspace-auth/".length), body = options.body && JSON.parse(options.body);
            calls.push({ path, options, body });
            let result = handler?.(path, body);
            if (!result) {
                if (path === "start") result = { url: "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=" + encodeURIComponent(origin + "/workspace-auth/callback") };
                else if (path === "device/register") result = { device: { deviceId, status: "pending" }, secret, version };
                else if (path === "status") result = { connected: true, csrfToken: "d".repeat(64), expiresAt: now + 300000 };
                else if (path === "session") result = { connected: true };
                else if (path === "sign-out") result = { connected: false };
                else if (path.endsWith("/begin")) result = { expiresAt: now + 300000, version, options: { challenge } };
                else if (body.action === "acknowledge") result = { version, acknowledgmentRequired: false };
                else result = { version, acknowledgmentRequired: true, recoveryCodes: codes };
            }
            return { ok: !result.error, status: result.error ? (result.status??403) : 200,
                headers:{get:name=>name==="retry-after"?result.retryAfter??null:null},json: async () => result };
        },
    });
    return { api, calls, navigated, saved: () => saved };
}
test("browser persists only installation credential and returns non-secret registration metadata", async () => {
    const f = fixture({ installed: false });
    assert.deepEqual(await f.api.status(), { connected: false, installationRegistered: false });
    assert.deepEqual(await f.api.registerDevice("Phone"), { deviceId, status: "pending", version });
    assert.deepEqual(f.saved(), { deviceId, secret });
    await assert.rejects(f.api.registerDevice("Again"), { code: "INSTALLATION_ALREADY_REGISTERED" });
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].options.headers["x-fmr-device-secret"], undefined);
});
test("browser session uses same-origin no-store requests, keeps CSRF private and signs out without deleting installation", async () => {
    const f = fixture();
    const result = await f.api.connectSession();
    assert.deepEqual(result, { connected: true, installationRegistered: true, expiresAt: now + 300000 });
    assert.deepEqual(await f.api.signOut(), { connected: false });
    assert.deepEqual(f.saved(), { deviceId, secret });
    for (const call of f.calls) {
        assert.equal(call.options.credentials, "same-origin");
        assert.equal(call.options.cache, "no-store");
        assert.equal(call.options.redirect, "error");
        assert.equal(call.options.headers["x-fmr-device-secret"], secret);
    }
    assert.equal(f.calls.at(-1).options.headers["x-fmr-csrf"], "d".repeat(64));
});
test("browser starts only pinned Google OAuth redirect, never arbitrary provider redirect", async () => {
    const f = fixture();
    await f.api.startSignIn();
    assert.equal(f.navigated.length, 1);
    const g = fixture({ handler: () => ({ url: "https://evil.example/" }) });
    await assert.rejects(g.api.startSignIn(), { code: "AUTH_UNAVAILABLE" });
    assert.equal(g.navigated.length, 0);
});
test("owner recovery codes revealed once, explicit saved confirmation required, no secret in returned metadata", async () => {
    const f = fixture();
    assert.deepEqual(await f.api.recoverOwner(version, secret), { acknowledgmentRequired: true, version });
    let rendered;
    f.api.revealCodes(value => { rendered = value; });
    assert.deepEqual(rendered, codes);
    assert.throws(() => f.api.revealCodes(() => {}), { code: "RECOVERY_CODES_UNAVAILABLE" });
    await assert.rejects(f.api.acknowledgeCodes(codes[0], false), { code: "SAVE_CONFIRMATION_REQUIRED" });
    await assert.rejects(f.api.acknowledgeCodes(secret, true), { code: "SAVE_CONFIRMATION_REQUIRED" });
    assert.deepEqual(await f.api.acknowledgeCodes(codes[0], true), { acknowledgmentRequired: false, version });
    assert.throws(() => f.api.revealCodes(() => {}), { code: "RECOVERY_CODES_UNAVAILABLE" });
    assert.equal(f.calls[0].body.recoveryCode, undefined);
    assert.equal(f.calls[1].body.recoveryCode, secret);
    assert.deepEqual(f.saved(), { deviceId, secret });
});
test("lost code receipt needs explicit restricted replacement; failure never retries or reveals codes", async () => {
    const f = fixture({ handler: path => path.endsWith("/finish") ? { error: true, code: "AUTH_UNAVAILABLE" } : null });
    await assert.rejects(f.api.replaceLostCodes(false), { code: "REPLACEMENT_CONFIRMATION_REQUIRED" });
    await assert.rejects(f.api.replaceLostCodes(true), { code: "AUTH_UNAVAILABLE" });
    assert.equal(f.calls.length, 2);
    assert.throws(() => f.api.revealCodes(() => {}), { code: "RECOVERY_CODES_UNAVAILABLE" });
});
test("native passkey registration uses exact RP and signed possession; unsupported browser fails closed", async () => {
    const hostname = new URL(origin).hostname, calls = [];
    const credentials = { async create(options) { calls.push(options); return { toJSON: () => ({ id: "AQ", type: "public-key" }) }; },
        async get(options) { calls.push(options); return { toJSON: () => ({ id: "AQ", type: "public-key" }) }; } };
    const PublicKeyCredential = { parseCreationOptionsFromJSON: x => x, parseRequestOptionsFromJSON: x => x };
    const p = createNativePasskeys({ credentials, PublicKeyCredential, hostname });
    const issued = { registrationOptions: { challenge, rp: { id: hostname }, authenticatorSelection: { userVerification: "required" } },
        possessionChallenge: possession, rpID: hostname };
    const result = await p.enroll(issued);
    assert.equal(result.possessionChallenge, possession);
    assert.deepEqual(calls[1].publicKey.allowCredentials, [{ id: "AQ", type: "public-key" }]);
    await assert.rejects(p.enroll({ ...issued, rpID: "foreign.example" }), { code: "PASSKEY_OPTIONS_INVALID" });
    await assert.rejects(createNativePasskeys({ hostname }).enroll(issued), { code: "PASSKEY_BROWSER_UNSUPPORTED" });
});

test("browser checks exact installation resume stage without returning credentials or trusting invalid stages", async () => {
    const f = fixture({ handler: path => path === "device/inspect" ? { stage: "recovery", version } : null });
    assert.deepEqual(await f.api.inspectInstallation(), { stage: "recovery", version });
    assert.equal(f.calls[0].options.headers["x-fmr-device-secret"], secret);
    const g = fixture({ handler: () => ({ stage: "admin", version }) });
    await assert.rejects(g.api.inspectInstallation(), { code: "AUTH_UNAVAILABLE" });
});
test("disposed browser controller cannot expose recovery codes from a late operation", async () => {
    const f = fixture();
    const work = f.api.recoverOwner(version, secret);
    f.api.dispose();
    await assert.rejects(work, { code: "AUTH_CONTROLLER_CLOSED" });
    assert.throws(() => f.api.revealCodes(() => {}), { code: "RECOVERY_CODES_UNAVAILABLE" });
    await assert.rejects(f.api.status(), { code: "AUTH_CONTROLLER_CLOSED" });
});

test("management browser binds exact action and version to fresh passkey and CSRF; no generic proof receipt", async () => {
    const intent = { action: "device.approve", deviceId, reason: "new" };
    const f = fixture({ handler: path => path === "manage/challenge" ? {
        authenticationOptions: { challenge }, expiresAt: now + 300000 } : path === "manage/change" ? { changed: true, version } : null });
    assert.deepEqual(await f.api.changeManagement(intent, version), { changed: true, version });
    assert.deepEqual(f.calls.map(c => c.path), ["status", "manage/challenge", "manage/change"]);
    assert.deepEqual(f.calls[1].body, { intent, version });
    assert.deepEqual(f.calls[2].body, { intent, version, proof: { challenge, assertion: { signed: true } } });
    for (const call of f.calls.slice(1)) assert.equal(call.options.headers["x-fmr-csrf"], "d".repeat(64));
    await assert.rejects(f.api.changeManagement({ action: "shared.deleteAll" }, version), { code: "MANAGEMENT_DENIED" });
    assert.equal(f.calls.length, 3);
});
test("management browser does not submit change when challenge is invalid", async () => {
    const f = fixture({ handler: path => path === "manage/challenge" ? { authenticationOptions: { challenge: "bad" }, expiresAt: now + 300000 } : null });
    await assert.rejects(f.api.changeManagement({ action: "device.approve", deviceId, reason: "new" }, version), { code: "AUTH_UNAVAILABLE" });
    assert.deepEqual(f.calls.map(c => c.path), ["status", "manage/challenge"]);
});

test("browser business transport retains fixed operation names and current session CSRF", async () => {
    const f = fixture({ handler: path => path === "business/app-entry" ? { authorized: true } :
        path === "business/optimize" ? { ok: true } : null });
    await f.api.status();
    assert.deepEqual(await f.api.businessOperation("appEntry"), { authorized: true });
    assert.deepEqual(await f.api.businessOperation("optimize", { requestId: "fixture" }), { ok: true });
    assert.equal(f.calls[2].options.headers["x-fmr-csrf"], "d".repeat(64));
    assert.equal(f.calls[1].options.headers["x-fmr-device-secret"], secret);
    await assert.rejects(f.api.businessOperation("foreign"), { code: "MANAGEMENT_DENIED" });
    assert.equal(f.calls.length, 3);
});

test("active route transport uses existing credential, session and CSRF without alternate login",async()=>{
    const f=fixture({handler:path=>path.startsWith("business/active-route")?{ok:true}:null});
    await f.api.status();
    for(const [name,path,method,body] of [
        ["readActiveRoute","active-route","GET",undefined],
        ["readActiveRouteCombined","active-route/combined","GET",undefined],
        ["prepareActiveRoute","active-route/intent","POST",{operation:{id:"fixture"},base:{revision:1}}],
        ["saveActiveRoute","active-route","POST",{operation:{id:"fixture"},proof:{}}],
        ["retireActiveRoute","active-route/retire","POST",{}]
    ]){
        await f.api.businessOperation(name,body);
        const c=f.calls.at(-1);
        assert.equal(c.path,"business/"+path);assert.equal(c.options.method,method);
        assert.deepEqual(c.body,body);
        assert.equal(c.options.headers["x-fmr-device-secret"],secret);
        if(method==="POST")assert.equal(c.options.headers["x-fmr-csrf"],"d".repeat(64));
        assert.equal(c.options.cache,"no-store");
    }
    await assert.rejects(f.api.businessOperation("reconcileActiveRoute",{}),{code:"MANAGEMENT_DENIED"});
    assert.equal(f.calls.length,6);
});

test("browser preserves bounded server Retry-After only on authentication rate limit",async()=>{
    for(const [header,expected] of [["37",37],["900",900],["0",60],["901",60],["bad",60],[null,60]]){
        const f=fixture({handler:path=>path==="business/shared-sync"?
            {error:true,status:429,code:"AUTH_RATE_LIMITED",retryAfter:header}:null});
        await f.api.status();
        await assert.rejects(f.api.businessOperation("readSharedSync"),{
            code:"AUTH_RATE_LIMITED",statusCode:429,retryAfterSeconds:expected});
        assert.equal(f.calls.length,2);
    }
});
