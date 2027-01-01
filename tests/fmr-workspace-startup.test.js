"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mount } = require("../fmr-workspace-startup.js");
const origin = "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app";
function fixture({ worker = null, hash = "#workspace-identity=VERIFIED", approved = true } = {}) {
    const nodes = Object.fromEntries(["workspaceStartupStatus", "workspaceConnection", "workspaceManagement"].map(id => [id,
        { textContent: "", replaceChildren() {} }]));
    const calls = [], events = {};
    const controller = { async managementOverview() { calls.push("overview"); if (!approved) throw Error("denied"); return {}; },
        dispose() { calls.push("controller-dispose"); } };
    const root = { document: { getElementById: id => nodes[id] }, location: { origin, hostname: new URL(origin).hostname,
        hash, pathname: "/", search: "", reload() { calls.push("reload"); } }, navigator: { serviceWorker: { controller: worker } },
        history: { replaceState(...args) { calls.push(args[2]); } }, fetch() {}, addEventListener(name, fn) { events[name] = fn; },
        FMRWorkspaceBrowser: { createInstallationVault() {}, createNativePasskeys() {}, createWorkspaceBrowserAuth() { calls.push("create"); return controller; } },
        FMRWorkspaceControls: { mountWorkspaceControls(options) { calls.push(options.resumeVerifiedIdentity); root.options = options; return { dispose() { calls.push("panel-dispose"); } }; } },
        FMRWorkspaceAdmin: { mountWorkspaceAdmin() { calls.push("admin"); return { dispose() { calls.push("admin-dispose"); } }; } },
    };
    return { root, nodes, calls, events };
}
test("workspace startup clears only fixed callback marker and mounts management after server role check", async () => {
    const f = fixture(); mount(f.root);
    assert.deepEqual(f.calls, ["/", "create", true]);
    f.root.options.onConnected(); await Promise.resolve(); await Promise.resolve();
    assert.ok(f.calls.includes("admin"));
    f.root.options.onDisconnected(); assert.ok(f.calls.includes("admin-dispose"));
    f.events.pagehide(); assert.ok(f.calls.includes("controller-dispose"));
    f.events.pageshow({ persisted: true }); assert.ok(f.calls.includes("reload"));
});
test("old offline worker blocks new auth startup; ordinary users do not receive admin controls", async () => {
    const f = fixture({ worker: {} }); mount(f.root);
    assert.deepEqual(f.calls, []); assert.match(f.nodes.workspaceStartupStatus.textContent, /older offline/);
    const g = fixture({ approved: false, hash: "#untrusted" }); mount(g.root);
    assert.deepEqual(g.calls, ["create", false]); g.root.options.onConnected();
    await Promise.resolve(); await Promise.resolve(); assert.ok(!g.calls.includes("admin"));
});

test("uncontrolled hard-reload detects old root worker and retires only after explicit confirmation", async () => {
    const f = fixture({ hash: "#workspace-identity=VERIFIED" });
    const legacy = { scriptURL: origin + "/fmr-offline-worker.js" };
    let removed = 0, clicked, confirmed = false;
    f.root.navigator.serviceWorker.getRegistration = async url => {
        assert.equal(url, origin + "/");
        return { scope: origin + "/", active: legacy, unregister: async () => { removed++; return true; } };
    };
    f.root.document.createElement = () => ({ addEventListener: (name, fn) => { clicked = fn; } });
    f.nodes.workspaceConnection.append = () => {};
    f.root.confirm = () => confirmed;
    f.root.location.replace = url => f.calls.push(url);
    await mount(f.root);
    assert.equal(removed, 0); assert.deepEqual(f.calls, []);
    await clicked(); assert.equal(removed, 0);
    confirmed = true; await clicked();
    assert.equal(removed, 1); assert.deepEqual(f.calls, ["/?update=1#workspace-identity=VERIFIED"]);
});

test("account link is hidden until server routing access is verified and hides again on recheck", async () => {
    const f = fixture();
    f.nodes.workspaceOpenApp = {hidden:false};
    let allowed = false, calls = 0;
    const factory = f.root.FMRWorkspaceBrowser.createWorkspaceBrowserAuth;
    f.root.FMRWorkspaceBrowser.createWorkspaceBrowserAuth = () => {
        const controller = factory();
        controller.businessOperation = async name => { assert.equal(name,"appEntry"); calls++; return {authorized:allowed}; };
        return controller;
    };
    await mount(f.root);
    assert.equal(f.nodes.workspaceOpenApp.hidden,true);
    await f.root.options.onConnected();
    assert.equal(f.nodes.workspaceOpenApp.hidden,true);
    assert.match(f.nodes.workspaceStartupStatus.textContent,/APP_ENTRY_DENIED/);
    allowed=true;
    await f.root.options.onConnected();
    assert.equal(f.nodes.workspaceOpenApp.hidden,false);
    assert.match(f.nodes.workspaceStartupStatus.textContent,/routing access verified/);
    f.root.options.onChecking();
    assert.equal(f.nodes.workspaceOpenApp.hidden,true);
    assert.equal(calls,2);
});

test("canonical account startup uses the same existing connection controls", async () => {
    const f = fixture();
    f.root.location.origin = "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app";
    f.root.location.hostname = new URL(f.root.location.origin).hostname;
    await mount(f.root);
    assert.deepEqual(f.calls, ["/", "create", true]);
    const foreign = fixture();
    foreign.root.location.origin = "https://foreign.example";
    await mount(foreign.root);
    assert.deepEqual(foreign.calls, []);
});
