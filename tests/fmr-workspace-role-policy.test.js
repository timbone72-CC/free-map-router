"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceRolePolicy, GRANTS, CATEGORIES } = require("../fmr-workspace-role-policy.js");

const workspace = { schemaVersion: 1, environment: "candidate", workspaceId: "company-one",
    ownerSubject: "owner-one", status: "active" };
const identity = subject => ({ environment: "candidate", workspaceId: workspace.workspaceId, subject });
const member = (subject, role, status = "active") => ({ workspaceId: workspace.workspaceId, subject, role, status });
const members = {
    "owner-one": member("owner-one", "owner"),
    "admin-one": member("admin-one", "admin"),
    "admin-two": member("admin-two", "admin"),
    "user-one": member("user-one", "user"),
    "user-two": member("user-two", "user"),
    "revoked-one": member("revoked-one", "user", "revoked"),
};
function fixture({ grants = [], targetCeiling = [], mutate = value => value } = {}) {
    const reads = [];
    const policy = createWorkspaceRolePolicy({ environment: "candidate", readPolicySnapshot: async input => {
        reads.push(input);
        return mutate({ workspace: { ...workspace }, membership: members[input.subject] ?? null,
            targetMembership: members[input.targetSubject] ?? null, grants, targetCeiling });
    } });
    return { reads, check: (subject, action, selectors = {}) => policy.authorize(identity(subject), { action, ...selectors }) };
}
const denied = { code: "WORKSPACE_ACTION_DENIED" };
const unavailable = { code: "WORKSPACE_POLICY_UNAVAILABLE" };

test("only workspace owner controls subscription, roles and bulk deletion; owner role cannot be assigned", async () => {
    const f = fixture();
    for (const action of ["subscription.manage", "shared.deleteAll"]) {
        assert.equal((await f.check("owner-one", action)).role, "owner");
        for (const actor of ["admin-one", "user-one"]) await assert.rejects(f.check(actor, action), denied);
    }
    assert.equal((await f.check("owner-one", "member.assignRole", { targetSubject: "user-one", role: "admin" })).role, "owner");
    for (const [actor, targetSubject, role] of [
        ["admin-one", "user-one", "admin"], ["user-one", "user-two", "admin"],
        ["owner-one", "owner-one", "user"], ["owner-one", "user-one", "owner"],
        ["owner-one", "revoked-one", "admin"], ["owner-one", "unknown", "admin"],
    ]) await assert.rejects(f.check(actor, "member.assignRole", { targetSubject, role }), denied);
});

test("administrators manage regular users but cannot invite themselves, revoke owner or manage peer admins", async () => {
    const f = fixture();
    await f.check("admin-one", "member.invite", { targetSubject: "new-user" });
    await f.check("owner-one", "member.invite", { targetSubject: "new-user" });
    await f.check("admin-one", "member.revoke", { targetSubject: "user-one" });
    await f.check("owner-one", "member.revoke", { targetSubject: "admin-one" });
    for (const [actor, action, targetSubject] of [
        ["user-one", "member.invite", "new-user"], ["admin-one", "member.invite", "admin-one"],
        ["admin-one", "member.invite", "revoked-one"], ["admin-one", "member.revoke", "owner-one"],
        ["admin-one", "member.revoke", "admin-two"], ["owner-one", "member.revoke", "owner-one"],
        ["admin-one", "member.revoke", "admin-one"],
    ]) await assert.rejects(f.check(actor, action, { targetSubject }), denied);
});

test("device lifecycle actions and synchronization management are role and target restricted", async () => {
    const f = fixture();
    for (const action of ["device.approve", "device.revoke", "device.replace"]) {
        await f.check("owner-one", action, { targetSubject: "owner-one" });
        await f.check("admin-one", action, { targetSubject: "user-one" });
        for (const [actor, targetSubject] of [["user-one", "user-one"], ["admin-one", "owner-one"],
            ["admin-one", "admin-two"], ["owner-one", "revoked-one"], ["owner-one", "unknown"]])
            await assert.rejects(f.check(actor, action, { targetSubject }), denied);
    }
    for (const action of ["device.list", "sync.manage"]) {
        await f.check("owner-one", action);
        await f.check("admin-one", action);
        await assert.rejects(f.check("user-one", action), denied);
    }
});

test("shared core records are owner-readable; member sharing, restricted categories, edits and export require explicit grants", async () => {
    const f = fixture();
    for (const category of ["addresses", "pins", "corrections", "streetRules"]) {
        await assert.rejects(f.check("user-one", "shared.read", { category }), denied);
        await fixture({ grants: ["read:" + category] }).check("user-one", "shared.read", { category });
        await f.check("owner-one", "shared.write", { category });
        await assert.rejects(f.check("admin-one", "shared.write", { category }), denied);
        await assert.rejects(f.check("user-one", "shared.write", { category }), denied);
    }
    for (const category of ["propertyNotes", "manualWork", "recurringSchedules", "expectedPay"]) {
        for (const subject of ["owner-one", "admin-one", "user-one"])
            await assert.rejects(f.check(subject, "shared.read", { category }), denied);
    }
    await assert.rejects(f.check("owner-one", "shared.export"), denied);
    const granted = fixture({ grants: ["read:expectedPay", "write:expectedPay", "read:addresses", "write:addresses", "export:shared"] });
    await granted.check("user-one", "shared.read", { category: "expectedPay" });
    await granted.check("user-one", "shared.write", { category: "expectedPay" });
    await granted.check("user-one", "shared.write", { category: "addresses" });
    await granted.check("user-one", "shared.export");
    await assert.rejects(granted.check("user-one", "shared.delete", { category: "addresses" }), denied);
    await granted.check("owner-one", "shared.delete", { category: "addresses" });
    await assert.rejects(fixture({ grants: ["write:expectedPay"] }).check("user-one", "shared.write", { category: "expectedPay" }), denied);
});

