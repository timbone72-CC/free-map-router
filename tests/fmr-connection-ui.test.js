"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createConnection, mount } = require("../fmr-connection-ui.js");

const email = "company@example.com", csrfToken = "a".repeat(64);
const googleUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=fixture";
function fixture() {
    let online = true, response = { connected: false }, error, view, navigation;
    const calls = [];
    const c = createConnection({
        online: () => online,
        render: value => { view = value; },
        navigate: value => { navigation = value; },
        request: async (path, options) => {
            calls.push({ path, options });
            if (error) throw error;
            return { ok: !response.code, json: async () => response };
        },
    });
    return { c, calls, view: () => view, navigation: () => navigation,
        respond: value => { response = value; error = undefined; },
        offline: () => { online = false; }, fail: () => { error = Error("sensitive failure"); } };
}
test("status is server verified; ordinary connect only follows explicit user action", async () => {
    const f = fixture();
    await f.c.refresh();
    assert.equal(f.view().state, "disconnected");
    assert.equal(f.calls.length, 1);
    f.respond({ url: googleUrl });
    await f.c.connect();
    assert.equal(f.navigation(), googleUrl);
    assert.deepEqual(JSON.parse(f.calls[1].options.body), { consent: false });
    assert.equal(f.calls[1].options.credentials, "same-origin");
    f.respond({ connected: true, email, csrfToken });
    await f.c.resume();
    assert.equal(f.view().state, "connected");
    assert.equal(f.view().email, email);
    assert.equal(f.view().busy, false);
    assert.ok(!Object.hasOwn(f.view(), "csrf"));
    await f.c.connect(false);
    assert.equal(f.calls.length, 3);
});
test("reconnect is explicit consent; device disconnect uses current session CSRF", async () => {
    const f = fixture();
    f.respond({ connected: true, email, csrfToken });
    await f.c.refresh();
    f.respond({ url: googleUrl });
    await f.c.connect(true);
    assert.deepEqual(JSON.parse(f.calls[1].options.body), { consent: true });
    f.respond({ connected: true, email, csrfToken });
    await f.c.resume();
    f.respond({ connected: false });
    await f.c.disconnect();
    const call = f.calls.at(-1);
    assert.equal(call.path, "/auth/disconnect");
    assert.equal(call.options.headers["x-fmr-csrf"], csrfToken);
    assert.equal(f.view().state, "disconnected");
    assert.match(f.view().message, /other devices are unchanged/);
});
test("temporary failure and malformed status never trigger sign-in or claim connected", async () => {
    const f = fixture();
    f.respond({ connected: true, email, csrfToken });
    await f.c.refresh();
    f.fail();
    await f.c.refresh();
    assert.equal(f.view().state, "unknown");
    assert.doesNotMatch(f.view().message, /sensitive failure/);
    await f.c.connect();
    await f.c.disconnect();
    assert.equal(f.calls.length, 2);
    f.respond({ connected: true, email, csrfToken: "wrong" });
    await f.c.refresh();
    assert.equal(f.view().state, "unknown");
    assert.equal(f.navigation(), undefined);
});
test("offline preserves state and never sends requests or opens Google", async () => {
    const f = fixture();
    await f.c.refresh();
    f.offline();
    await f.c.refresh();
    await f.c.connect(true);
    await f.c.disconnect();
    assert.equal(f.calls.length, 1);
    assert.equal(f.view().online, false);
    assert.match(f.view().message, /Saved work is unchanged/);
});
test("unexpected redirect is rejected and duplicate clicks are suppressed", async () => {
    const f = fixture();
    await f.c.refresh();
    f.respond({ url: "https://evil.example/" });
    await Promise.all([f.c.connect(), f.c.connect()]);
    assert.equal(f.calls.length, 2);
    assert.equal(f.navigation(), undefined);
    assert.equal(f.view().busy, false);
});
test("mount opens Settings for fixed callback fragment and clears it without persisting credentials", async () => {
    const elements = new Map();
    const make = () => ({ listeners: {}, addEventListener(name, cb) { this.listeners[name] = cb; },
        dispatchEvent(event) { this.listeners[event.type]?.(event); } });
    for (const id of ["fmrConnectionPanel", "fmrConnectionStatus", "fmrConnectionNotice", "fmrConnectionConnect",
        "fmrConnectionReconnect", "fmrConnectionDisconnect", "fmrConnectionCheck", "pageMenu"]) elements.set(id, make());
    const requests = [], rewrites = [];
    const root = {
        document: { getElementById: id => elements.get(id) },
        navigator: { onLine: true },
        location: { hash: "#google-connection=LOGIN_CANCELLED", pathname: "/", search: "" },
        history: { replaceState: (...args) => rewrites.push(args) },
        Event: class { constructor(type) { this.type = type; } },
        addEventListener() {},
        fetch: async path => { requests.push(path); return { ok: true, json: async () => ({ connected: false }) }; },
    };
    mount(root);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements.get("pageMenu").value, "settings");
    assert.equal(rewrites[0][2], "/");
    assert.deepEqual(requests, ["/auth/status"]);
    assert.match(elements.get("fmrConnectionNotice").textContent, /Sign-in cancelled/);
    assert.equal(elements.get("fmrConnectionConnect").hidden, false);
    assert.equal(elements.get("fmrConnectionDisconnect").hidden, true);
});


