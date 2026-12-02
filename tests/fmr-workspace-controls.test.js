"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountWorkspaceControls } = require("../fmr-workspace-controls.js");
class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.textContent = ""; this.handlers = {}; this.value = ""; this.checked = false; }
    setAttribute() {}
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
    replaceChildren() { this.children = []; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    querySelectorAll(tag) { return this.children.flatMap(c => [...(c.tag === tag ? [c] : []), ...c.querySelectorAll(tag)]); }
    remove() { this.parent.children = this.parent.children.filter(c => c !== this); }
}
function fixture(controller) {
    const container = new Node("main"), handlers = {};
    const window = { addEventListener: (n, f) => { handlers[n] = f; }, removeEventListener: n => { delete handlers[n]; }, confirm: () => true };
    const mount = mountWorkspaceControls({ document: { createElement: t => new Node(t) }, container, controller, window });
    const button = text => container.querySelectorAll("button").find(b => b.textContent === text);
    return { container, handlers, mount, button, click: text => button(text).handlers.click() };
}
test("controls open connected without new sign-in prompt; explicit sign-out preserves existing controller", async () => {
    let signouts = 0;
    const f = fixture({ status: async () => ({ connected: true, installationRegistered: true }),
        signOut: async () => { signouts++; }, dispose() {} });
    await f.mount.ready;
    assert.equal(f.button("Sign in with Google"), undefined);
    await f.click("Sign out");
    assert.equal(signouts, 1);
    assert.ok(f.button("Sign in with Google"));
});
test("controls render owner recovery only from verified device stage, clear code DOM on pagehide", async () => {
    let disposed = false, got;
    const version = "2026-11-30T12:00:00Z";
    const f = fixture({ status: async () => ({ connected: false, installationRegistered: true }),
        inspectInstallation: async () => ({ stage: "recovery", version }),
        recoverOwner: async (...args) => { got = args; }, revealCodes: render => render(["private-code"]),
        dispose: () => { disposed = true; } });
    await f.mount.ready;
    assert.equal(f.button("Enroll owner device"), undefined);
    assert.equal(f.button("Recover owner access"), undefined);
    await f.click("Recover lost owner access");
    f.container.querySelectorAll("input")[0].value = "saved-code";
    await f.click("Recover owner access");
    assert.deepEqual(got, [version, "saved-code"]);
    assert.equal(f.container.querySelectorAll("li")[0].textContent, "private-code");
    f.handlers.pagehide();
    assert.equal(f.container.querySelectorAll("li").length, 0);
    assert.equal(disposed, true);
});

test("first-device recovery confirmation connects automatically and clears displayed codes", async () => {
    const calls = [];
    const f = fixture({ status: async () => ({ connected: false, installationRegistered: true }),
        inspectInstallation: async () => ({ stage: "codes", version: "2026-11-30T12:00:00Z" }),
        acknowledgeCodes: async (code, saved) => { calls.push(["ack", code, saved]); },
        connectSession: async () => { calls.push(["connect"]); return { connected: true }; }, dispose() {} });
    await f.mount.ready;
    const [saved, code] = f.container.querySelectorAll("input");
    saved.checked = true; code.value = "saved-code";
    await f.click("Confirm saved codes");
    assert.deepEqual(calls, [["ack", "saved-code", true], ["connect"]]);
    assert.ok(f.button("Sign out"));
    assert.equal(f.button("Confirm saved codes"), undefined);
});
test("confirmed codes are not requested again if session connection fails", async () => {
    const f = fixture({ status: async () => ({ connected: false, installationRegistered: true }),
        inspectInstallation: async () => ({ stage: "codes", version: "2026-11-30T12:00:00Z" }),
        acknowledgeCodes: async () => {}, connectSession: async () => { throw Object.assign(Error("expired"), {code:"IDENTITY_REQUIRED"}); }, dispose() {} });
    await f.mount.ready;
    const [saved, code] = f.container.querySelectorAll("input");
    saved.checked = true; code.value = "saved-code";
    await f.click("Confirm saved codes");
    assert.ok(f.button("Connect device"));
    assert.equal(f.button("Confirm saved codes"), undefined);
    assert.match(f.container.querySelectorAll("p")[0].textContent, /Recovery codes confirmed/);
});

test("account reports missing registration instead of a generic sign-in failure", async () => {
    const f = fixture({status:async()=>({connected:false,installationRegistered:false}),dispose(){}});
    await f.mount.ready;
    assert.match(f.container.querySelectorAll("p")[0].textContent,/no device registration/);
    assert.ok(f.button("Register device"));
    assert.equal(f.button("Connect device"),undefined);
});
