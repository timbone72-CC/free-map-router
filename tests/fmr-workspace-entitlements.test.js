"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { validEntitlements, requireCapacity, requireFeature } = require("../fmr-workspace-entitlements.js");

const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const name = ROOT + "/fmr_workspaces/candidate-first";
const start = Date.parse("2026-11-30T12:00:00.000Z");
const identity = subject => ({ environment: "candidate", workspaceId: "first", subject });
const owner = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const user = { deviceId: "00000000-0000-4000-8000-000000000002", secret: "b".repeat(43) };
const license = (overrides = {}) => ({ schemaVersion: 1, status: "active", userAllowance: 2, deviceAllowance: 3,
    expiresAt: start + 86400000, features: ["routing", "googleOptimize", "permanentSync", "workbook"], ...overrides });
const record = (credential, subject) => ({ deviceId: credential.deviceId, subject, label: subject, status: "approved",
    credentialHash: createHash("sha256").update(credential.secret).digest("hex"), createdAt: start, changedAt: start });
function fixture({ config = license(), verify = null } = {}) {
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: ["owner", "user"].map(subject => ({ workspaceId: "first", subject, role: subject, status: "active" })),
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])) },
        permissions: [{ subject: "owner", grants: ["workbook:read", "workbook:send", "export:shared"], ceiling: [] }],
        devices: [record(owner, "owner"), record(user, "user")],
        ...(config === null ? {} : { entitlements: config }),
    };
    let version = new Date(start).toISOString(), time = start, serial = 0;
    const writes = [], audits = [], proofs = [];
    let conflict = false, ambiguous = false;
    const request = async options => {
        if (options.method === "GET") {
            assert.equal(options.url, "https://firestore.googleapis.com/v1/" + name);
            return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
        }
        assert.equal(options.method, "POST");
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + ROOT + ":commit");
        const [write, audit] = options.data.writes;
        writes.push(options.data.writes);
        if (conflict || write.currentDocument.updateTime !== version) throw Object.assign(Error("private details"),
            { response: { data: { error: { status: "FAILED_PRECONDITION" } } } });
        if (ambiguous) throw Error("provider sensitive details");
        assert.equal(options.data.writes.length, 2);
        assert.equal(write.update.name, name);
        assert.equal(audit.currentDocument.exists, false);
        assert.ok(audit.update.name.startsWith(ROOT + "/fmr_workspace_license_audit/"));
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        audits.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(start + ++serial * 1000).toISOString();
        return { commitTime: version, writeResults: [{ updateTime: version }, { updateTime: version }] };
    };
    const store = () => createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => time,
        allowDeviceRegistration: true, verifyLicenseChange: verify === null ? null : async proof => {
            proofs.push(proof); return verify(proof);
        } });
    return { state, store, writes, audits, proofs, version: () => version, advance: ms => { time += ms; },
        conflict: () => { conflict = true; }, ambiguous: () => { ambiguous = true; } };
}
const op = action => ({ action });
const okOperator = async () => ({ operatorId: "trusted-platform-operator" });

test("entitlement schema is explicit and bounded; invalid features, limits and unknown fields are rejected", () => {
    assert.equal(validEntitlements(license()), true);
    for (const bad of [null, license({ userAllowance: 0 }), license({ userAllowance: 101 }),
        license({ deviceAllowance: 257 }), license({ expiresAt: Infinity }), license({ features: ["admin"] }),
        license({ features: ["routing", "routing"] }), license({ features: Array(1) }), { ...license(), role: "owner" }])
        assert.equal(validEntitlements(bad), false);
    assert.equal(validEntitlements(license({ status: "suspended", userAllowance: 0, deviceAllowance: 0 })), true);
});

test("protected business check combines current device, member role, category and feature permission", async () => {
    const f = fixture(), store = f.store();
    const receipt = await store.authorizeLicensedAction(identity("owner"), owner, op("route.optimize"));
    assert.equal(receipt.role, "owner");
    assert.equal(receipt.deviceId, owner.deviceId);
    assert.equal(receipt.version, f.version());
    assert.ok(!JSON.stringify(receipt).includes(owner.secret));
    await store.authorizeLicensedAction(identity("owner"), owner, op("workbook.send"));
    await assert.rejects(store.authorizeLicensedAction(identity("user"), user, op("workbook.send")), { code: "WORKSPACE_ACTION_DENIED" });
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("shared.export")), { code: "ENTITLEMENT_FEATURE" });
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), user, op("route.build")), { code: "DEVICE_DENIED" });
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("subscription.manage")), { code: "ENTITLEMENT_FEATURE" });
    f.state.devices[0].status = "revoked";
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("route.build")), { code: "DEVICE_DENIED" });
});

test("missing, suspended and expired entitlement fail closed; legacy device allowance grants no access", async () => {
    for (const config of [null, license({ status: "suspended" }), license({ expiresAt: start })]) {
        const f = fixture({ config });
        f.state.deviceAllowance = 10;
        await assert.rejects(f.store().authorizeLicensedAction(identity("owner"), owner, op("route.build")), { code: "ENTITLEMENT_INACTIVE" });
        await assert.rejects(f.store().registerPendingDevice(identity("owner"), "Phone"), { code: "ENTITLEMENT_INACTIVE" });
        assert.equal(f.writes.length, 0);
    }
    const f = fixture(), store = f.store();
    await store.authorizeLicensedAction(identity("owner"), owner, op("route.build"));
    f.advance(86400000);
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("route.build")), { code: "ENTITLEMENT_INACTIVE" });
});

