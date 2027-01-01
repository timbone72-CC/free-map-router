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
        const expected = ["status", ["appEntry", undefined]];
        if (transition === "expire") expected.push("status");
        assert.deepEqual(f.calls, expected); assert.equal(f.unavailable(), 1);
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

test("continuous online work renews short offline lease before expiry, coalesces maintenance, never prompts sign-in", async () => {
    let time = 1000, online = true, calls = [], leaseExpiry = 0;
    const bridge = createBridge({ online: () => online, clock: () => time,
        leaseStore: { async save(lease) { leaseExpiry = lease.expiresAt; return leaseExpiry; },
            async read() { return time < leaseExpiry ? leaseExpiry : null; }, clear() { leaseExpiry = 0; } },
        controller: { async status() { calls.push("status"); return { connected: true, expiresAt: time + 1000000 }; },
            async businessOperation(name) { calls.push(name); return { authorized: true, offlineLease: { expiresAt: time + 60000 } }; }, dispose() {} } });
    assert.equal(await bridge.verify(), true);
    time = 20000; await bridge.maintain();
    assert.deepEqual(calls, ["status", "appEntry"]);
    time = 31000; await Promise.all([bridge.maintain(), bridge.maintain(), bridge.verify()]);
    assert.deepEqual(calls, ["status", "appEntry", "status", "appEntry"]);
    assert.equal(leaseExpiry, 91000);
    time = 62000; online = false;
    assert.equal(await bridge.offline(), true);
    assert.equal(bridge.canUseLocal(), true);
});
test("queued offline notification after connection returns rechecks without invalidating saved lease", async () => {
    let time = 1000, online = true, invalidated = 0;
    const calls = [];
    const bridge = createBridge({ online: () => online, clock: () => time,
        leaseStore: { async save() { return time + 60000; }, async read() { return time + 60000; }, clear() { invalidated++; } },
        controller: { async status() { calls.push("status"); return { connected: true, expiresAt: time + 120000 }; },
            async businessOperation(name) { calls.push(name); return { authorized: true, offlineLease: {} }; }, dispose() {} } });
    await bridge.verify();
    online = false; const pending = bridge.offline(); online = true;
    assert.equal(await pending, true); assert.equal(bridge.isConnected(), true);
    assert.equal(invalidated, 0); assert.deepEqual(calls, ["status","appEntry","status","appEntry"]);
});

test("connection loss during due lease renewal cannot authorize a queued cloud write", async () => {
    let time = 1000, online = true, calls = [], leaseExpiry = 0;
    const bridge = createBridge({ online: () => online, clock: () => time,
        leaseStore: { async save(lease) { leaseExpiry = lease.expiresAt; return leaseExpiry; },
            async read() { return time < leaseExpiry ? leaseExpiry : null; }, clear() { leaseExpiry = 0; } },
        controller: { async status() {
            calls.push("status");
            if (time === 31000) { online = false; throw Error("network lost"); }
            return { connected: true, expiresAt: time + 1000000 };
        }, async businessOperation(name) {
            calls.push(name); return { authorized: true, offlineLease: { expiresAt: time + 60000 } };
        }, dispose() {} } });
    assert.equal(await bridge.verify(), true);
    time = 31000;
    await assert.rejects(bridge.request("backupClear", { target: "fixture" }), { code: "OFFLINE" });
    assert.deepEqual(calls, ["status", "appEntry", "status"]);
    assert.equal(bridge.canUseLocal(), true);
    assert.equal(bridge.isConnected(), false);
});

test("verified owner can work online when the offline lease fails validation", async () => {
    let online = true, clears = 0, reads = 0, unavailable = 0;
    const calls = [];
    const bridge = createBridge({ online: () => online, clock: () => 1000, onUnavailable: () => unavailable++,
        leaseStore: { async save() { throw Error("Offline lease invalid"); },
            async read() { reads++; return 9000; }, clear() { clears++; } },
        controller: { async status() { return { connected: true, expiresAt: 10000 }; },
            async businessOperation(name) { calls.push(name); return name === "appEntry" ?
                { authorized: true, offlineLease: {} } : { ok: true }; }, dispose() {} } });
    assert.equal(await bridge.verify(), true);
    assert.equal(bridge.isConnected(), true);
    assert.equal(bridge.canUseLocal(), true);
    assert.equal(bridge.offlineLeaseUnavailable(), true);
    assert.equal(clears, 1);
    assert.equal(unavailable, 0);
    assert.deepEqual(await bridge.request("workbookInbox"), { ok: true });
    online = false;
    assert.equal(await bridge.offline(), false);
    assert.equal(bridge.canUseLocal(), false);
    assert.equal(reads, 0);
    await assert.rejects(bridge.request("backupClear", {}), { code: "SESSION_REQUIRED" });
    assert.deepEqual(calls, ["appEntry", "inbox"]);
});

