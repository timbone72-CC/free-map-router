"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { run, main } = require("../fmr-workspace-provision.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { WORKBOOK_FOLDER_ID } = require("../workbook-inbox-reader.js");
const start = Date.parse("2026-11-30T12:00:00Z"), version = new Date(start).toISOString();
const config = { workspaceId: "candidate-first", ownerSubject: "verified-owner", folderId: "isolated-folder",
    fileIds: Object.fromEntries(FILE_KINDS.map(k => [k, "isolated-" + k])),
    entitlements: { schemaVersion: 1, status: "active", userAllowance: 1, deviceAllowance: 3,
        expiresAt: start + 86400000, features: ["routing","permanentSync"] },
    ownerGrants: ["read:manualWork"], operatorId: "private-operator" };
const env = { FMR_AUTH_MODE: "candidate", FMR_WORKSPACE_AUTH_MODE: "candidate", FMR_WORKSPACE_ADMIN_JOB: "confirmed",
    FMR_WORKSPACE_ID: config.workspaceId, FMR_WORKSPACE_PROVISIONING: JSON.stringify(config) };
const approved = { ...env, FMR_WORKSPACE_PROVISION_APPROVED: "confirmed",
    FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED: "confirmed", FMR_ADMIN_QUIESCENT: "confirmed" };
const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
function fixture() {
    const docs = new Map(), calls = [];
    const failure = status => Object.assign(Error("private payload"), { response: { data: { error: { status } } } });
    const request = async o => {
        calls.push(o);
        if (o.method === "GET") {
            const key = o.url.split("/v1/")[1];
            if (!docs.has(key)) throw failure("NOT_FOUND");
            return structuredClone(docs.get(key));
        }
        assert.equal(o.method, "POST"); assert.ok(o.data.writes.every(w => w.currentDocument.exists === false));
        if (o.data.writes.some(w => docs.has(w.update.name))) throw failure("ALREADY_EXISTS");
        for (const w of o.data.writes) docs.set(w.update.name, { ...w.update, updateTime: version });
        return { commitTime: version, writeResults: o.data.writes.map(() => ({ updateTime: version })) };
    };
    return { docs, calls, deps: { request, clock: () => start } };
}
test("private provisioning rejects production, live folder, enabled business and missing approval before provider I/O", async () => {
    const f = fixture();
    for (const e of [env, { ...approved, FMR_AUTH_MODE: "production" }, { ...approved, FMR_WORKSPACE_ADMIN_JOB: "no" },
        { ...approved, FMR_WORKSPACE_BUSINESS_MODE: "owner-migration" },
        { ...approved, FMR_WORKSPACE_PROVISIONING: JSON.stringify({ ...config, folderId: WORKBOOK_FOLDER_ID }) }])
        await assert.rejects(run(["provision"], e, f.deps));
    assert.equal(f.calls.length, 0);
});
test("private command creates only once and returns read-only pending-device receipt without subject or credential", async () => {
    const f = fixture();
    assert.deepEqual(await run(["inspect"], env, f.deps), { environment: "candidate", command: "inspect", exists: false });
    assert.deepEqual(await run(["provision"], approved, f.deps), { environment: "candidate", command: "provision", created: true });
    assert.equal(f.docs.size, 9);
    await assert.rejects(run(["provision"], approved, f.deps));
    const row = f.docs.get(ROOT + "/fmr_workspaces/candidate-" + config.workspaceId);
    const state = JSON.parse(row.fields.state.stringValue), deviceId = "00000000-0000-4000-8000-000000000001";
    state.devices = [{ deviceId, subject: config.ownerSubject, label: "private-label", status: "pending",
        credentialHash: "a".repeat(64), createdAt: start, changedAt: start }];
    row.fields.state.stringValue = JSON.stringify(state);
    const receipt = await run(["inspect"], env, f.deps);
    assert.equal(receipt.bootstrapEligible, true);
    assert.equal(receipt.pendingDeviceId, deviceId);
    assert.equal(receipt.version, version);
    assert.doesNotMatch(JSON.stringify(receipt), /verified-owner|isolated-|private-label|aaaaaaaa/);
    state.devices.push({ ...state.devices[0], deviceId: "00000000-0000-4000-8000-000000000002", credentialHash: "b".repeat(64) });
    row.fields.state.stringValue = JSON.stringify(state);
    assert.equal((await run(["inspect"], env, f.deps)).bootstrapEligible, false);
});
test("private job suppresses provider detail on failure and emits nonzero status", async () => {
    const messages = [];
    assert.equal(await main(["provision"], approved, { log: m => messages.push(m), error: m => messages.push(m) },
        async () => { throw Error("private credential payload"); }), 1);
    assert.equal(messages.length, 1);
    assert.doesNotMatch(messages[0], /credential payload/);
});
