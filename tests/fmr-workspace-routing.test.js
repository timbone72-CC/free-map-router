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
