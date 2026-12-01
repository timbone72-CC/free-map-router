"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountWorkspaceAdmin } = require("../fmr-workspace-admin.js");
class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.textContent = ""; this.handlers = {}; this.value = ""; }
    setAttribute() {}
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
    replaceChildren() { this.children = []; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    querySelectorAll(tag) { return this.children.flatMap(c => [...(c.tag === tag ? [c] : []), ...c.querySelectorAll(tag)]); }
    remove() { this.parent.children = this.parent.children.filter(c => c !== this); }
}
const version = "2026-11-30T12:00:00Z";
function fixture({ confirmed = true, role = "owner", fail = false } = {}) {
    const container = new Node("main"), calls = [], confirms = [];
    const overview = { version, self: { subject: "self", role }, members: [
        { subject: "self", role, status: "active" }, { subject: "user", role: "user", status: "active" }],
        devices: [{ deviceId: "current", label: "Laptop", subject: "self", current: true, status: "approved" },
            { deviceId: "pending", label: "Phone", subject: "user", current: false, status: "pending" }],
        membershipChangesAvailable: true, deviceChangesAvailable: true, enrollmentAvailable: false };
    const mount = mountWorkspaceAdmin({ document: { createElement: tag => new Node(tag) }, container,
        window: { confirm: message => { confirms.push(message); return confirmed; } },
        controller: { async managementOverview() { return overview; }, async changeManagement(intent, version) {
            calls.push({ intent, version }); if (fail) throw Error("uncertain"); return { changed: true, version };
        } } });
    const buttons = title => container.querySelectorAll("button").filter(b => b.textContent === title);
    return { mount, calls, confirms, buttons, click: title => buttons(title)[0].handlers.click() };
}
test("management controls show pending approval, exclude current device and require explicit confirmation", async () => {
    const f = fixture();
    await f.click("Refresh workspace");
    assert.equal(f.buttons("Approve device").length, 1);
    assert.equal(f.buttons("Revoke device").length, 1);
    await f.click("Approve device");
    assert.deepEqual(f.calls, [{ intent: { action: "device.approve", deviceId: "pending", reason: "new" }, version }]);
    assert.match(f.confirms[0], /Phone/);
    const g = fixture({ confirmed: false });
    await g.click("Refresh workspace"); await g.click("Approve device");
    assert.equal(g.calls.length, 0);
});
test("administrator role cannot assign roles; uncertain change invalidates old controls", async () => {
    const f = fixture({ role: "admin", fail: true });
    await f.click("Refresh workspace");
    assert.equal(f.buttons("Make administrator").length, 0);
    await f.click("Approve device");
    assert.equal(f.calls.length, 1);
    assert.equal(f.buttons("Approve device").length, 0);
    assert.equal(f.buttons("Refresh workspace").length, 1);
    f.mount.dispose();
    assert.equal(f.buttons("Refresh workspace").length, 0);
});
