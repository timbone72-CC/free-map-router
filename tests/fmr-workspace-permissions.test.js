"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { createWorkspaceRolePolicy } = require("../fmr-workspace-role-policy.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const root = "projects/free-map-router/databases/fmr-auth/documents";
const name = root + "/fmr_workspaces/candidate-first";
const initialVersion = "2026-11-30T12:00:00.000Z";
const identity = subject => ({ environment: "candidate", workspaceId: "first", subject });
const members = ["owner", "admin", "user", "other"].map(subject => ({
    workspaceId: "first", subject, role: subject === "owner" ? "owner" : subject === "admin" ? "admin" : "user", status: "active",
}));
const start = Date.parse(initialVersion);
const credentials = Object.fromEntries(members.map((member, i) => [member.subject, {
    deviceId: "00000000-0000-4000-8000-00000000000" + (i + 1),
    secret: Buffer.alloc(32, i + 1).toString("base64url"),
}]));
const credential = subject => ({ ...credentials[subject] });
function fixture({ verifyPrivileged = async () => true, legacy = false } = {}) {
    let time = start;
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: structuredClone(members),
        devices: members.map(member => ({
            deviceId: credentials[member.subject].deviceId, subject: member.subject, label: member.subject,
            status: "approved", credentialHash: createHash("sha256").update(credentials[member.subject].secret).digest("hex"),
            createdAt: start, changedAt: start,
        })),
        entitlements: { schemaVersion: 1, status: "active", userAllowance: 4, deviceAllowance: 4,
            expiresAt: start + 3600000, features: ["permanentSync"] },
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])) },
        ...(!legacy ? { permissions: [
            { subject: "admin", grants: ["read:addresses"], ceiling: [] },
            { subject: "user", grants: ["read:addresses", "read:expectedPay"], ceiling: ["read:addresses"] },
            { subject: "other", grants: [], ceiling: ["read:addresses"] },
        ] } : {}),
    };
    let version = initialVersion, count = 0;
    const writes = [], events = [], proofs = [];
    const failure = status => Object.assign(Error("private provider details"), { response: { data: { error: { status } } } });
    let beforeCommit = null, ambiguous = false;
    const request = async options => {
        if (options.method === "GET") {
            assert.equal(options.url, "https://firestore.googleapis.com/v1/" + name);
            return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
        }
        assert.equal(options.method, "POST");
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + root + ":commit");
        const [write, audit] = options.data.writes;
        writes.push(structuredClone(options.data.writes));
        assert.equal(options.data.writes.length, 2);
        if (beforeCommit) beforeCommit();
        if (write.currentDocument.updateTime !== version) throw failure("FAILED_PRECONDITION");
        if (ambiguous) throw failure("UNAVAILABLE");
        assert.equal(write.update.name, name);
        assert.equal(audit.currentDocument.exists, false);
        assert.ok(audit.update.name.startsWith(root + "/fmr_workspace_policy_audit/"));
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        events.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(Date.parse(initialVersion) + ++count * 1000).toISOString();
        return { commitTime: version, writeResults: [{ updateTime: version }, { updateTime: version }] };
    };
    const store = () => createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => time,
        verifyPrivileged: verifyPrivileged === null ? null : async proof => {
            proofs.push(proof);
            return verifyPrivileged(proof);
        } });
    return { state, writes, events, proofs, store, version: () => version, advance: ms => { time += ms; },
        conflict: () => { beforeCommit = () => { version = "2026-11-30T13:00:00.000Z"; }; },
        ambiguous: () => { ambiguous = true; } };
}
const change = (targetSubject, grants, action = "sharing.manage") => ({ action, targetSubject, grants });
const denied = { code: "WORKSPACE_ACTION_DENIED" };
const stale = { code: "WORKSPACE_POLICY_STALE" };

