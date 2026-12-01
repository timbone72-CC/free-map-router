"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createBridge } = require("../fmr-workspace-routing.js");
function fixture({ authorized = true, connected = true } = {}) {
    let online = true, time = 1000, unavailable = 0, disposed = false;
    const calls = [];
    const bridge = createBridge({ online: () => online, clock: () => time, onUnavailable: () => unavailable++,
        controller: { async status() { calls.push("status"); return { connected, expiresAt: 10000 }; },
            async businessOperation(name, payload) { calls.push([name, payload]); return name === "appEntry" ? { authorized } : { ok: true }; },
            dispose() { disposed = true; } } });
    return { bridge, calls, offline: () => { online = false; }, expire: () => { time = 10000; },
        unavailable: () => unavailable, disposed: () => disposed };
}
test("routing bridge requires owner app-entry and does not dispatch unverified operations", async () => {
    const f = fixture({ authorized: false });
    assert.equal(await f.bridge.verify(), false);
    assert.equal(f.bridge.isConnected(), false);
    await assert.rejects(f.bridge.request("workbookInbox"), { code: "SESSION_REQUIRED" });
    assert.deepEqual(f.calls, ["status", ["appEntry", undefined]]);
    const g = fixture({ connected: false });
    assert.equal(await g.bridge.verify(), false);
    assert.deepEqual(g.calls, ["status"]);
});
test("existing routing and record adapters reuse one session, preserve exact payload and queue operations", async () => {
    const f = fixture(); assert.equal(await f.bridge.verify(), true);
    const payload = { expectedDigest: "digest", record: { value: "before" } };
    const save = f.bridge.request("corrections", payload); payload.record.value = "after";
    const read = f.bridge.request("manualWork");
    const inbox = f.bridge.request("workbookInbox");
    const handoff = f.bridge.request("routeOrder", { routeOrder: { updatedAt: "today" }, gigHandoff: null });
    await Promise.all([save, read, inbox, handoff]);
    assert.deepEqual(f.calls, ["status", ["appEntry", undefined],
        ["saveCorrections", { expectedDigest: "digest", record: { value: "before" } }],
        ["readManualWork", undefined], ["inbox", undefined],
        ["routeOrder", { routeOrder: { updatedAt: "today" }, gigHandoff: null }]]);
    assert.throws(() => f.bridge.request("foreign"));
    f.bridge.dispose(); assert.equal(f.disposed(), true);
});
test("offline or expired routing connection keeps saved work and stops later dispatch", async () => {
    for (const transition of ["offline","expire"]) {
        const f = fixture(); await f.bridge.verify(); f[transition]();
        assert.equal(f.bridge.isConnected(), false);
        await assert.rejects(f.bridge.request("backupClear", { target: "fixture" }), { code: "SESSION_REQUIRED" });
        assert.equal(f.calls.length, 2); assert.equal(f.unavailable(), 1);
    }
});

test("valid offline lease allows local work, never dispatches cloud write, expires without clearing saved work", async () => {
    let time = 1000, online = true, calls = [], invalidated = 0;
    const bridge = createBridge({ online: () => online, clock: () => time,
        leaseStore: { async save() { return 3000; }, async read() { return time < 3000 ? 3000 : null; }, clear() { invalidated++; } },
        controller: { async status() { return { connected: true, expiresAt: 5000 }; }, async businessOperation(name) {
            calls.push(name); return { authorized: true, offlineLease: {} }; }, dispose() {} } });
    assert.equal(await bridge.verify(), true);
    online = false; assert.equal(await bridge.offline(), true);
    assert.equal(bridge.canUseLocal(), true); assert.equal(bridge.isConnected(), false);
    await assert.rejects(bridge.request("routeOrder", {}), { code: "OFFLINE" });
    assert.deepEqual(calls, ["appEntry"]);
    time = 3000; assert.equal(await bridge.offline(), false); assert.equal(bridge.canUseLocal(), false);
    assert.ok(invalidated);
});
