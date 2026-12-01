"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const name = ROOT + "/fmr_workspaces/candidate-first";
const identity = subject => ({ environment: "candidate", workspaceId: "first", subject });
const start = Date.parse("2026-11-30T12:00:00.000Z");
const actor = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const old = { deviceId: "00000000-0000-4000-8000-000000000002", secret: "b".repeat(43) };
const admin = { deviceId: "00000000-0000-4000-8000-000000000003", secret: "c".repeat(43) };
const digest = secret => createHash("sha256").update(secret).digest("hex");
const record = (credential, subject) => ({ deviceId: credential.deviceId, subject, label: "Existing device",
    status: "approved", credentialHash: digest(credential.secret), createdAt: start, changedAt: start });
const denied = { code: "DEVICE_DENIED" };
const limit = { code: "ENTITLEMENT_LIMIT" };

function fixture({ allowance = 4, enabled = true, proof = async () => true } = {}) {
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: ["owner", "admin", "user"].map(subject => ({
            workspaceId: "first", subject, role: subject, status: "active",
        })),
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])) },
        permissions: [],
        devices: [record(actor, "owner"), record(old, "user"), record(admin, "admin")],
        ...(allowance === null ? {} : { entitlements: { schemaVersion: 1, status: "active", userAllowance: 10,
            deviceAllowance: allowance, expiresAt: start + 7 * 24 * 60 * 60 * 1000, features: ["routing"] } }),
    };
    let time = start, serial = 0, version = new Date(start).toISOString();
    const writes = [], events = [], proofs = [];
    let fail = false;
    const request = async options => {
        if (options.method === "GET") {
            assert.equal(options.url, "https://firestore.googleapis.com/v1/" + name);
            return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
        }
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + ROOT + ":commit");
        const [write, audit] = options.data.writes;
        writes.push(options.data.writes);
        assert.equal(options.data.writes.length, 2);
        if (write.currentDocument.updateTime !== version || fail) throw Object.assign(Error("private details"),
            { response: { data: { error: { status: "FAILED_PRECONDITION" } } } });
        assert.equal(write.update.name, name);
        assert.equal(audit.currentDocument.exists, false);
        assert.ok(audit.update.name.startsWith(ROOT + "/fmr_workspace_device_audit/"));
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        events.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(start + ++serial * 1000).toISOString();
        return { commitTime: version, writeResults: [{ updateTime: version }, { updateTime: version }] };
    };
    const store = () => createFirestoreWorkspaceStore({ environment: "candidate", request,
        allowDeviceRegistration: enabled, clock: () => time,
        verifyPrivileged: proof === null ? null : async details => { proofs.push(details); return proof(details); } });
    return { state, store, writes, events, proofs, version: () => version,
        advance: ms => { time += ms; }, conflict: () => { fail = true; } };
}
const credential = result => ({ deviceId: result.device.deviceId, secret: result.secret });
const intent = (action, deviceId, reason = "new", extra = {}) => ({ action, deviceId, reason, ...extra });

test("registration generates a distinct pending device and stores only credential hash; pending cannot authenticate", async () => {
    const f = fixture();
    const pending = await f.store().registerPendingDevice(identity("owner"), "Laptop");
    assert.equal(pending.device.status, "pending");
    assert.equal(pending.secret.length, 43);
    assert.notEqual(pending.device.deviceId, actor.deviceId);
    assert.equal(f.state.devices.at(-1).credentialHash, digest(pending.secret));
    assert.ok(!JSON.stringify(f.writes).includes(pending.secret));
    assert.ok(!JSON.stringify(f.events).includes(pending.secret));
    assert.equal(await f.store().authenticateDevice(identity("owner"), credential(pending)), null);
    assert.equal((await f.store().authenticateDevice(identity("owner"), actor)).deviceId, actor.deviceId);
});

test("approved distinct administrator device and fresh proof are required; same Google subject cannot self-approve pending device", async () => {
    const f = fixture(), store = f.store();
    const pending = await store.registerPendingDevice(identity("owner"), "Phone");
    const approve = intent("device.approve", pending.device.deviceId);
    await assert.rejects(store.updateDevice(identity("owner"), credential(pending), approve, f.version()), denied);
    await assert.rejects(store.updateDevice(identity("owner"), { ...actor, secret: "z".repeat(43) }, approve, f.version()), denied);
    assert.equal(f.proofs.length, 0);
    await store.updateDevice(identity("owner"), actor, approve, f.version());
    assert.equal(f.proofs[0].actorDeviceId, actor.deviceId);
    assert.deepEqual(f.proofs[0].intent, approve);
    assert.equal((await f.store().authenticateDevice(identity("owner"), credential(pending))).status, "approved");
    assert.equal(await f.store().authenticateDevice(identity("user"), credential(pending)), null);
});

test("replacement atomically revokes the old device and approves a distinct pending same-user device at capacity", async () => {
    const f = fixture({ allowance: 3 }), store = f.store();
    const pending = await store.registerPendingDevice(identity("user"), "Replacement");
    await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.approve", pending.device.deviceId), f.version()), limit);
    await store.updateDevice(identity("owner"), actor,
        intent("device.replace", old.deviceId, "lost", { replacementId: pending.device.deviceId }), f.version());
    assert.equal(f.state.devices.filter(row => row.status === "approved").length, 3);
    assert.equal(await store.authenticateDevice(identity("user"), old), null);
    assert.equal((await store.authenticateDevice(identity("user"), credential(pending))).status, "approved");
    assert.equal(f.events.at(-1).reason, "lost");
    await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.approve", old.deviceId), f.version()), denied);
});

