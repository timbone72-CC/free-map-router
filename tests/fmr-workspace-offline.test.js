"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, webcrypto } = require("node:crypto");
const { createOfflineLeaseSigner, MAX_MS } = require("../fmr-workspace-offline-signing.js");
const { createLeaseStore, KEY } = require("../fmr-workspace-offline.js");
const origin = "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1", privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" } });
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const start = 1800000000000;
function fixture() {
    let time = start, device = credential;
    const signer = createOfflineLeaseSigner({ privateKey, durationMs: MAX_MS, clock: () => time });
    const rows = new Map(), storage = { getItem: k => rows.get(k) ?? null, setItem: (k,v) => rows.set(k,v), removeItem: k => rows.delete(k) };
    const reopen = () => createLeaseStore({ storage, vault: { async read() { return device; } }, crypto: webcrypto, origin,
        publicKey: signer.publicKey, clock: () => time });
    const store = reopen();
    const issue = overrides => signer.issue({ actor, credential, decision: { ...actor, role: "owner", deviceId: credential.deviceId,
        entitlementExpiresAt: start + 120000 }, sessionExpiresAt: start + 180000, ...overrides });
    return { signer, store, reopen, issue, rows, time: t => { time = t; }, device: d => { device = d; } };
}
test("signed offline lease is capped by entitlement/session, valid on exact device only", async () => {
    const f = fixture(), lease = f.issue();
    assert.equal(await f.store.save(lease), start + 60000);
    assert.equal(await f.store.read(), start + 60000);
    f.device({ ...credential, secret: "b".repeat(43) });
    assert.equal(await f.store.read(), null); assert.equal(f.rows.has(KEY), false);
    f.device(credential); await f.store.save(lease);
    f.time(start + 60000); assert.equal(await f.store.read(), null);
});
test("offline signature tampering, time rollback and invalid duration fail closed", async () => {
    const f = fixture(), lease = f.issue();
    await assert.rejects(f.store.save({ ...lease, payload: lease.payload + "A" }));
    await f.store.save(lease); f.time(start + 1000); await f.store.read();
    f.time(start); assert.equal(await f.store.read(), null);
    assert.throws(() => createOfflineLeaseSigner({ privateKey, durationMs: MAX_MS + 1 }));
    assert.throws(() => f.issue({ decision: { ...actor, role: "user", deviceId: credential.deviceId, entitlementExpiresAt: start + 120000 } }));
});
test("offline validation reports clock, signature, device and expiry without relaxing authorization", async () => {
    const f = fixture(), lease = f.issue();
    f.time(start - 60001);
    await assert.rejects(f.store.save(lease), { code:"OFFLINE_CLOCK_BEHIND" });
    assert.equal(f.rows.has(KEY),false);
    f.time(start);
    await assert.rejects(f.store.save({...lease,signature:"bad"}), {code:"OFFLINE_SIGNATURE_INVALID"});
    f.device({...credential,secret:"b".repeat(43)});
    await assert.rejects(f.store.save(lease), {code:"OFFLINE_DEVICE_MISMATCH"});
    f.device(credential);
    f.time(start+120000);
    await assert.rejects(f.store.save(lease), {code:"OFFLINE_LEASE_EXPIRED"});
    assert.equal(f.rows.has(KEY),false);
});
test("bounded clock lag accepts one millisecond through sixty seconds and survives an offline reopen", async () => {
    for (const lag of [1, 1000, 59999, 60000]) {
        const f = fixture(), lease = f.issue();
        f.time(start - lag);
        assert.equal(await f.store.save(lease), start + 60000);
        assert.deepEqual(f.store.scope(), { environment:"candidate", workspaceId:"first", subject:"owner", deviceId:credential.deviceId });
        const reopened = f.reopen();
        assert.equal(await reopened.read(), start + 60000);
        f.time(start + 59999);
        assert.equal(await reopened.read(), start + 60000);
        f.time(start + 60000);
        assert.equal(await reopened.read(), null);
        assert.equal(f.rows.has(KEY), false);
    }
});
test("maximum accepted clock lag never increases the signed 24 hour duration", async () => {
    const f = fixture(), lease = f.issue({
        decision: { ...actor, role:"owner", deviceId:credential.deviceId, entitlementExpiresAt:start+MAX_MS },
        sessionExpiresAt:start+MAX_MS
    });
    const acceptedAt = start - 60000;
    f.time(acceptedAt);
    assert.equal(await f.store.save(lease), acceptedAt + MAX_MS);
    f.time(acceptedAt + MAX_MS - 1);
    assert.equal(await f.reopen().read(), acceptedAt + MAX_MS);
    f.time(acceptedAt + MAX_MS);
    assert.equal(await f.reopen().read(), null);
});
test("clock rollback even within the permitted lag still invalidates an existing lease", async () => {
    const f = fixture(), lease = f.issue();
    f.time(start - 30000);
    await f.store.save(lease);
    f.time(start - 29999);
    assert.equal(await f.reopen().read(), start + 60000);
    f.time(start - 30000);
    assert.equal(await f.reopen().read(), null);
    assert.equal(f.rows.has(KEY), false);
});
test("short remaining entitlement cannot be extended by the skew allowance", async () => {
    const f = fixture(), lease = f.issue({
        decision: { ...actor, role:"owner", deviceId:credential.deviceId, entitlementExpiresAt:start+10000 }
    });
    await assert.rejects(f.store.save(lease), { code:"OFFLINE_LEASE_EXPIRED" });
    assert.equal(f.rows.has(KEY), false);
    f.time(start-60000);
    assert.equal(await f.store.save(lease), start-50000);
    f.time(start-50000);
    assert.equal(await f.reopen().read(), null);
});
test("actual signed lease with a slow clock authorizes offline bridge reopen without dispatching cloud work", async () => {
    const { createBridge } = require("../fmr-workspace-routing.js");
    const f = fixture(), lease = f.issue();
    let time = start - 2500, online = true, calls = 0;
    f.time(time);
    const controller = {
        async status() { calls++; return { connected:true,expiresAt:start+180000 }; },
        async businessOperation(name) { calls++; assert.equal(name,"appEntry"); return { authorized:true,offlineLease:lease,sharedSyncScope:{environment:"candidate",workspaceId:"first",subject:"owner",deviceId:credential.deviceId} }; },
        dispose() {}
    };
    const options = { controller,online:()=>online,clock:()=>time,managed:true };
    const first = createBridge({...options,leaseStore:f.store});
    assert.equal(await first.verify(),true);
    assert.equal(first.offlineLeaseUnavailable(),false);
    first.dispose();
    online=false;
    const reopened=createBridge({...options,leaseStore:f.reopen()});
    assert.equal(await reopened.verify(),true);
    assert.equal(reopened.canUseLocal(),true);
    assert.equal(reopened.isConnected(),false);
    await assert.rejects(reopened.request("sharedSync",{}),{code:"OFFLINE"});
    assert.equal(calls,2);
    time=start+60000; f.time(time);
    assert.equal(await reopened.offline(),false);
    assert.equal(reopened.canUseLocal(),false);
});

test("canonical lease works for the existing owner but cannot reopen on candidate origin", async () => {
    const canonical = "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app";
    const signer = createOfflineLeaseSigner({ privateKey, hostEnvironment: "production", durationMs: MAX_MS, clock: () => start });
    const lease = signer.issue({ actor, credential, decision: { ...actor, role: "owner", deviceId: credential.deviceId,
        entitlementExpiresAt: start + 120000 }, sessionExpiresAt: start + 180000, activeRouteEnabled: true });
    const rows = new Map(), storage = { getItem: k => rows.get(k) ?? null, setItem: (k,v) => rows.set(k,v), removeItem: k => rows.delete(k) };
    const store = createLeaseStore({ storage, vault: { async read() { return credential; } }, crypto: webcrypto,
        origin: canonical, publicKey: signer.publicKey, clock: () => start });
    await store.save(lease);
    assert.equal(store.activeRouteEnabled(), true);
    assert.equal(store.scope().environment, "candidate");
    await assert.rejects(fixture().store.save(lease));
});