test("persisted grants feed existing role policy and survive reconstruction; legacy absent settings deny restricted access", async () => {
    const f = fixture();
    const policy = createWorkspaceRolePolicy({ environment: "candidate", readPolicySnapshot: f.store().readPolicySnapshot });
    await policy.authorize(identity("user"), { action: "shared.read", category: "expectedPay" });
    await assert.rejects(policy.authorize(identity("admin"), { action: "shared.read", category: "expectedPay" }), denied);
    const legacy = fixture({ legacy: true });
    const oldPolicy = createWorkspaceRolePolicy({ environment: "candidate", readPolicySnapshot: legacy.store().readPolicySnapshot });
    await assert.rejects(oldPolicy.authorize(identity("user"), { action: "shared.read", category: "addresses" }), denied);
    await oldPolicy.authorize(identity("owner"), { action: "shared.read", category: "addresses" });
    assert.equal(legacy.writes.length, 0);
});

test("owner changes permissions with exact version and bound independent proof; audit and settings commit together", async () => {
    const f = fixture(), store = f.store();
    const observed = await store.readPermissionSettings(identity("owner"), credential("owner"), "user");
    const result = await store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", ["read:addresses"]), observed.version);
    assert.equal(result.changed, true);
    assert.equal(result.version, f.version());
    assert.deepEqual(f.proofs[0], { identity: identity("owner"), actorDeviceId: credential("owner").deviceId, intent: change("user", ["read:addresses"]), version: observed.version });
    assert.deepEqual((await f.store().readPermissionSettings(identity("owner"), credential("owner"), "user")).grants, ["read:addresses"]);
    assert.equal(f.events[0].actor, "owner");
    assert.equal(f.events[0].actorDeviceId, credential("owner").deviceId);
    assert.ok(!JSON.stringify(f.writes).includes(credential("owner").secret));
    assert.deepEqual(f.events[0].before, ["read:addresses", "read:expectedPay"]);
    assert.deepEqual(f.events[0].after, ["read:addresses"]);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.state.resources.fileIds, Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])));
    assert.deepEqual(f.state.memberships, members);
});

test("admins may delegate within ceiling but cannot add or remove owner-protected grants or edit themselves", async () => {
    const f = fixture(), store = f.store();
    await store.updatePermissionSettings(identity("admin"), credential("admin"), change("other", ["read:addresses"]), f.version());
    for (const intent of [change("user", ["read:addresses"]), change("other", ["read:expectedPay"]),
        change("admin", ["read:addresses"]), change("owner", []), change("other", [], "sharing.setCeiling")]) {
        await assert.rejects(store.updatePermissionSettings(identity("admin"), credential("admin"), intent, f.version()), denied);
    }
    await assert.rejects(store.updatePermissionSettings(identity("user"), credential("user"), change("other", []), f.version()), denied);
    assert.equal(f.writes.length, 1);
    assert.equal(f.proofs.length, 1);
});

test("owner delegation ceiling limits later admin changes without revoking existing owner-assigned permissions", async () => {
    const f = fixture(), store = f.store();
    await store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", [], "sharing.setCeiling"), f.version());
    assert.deepEqual((await store.readPermissionSettings(identity("owner"), credential("owner"), "user")).grants, ["read:addresses", "read:expectedPay"]);
    await assert.rejects(store.updatePermissionSettings(identity("admin"), credential("admin"), change("user", []), f.version()), denied);
    await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("admin", [], "sharing.setCeiling"), f.version()), denied);
    assert.equal(f.writes.length, 1);
});

test("missing or failed independent proof prevents writes; no caller-supplied role or confirmation accepted", async () => {
    for (const verifier of [null, async () => false, async () => { throw Error("private proof"); }]) {
        const f = fixture({ verifyPrivileged: verifier });
        await assert.rejects(f.store().updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()), denied);
        assert.equal(f.writes.length, 0);
    }
    const f = fixture();
    await assert.rejects(f.store().updatePermissionSettings({ ...identity("owner"), role: "owner" }, credential("owner"), change("user", []), f.version()), denied);
    await assert.rejects(f.store().updatePermissionSettings(identity("owner"), credential("owner"), { ...change("user", []), confirmed: true }, f.version()), denied);
    assert.equal(f.proofs.length, 0);
});

