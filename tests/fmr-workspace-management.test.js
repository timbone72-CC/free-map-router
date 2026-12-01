"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createWorkspaceManagement } = require("../fmr-workspace-management.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { passkeyDocumentPath } = require("../fmr-workspace-passkeys.js");
const start = Date.parse("2026-11-30T12:00:00Z"), root = "projects/free-map-router/databases/fmr-auth/documents";
const name = root + "/fmr_workspaces/candidate-first";
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const targetDevice = "00000000-0000-4000-8000-000000000002";
const sessionToken = "s".repeat(43), challengePath = "/workspace-auth/manage/challenge", changePath = "/workspace-auth/manage/change";
const intent = { action: "device.revoke", deviceId: targetDevice, reason: "lost" };
function fixture({ acceptance = null, enrollment = false, deliver = async () => true, delivery = null } = {}) {
    let version = new Date(start).toISOString(), serial = 0, active = true, time = start;
    const records = new Map(), audits = [], checks = [], deliveries = [], factors = new Map(), acceptances = [];
    const target = { ...actor, subject: "target" };
    const targetCredential = { deviceId: targetDevice, secret: "b".repeat(43) };
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: [{ workspaceId: "first", subject: "owner", role: "owner", status: "active" },
            { workspaceId: "first", subject: "target", role: enrollment ? "admin" : "user", status: "active" }],
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(k => [k, "file-" + k])) },
        permissions: [],
        devices: [credential.deviceId, targetDevice].map((id, i) => ({ deviceId: id, subject: i ? "target" : "owner",
            label: i ? "target" : "owner", status: "approved", createdAt: start, changedAt: start,
            credentialHash: createHash("sha256").update(i ? "b".repeat(43) : credential.secret).digest("hex") })),
        entitlements: { schemaVersion: 1, status: "active", userAllowance: 3, deviceAllowance: 2, expiresAt: start + 86400000,
            features: ["routing", "permanentSync"] },
    };
    const request = async options => {
        if (options.method === "GET") {
            const path = options.url.slice("https://firestore.googleapis.com/v1/".length);
            if (path === name) return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
            assert.equal(path, root + "/" + passkeyDocumentPath(target));
            if (!factors.has(path)) throw Object.assign(Error("not found"), { response: { data: { error: { status: "NOT_FOUND" } } } });
            return factors.get(path);
        }
        const [write, audit, factor] = options.data.writes;
        assert.equal(write.currentDocument.updateTime, version);
        assert.equal(audit.currentDocument.exists, false);
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        audits.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(start + ++serial * 1000).toISOString();
        if (factor) {
            assert.equal(factor.currentDocument.exists, false);
            assert.ok(!factors.has(factor.update.name));
            factors.set(factor.update.name, { ...factor.update, updateTime: version });
        }
        return { commitTime: version, writeResults: options.data.writes.map(() => ({ updateTime: version })) };
    };
    const management = createWorkspaceManagement({ environment: "candidate", clock: () => time,
        workspaceOptions: { request, allowDeviceRegistration: true, allowMembershipChanges: true },
        delivery,
        consumeMemberAcceptance: acceptance && (async expected => { acceptances.push(expected); return acceptance(expected); }),
        adminEnrollment: enrollment ? {
            verifyIdentity: async proof => proof === "fresh-target-proof" ? target : actor,
            deliver: async args => { deliveries.push(args); return deliver(args); },
        } : null,
        sessions: { async authenticate(token, device) {
            return active && token === sessionToken && device.secret === credential.secret ?
                { ...actor, deviceId: credential.deviceId } : null;
        } },
        passkeys: {
            async authenticationOptions(who, challenge) { assert.deepEqual(who, actor); return { challenge }; },
            async verifyAssertion(args) { checks.push(args); return args.assertion.valid === true; },
            async registrationOptions(who, challenge) { assert.deepEqual(who, target); return { challenge }; },
            async verifyRegistration(who, challenge, response) {
                assert.deepEqual(who, target);
                assert.equal(response.challenge, challenge);
                return { schemaVersion: 1, ...who, id: "AQ", publicKey: "Ag", counter: 0,
                    deviceType: "singleDevice", backedUp: false, status: "active" };
            },
            async verifyNewAssertion(who, challenge, response, factor) {
                assert.deepEqual(who, target);
                assert.equal(response.challenge, challenge);
                return { ...factor, counter: 1 };
            },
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
    return { call, begin, finish, state, audits, checks, records, deliveries, factors, acceptances, target, targetCredential,
        revoke: () => { active = false; }, advance: ms => { time += ms; } };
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

test("member activation is gated by independent acceptance bound inside the exact privileged mutation", async () => {
    const action = { action: "member.invite", targetSubject: "new-member" };
    const f = fixture({ acceptance: async expected => ({ subject: expected.intent.targetSubject }) });
    assert.equal((await f.finish(await f.begin(action), action)).changed, true);
    assert.deepEqual(f.acceptances[0], { identity: actor, actorDeviceId: credential.deviceId, intent: action,
        version: new Date(start).toISOString() });
    assert.deepEqual(f.state.memberships.at(-1), { workspaceId: "first", subject: "new-member", role: "user", status: "active" });
    assert.equal(f.state.devices.length, 2);
    const g = fixture({ acceptance: async () => ({ subject: "different-member" }) });
    await assert.rejects(g.finish(await g.begin(action), action));
    assert.equal(g.audits.length, 0);
});
test("owner passkey authorizes target-only enrollment delivery; target completes with matching fresh identity and device", async () => {
    const f = fixture({ enrollment: true });
    const action = { action: "admin.enrollFactor", targetSubject: "target", deviceId: targetDevice };
    const result = await f.finish(await f.begin(action), action);
    assert.deepEqual(result, { enrollmentPending: true, expiresAt: start + 300000 });
    assert.equal(f.factors.size, 0);
    const delivered = f.deliveries[0], c = delivered.ceremony;
    assert.deepEqual(delivered.identity, f.target);
    assert.equal(delivered.deviceId, targetDevice);
    const body = { ownerDeviceId: c.ownerDeviceId, version: c.version, registrationChallenge: c.registrationOptions.challenge,
        possessionChallenge: c.possessionChallenge, registration: { challenge: c.registrationOptions.challenge },
        assertion: { challenge: c.possessionChallenge } };
    const path = "/workspace-auth/manage/admin-enrollment/finish";
    const context = { actor: f.target, credential: f.targetCredential, loginProof: "fresh-target-proof" };
    await assert.rejects(f.call(path, body, { ...context, loginProof: "wrong" }));
    await assert.rejects(f.call(path, body, { ...context, credential }));
    await assert.rejects(f.call(path, { ...body, loginProof: "fresh-target-proof" }, context));
    assert.equal(f.factors.size, 0);
    assert.equal((await f.call(path, body, context)).enrolled, true);
    assert.equal(f.factors.size, 1);
    await assert.rejects(f.call(path, body, context));
    assert.equal(f.audits.length, 1);
});
test("unconfirmed target delivery is not reported as successful enrollment", async () => {
    const f = fixture({ enrollment: true, deliver: async () => false });
    const action = { action: "admin.enrollFactor", targetSubject: "target", deviceId: targetDevice };
    await assert.rejects(f.finish(await f.begin(action), action), { code: "ADMIN_ENROLLMENT_UNAVAILABLE" });
    assert.equal(f.factors.size, 0);
    assert.equal(f.audits.length, 0);
});

test("management overview returns trusted current actor and scoped devices, no credential hash", async () => {
    const f = fixture();
    const result = await f.call("/workspace-auth/manage/overview");
    assert.deepEqual(result.self, { subject: actor.subject, role: "owner" });
    assert.equal(result.devices.find(d => d.current).deviceId, credential.deviceId);
    assert.equal(result.deviceChangesAvailable, true);
    assert.equal(result.enrollmentAvailable, false);
    assert.ok(!JSON.stringify(result).includes("credentialHash"));
    await assert.rejects(f.call("/workspace-auth/manage/overview", undefined, { actor: { ...actor, subject: "target" }, credential: f.targetCredential }));
});

test("preparation and activation require distinct exact-action passkeys; preparation never writes membership", async () => {
    let issuedContext;
    const f = fixture({ delivery: {
        async issue(context) { issuedContext = context; return { invitationPending: true, accepted: false }; },
        async consume(expected) { return { subject: expected.intent.targetSubject }; },
        async deliver() { return true; }, async take() { throw Error("not used"); },
    } });
    const prepare = { action: "member.prepareInvite", targetSubject: "new-member" };
    const activate = { action: "member.invite", targetSubject: "new-member" };
    const issued = await f.begin(prepare);
    await assert.rejects(f.finish(issued, activate));
    const result = await f.call("/workspace-auth/manage/invite/prepare", { intent: prepare, version: new Date(start).toISOString(),
        proof: { challenge: issued.authenticationOptions.challenge, assertion: { valid: true } } });
    assert.equal(result.invitationPending, true);
    assert.deepEqual(issuedContext.intent, activate);
    assert.equal(f.state.memberships.length, 2);
    assert.equal(f.audits.length, 0);
    const final = await f.begin(activate);
    assert.equal((await f.finish(final, activate)).changed, true);
    assert.equal(f.state.memberships.length, 3);
});