test("offline lease failure never overrides server denial or failed lease removal", async () => {
    for (const authorized of [false, true]) {
        let saves = 0, clears = 0;
        const bridge = createBridge({ online: () => true, clock: () => 1000,
            leaseStore: { async save() { saves++; throw Error("Invalid lease"); },
                async read() { return 9000; }, clear() { clears++; throw Error("Storage unavailable"); } },
            controller: { async status() { return { connected: true, expiresAt: 10000 }; },
                async businessOperation() { return { authorized }; }, dispose() {} } });
        assert.equal(await bridge.verify(), false);
        assert.equal(bridge.canUseLocal(), false);
        assert.equal(saves, authorized ? 1 : 0);
        assert.ok(clears);
    }
});

test("fresh valid lease restores offline capability after an online-only entry", async () => {
    let online = true, valid = false;
    const bridge = createBridge({ online: () => online, clock: () => 1000,
        leaseStore: { async save() { if (!valid) throw Error("Invalid lease"); return 9000; },
            async read() { return 9000; }, clear() {} },
        controller: { async status() { return { connected: true, expiresAt: 10000 }; },
            async businessOperation() { return { authorized: true, offlineLease: {} }; }, dispose() {} } });
    assert.equal(await bridge.verify(), true);
    assert.equal(bridge.offlineLeaseUnavailable(), true);
    valid = true;
    assert.equal(await bridge.verify(), true);
    assert.equal(bridge.offlineLeaseUnavailable(), false);
    online = false;
    assert.equal(await bridge.offline(), true);
    assert.equal(bridge.canUseLocal(), true);
});
test("shared scope is verified online or from signed offline scope; a changed enablement suspends the loaded app",async()=>{
    const scope={environment:"candidate",workspaceId:"w",subject:"owner",deviceId:"device-a"};
    let enabled=true,online=false,blocked=0;
    const bridge=createBridge({managed:true,online:()=>online,clock:()=>1000,onUnavailable:()=>blocked++,
        leaseStore:{read:async()=>10000,save:async()=>10000,scope:()=>scope,clear(){}},
        controller:{status:async()=>({connected:true,expiresAt:10000}),businessOperation:async()=>({
            authorized:true,...(enabled?{sharedSyncScope:scope}:{}),offlineLease:{}}),dispose(){}}});
    assert.equal(await bridge.verify(),true);
    assert.deepEqual(bridge.sharedScope(),scope);
    online=true;assert.equal(await bridge.verify(),true);
    enabled=false;assert.equal(await bridge.verify(),false);
    assert.equal(blocked,1);assert.equal(bridge.sharedScope(),null);
});
test("new shared mode on an already-open legacy page requires reload instead of unqueued local writes",async()=>{
    let enabled=false,blocked=0;
    const bridge=createBridge({online:()=>true,clock:()=>1000,onUnavailable:()=>blocked++,
        controller:{status:async()=>({connected:true,expiresAt:10000}),businessOperation:async()=>({
            authorized:true,...(enabled?{sharedSyncScope:{environment:"candidate",workspaceId:"w",subject:"owner",deviceId:"d"}}:{})}),dispose(){}}});
    assert.equal(await bridge.verify(),true);
    enabled=true;assert.equal(await bridge.verify(),false);assert.equal(blocked,1);
});

test("entry diagnostics distinguish unregistered, pending, approved and revoked devices without dispatching business calls", async () => {
    for (const [registered, stage, expected] of [
        [false, null, "DEVICE_UNREGISTERED"], [true, "pending", "DEVICE_PENDING"],
        [true, "approved", "DEVICE_APPROVED"], [true, "revoked", "DEVICE_REVOKED"],
        [true, "expired", "DEVICE_EXPIRED"], [true, "codes", "DEVICE_SETUP_REQUIRED"],
        [true, null, "REGISTERED_SIGN_IN_REQUIRED"]
    ]) {
        const reports = [], calls = [];
        const bridge = createBridge({ online: () => true, clock: () => 1000, onUnavailable: code => reports.push(code),
            controller: { async status() { return { connected: false, installationRegistered: registered }; },
                async inspectInstallation() { calls.push("inspect"); if (!stage) throw Object.assign(Error("private detail"), {code:"IDENTITY_REQUIRED"}); return {stage}; },
                async businessOperation() { calls.push("business"); }, dispose() {} } });
        assert.equal(await bridge.verify(), false);
        assert.equal(bridge.canUseLocal(), false);
        assert.deepEqual(reports, registered ? ["SESSION_REQUIRED", expected] : [expected]);
        assert.deepEqual(calls, registered ? ["inspect"] : []);
    }
});
test("entry diagnostics distinguish server denial and offline verification without leaking arbitrary error text", async () => {
    for (const [online, code, expected] of [[true,"BUSINESS_DENIED","BUSINESS_DENIED"],
        [true,"private-token","AUTH_UNAVAILABLE"], [false,null,"OFFLINE_VERIFICATION_REQUIRED"]]) {
        const reports = [];
        const bridge = createBridge({ online: () => online, clock: () => 1000, onUnavailable: code => reports.push(code),
            controller: { async status() { return {connected:true,expiresAt:10000}; },
                async businessOperation() { throw Object.assign(Error("private"),{code}); }, dispose() {} } });
        assert.equal(await bridge.verify(), false);
        assert.deepEqual(reports,[expected]);
        assert.equal(bridge.canUseLocal(),false);
    }
});

