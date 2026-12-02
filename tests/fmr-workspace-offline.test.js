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
    const store = createLeaseStore({ storage, vault: { async read() { return device; } }, crypto: webcrypto, origin,
        publicKey: signer.publicKey, clock: () => time });
    const issue = overrides => signer.issue({ actor, credential, decision: { ...actor, role: "owner", deviceId: credential.deviceId,
        entitlementExpiresAt: start + 120000 }, sessionExpiresAt: start + 180000, ...overrides });
    return { signer, store, issue, rows, time: t => { time = t; }, device: d => { device = d; } };
}
test("signed offline lease is capped by entitlement/session, valid on exact device only", async () => {
    const f = fixture(), lease = f.issue();
    assert.equal(await f.store.save(lease), start + 120000);
    assert.equal(await f.store.read(), start + 120000);
    f.device({ ...credential, secret: "b".repeat(43) });
    assert.equal(await f.store.read(), null); assert.equal(f.rows.has(KEY), false);
    f.device(credential); await f.store.save(lease);
    f.time(start + 120000); assert.equal(await f.store.read(), null);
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
    f.time(start - 1);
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