test("capacity counts active users and approved devices; additional seats are not reserved by reads", async () => {
    const f = fixture(), store = f.store();
    const capacity = await store.readUserCapacity(identity("owner"), owner);
    assert.equal(capacity.activeUsers, 2);
    assert.equal(capacity.approvedDevices, 2);
    assert.equal(capacity.userAllowance, 2);
    assert.equal(capacity.deviceAllowance, 3);
    assert.throws(() => requireCapacity(f.state, start, { addedUsers: 1 }), { code: "ENTITLEMENT_LIMIT" });
    assert.doesNotThrow(() => requireCapacity(f.state, start, { addedDevices: 1 }));
    await assert.rejects(store.readUserCapacity(identity("user"), user), { code: "WORKSPACE_ACTION_DENIED" });
    f.state.entitlements.userAllowance = 1;
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("route.build")), { code: "ENTITLEMENT_LIMIT" });
    assert.equal(f.writes.length, 0);
});

test("licensed features cannot be selected by the caller; optimize and export require their base features", () => {
    const f = fixture({ config: license({ features: ["googleOptimize", "sharedExport"] }) });
    for (const action of ["route.optimize", "shared.export", "unknown", "constructor", "route.build"])
        assert.throws(() => requireFeature(f.state, start, action), { code: "ENTITLEMENT_FEATURE" });
});

test("only independently verified platform operation can configure entitlements", async () => {
    for (const verify of [null, async () => true, async () => ({ role: "owner" }), async () => { throw Error("secret proof"); }]) {
        const f = fixture({ verify });
        await assert.rejects(f.store().updateEntitlements("first", license({ deviceAllowance: 4 }), f.version()), { code: "WORKSPACE_ACTION_DENIED" });
        assert.equal(f.writes.length, 0);
    }
    const f = fixture({ verify: okOperator });
    const next = license({ deviceAllowance: 4 });
    const result = await f.store().updateEntitlements("first", next, f.version());
    assert.equal(result.changed, true);
    assert.equal(f.state.entitlements.deviceAllowance, 4);
    assert.equal(f.proofs[0].environment, "candidate");
    assert.equal(f.proofs[0].workspaceId, "first");
    assert.equal(f.audits[0].operatorId, "trusted-platform-operator");
    assert.equal(f.audits[0].before.deviceAllowance, 3);
    assert.equal(f.audits[0].after.deviceAllowance, 4);
    assert.deepEqual(f.state.devices, [record(owner, "owner"), record(user, "user")]);
    assert.ok(!JSON.stringify(f.audits).includes("credentialHash"));
});

test("active downgrade below existing usage is refused; suspension preserves data and revocation remains separate", async () => {
    const f = fixture({ verify: okOperator }), store = f.store();
    await assert.rejects(store.updateEntitlements("first", license({ userAllowance: 1 }), f.version()), { code: "DEVICE_LIMIT" });
    await assert.rejects(store.updateEntitlements("first", license({ deviceAllowance: 1 }), f.version()), { code: "DEVICE_LIMIT" });
    assert.equal(f.writes.length, 0);
    await store.updateEntitlements("first", license({ status: "suspended", userAllowance: 0, deviceAllowance: 0 }), f.version());
    assert.equal(f.state.memberships.length, 2);
    assert.equal(f.state.devices.length, 2);
    await assert.rejects(store.authorizeLicensedAction(identity("owner"), owner, op("route.build")), { code: "ENTITLEMENT_INACTIVE" });
});

test("entitlement changes reject stale versions, avoid no-op writes and never retry uncertain commit", async () => {
    const f = fixture({ verify: okOperator }), store = f.store();
    const same = await store.updateEntitlements("first", license({ features: [...license().features].reverse() }), f.version());
    assert.equal(same.changed, false);
    await assert.rejects(store.updateEntitlements("first", license(), "2026-11-30T11:00:00.000Z"), { code: "WORKSPACE_POLICY_STALE" });
    f.conflict();
    await assert.rejects(store.updateEntitlements("first", license({ deviceAllowance: 4 }), f.version()), { code: "WORKSPACE_POLICY_STALE" });
    assert.equal(f.writes.length, 1);
    assert.equal(f.audits.length, 0);
    const other = fixture({ verify: okOperator });
    other.ambiguous();
    await assert.rejects(other.store().updateEntitlements("first", license({ deviceAllowance: 4 }), other.version()),
        error => /verify before retrying/.test(error.message) && !error.message.includes("provider sensitive"));
    assert.equal(other.writes.length, 1);
});

test("malformed persisted entitlement fails closed without falling back to old limits", async () => {
    const f = fixture({ config: license({ features: ["bad"] }) });
    f.state.deviceAllowance = 100;
    await assert.rejects(f.store().authorizeLicensedAction(identity("owner"), owner, op("route.build")), /metadata unavailable/);
    assert.equal(f.writes.length, 0);
});

test("business dispatch requires every category and approved device in one snapshot; owner-only files deny regular users", async () => {
    const f = fixture(), store = f.store();
    const route = await store.authorizeBusiness(identity("user"), user, [{ action: "route.optimize" }]);
    assert.equal(route.role, "user");
    assert.equal(route.version, f.version());
    await assert.rejects(store.authorizeBusiness(identity("user"), user, [{ action: "route.optimize" }], true));
    await assert.rejects(store.authorizeBusiness(identity("owner"), owner, [{ action: "shared.read", category: "addresses" },
        { action: "shared.read", category: "expectedPay" }], true));
    await assert.rejects(store.authorizeBusiness(identity("owner"), user, [{ action: "route.optimize" }]));
    f.state.devices[0].status = "revoked";
    await assert.rejects(store.authorizeBusiness(identity("owner"), owner, [{ action: "route.optimize" }]));
});