test("owner-defined delegation ceiling and administrator's own grants prevent privilege escalation", async () => {
    const f = fixture({ grants: ["read:manualWork", "read:expectedPay"], targetCeiling: ["read:manualWork", "write:manualWork"] });
    await f.check("admin-one", "sharing.manage", { targetSubject: "user-one", grants: ["read:manualWork"] });
    for (const [targetSubject, grants] of [["user-one", ["read:expectedPay"]], ["user-one", ["write:manualWork"]],
        ["admin-one", ["read:manualWork"]], ["admin-two", ["read:manualWork"]], ["owner-one", ["read:manualWork"]]])
        await assert.rejects(f.check("admin-one", "sharing.manage", { targetSubject, grants }), denied);
    await f.check("owner-one", "sharing.manage", { targetSubject: "user-one", grants: ["read:expectedPay"] });
    await assert.rejects(f.check("user-one", "sharing.manage", { targetSubject: "user-two", grants: [] }), denied);
    await assert.rejects(f.check("owner-one", "sharing.manage", { targetSubject: "user-one", grants: ["subscription.manage"] }), denied);
});

test("home and private preferences belong only to the same active subject, including owner and admin", async () => {
    const f = fixture({ grants: [...GRANTS] });
    for (const category of ["home", "preferences"]) {
        for (const action of ["private.read", "private.write"]) {
            await f.check("user-one", action, { category, targetSubject: "user-one" });
            await assert.rejects(f.check("owner-one", action, { category, targetSubject: "user-one" }), denied);
            await assert.rejects(f.check("admin-one", action, { category, targetSubject: "user-one" }), denied);
            await assert.rejects(f.check("user-one", action, { category, targetSubject: "user-two" }), denied);
        }
    }
    assert.ok(!CATEGORIES.includes("home"));
    await assert.rejects(f.check("owner-one", "shared.read", { category: "home" }), denied);
    await assert.rejects(f.check("owner-one", "shared.read", { category: "apiKey" }), denied);
});

test("routing role eligibility remains distinct from explicit workbook permission and future device/entitlement gates", async () => {
    const f = fixture();
    for (const actor of ["owner-one", "admin-one", "user-one"]) {
        await f.check(actor, "route.build");
        await f.check(actor, "route.optimize");
        await assert.rejects(f.check(actor, "workbook.read"), denied);
        await assert.rejects(f.check(actor, "workbook.send"), denied);
    }
    await fixture({ grants: ["workbook:read", "workbook:send"] }).check("user-one", "workbook.send");
    await assert.rejects(fixture({ grants: ["workbook:send"] }).check("user-one", "workbook.send"), denied);
});

test("unknown, revoked, forged and cross-workspace actors or targets fail closed; no cached decisions", async () => {
    const f = fixture();
    for (const actor of ["unknown", "revoked-one"]) await assert.rejects(f.check(actor, "route.build"), denied);
    await assert.rejects(f.check("user-one", "route.build", { role: "owner" }), denied);
    await assert.rejects(f.check("owner-one", "shared.deleteAll", { confirmed: true }), denied);
    await assert.rejects(f.check("owner-one", "unknown.action"), denied);
    const foreign = fixture({ mutate: row => ({ ...row, targetMembership: { ...row.targetMembership, workspaceId: "other" } }) });
    await assert.rejects(foreign.check("owner-one", "device.revoke", { targetSubject: "user-one" }), unavailable);
    const malformed = fixture({ mutate: row => ({ ...row, grants: ["unknown"] }) });
    await assert.rejects(malformed.check("owner-one", "route.build"), unavailable);
    let revoked = false;
    const fresh = fixture({ mutate: row => ({ ...row, membership: { ...row.membership, status: revoked ? "revoked" : "active" } }) });
    await fresh.check("user-one", "route.build");
    revoked = true;
    await assert.rejects(fresh.check("user-one", "route.build"), denied);
    assert.equal(fresh.reads.length, 2);
});

test("unavailable policy storage returns a fixed safe failure and rejects foreign environment before reading", async () => {
    const policy = createWorkspaceRolePolicy({ environment: "candidate", readPolicySnapshot: async () => { throw Error("private details"); } });
    await assert.rejects(policy.authorize(identity("owner-one"), { action: "route.build" }), error =>
        error.code === unavailable.code && !error.message.includes("private details"));
    await assert.rejects(policy.authorize({ ...identity("owner-one"), environment: "production" }, { action: "route.build" }), denied);
    await assert.rejects(policy.authorize({ ...identity("owner-one"), role: "owner" }, { action: "route.build" }), denied);
});