test("session denial immediately conceals and removes authority before delayed device diagnostics", async () => {
    let connected = true, online = true, cleared = 0, finishInspection, inspectionStarted;
    const enteredInspection = new Promise(resolve => { inspectionStarted = resolve; });
    const reports = [], published = [], operations = [];
    const scope = {environment:"candidate",workspaceId:"w",subject:"owner",deviceId:"d"};
    const bridge = createBridge({ online: () => online, clock: () => 1000,
        onUnavailable: code => reports.push(code),
        leaseStore: { async save() { return 9000; }, async read() { return 9000; },
            scope: () => scope, clear() { cleared++; } },
        controller: { async status() { return {connected,installationRegistered:true,expiresAt:10000}; },
            async inspectInstallation() {
                return new Promise(resolve => { finishInspection = resolve; inspectionStarted(); });
            },
            async businessOperation(name) { operations.push(name); return {authorized:true,offlineLease:{},sharedSyncScope:scope}; },
            dispose() {} } });
    bridge.subscribe(value => published.push(value));
    assert.equal(await bridge.verify(),true);
    assert.equal(bridge.canUseLocal(),true);
    assert.deepEqual(bridge.sharedScope(),scope);
    connected = false;
    const verification = bridge.verify();
    await enteredInspection;
    // Inspection is still pending. No old authority or lease may survive.
    assert.equal(bridge.isConnected(),false);
    assert.equal(bridge.canUseLocal(),false);
    assert.equal(bridge.sharedScope(),null);
    assert.equal(cleared,1);
    assert.deepEqual(reports,["SESSION_REQUIRED"]);
    assert.equal(published.at(-1),false);
    online = false;
    assert.equal(await bridge.offline(),false);
    assert.equal(bridge.canUseLocal(),false);
    online = true;
    assert.equal(await bridge.verify(),false);
    const queued = bridge.request("workbookInbox");
    const rejected = assert.rejects(queued,{code:"SESSION_REQUIRED"});
    finishInspection({stage:"revoked"});
    assert.equal(await verification,false);
    await rejected;
    assert.deepEqual(reports,["SESSION_REQUIRED","DEVICE_REVOKED"]);
    assert.deepEqual(operations,["appEntry"]);
    assert.equal(bridge.canUseLocal(),false);
    assert.equal(cleared,1);
});

test("late diagnostic after disposal cannot display or restore authority", async () => {
    let finishInspection, inspectionStarted;
    const enteredInspection = new Promise(resolve => { inspectionStarted = resolve; });
    const reports = [];
    const bridge = createBridge({online:()=>true,clock:()=>1000,onUnavailable:code=>reports.push(code),
        controller:{async status(){return {connected:false,installationRegistered:true};},
            async inspectInstallation(){return new Promise(resolve=>{finishInspection=resolve;inspectionStarted();});},
            async businessOperation(){assert.fail("Unexpected authorization");},dispose(){}}});
    const verification=bridge.verify();
    await enteredInspection;
    bridge.dispose();
    finishInspection({stage:"approved"});
    assert.equal(await verification,false);
    assert.deepEqual(reports,["SESSION_REQUIRED"]);
    assert.equal(bridge.canUseLocal(),false);
});
test("online-only bridge preserves safe offline failure code and clears it after valid authorization",async()=>{
    let valid=false,online=true;
    const bridge=createBridge({online:()=>online,clock:()=>1000,
        leaseStore:{async save(){if(!valid)throw Object.assign(Error("private"),{code:"OFFLINE_CLOCK_BEHIND"});return 9000;},async read(){return 9000;},clear(){}},
        controller:{async status(){return {connected:true,expiresAt:10000};},
            async businessOperation(){return {authorized:true,offlineLease:{}};},dispose(){}}});
    assert.equal(await bridge.verify(),true);
    assert.equal(bridge.offlineLeaseDiagnostic(),"OFFLINE_CLOCK_BEHIND");
    assert.equal(bridge.canUseLocal(),true);
    valid=true;
    assert.equal(await bridge.verify(),true);
    assert.equal(bridge.offlineLeaseDiagnostic(),null);
    online=false;
    assert.equal(await bridge.offline(),true);
});
test("shared server recovery is reported as recovery rather than an unknown operation",async()=>{
    const bridge=createBridge({online:()=>true,clock:()=>1000,
        controller:{async status(){return {connected:true,expiresAt:10000};},async businessOperation(name){
            if(name==="appEntry")return {authorized:true};
            throw Object.assign(Error("private"),{code:"SHARED_RECOVERY_REQUIRED",statusCode:503});
        },dispose(){}}});
    assert.equal(await bridge.verify(),true);
    await assert.rejects(bridge.request("sharedSync"),{code:"SHARED_RECOVERY_REQUIRED",message:"A previous shared-data save needs server verification. Keep local work; do not clear it."});
    assert.equal(bridge.isConnected(),true);
});

