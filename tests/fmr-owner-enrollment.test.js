"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createOwnerEnrollment, createOwnerResourceVerifier } = require("../fmr-owner-enrollment.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME, DRIVE_INBOX_NAME,
    DRIVE_ROUTE_ORDER_NAME, DRIVE_BACKUP_NAME } = require("../google-drive.js");
const { DRIVE_MANUAL_WORK_NAME } = require("../manual-work-drive.js");
const { DRIVE_GIG_HANDOFF_NAME } = require("../gig-handoff.js");
const names = [DRIVE_CORRECTIONS_NAME, DRIVE_MANUAL_WORK_NAME, DRIVE_INBOX_NAME,
    DRIVE_ROUTE_ORDER_NAME, DRIVE_GIG_HANDOFF_NAME, DRIVE_BACKUP_NAME];
const binding = { subject: "owner-subject", email: "owner@example.com", generation: "grant-one" };
const makeApproval = () => ({
    workspaceId: "owner-workspace", ownerSubject: binding.subject, ownerEmail: binding.email,
    folderId: WORKBOOK_FOLDER_ID, fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])),
});

function fixture(overrides = {}) {
    const calls = [];
    const approval = makeApproval();
    const config = {
        environment: "production", approval,
        grants: {
            async currentBinding() { calls.push("binding"); return { ...binding }; },
            async access(expected) {
                assert.deepEqual(expected, binding);
                calls.push("access");
                return { ...binding, accessToken: "fixture-token" };
            },
        },
        verifyResources: async input => {
            assert.equal(input.accessToken, "fixture-token");
            assert.deepEqual(input.fileIds, makeApproval().fileIds);
            calls.push("verify");
            return true;
        },
        store: { async createInitialOwnerWorkspace(input) {
            assert.deepEqual(input, { workspaceId: approval.workspaceId, ownerSubject: binding.subject,
                folderId: WORKBOOK_FOLDER_ID, fileIds: makeApproval().fileIds });
            calls.push("create");
            return true;
        } },
        ...overrides,
    };
    return { calls, config, approval, service: createOwnerEnrollment(config) };
}

test("owner enrollment is explicit, uses pinned subject and exact files, and returns no secret or business data", async () => {
    const f = fixture();
    f.approval.fileIds.backup = "changed-after-approval";
    assert.deepEqual(await f.service.enroll(), { enrolled: true });
    assert.deepEqual(f.calls, ["binding", "access", "verify", "binding", "create"]);
});

test("no first-login enrollment or candidate allocation of existing production resources", async () => {
    const f = fixture({ approval: null });
    await assert.rejects(f.service.enroll(), { code: "ENROLLMENT_DISABLED" });
    assert.deepEqual(f.calls, []);
    assert.throws(() => fixture({ environment: "candidate" }), /Invalid owner enrollment approval/);
    assert.throws(() => fixture({ approval: { ...makeApproval(), accessToken: "bad" } }));
});

test("owner subject mismatch, missing grant and invalid resource pins stop before provisioning", async () => {
    for (const current of [null, { ...binding, subject: "another" }, { ...binding, email: "other@example.com" }]) {
        const f = fixture({ grants: { currentBinding: async () => current, access: async () => assert.fail("access") } });
        await assert.rejects(f.service.enroll(), { code: "ENROLLMENT_OWNER_MISMATCH" });
        assert.deepEqual(f.calls, []);
    }
    const approval = makeApproval();
    approval.fileIds.backup = approval.fileIds.corrections;
    const f = fixture({ approval });
    await assert.rejects(f.service.enroll(), { code: "ENROLLMENT_APPROVAL_INVALID" });
    assert.deepEqual(f.calls, []);
});

test("renewable grant must match before and after resource checks", async () => {
    for (const mismatch of ["access", "after"]) {
        let reads = 0;
        const f = fixture({ grants: {
            currentBinding: async () => ({ ...binding, generation: ++reads === 2 && mismatch === "after" ? "changed" : binding.generation }),
            access: async () => ({ ...binding, generation: mismatch === "access" ? "changed" : binding.generation, accessToken: "fixture-token" }),
        } });
        await assert.rejects(f.service.enroll(), { code: "ENROLLMENT_OWNER_MISMATCH" });
        assert.ok(!f.calls.includes("create"));
    }
});

test("verification failure, allocation collision and ambiguous writes fail closed without retries", async () => {
    const invalid = fixture({ verifyResources: async () => false });
    await assert.rejects(invalid.service.enroll(), { code: "ENROLLMENT_RESOURCES_INVALID" });
    assert.ok(!invalid.calls.includes("create"));
    for (const outcome of [false, null, Error("provider secret detail")]) {
        let writes = 0;
        const f = fixture({ store: { createInitialOwnerWorkspace: async () => {
            writes++;
            if (outcome instanceof Error) throw outcome;
            return outcome;
        } } });
        await assert.rejects(f.service.enroll(), error => error.code === (outcome === false ? "ENROLLMENT_CONFLICT" : "ENROLLMENT_UNCONFIRMED") &&
            !error.message.includes("provider secret"));
        assert.equal(writes, 1);
    }
});

function resourceFixture(mutate = () => {}) {
    const approval = makeApproval(), requests = [];
    const folder = { id: approval.folderId, name: DRIVE_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder", trashed: false };
    const files = FILE_KINDS.map((kind, i) => ({ id: approval.fileIds[kind], name: names[i],
        mimeType: "application/json", parents: [approval.folderId], trashed: false,
        capabilities: { canEdit: kind !== "workbookInbox" } }));
    const verifier = createOwnerResourceVerifier({ fetchImpl: async (url, options) => {
        const parsed = new URL(url);
        assert.equal(parsed.origin, "https://www.googleapis.com");
        assert.equal(options.method, "GET");
        assert.equal(options.redirect, "error");
        assert.equal(options.headers.authorization, "Bearer fixture-token");
        const id = parsed.pathname.split("/").at(-1);
        const value = id === folder.id ? folder : files.find(file => file.id === id);
        requests.push(id);
        const changed = mutate(value, id);
        return changed instanceof Response ? changed : new Response(JSON.stringify(value));
    } });
    return { requests, run: () => verifier({ folderId: approval.folderId, fileIds: approval.fileIds, accessToken: "fixture-token" }) };
}

test("resource verifier checks exactly the folder and six file identities, with read-only inbox allowed", async () => {
    const f = resourceFixture();
    assert.equal(await f.run(), true);
    assert.equal(f.requests.length, 7);
});

test("wrong file name, parent, trashed file, inaccessible file or missing write capability stops enrollment", async () => {
    for (const change of [
        value => { value.name = "wrong-name"; },
        value => { value.parents = ["wrong-parent"]; },
        value => { value.trashed = true; },
        value => { value.capabilities.canEdit = false; },
        () => new Response("private provider body", { status: 403 }),
    ]) {
        const f = resourceFixture((value, id) => id === "file-corrections" ? change(value) : undefined);
        await assert.rejects(f.run(), error => ["ENROLLMENT_RESOURCES_INVALID", "ENROLLMENT_RESOURCE_UNAVAILABLE"].includes(error.code) &&
            !error.message.includes("private provider"));
        assert.equal(f.requests.length, 2);
    }
});