test("observed version and commit precondition reject stale or concurrent permission edits without audit or retry", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), "2026-11-30T11:00:00.000Z"), stale);
    assert.equal(f.proofs.length, 0);
    f.conflict();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()), stale);
    assert.equal(f.writes.length, 1);
    assert.equal(f.events.length, 0);
    assert.deepEqual(f.state.permissions[1].grants, ["read:addresses", "read:expectedPay"]);
});

test("identical grants avoid unnecessary writes; ambiguous commit fails without retry or false success", async () => {
    const f = fixture(), store = f.store();
    assert.deepEqual(await store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", ["read:expectedPay", "read:addresses"]), f.version()), { changed: false, version: f.version() });
    assert.equal(f.writes.length, 0);
    f.ambiguous();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()), /verify before retrying/);
    assert.equal(f.writes.length, 1);
    assert.equal(f.events.length, 0);
});

test("malformed permissions, revoked membership and cross-environment input fail closed", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.readPermissionSettings(identity("user"), credential("user"), "other"), denied);
    await assert.rejects(store.updatePermissionSettings({ ...identity("owner"), environment: "production" }, credential("owner"), change("user", []), f.version()), denied);
    f.state.memberships[1].status = "revoked";
    await assert.rejects(store.updatePermissionSettings(identity("admin"), credential("admin"), change("other", ["read:addresses"]), f.version()), denied);
    f.state.permissions.push({ subject: "unknown", grants: [], ceiling: [] });
    await assert.rejects(store.readPolicySnapshot({ ...identity("owner"), targetSubject: null }), /metadata unavailable/);
    assert.equal(f.writes.length, 0);
});

test("permission reads and changes require the exact approved actor device before invoking proof", async () => {
    const f = fixture(), store = f.store(), actor = identity("owner"), intent = change("user", []);
    for (const bad of [null, credential("admin"), { ...credential("owner"), secret: credential("other").secret },
        { ...credential("owner"), approved: true }]) {
        await assert.rejects(store.readPermissionSettings(actor, bad, "user"), denied);
        await assert.rejects(store.updatePermissionSettings(actor, bad, intent, f.version()), denied);
    }
    for (const status of ["pending", "revoked"]) {
        f.state.devices[0].status = status;
        await assert.rejects(store.readPermissionSettings(actor, credential("owner"), "user"), denied);
        await assert.rejects(store.updatePermissionSettings(actor, credential("owner"), intent, f.version()), denied);
    }
    assert.equal(f.proofs.length, 0);
    assert.equal(f.writes.length, 0);
});

test("owner delivery restriction blocks sharing settings until acknowledgment", async () => {
    const f = fixture(), store = f.store();
    f.state.ownerDelivery = { deviceId: credential("owner").deviceId, generation: "00000000-0000-4000-8000-000000000099" };
    await assert.rejects(store.readPermissionSettings(identity("owner"), credential("owner"), "user"), denied);
    await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()), denied);
    assert.equal(f.proofs.length, 0);
    assert.equal(f.writes.length, 0);
    await store.readPermissionSettings(identity("admin"), credential("admin"), "other");
});

test("permission operations reject inactive, missing or exceeded entitlements before proof", async () => {
    for (const alter of [s => { s.entitlements.status = "suspended"; }, s => { delete s.entitlements; },
        s => { s.entitlements.deviceAllowance = 1; }]) {
        const f = fixture(), store = f.store();
        alter(f.state);
        const error = { code: f.state.entitlements?.status === "active" ? "ENTITLEMENT_LIMIT" : "ENTITLEMENT_INACTIVE" };
        await assert.rejects(store.readPermissionSettings(identity("owner"), credential("owner"), "user"), error);
        await assert.rejects(store.updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()), error);
        assert.equal(f.proofs.length, 0);
        assert.equal(f.writes.length, 0);
    }
});

test("entitlement expiry during independent proof prevents permission mutation", async () => {
    const f = fixture({ verifyPrivileged: async () => { f.advance(3600000); return true; } });
    await assert.rejects(f.store().updatePermissionSettings(identity("owner"), credential("owner"), change("user", []), f.version()),
        { code: "ENTITLEMENT_INACTIVE" });
    assert.equal(f.proofs.length, 1);
    assert.equal(f.writes.length, 0);
});
