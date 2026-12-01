"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { createWorkspaceAccess, FILE_KINDS } = require("../fmr-workspace-access.js");

const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const BASE = "https://firestore.googleapis.com/v1/" + ROOT;
const time = "2026-11-30T12:00:00.000Z";
const input = {
    workspaceId: "first", ownerSubject: "subject-one", folderId: "folder-one",
    fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])),
};
const identity = { environment: "candidate", workspaceId: "first", subject: "subject-one" };
const failure = status => Object.assign(Error("private provider details"), { response: { data: { error: { status } } } });

function fixture() {
    const documents = new Map(), calls = [];
    async function request(options) {
        calls.push(structuredClone(options));
        if (options.method === "GET") {
            assert.ok(options.url.startsWith(BASE + "/"));
            const name = options.url.slice("https://firestore.googleapis.com/v1/".length);
            if (!documents.has(name)) throw failure("NOT_FOUND");
            return structuredClone(documents.get(name));
        }
        assert.equal(options.method, "POST");
        assert.equal(options.url, BASE + ":commit");
        const { writes } = options.data;
        assert.ok(writes.every(write => write.currentDocument.exists === false));
        if (writes.some(write => documents.has(write.update.name))) throw failure("ALREADY_EXISTS");
        // Simulate Firestore's all-or-nothing commit, including claims.
        for (const write of writes) documents.set(write.update.name, { ...structuredClone(write.update), updateTime: time });
        return { commitTime: time, writeResults: writes.map(() => ({ updateTime: time })) };
    }
    const store = (environment = "candidate", allowProvisioning = true) =>
        createFirestoreWorkspaceStore({ environment, request, allowProvisioning });
    return { documents, calls, store };
}

test("workspace and all seven resource claims are created atomically and survive store reconstruction", async () => {
    const f = fixture();
    assert.equal(await f.store().createInitialOwnerWorkspace(input), true);
    assert.equal(f.documents.size, 8);
    assert.equal(f.calls.length, 1);
    const writes = f.calls[0].data.writes;
    assert.equal(writes[0].update.name, ROOT + "/fmr_workspaces/candidate-first");
    assert.ok(writes.slice(1).every(w => w.update.name.startsWith(ROOT + "/fmr_workspace_resource_claims/")));
    assert.equal(new Set(writes.map(w => w.update.name)).size, 8);
    const access = createWorkspaceAccess({ environment: "candidate", readAccessSnapshot: f.store().readAccessSnapshot });
    assert.deepEqual((await access.resolveOwnerResources(identity)).fileIds, input.fileIds);
    assert.equal(f.calls.length, 2);
});

test("provisioning is disabled by default and unknown reads never create records", async () => {
    const f = fixture(), store = f.store("candidate", false);
    await assert.rejects(store.createInitialOwnerWorkspace(input), /disabled/);
    assert.equal(f.calls.length, 0);
    assert.equal(await store.readAccessSnapshot(identity), null);
    assert.equal(f.calls.length, 1);
    assert.equal(f.documents.size, 0);
    await assert.rejects(store.readAccessSnapshot({ ...identity, environment: "production" }));
    await assert.rejects(store.readAccessSnapshot({ ...identity, workspaceId: "../other" }));
    assert.equal(f.calls.length, 1);
});

test("resource claims prevent overlapping allocations across workspaces and environments without partial writes", async () => {
    const f = fixture();
    const first = f.store();
    assert.equal(await first.createInitialOwnerWorkspace(input), true);
    const other = { ...input, workspaceId: "second", ownerSubject: "subject-two", folderId: "folder-two" };
    assert.equal(await first.createInitialOwnerWorkspace(other), false);
    assert.equal(await f.store("production").createInitialOwnerWorkspace(input), false);
    assert.equal(await first.createInitialOwnerWorkspace(input), false);
    assert.equal(f.documents.size, 8);
    assert.equal(await first.readAccessSnapshot({ ...identity, workspaceId: "second", subject: "subject-two" }), null);
    assert.equal(await f.store("production").readAccessSnapshot({ ...identity, environment: "production" }), null);
});