test("rolling backup adapter shares the session, verifies exact digest and revision, never silently retries", async () => {
    const { createRollingBackupConnection } = require("../fmr-connection-ui.js");
    const { webcrypto, createHash } = require("node:crypto");
    const hash = value => createHash("sha256").update(value).digest("hex");
    const backup = { app: "free-map-router", backupVersion: 5, stops: [], routeIds: [] };
    const contents = JSON.stringify(backup, null, 2);
    const digest = hash(contents), updatedAt = "2026-11-29T12:00:00.000Z";
    const operationId = "00000000-0000-4000-8000-000000000001";
    const input = { expectedRevision: 3, operationId, deviceLabel: "Phone", backup };
    const clear = { expectedRevision: 4, operationId: "00000000-0000-4000-8000-000000000002",
        deviceLabel: "Phone", target: { planId: "p", planRevision: 1, dayId: "d", dayRevision: 1, slot: "google" } };
    let online = true, fail = "", revision = 3;
    const calls = [];
    const controller = createConnection({ online: () => online, render() {}, navigate() { assert.fail("unexpected sign-in"); },
        request: async (url, options) => {
            calls.push({ url, options });
            if (url === "/auth/status") return Response.json({ connected: true, email, csrfToken });
            assert.equal(options.credentials, "same-origin");
            assert.equal(options.headers.authorization, undefined);
            if (options.method === "GET") return Response.json({ revision, digest: fail === "digest" ? "f".repeat(64) : digest,
                deviceLabel: "Laptop", updatedAt, contents });
            assert.equal(options.headers["x-fmr-csrf"], csrfToken);
            const payload = JSON.parse(options.body);
            if (fail === "stale") return Response.json({ code: "BACKUP_STALE" }, { status: 409 });
            if (fail === "receipt") return Response.json({ revision: 99, digest, deviceLabel: "Phone", updatedAt, operationId });
            revision++;
            return Response.json({ revision, digest, deviceLabel: payload.deviceLabel, updatedAt, operationId: payload.operationId });
        },
    });
    const api = createRollingBackupConnection({ request: controller.permanentRequest, crypto: webcrypto });
    assert.equal((await api.read()).revision, 3);
    assert.equal((await api.save(input)).revision, 4);
    assert.equal((await api.clear(clear)).revision, 5);
    assert.deepEqual(calls.map(x => x.url), ["/auth/status", "/api/drive/backup", "/api/drive/backup", "/api/drive/backup/clear"]);
    assert.deepEqual(JSON.parse(calls[2].options.body), input);
    assert.deepEqual(JSON.parse(calls[3].options.body), clear);
    fail = "stale";
    const count = calls.length;
    await assert.rejects(api.save(input), { code: "BACKUP_STALE" });
    assert.equal(calls.length, count + 1);
    assert.equal(controller.isConnected(), true);
    fail = "digest";
    await assert.rejects(api.read(), { code: "BACKUP_UNCONFIRMED" });
    fail = "receipt";
    await assert.rejects(api.save(input), { code: "BACKUP_UNCONFIRMED" });
    online = false;
    const last = calls.length;
    await assert.rejects(api.clear(clear), /Offline/);
    assert.equal(calls.length, last);
    assert.equal(input.expectedRevision, 3);
    assert.equal(clear.expectedRevision, 4);
});

test("known authentication failures remain distinct and never display provider details", async () => {
    const f = fixture();
    for (const [code, pattern] of [
        ["CLIENT_SECRET_UNAVAILABLE", /could not read/],
        ["OAUTH_CLIENT_REJECTED", /Google rejected/],
        ["CREDENTIAL_UNAVAILABLE", /stored Google connection/],
        ["IDENTITY_NOT_VERIFIED", /identity could not be verified/],
        ["GOOGLE_POLICY_BLOCKED", /policy blocked sign-in/],
        ["GOOGLE_RETRY_LATER", /temporarily declined/],
        ["GOOGLE_UNAVAILABLE", /did not complete/],
        ["GOOGLE_RESPONSE_INVALID", /unexpected authorization response/],
    ]) {
        f.respond({ code, message: "private provider detail" });
        await f.c.refresh();
        assert.match(f.view().message, pattern);
        assert.match(f.view().message, new RegExp(code));
        assert.doesNotMatch(f.view().message, /private provider detail/);
        assert.equal(f.view().state, "unknown");
    }
    f.respond({ connected: false });
    await f.c.refresh("Sign-in completed.");
    assert.match(f.view().message, /SESSION_NOT_VERIFIED/);
    assert.equal(f.view().state, "disconnected");
});
