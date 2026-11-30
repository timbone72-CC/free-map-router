"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createWorkspaceAccess, WorkspaceAccessError, FILE_KINDS } = require("../fmr-workspace-access.js");

const owner = { environment: "candidate", workspaceId: "workspace-a", subject: "owner-a" };
const identity = (subject, workspaceId = owner.workspaceId) => ({ ...owner, subject, workspaceId });
const rejectCode = code => err => err instanceof WorkspaceAccessError && err.code === code &&
    !/owner-a|workspace-a|file-a/.test(err.message);

function snapshot(workspaceId = "workspace-a", ownerSubject = "owner-a", subject = ownerSubject, role = "owner", environment = "candidate") {
    return {
        workspace: { schemaVersion: 1, environment, workspaceId, ownerSubject, status: "active" },
        membership: { workspaceId, subject, role, status: "active" },
        resources: {
            environment, workspaceId, grantSubject: ownerSubject, folderId: "folder-" + workspaceId,
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + workspaceId + "-" + kind])),
        },
    };
}
const makeAccess = reader => createWorkspaceAccess({ environment: "candidate", readAccessSnapshot: reader });

test("owner resolution uses exact server-bound subject and workspace, not email or caller-supplied file ID", async () => {
    const reads = [];
    const access = makeAccess(async key => { reads.push(key); return snapshot(); });
    assert.deepEqual(await access.resolveMembership(owner), { ...owner, role: "owner" });
    const resources = await access.resolveOwnerResources(owner);
    assert.deepEqual(resources.fileIds, snapshot().resources.fileIds);
    assert.equal(resources.grantSubject, owner.subject);
    assert.equal(resources.folderId, "folder-workspace-a");
    assert.ok(Object.isFrozen(resources) && Object.isFrozen(resources.fileIds));
    assert.deepEqual(reads, [owner, owner]);
    for (const input of [{ ...owner, email: "owner@example.com" }, { ...owner, fileId: "override" },
        { ...owner, role: "owner" }, { ...owner, environment: "production" },
        { ...owner, workspaceId: "../other" }, { ...owner, subject: "" }, null]) {
        await assert.rejects(access.resolveOwnerResources(input), rejectCode("WORKSPACE_DENIED"));
    }
    assert.equal(reads.length, 2);
});

test("active admin and user membership never receives the owner's resource mapping", async () => {
    for (const role of ["admin", "user"]) {
        const actor = identity(role + "-a");
        const access = makeAccess(async () => snapshot("workspace-a", "owner-a", actor.subject, role));
        assert.deepEqual(await access.resolveMembership(actor), { ...actor, role });
        await assert.rejects(access.resolveOwnerResources(actor), rejectCode("WORKSPACE_DENIED"));
    }
});

test("workspace and membership are exact and fail closed for cross-tenant or cross-environment results", async () => {
    const badSnapshots = [
        null, snapshot("workspace-b", "owner-b"), snapshot("workspace-a", "owner-a", "owner-a", "owner", "production"),
        snapshot("workspace-a", "owner-a", "someone-else", "user"),
        snapshot("workspace-a", "someone-else", "owner-a", "owner"),
        snapshot("workspace-a", "owner-a", "owner-a", "admin"),
        snapshot("workspace-a", "owner-a", "owner-a", "platform-admin"),
    ];
    for (const bad of badSnapshots) {
        const access = makeAccess(async () => bad);
        await assert.rejects(access.resolveMembership(owner), rejectCode("WORKSPACE_DENIED"));
    }
    for (const target of ["workspace", "membership"]) {
        const row = snapshot();
        row[target].status = "revoked";
        await assert.rejects(makeAccess(async () => row).resolveMembership(owner), rejectCode("WORKSPACE_DENIED"));
    }
});

test("independent workspace snapshots never fall back to the initial owner's resources", async () => {
    const rows = new Map([["workspace-a", snapshot()], ["workspace-b", snapshot("workspace-b", "owner-b")]]);
    const access = makeAccess(async key => rows.get(key.workspaceId) ?? null);
    const second = identity("owner-b", "workspace-b");
    assert.equal((await access.resolveOwnerResources(second)).fileIds.backup, "file-workspace-b-backup");
    await assert.rejects(access.resolveOwnerResources(identity("owner-a", "workspace-b")), rejectCode("WORKSPACE_DENIED"));
    await assert.rejects(access.resolveOwnerResources(identity("owner-b", "workspace-c")), rejectCode("WORKSPACE_DENIED"));
});

test("mismatched grant subject, environment, missing or duplicated file pins cannot resolve", async () => {
    const mutations = [
        row => { row.resources.grantSubject = "owner-b"; },
        row => { row.resources.workspaceId = "workspace-b"; },
        row => { row.resources.environment = "production"; },
        row => { row.resources.fileIds.backup = row.resources.fileIds.corrections; },
        row => { row.resources.fileIds.backup = row.resources.folderId; },
        row => { delete row.resources.fileIds.backup; },
        row => { row.resources.fileIds.backup = "https://example.com/file"; },
        row => { row.resources.fileIds.extra = "extra"; },
        row => { row.resources = null; },
    ];
    for (const mutate of mutations) {
        const row = snapshot();
        mutate(row);
        await assert.rejects(makeAccess(async () => row).resolveOwnerResources(owner), rejectCode("WORKSPACE_UNAVAILABLE"));
    }
});

test("membership is rechecked on each resolution and unavailable storage is not silently bypassed", async () => {
    const row = snapshot();
    const access = makeAccess(async () => row);
    assert.equal((await access.resolveMembership(owner)).role, "owner");
    row.membership.status = "revoked";
    await assert.rejects(access.resolveOwnerResources(owner), rejectCode("WORKSPACE_DENIED"));
    await assert.rejects(makeAccess(async () => { throw Error("private backend failure"); }).resolveMembership(owner), rejectCode("WORKSPACE_UNAVAILABLE"));
    await assert.rejects(makeAccess(async () => ({})).resolveMembership(owner), rejectCode("WORKSPACE_UNAVAILABLE"));
    assert.throws(() => createWorkspaceAccess({ environment: "legacy", readAccessSnapshot() {} }));
    assert.throws(() => createWorkspaceAccess({ environment: "candidate" }));
});