test("admin can revoke regular-user devices but not owner devices; active membership is checked on every authentication", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.updateDevice(identity("admin"), admin, intent("device.revoke", actor.deviceId, "retired"), f.version()), { code: "WORKSPACE_ACTION_DENIED" });
    await store.updateDevice(identity("admin"), admin, intent("device.revoke", old.deviceId, "retired"), f.version());
    assert.equal(await store.authenticateDevice(identity("user"), old), null);
    f.state.memberships[1].status = "revoked";
    assert.equal(await store.authenticateDevice(identity("admin"), admin), null);
    await assert.rejects(store.listDevices(identity("admin"), admin), denied);
});

test("device list is scoped and omits hashes and secrets, with current device identified", async () => {
    const f = fixture(), store = f.store();
    const all = await store.listDevices(identity("owner"), actor);
    assert.equal(all.devices.length, 3);
    assert.equal(all.devices.find(device => device.current).deviceId, actor.deviceId);
    const scoped = await store.listDevices(identity("admin"), admin);
    assert.equal(scoped.devices.length, 2);
    assert.ok(!scoped.devices.some(device => device.subject === "owner"));
    assert.ok(!JSON.stringify(all).includes("credentialHash"));
    await assert.rejects(store.listDevices(identity("user"), old), { code: "WORKSPACE_ACTION_DENIED" });
});

test("registration and mutation are disabled by default or when fresh independent proof fails", async () => {
    const disabled = fixture({ enabled: false });
    await assert.rejects(disabled.store().registerPendingDevice(identity("owner"), "Phone"), denied);
    for (const proof of [null, async () => false]) {
        const f = fixture({ proof }), store = f.store();
        const pending = await store.registerPendingDevice(identity("owner"), "Phone");
        await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.approve", pending.device.deviceId), f.version()), denied);
        assert.equal(f.writes.length, 1);
    }
});

test("missing allowance, expired pending registration and self-revocation fail closed", async () => {
    const f = fixture(), store = f.store();
    const pending = await store.registerPendingDevice(identity("owner"), "Phone");
    const license = f.state.entitlements;
    delete f.state.entitlements;
    f.state.deviceAllowance = 4; // Legacy field does not authorize a device.
    await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.approve", pending.device.deviceId), f.version()), { code: "ENTITLEMENT_INACTIVE" });
    f.state.entitlements = license;
    f.advance(24 * 60 * 60 * 1000);
    await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.approve", pending.device.deviceId), f.version()), denied);
    await assert.rejects(store.updateDevice(identity("owner"), actor, intent("device.revoke", actor.deviceId, "retired"), f.version()), denied);
    assert.equal(f.writes.length, 1);
});

test("concurrent approval cannot consume the same last slot twice; no retry on version conflict", async () => {
    const f = fixture(), store = f.store();
    const a = await store.registerPendingDevice(identity("owner"), "Phone A");
    const b = await store.registerPendingDevice(identity("owner"), "Phone B");
    const version = f.version();
    const results = await Promise.allSettled([a, b].map(pending =>
        store.updateDevice(identity("owner"), actor, intent("device.approve", pending.device.deviceId), version)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.code, "WORKSPACE_POLICY_STALE");
    assert.equal(f.state.devices.filter(row => row.status === "approved").length, 4);
    assert.equal(f.events.filter(event => event.action === "device.approve").length, 1);
});

test("foreign workspace, revoked members, wrong credential and cross-user replacement cannot authorize a device", async () => {
    const f = fixture(), store = f.store();
    const pending = await store.registerPendingDevice(identity("owner"), "Phone");
    await assert.rejects(store.updateDevice(identity("owner"), actor,
        intent("device.replace", old.deviceId, "lost", { replacementId: pending.device.deviceId }), f.version()), denied);
    assert.equal(await store.authenticateDevice(identity("admin"), actor), null);
    await assert.rejects(store.registerPendingDevice({ ...identity("owner"), environment: "production" }, "Phone"), denied);
    f.state.memberships[2].status = "revoked";
    await assert.rejects(store.registerPendingDevice(identity("user"), "Phone"), denied);
    assert.equal(await store.authenticateDevice(identity("user"), old), null);
});

test("pending registration cannot be approved if it expires during administrator verification", async () => {
    let f;
    f = fixture({ proof: async () => { f.advance(24 * 60 * 60 * 1000); return true; } });
    const store = f.store();
    const pending = await store.registerPendingDevice(identity("owner"), "Phone");
    await assert.rejects(store.updateDevice(identity("owner"), actor,
        intent("device.approve", pending.device.deviceId), f.version()), denied);
    assert.equal(f.state.devices.at(-1).status, "pending");
    assert.equal(f.writes.length, 1);
});

test("installation inspection returns only exact device stage and current version, including recovery restriction", async () => {
    const f = fixture(), store = f.store(), owner = identity("owner");
    assert.deepEqual(await store.inspectInstallation(owner, actor), { stage: "approved", version: f.version() });
    const pending = await store.registerPendingDevice(owner, "New phone");
    assert.deepEqual(await store.inspectInstallation(owner, credential(pending)), { stage: "recovery", version: f.version() });
    await assert.rejects(store.inspectInstallation(identity("user"), credential(pending)), denied);
    await assert.rejects(store.inspectInstallation(owner, { ...actor, secret: old.secret }), denied);
    f.state.ownerDelivery = { deviceId: actor.deviceId, generation: "00000000-0000-4000-8000-000000000009" };
    assert.deepEqual(await store.inspectInstallation(owner, actor), { stage: "codes", version: f.version() });
    assert.equal(await store.authenticateDevice(owner, actor), null);
});
