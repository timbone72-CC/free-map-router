"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createWorkspaceManagement } = require("../fmr-workspace-management.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const start = Date.parse("2026-11-30T12:00:00Z"), root = "projects/free-map-router/databases/fmr-auth/documents";
const name = root + "/fmr_workspaces/candidate-first";
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const targetDevice = "00000000-0000-4000-8000-000000000002";
const sessionToken = "s".repeat(43), challengePath = "/workspace-auth/manage/challenge", changePath = "/workspace-auth/manage/change";
const intent = { action: "device.revoke", deviceId: targetDevice, reason: "lost" };
function fixture() {
    let version = new Date(start).toISOString(), serial = 0, active = true, time = start;
    const records = new Map(), audits = [], checks = [];
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: [{ workspaceId: "first", subject: "owner", role: "owner", status: "active" },
            { workspaceId: "first", subject: "target", role: "user", status: "active" }],
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(k => [k, "file-" + k])) },
        permissions: [],
        devices: [credential.deviceId, targetDevice].map((id, i) => ({ deviceId: id, subject: i ? "target" : "owner",
            label: i ? "target" : "owner", status: "approved", createdAt: start, changedAt: start,
            credentialHash: createHash("sha256").update(i ? "b".repeat(43) : credential.secret).digest("hex") })),
        entitlements: { schemaVersion: 1, status: "active", userAllowance: 2, deviceAllowance: 2, expiresAt: start + 86400000,
            features: ["routing", "permanentSync"] },
    };
    const request = async options => {
        if (options.method === "GET") {
            assert.equal(options.url, "https://firestore.googleapis.com/v1/" + name);
            return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
        }
        const [write, audit] = options.data.writes;
        assert.equal(write.currentDocument.updateTime, version);
        assert.equal(audit.currentDocument.exists, false);
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        audits.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(start + ++serial * 1000).toISOString();
        return { commitTime: version, writeResults: [{ updateTime: version }, { updateTime: version }] };
    };
    const management = createWorkspaceManagement({ environment: "candidate", clock: () => time,
        workspaceOptions: { request, allowDeviceRegistration: true, allowMembershipChanges: true },
        sessions: { async authenticate(token, device) {
            return active && token === sessionToken && device.secret === credential.secret ?
                { ...actor, deviceId: credential.deviceId } : null;
        } },
        passkeys: {
            async authenticationOptions(who, challenge) { assert.deepEqual(who, actor); return { challenge }; },
            async verifyAssertion(args) { checks.push(args); return args.assertion.valid === true; },
        },
        challengeStore: {
            async create(key, record) { if (records.has(key)) return false; records.set(key, { record, version }); return true; },
            async read(key) { return structuredClone(records.get(key) ?? null); },
            async consume(key, expected) { return records.get(key)?.version === expected && records.delete(key); },
        },
    });
    const call = (path, input, extra = {}) => management.handle(path, { actor, credential, sessionToken, input, ...extra });
    const begin = (action = intent) => call(challengePath, { intent: action, version });
    const finish = (issued, action = intent, assertion = { valid: true }) => call(changePath, {
        intent: action, version, proof: { challenge: issued.authenticationOptions.challenge, assertion },
    });
    return { call, begin, finish, state, audits, checks, records, revoke: () => { active = false; }, advance: ms => { time += ms; } };
}
test("management composes real proof and policy store: exact device revoke consumes proof inside atomic mutation", async () => {
    const f = fixture(), issued = await f.begin();
    assert.equal(f.records.size, 1);
    assert.equal(f.audits.length, 0);
    assert.equal((await f.finish(issued)).changed, true);
    assert.equal(f.state.devices[1].status, "revoked");
    assert.equal(f.records.size, 0);
    assert.equal(f.checks.length, 1);
    assert.equal(f.audits[0].action, "device.revoke");
    await assert.rejects(f.finish(issued));
    assert.equal(f.audits.length, 1);
});
test("management rejects substituted action, invalid signature, replay and expired proof", async () => {
    const f = fixture(), issued = await f.begin();
    await assert.rejects(f.finish(issued, { ...intent, reason: "stolen" }));
    assert.equal(f.checks.length, 0);
    await assert.rejects(f.finish(issued, intent, { valid: false }));
    await assert.rejects(f.finish(issued));
    const later = await f.begin();
    f.advance(300000);
    await assert.rejects(f.finish(later));
    assert.equal(f.audits.length, 0);
    assert.equal(f.state.devices[1].status, "approved");
});
test("management denies revoked session and unimplemented actions, never offers generic proof verification", async () => {
    const f = fixture(), issued = await f.begin();
    f.revoke();
    await assert.rejects(f.finish(issued));
    await assert.rejects(f.begin({ action: "member.invite", targetSubject: "new" }), { code: "MANAGEMENT_DENIED" });
    await assert.rejects(f.call("/workspace-auth/manage/verify", {}), { code: "MANAGEMENT_DENIED" });
    assert.equal(f.audits.length, 0);
});
test("management reads scoped metadata without credential hashes", async () => {
    const f = fixture();
    const members = await f.call("/workspace-auth/manage/members");
    const devices = await f.call("/workspace-auth/manage/devices");
    const permissions = await f.call("/workspace-auth/manage/permissions", { targetSubject: "target" });
    assert.equal(members.members.length, 2);
    assert.equal(devices.devices.length, 2);
    assert.deepEqual(permissions.grants, []);
    assert.ok(!JSON.stringify(devices).includes("credentialHash"));
    assert.equal(f.audits.length, 0);
});