test("concurrent claims for a shared file result in only one committed workspace", async () => {
    const f = fixture();
    const results = await Promise.all([
        f.store().createInitialOwnerWorkspace(input),
        f.store().createInitialOwnerWorkspace({ ...input, workspaceId: "second", ownerSubject: "subject-two" }),
    ]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(f.documents.size, 8);
});

test("read resolves exact active membership and rejects malformed or revoked state", async () => {
    const f = fixture(), store = f.store();
    await store.createInitialOwnerWorkspace(input);
    assert.equal(await store.readAccessSnapshot({ ...identity, subject: "unknown" }), null);
    const key = ROOT + "/fmr_workspaces/candidate-first";
    const doc = f.documents.get(key);
    const state = JSON.parse(doc.fields.state.stringValue);
    state.memberships[0].status = "revoked";
    doc.fields.state.stringValue = JSON.stringify(state);
    const access = createWorkspaceAccess({ environment: "candidate", readAccessSnapshot: store.readAccessSnapshot });
    await assert.rejects(access.resolveMembership(identity), { code: "WORKSPACE_DENIED" });
    state.memberships.push({ ...state.memberships[0] });
    doc.fields.state.stringValue = JSON.stringify(state);
    await assert.rejects(access.resolveMembership(identity), { code: "WORKSPACE_UNAVAILABLE" });
    doc.fields.state.stringValue = "{";
    await assert.rejects(store.readAccessSnapshot(identity), /metadata unavailable/);
});

test("malformed enrollment fails before any write; unexpected fields and duplicate resource IDs are rejected", async () => {
    const f = fixture(), store = f.store();
    for (const bad of [
        { ...input, ownerSubject: "" },
        { ...input, token: "not-allowed" },
        { ...input, fileIds: { ...input.fileIds, backup: input.folderId } },
        { ...input, fileIds: { ...input.fileIds, backup: input.fileIds.corrections } },
        { ...input, fileIds: { ...input.fileIds, unknown: "extra" } },
    ]) await assert.rejects(store.createInitialOwnerWorkspace(bad));
    assert.equal(f.calls.length, 0);
});

test("ambiguous commit failure is not retried or reported as success and provider details are hidden", async () => {
    let count = 0;
    const store = createFirestoreWorkspaceStore({ environment: "candidate", allowProvisioning: true,
        request: async () => { count++; throw failure("UNAVAILABLE"); } });
    await assert.rejects(store.createInitialOwnerWorkspace(input), err =>
        /verify before retrying/.test(err.message) && !/private provider/.test(err.message));
    assert.equal(count, 1);
    const malformed = createFirestoreWorkspaceStore({ environment: "candidate", allowProvisioning: true,
        request: async () => ({ commitTime: time, writeResults: [] }) });
    await assert.rejects(malformed.createInitialOwnerWorkspace(input), /verify before retrying/);
});

test("private candidate licensed creation is atomic, create-only, audited and inspect returns bounded metadata", async () => {
    const f = fixture(), store = f.store();
    const initial = { entitlements: { schemaVersion: 1, status: "active", userAllowance: 1, deviceAllowance: 3,
        expiresAt: Date.now() + 86400000, features: ["routing","permanentSync"] },
        ownerGrants: ["read:manualWork","write:manualWork"], operatorId: "private-operator" };
    assert.equal(await store.createInitialOwnerWorkspace(input, initial), true);
    assert.equal(f.documents.size, 9);
    const row = f.documents.get(ROOT + "/fmr_workspaces/candidate-first");
    const state = JSON.parse(row.fields.state.stringValue);
    assert.deepEqual(state.entitlements.features, ["permanentSync","routing"]);
    assert.deepEqual(state.permissions[0].grants, initial.ownerGrants);
    const audit = [...f.documents.values()].find(d => d.name.includes("/fmr_workspace_license_audit/"));
    assert.equal(JSON.parse(audit.fields.event.stringValue).operatorId, initial.operatorId);
    assert.deepEqual(await store.inspectCandidateProvisioning(input), { exists: true, version: time, licensed: true,
        approvedDevices: 0, pendingDevices: 0, bootstrapEligible: false, pendingDeviceId: null, ownerDeliveryPending: false });
    await assert.rejects(store.inspectCandidateProvisioning({ ...input, ownerSubject: "wrong" }));
    assert.equal(await store.createInitialOwnerWorkspace(input, initial), false);
    assert.equal(f.documents.size, 9);
    await assert.rejects(f.store("production").createInitialOwnerWorkspace(input, initial));
});
