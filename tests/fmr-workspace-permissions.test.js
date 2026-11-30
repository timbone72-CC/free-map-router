"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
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
function fixture({ verifyPrivileged = async () => true, legacy = false } = {}) {
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: structuredClone(members),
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
    const store = () => createFirestoreWorkspaceStore({ environment: "candidate", request,
        verifyPrivileged: verifyPrivileged === null ? null : async proof => {
            proofs.push(proof);
            return verifyPrivileged(proof);
        } });
    return { state, writes, events, proofs, store, version: () => version,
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
    const observed = await store.readPermissionSettings(identity("owner"), "user");
    const result = await store.updatePermissionSettings(identity("owner"), change("user", ["read:addresses"]), observed.version);
    assert.equal(result.changed, true);
    assert.equal(result.version, f.version());
    assert.deepEqual(f.proofs[0], { identity: identity("owner"), intent: change("user", ["read:addresses"]), version: observed.version });
    assert.deepEqual((await f.store().readPermissionSettings(identity("owner"), "user")).grants, ["read:addresses"]);
    assert.equal(f.events[0].actor, "owner");
    assert.deepEqual(f.events[0].before, ["read:addresses", "read:expectedPay"]);
    assert.deepEqual(f.events[0].after, ["read:addresses"]);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.state.resources.fileIds, Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])));
    assert.deepEqual(f.state.memberships, members);
});

test("admins may delegate within ceiling but cannot add or remove owner-protected grants or edit themselves", async () => {
    const f = fixture(), store = f.store();
    await store.updatePermissionSettings(identity("admin"), change("other", ["read:addresses"]), f.version());
    for (const intent of [change("user", ["read:addresses"]), change("other", ["read:expectedPay"]),
        change("admin", ["read:addresses"]), change("owner", []), change("other", [], "sharing.setCeiling")]) {
        await assert.rejects(store.updatePermissionSettings(identity("admin"), intent, f.version()), denied);
    }
    await assert.rejects(store.updatePermissionSettings(identity("user"), change("other", []), f.version()), denied);
    assert.equal(f.writes.length, 1);
    assert.equal(f.proofs.length, 1);
});

test("owner delegation ceiling limits later admin changes without revoking existing owner-assigned permissions", async () => {
    const f = fixture(), store = f.store();
    await store.updatePermissionSettings(identity("owner"), change("user", [], "sharing.setCeiling"), f.version());
    assert.deepEqual((await store.readPermissionSettings(identity("owner"), "user")).grants, ["read:addresses", "read:expectedPay"]);
    await assert.rejects(store.updatePermissionSettings(identity("admin"), change("user", []), f.version()), denied);
    await assert.rejects(store.updatePermissionSettings(identity("owner"), change("admin", [], "sharing.setCeiling"), f.version()), denied);
    assert.equal(f.writes.length, 1);
});

test("missing or failed independent proof prevents writes; no caller-supplied role or confirmation accepted", async () => {
    for (const verifier of [null, async () => false, async () => { throw Error("private proof"); }]) {
        const f = fixture({ verifyPrivileged: verifier });
        await assert.rejects(f.store().updatePermissionSettings(identity("owner"), change("user", []), f.version()), denied);
        assert.equal(f.writes.length, 0);
    }
    const f = fixture();
    await assert.rejects(f.store().updatePermissionSettings({ ...identity("owner"), role: "owner" }, change("user", []), f.version()), denied);
    await assert.rejects(f.store().updatePermissionSettings(identity("owner"), { ...change("user", []), confirmed: true }, f.version()), denied);
    assert.equal(f.proofs.length, 0);
});

test("observed version and commit precondition reject stale or concurrent permission edits without audit or retry", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), change("user", []), "2026-11-30T11:00:00.000Z"), stale);
    assert.equal(f.proofs.length, 0);
    f.conflict();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), change("user", []), f.version()), stale);
    assert.equal(f.writes.length, 1);
    assert.equal(f.events.length, 0);
    assert.deepEqual(f.state.permissions[1].grants, ["read:addresses", "read:expectedPay"]);
});

test("identical grants avoid unnecessary writes; ambiguous commit fails without retry or false success", async () => {
    const f = fixture(), store = f.store();
    assert.deepEqual(await store.updatePermissionSettings(identity("owner"), change("user", ["read:expectedPay", "read:addresses"]), f.version()), { changed: false, version: f.version() });
    assert.equal(f.writes.length, 0);
    f.ambiguous();
    await assert.rejects(store.updatePermissionSettings(identity("owner"), change("user", []), f.version()), /verify before retrying/);
    assert.equal(f.writes.length, 1);
    assert.equal(f.events.length, 0);
});

test("malformed permissions, revoked membership and cross-environment input fail closed", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.readPermissionSettings(identity("user"), "other"), denied);
    await assert.rejects(store.updatePermissionSettings({ ...identity("owner"), environment: "production" }, change("user", []), f.version()), denied);
    f.state.memberships[1].status = "revoked";
    await assert.rejects(store.updatePermissionSettings(identity("admin"), change("other", ["read:addresses"]), f.version()), denied);
    f.state.permissions.push({ subject: "unknown", grants: [], ceiling: [] });
    await assert.rejects(store.readPolicySnapshot({ ...identity("owner"), targetSubject: null }), /metadata unavailable/);
    assert.equal(f.writes.length, 0);
});