test("backup external change reports the real error without invalidating the registered device", async () => {
    const bridge = createBridge({online:()=>true,clock:()=>1000,
        controller:{async status(){return {connected:true,expiresAt:10000};},
            async businessOperation(name){if(name==="appEntry")return {authorized:true};
                throw Object.assign(Error("conflict"),{code:"BACKUP_EXTERNAL_CHANGE",statusCode:409});},
            dispose(){}}});
    assert.equal(await bridge.verify(),true);
    await assert.rejects(bridge.request("backupRead"),{code:"BACKUP_EXTERNAL_CHANGE",statusCode:409,
        message:"The shared backup contents or verified version changed. Keep local work and contact the administrator."});
    assert.equal(bridge.isConnected(),true);
});

test("active route operation names use the existing serialized bridge and preserve exact input",async()=>{
    const f=fixture();await f.bridge.verify();
    const body={operation:{id:"fixture"},proof:{token:"observed"}};
    const save=f.bridge.request("activeRouteSave",body);body.operation.id="changed";
    await Promise.all([save,f.bridge.request("activeRouteRead"),f.bridge.request("activeRouteCombinedRead"),f.bridge.request("activeRouteIntent",{operation:{id:"intent"},base:{}}),
        f.bridge.request("activeRouteRetire",{})]);
    assert.deepEqual(f.calls.slice(2),[["saveActiveRoute",{operation:{id:"fixture"},proof:{token:"observed"}}],
        ["readActiveRoute",undefined],["readActiveRouteCombined",undefined],["prepareActiveRoute",{operation:{id:"intent"},base:{}}],["retireActiveRoute",{}]]);
    assert.throws(()=>f.bridge.request("activeRouteRead",{}));
    assert.throws(()=>f.bridge.request("activeRouteCombinedRead",{}));
    assert.throws(()=>f.bridge.request("activeRouteSave"));
    f.offline();await assert.rejects(f.bridge.request("activeRouteRetire",{}),{code:"SESSION_REQUIRED"});
});

test("sync cooldown honors server delay, suppresses queued reads and writes, and never retries a write implicitly",async()=>{
    let now=1000,limited=true;
    const calls=[];
    const bridge=createBridge({online:()=>true,clock:()=>now,controller:{
        status:async()=>({connected:true,expiresAt:now+1000000}),
        businessOperation:async(name,body)=>{
            calls.push([name,body]);
            if(name==="appEntry")return {authorized:true};
            if(name==="readSharedSync"&&limited){limited=false;throw Object.assign(Error("limited"),
                {code:"AUTH_RATE_LIMITED",statusCode:429,retryAfterSeconds:37});}
            return {ok:true};
        },dispose(){}}});
    await bridge.verify();
    const payload={operation:{id:"exact"},proof:{base:"verified"}};
    await assert.rejects(bridge.request("sharedSync"),{code:"AUTH_RATE_LIMITED",retryAfterSeconds:37});
    await assert.rejects(bridge.request("activeRouteRead"),{code:"AUTH_RATE_LIMITED"});
    await assert.rejects(bridge.request("activeRouteSave",payload),{code:"AUTH_RATE_LIMITED"});
    assert.equal(bridge.syncRetryDelay(),37000);
    assert.equal(bridge.isConnected(),true);
    await bridge.request("optimize",{fixture:true});
    now+=36999;
    await assert.rejects(bridge.request("manualWork"),{code:"AUTH_RATE_LIMITED",retryAfterSeconds:1});
    assert.deepEqual(calls.map(x=>x[0]),["appEntry","readSharedSync","optimize"]);
    now+=1;
    assert.equal(bridge.syncRetryDelay(),0);
    await bridge.request("activeRouteSave",payload);
    assert.deepEqual(calls.at(-1),["saveActiveRoute",payload]);
    assert.equal(calls.length,4);
});
