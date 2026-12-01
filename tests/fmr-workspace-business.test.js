"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceBusiness, createConfiguredWorkspaceBusiness } = require("../fmr-workspace-business.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { WORKBOOK_FOLDER_ID } = require("../workbook-inbox-reader.js");
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const pins = Object.fromEntries(FILE_KINDS.map(k => [k, "file-" + k]));
const version = "2026-11-30T12:00:00Z";
const path = "/workspace-auth/business/address-corrections";
function fixture({ wrongPin = false, wrongGrant = false, role = "owner", changed = false, afterRead = false } = {}) {
    const calls = [];
    let reads = 0;
    const svc = createWorkspaceBusiness({ workspaceId: "first", pins,
        workspaceStore: { async authorizeBusiness(who, device, intents, ownerOnly) {
            calls.push({ who, device, intents, ownerOnly }); reads++;
            return { ...who, deviceId: device.deviceId, role, grantSubject: "owner", folderId: WORKBOOK_FOLDER_ID,
                fileIds: { ...pins, ...(wrongPin ? { corrections: "foreign-file" } : {}) },
                version: (changed && reads > 1 || afterRead && reads > 2) ? "2026-11-30T12:00:01Z" : version };
        } },
        grant: { async currentBinding() { calls.push("grant"); return { subject: wrongGrant ? "foreign" : "owner", generation: "g" }; },
            async access() { calls.push("access"); return { subject: "owner", generation: "g", accessToken: "private" }; } },
        operations: { async corrections(token) { calls.push("read"); assert.equal(token, "private"); return { contents: "fixture", secret: token }; },
            async saveCorrections(token, input) { calls.push("write"); assert.equal(token, "private"); return { contents: "fixture", digest: input.expectedDigest }; } },
    });
    return { calls, read: (who = actor) => svc.handle(path, "GET", { actor: who, credential, input: null }),
        write: input => svc.handle(path, "POST", { actor, credential, input }) };
}
test("owner whole-file reads check current workspace/device, all categories and pinned grant, return only contents", async () => {
    const f = fixture();
    assert.deepEqual(await f.read(), { contents: "fixture" });
    assert.deepEqual(f.calls[0].intents.map(i => i.category), ["addresses","pins","corrections","streetRules"]);
    assert.equal(f.calls[0].ownerOnly, true);
    assert.equal(f.calls.filter(x => x === "read").length, 1);
});
test("foreign workspace, resource pins, grant or nonowner fail before provider I/O", async () => {
    for (const options of [{ wrongPin: true }, { wrongGrant: true }, { role: "user" }]) {
        const f = fixture(options); await assert.rejects(f.read(), { code: "BUSINESS_DENIED" });
        assert.ok(!f.calls.includes("read")); assert.ok(!f.calls.includes("access"));
    }
    const f = fixture(); await assert.rejects(f.read({ ...actor, workspaceId: "foreign" }), { code: "BUSINESS_DENIED" });
    assert.equal(f.calls.length, 0);
});
test("business writes preserve digest and fail closed on changed policy before dispatch; reads recheck after provider", async () => {
    const input = { record: {}, expectedDigest: "b".repeat(64) };
    const f = fixture();
    assert.deepEqual(await f.write(input), { contents: "fixture", digest: input.expectedDigest });
    assert.ok(f.calls[0].intents.some(i => i.action === "shared.write"));
    const stale = fixture({ changed: true }); await assert.rejects(stale.write(input), { code: "WORKSPACE_POLICY_STALE" });
    assert.ok(!stale.calls.includes("write"));
    const after = fixture({ afterRead: true }); await assert.rejects(after.read(), { code: "WORKSPACE_POLICY_STALE" });
    assert.ok(after.calls.includes("read"));
    await assert.rejects(f.write({ ...input, fileId: "foreign" }), { code: "INVALID_SAVE" });
});
test("business composition is disabled by default; candidate paid optimization can be configured separately", () => {
    assert.equal(createConfiguredWorkspaceBusiness({}), null);
    const env = { FMR_WORKSPACE_BUSINESS_MODE: "owner-migration", FMR_WORKSPACE_AUTH_MODE: "candidate",
        FMR_AUTH_MODE: "candidate", FMR_AUTH_ROUTE_OPTIMIZE: "enabled", GOOGLE_CLOUD_PROJECT: "free-map-router" };
    const deps = { workspaceId: "first", workspaceStore: { authorizeBusiness() {} }, providers: { optimize() {} } };
    assert.equal(typeof createConfiguredWorkspaceBusiness(env, deps).handle, "function");
    assert.throws(() => createConfiguredWorkspaceBusiness({ ...env, FMR_AUTH_MODE: "production" }, deps));
    assert.throws(() => createConfiguredWorkspaceBusiness({ ...env, FMR_AUTH_PERMANENT_READS: "read-only",
        FMR_AUTH_CORRECTIONS_FILE_ID: pins.corrections, FMR_AUTH_MANUAL_WORK_FILE_ID: pins.manualWork }, deps));
});
