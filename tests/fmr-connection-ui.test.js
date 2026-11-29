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
