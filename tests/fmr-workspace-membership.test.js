"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { passkeyDocumentPath } = require("../fmr-workspace-passkeys.js");
const { createAdminEnrollmentProof } = require("../fmr-admin-enrollment.js");
const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const name = ROOT + "/fmr_workspaces/candidate-first";
const start = Date.parse("2026-11-30T12:00:00.000Z");
const identity = subject => ({ environment: "candidate", workspaceId: "first", subject });
const credential = n => ({ deviceId: "00000000-0000-4000-8000-00000000000" + n, secret: String(n).repeat(43) });
const owner = credential(1), admin = credential(2), user = credential(3), pending = credential(4);
const record = (cred, subject, status = "approved") => ({ deviceId: cred.deviceId, subject, label: subject, status,
    credentialHash: createHash("sha256").update(cred.secret).digest("hex"), createdAt: start, changedAt: start });
const invite = targetSubject => ({ action: "member.invite", targetSubject });
const assign = (targetSubject, role) => ({ action: "member.assignRole", targetSubject, role });
const revoke = targetSubject => ({ action: "member.revoke", targetSubject, reason: "departure" });
const denied = { code: "WORKSPACE_ACTION_DENIED" };
const stale = { code: "WORKSPACE_POLICY_STALE" };

function fixture({ enabled = true, allowance = 4, proof = async () => true,
    verify = async ({ intent }) => ({ subject: intent.targetSubject }) } = {}) {
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: ["owner", "admin", "user"].map(subject => ({ workspaceId: "first", subject, role: subject, status: "active" })),
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])) },
        permissions: [{ subject: "user", grants: ["read:addresses"], ceiling: ["read:addresses"] }],
        devices: [record(owner, "owner"), record(admin, "admin"), record(user, "user"), record(pending, "user", "pending")],
        entitlements: { schemaVersion: 1, status: "active", userAllowance: allowance, deviceAllowance: 3,
            expiresAt: start + 86400000, features: ["routing", "permanentSync"] },
    };
    let time = start, serial = 0, version = new Date(start).toISOString(), ambiguous = false;
    const writes = [], audits = [], proofs = [], acceptances = [], factors = new Map();
    let beforeCommit = null;
    const factorName = who => ROOT + "/" + passkeyDocumentPath(identity(who));
    const setFactor = (who, status = "active") => {
        const factor = { schemaVersion: 1, ...identity(who), id: "AQ", publicKey: "Ag",
            counter: 0, deviceType: "singleDevice", backedUp: false, status };
        factors.set(factorName(who), { name: factorName(who), updateTime: new Date(start + ++serial * 1000).toISOString(),
            fields: { factor: { stringValue: JSON.stringify(factor) } } });
    };
    const failure = status => Object.assign(Error("conflict"), { response: { data: { error: { status } } } });
    const request = async options => {
        if (options.method === "GET") {
            if (options.url === "https://firestore.googleapis.com/v1/" + name)
                return { name, updateTime: version, fields: { state: { stringValue: JSON.stringify(state) } } };
            const path = options.url.slice("https://firestore.googleapis.com/v1/".length);
            assert.ok(path.startsWith(ROOT + "/fmr_candidate_admin_passkeys/"));
            if (!factors.has(path)) throw failure("NOT_FOUND");
            return structuredClone(factors.get(path));
        }
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + ROOT + ":commit");
        const [write, audit, factorWrite] = options.data.writes;
        writes.push(options.data.writes);
        if (beforeCommit) beforeCommit();
        if (write.currentDocument.updateTime !== version) throw failure("FAILED_PRECONDITION");
        if (ambiguous) throw Error("private provider details");
        assert.equal(options.data.writes.length, factorWrite ? 3 : 2);
        if (factorWrite) {
            const path = factorWrite.update?.name ?? factorWrite.verify;
            const prior = factors.get(path);
            if (factorWrite.verify) {
                assert.equal(factorWrite.currentDocument.exists, false);
                if (prior) throw failure("FAILED_PRECONDITION");
            } else if (factorWrite.currentDocument.exists === false ? Boolean(prior) :
                !prior || prior.updateTime !== factorWrite.currentDocument.updateTime) {
                throw failure("FAILED_PRECONDITION");
            }
        }
        assert.equal(write.update.name, name);
        assert.equal(audit.currentDocument.exists, false);
        assert.ok(audit.update.name.startsWith(ROOT + "/fmr_workspace_member_audit/"));
        Object.assign(state, JSON.parse(write.update.fields.state.stringValue));
        audits.push(JSON.parse(audit.update.fields.event.stringValue));
        version = new Date(start + ++serial * 1000).toISOString();
        if (factorWrite?.update) factors.set(factorWrite.update.name, { ...factorWrite.update, updateTime: version });
        return { commitTime: version, writeResults: [{ updateTime: version }, { updateTime: version },
            ...(factorWrite ? [factorWrite.update ? { updateTime: version } : {}] : [])] };
    };
    const challenges = new Map();
    const adminEnrollment = createAdminEnrollmentProof({ environment: "candidate", clock: () => time,
        verifyIdentity: async value => identity(value),
        passkeys: {
            registrationOptions: async (who, challenge) => ({ challenge }),
            verifyRegistration: async (who, challenge, response) => {
                assert.equal(response.challenge, challenge);
                return { schemaVersion: 1, ...who, id: response.id ?? "Aw", publicKey: response.publicKey ?? "BA",
                    counter: 0, deviceType: "singleDevice", backedUp: false, status: "active" };
            },
            verifyNewAssertion: async (who, challenge, response, factor) => {
                assert.equal(response.challenge, challenge);
                return { ...factor, counter: 1 };
            },
        },
        store: {
            async create(key, record) {
                if (challenges.has(key)) return false;
                challenges.set(key, { record, version: new Date(start + ++serial * 1000).toISOString() });
                return true;
            },
            async read(key) { return structuredClone(challenges.get(key) ?? null); },
            async consume(key, version) {
                if (challenges.get(key)?.version !== version) return false;
                return challenges.delete(key);
            },
        },
    });
    const store = () => createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => time, adminEnrollment,
        allowMembershipChanges: enabled,
        verifyPrivileged: proof === null ? null : async args => { proofs.push(args); return proof(args); },
        verifyMemberIdentity: verify === null ? null : async args => { acceptances.push(args); return verify(args); } });
    return { state, store, writes, audits, proofs, acceptances, version: () => version, setFactor,
        factor: who => JSON.parse(factors.get(factorName(who))?.fields.factor.stringValue ?? "null"),
        conflictFactor: who => { beforeCommit = () => setFactor(who); },
        advance: ms => { time += ms; }, ambiguous: () => { ambiguous = true; } };
}

test("verified new member activation consumes one user slot, with no automatic permissions or device approval", async () => {
    const f = fixture(), store = f.store();
    const version = f.version();
    const result = await store.updateMembership(identity("admin"), admin, invite("new"), version);
    assert.equal(result.changed, true);
    assert.deepEqual(f.state.memberships.at(-1), { workspaceId: "first", subject: "new", role: "user", status: "active" });
    assert.deepEqual(f.state.permissions.at(-1), { subject: "new", grants: [], ceiling: [] });
    assert.equal(f.state.devices.length, 4);
    assert.deepEqual(f.proofs[0], { identity: identity("admin"), actorDeviceId: admin.deviceId, intent: invite("new"), version });
    assert.deepEqual(f.acceptances[0], f.proofs[0]);
    assert.equal(f.audits[0].target, "new");
    assert.equal(await f.store().authenticateDevice(identity("new"), admin), null);
    await assert.rejects(store.updateMembership(identity("owner"), owner, invite("new"), f.version()), denied);
});

test("activation requires enabled membership changes, approved device, independent proof and exact accepted Google subject", async () => {
    for (const options of [{ enabled: false }, { proof: null }, { proof: async () => false }, { verify: null },
        { verify: async () => true }, { verify: async () => ({ subject: "wrong" }) },
        { verify: async () => { throw Error("private identity proof"); } }]) {
        const f = fixture(options);
        await assert.rejects(f.store().updateMembership(identity("owner"), owner, invite("new"), f.version()), denied);
        assert.equal(f.writes.length, 0);
    }
    const f = fixture(), store = f.store();
    await assert.rejects(store.updateMembership(identity("owner"), pending, invite("new"), f.version()), { code: "DEVICE_DENIED" });
    await assert.rejects(store.updateMembership(identity("user"), user, invite("new"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, { ...invite("new"), role: "admin" }, f.version()), denied);
    assert.equal(f.writes.length, 0);
});

test("concurrent verified activation cannot exceed the final user slot", async () => {
    const f = fixture(), store = f.store(), version = f.version();
    const results = await Promise.allSettled(["new-a", "new-b"].map(target =>
        store.updateMembership(identity("owner"), owner, invite(target), version)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.code, stale.code);
    assert.equal(f.state.memberships.filter(member => member.status === "active").length, 4);
    assert.equal(f.audits.length, 1);
    await assert.rejects(store.updateMembership(identity("owner"), owner, invite("new-c"), f.version()), { code: "ENTITLEMENT_LIMIT" });
});

test("only owner changes administrator roles; existing explicit grants survive but delegation ceiling resets", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.updateMembership(identity("admin"), admin, assign("user", "admin"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, assign("owner", "user"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, assign("user", "owner"), f.version()), denied);
    await store.updateMembership(identity("owner"), owner, assign("user", "admin"), f.version());
    assert.equal(f.state.memberships[2].role, "admin");
    assert.deepEqual(f.state.permissions[0], { subject: "user", grants: ["read:addresses"], ceiling: [] });
    assert.equal((await store.authorizeLicensedAction(identity("user"), user, { action: "route.build" })).role, "admin");
    await store.updateMembership(identity("owner"), owner, assign("user", "user"), f.version());
    assert.equal((await store.authorizeLicensedAction(identity("user"), user, { action: "route.build" })).role, "user");
    assert.equal((await store.updateMembership(identity("owner"), owner, assign("user", "user"), f.version())).changed, false);
    assert.equal(f.audits.length, 2);
});

test("departure atomically revokes all approved and pending devices and removes grants, preserving company resources", async () => {
    const f = fixture(), store = f.store(), resources = structuredClone(f.state.resources);
    const result = await store.updateMembership(identity("admin"), admin, revoke("user"), f.version());
    assert.equal(result.revokedDeviceCount, 2);
    assert.equal(f.state.memberships[2].status, "revoked");
    assert.ok(f.state.devices.filter(device => device.subject === "user").every(device => device.status === "revoked"));
    assert.deepEqual(f.state.permissions, []);
    assert.deepEqual(f.state.resources, resources);
    assert.equal(await f.store().authenticateDevice(identity("user"), user), null);
    assert.equal(await f.store().authenticateDevice(identity("user"), pending), null);
    assert.equal((await store.readUserCapacity(identity("owner"), owner)).activeUsers, 2);
    assert.equal((await store.readUserCapacity(identity("owner"), owner)).approvedDevices, 2);
    assert.deepEqual(f.audits[0].revokedDevices, [user.deviceId, pending.deviceId]);
    assert.ok(!JSON.stringify(f.audits).includes("credentialHash"));
    await assert.rejects(store.updateMembership(identity("owner"), owner, invite("user"), f.version()), denied);
});

test("revocation remains available during license suspension; owner and peer admins are protected", async () => {
    const f = fixture(), store = f.store();
    f.state.entitlements.status = "suspended";
    await assert.rejects(store.updateMembership(identity("admin"), admin, revoke("owner"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("admin"), admin, revoke("admin"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, revoke("owner"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, invite("new"), f.version()), { code: "ENTITLEMENT_INACTIVE" });
    await store.updateMembership(identity("owner"), owner, revoke("admin"), f.version());
    assert.equal(await store.authenticateDevice(identity("admin"), admin), null);
    assert.equal(f.audits.length, 1);
});

test("membership list is device and role scoped and returns no credentials or business resource mappings", async () => {
    const f = fixture(), store = f.store();
    assert.equal((await store.listMembers(identity("owner"), owner)).members.length, 3);
    const list = await store.listMembers(identity("admin"), admin);
    assert.deepEqual(list.members.map(member => member.subject), ["admin", "user"]);
    assert.ok(!JSON.stringify(list).includes("credentialHash"));
    assert.ok(!JSON.stringify(list).includes("fileIds"));
    await assert.rejects(store.listMembers(identity("user"), user), denied);
    await assert.rejects(store.listMembers(identity("user"), pending), { code: "DEVICE_DENIED" });
});

test("expired license during verification, stale version and uncertain write do not authorize enrollment", async () => {
    let f;
    f = fixture({ verify: async ({ intent }) => { f.advance(86400000); return { subject: intent.targetSubject }; } });
    await assert.rejects(f.store().updateMembership(identity("owner"), owner, invite("new"), f.version()), { code: "ENTITLEMENT_INACTIVE" });
    assert.equal(f.writes.length, 0);
    const g = fixture();
    await assert.rejects(g.store().updateMembership(identity("owner"), owner, invite("new"), "2026-11-30T11:00:00.000Z"), stale);
    assert.equal(g.proofs.length, 0);
    g.ambiguous();
    await assert.rejects(g.store().updateMembership(identity("owner"), owner, invite("new"), g.version()),
        error => /verify before retrying/.test(error.message) && !error.message.includes("private provider"));
    assert.equal(g.writes.length, 1);
    assert.equal(g.audits.length, 0);
});

test("revoked or foreign actors and unverified selectors cannot modify membership", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.updateMembership({ ...identity("owner"), environment: "production" }, owner, invite("new"), f.version()), denied);
    await assert.rejects(store.updateMembership(identity("owner"), owner, { ...invite("new"), confirmed: true }, f.version()), denied);
    f.state.memberships[1].status = "revoked";
    await assert.rejects(store.updateMembership(identity("admin"), admin, revoke("user"), f.version()), { code: "DEVICE_DENIED" });
    assert.equal(f.writes.length, 0);
});

test("demotion atomically retires administrator factor and promotion cannot reactivate it", async () => {
    const f = fixture(), store = f.store();
    f.setFactor("admin");
    await store.updateMembership(identity("owner"), owner, assign("admin", "user"), f.version());
    assert.equal(f.factor("admin").status, "revoked");
    assert.equal(f.audits[0].factorRetired, true);
    assert.equal(f.writes[0].length, 3);
    await store.updateMembership(identity("owner"), owner, assign("admin", "admin"), f.version());
    assert.equal(f.factor("admin").status, "revoked");
    assert.equal(f.audits[1].factorRetired, false);
    assert.equal(f.state.memberships[1].role, "admin");
});

test("departure retires factor with membership and devices even during license suspension", async () => {
    const f = fixture();
    f.setFactor("admin");
    f.state.entitlements.status = "suspended";
    await f.store().updateMembership(identity("owner"), owner, revoke("admin"), f.version());
    assert.equal(f.factor("admin").status, "revoked");
    assert.equal(f.state.memberships[1].status, "revoked");
    assert.equal(f.state.devices[1].status, "revoked");
    assert.equal(f.audits[0].factorRetired, true);
});

test("factor version conflict or concurrent creation prevents role mutation and audit", async () => {
    for (const exists of [true, false]) {
        const f = fixture();
        if (exists) f.setFactor("admin");
        f.conflictFactor("admin");
        await assert.rejects(f.store().updateMembership(identity("owner"), owner, assign("admin", "user"), f.version()), stale);
        assert.equal(f.state.memberships[1].role, "admin");
        assert.equal(f.factor("admin").status, "active");
        assert.equal(f.audits.length, 0);
        assert.equal(f.writes.length, 1);
    }
});

test("no-op role assignment preserves active factor and unrelated factors remain untouched", async () => {
    const f = fixture();
    f.setFactor("admin");
    f.setFactor("owner");
    const store = f.store();
    assert.equal((await store.updateMembership(identity("owner"), owner, assign("admin", "admin"), f.version())).changed, false);
    assert.equal(f.factor("admin").status, "active");
    assert.equal(f.writes.length, 0);
    await store.updateMembership(identity("owner"), owner, assign("user", "admin"), f.version());
    assert.equal(f.factor("admin").status, "active");
    assert.equal(f.factor("owner").status, "active");
    assert.equal(f.factor("user"), null);
    assert.equal(f.writes[0][2].currentDocument.exists, false);
});

const enrollmentIntent = { action: "admin.enrollFactor", targetSubject: "admin", deviceId: admin.deviceId };
const finishProof = (challenge, overrides = {}) => ({
    loginProof: "admin", registrationChallenge: challenge.registrationOptions.challenge,
    possessionChallenge: challenge.possessionChallenge,
    registration: { challenge: challenge.registrationOptions.challenge },
    assertion: { challenge: challenge.possessionChallenge }, ...overrides,
});
test("owner authorizes exact approved administrator device; target proves identity and possession before atomic install", async () => {
    const f = fixture(), store = f.store(), version = f.version();
    const challenge = await store.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, version);
    assert.deepEqual(f.proofs[0], { identity: identity("owner"), actorDeviceId: owner.deviceId, intent: enrollmentIntent, version });
    assert.equal(f.factor("admin"), null);
    const result = await store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, version, finishProof(challenge));
    assert.equal(result.enrolled, true);
    assert.equal(f.factor("admin").status, "active");
    assert.equal(f.factor("admin").counter, 1);
    assert.equal(f.audits[0].action, "admin.enrollFactor");
    assert.equal(f.audits[0].targetDeviceId, admin.deviceId);
    assert.ok(f.state.adminFactorGeneration);
    await assert.rejects(store.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, f.version()), denied);
});

test("admin enrollment denies nonowner approval, wrong target device and missing owner proof", async () => {
    const f = fixture(), store = f.store();
    await assert.rejects(store.beginAdminEnrollment(identity("admin"), admin, enrollmentIntent, f.version()), denied);
    await assert.rejects(store.beginAdminEnrollment(identity("owner"), owner, { ...enrollmentIntent, deviceId: user.deviceId }, f.version()), denied);
    const g = fixture({ proof: async () => false });
    await assert.rejects(g.store().beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, g.version()), denied);
    assert.equal(f.writes.length + g.writes.length, 0);
});

test("admin enrollment binds Google identity, both devices, revision and one-use signed possession", async () => {
    const f = fixture(), store = f.store(), version = f.version();
    const c = await store.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, version);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, version, finishProof(c, { loginProof: "user" })), denied);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), user, owner.deviceId, version, finishProof(c)), denied);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, user.deviceId, version, finishProof(c)), denied);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, version, finishProof(c, { assertion: {} })), denied);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, version, finishProof(c)), denied);
    assert.equal(f.writes.length, 0);
});

test("admin enrollment rejects expired approval, intervening demotion and retired key reuse", async () => {
    const f = fixture(), store = f.store();
    const c = await store.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, f.version());
    f.advance(300000);
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, f.version(), finishProof(c)), denied);
    const g = fixture(), s = g.store(), v = g.version();
    const d = await s.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, v);
    await s.updateMembership(identity("owner"), owner, assign("admin", "user"), v);
    await assert.rejects(s.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, v, finishProof(d)), stale);
    const h = fixture(), t = h.store();
    h.setFactor("admin", "revoked");
    const e = await t.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, h.version());
    await assert.rejects(t.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, h.version(),
        finishProof(e, { registration: { challenge: e.registrationOptions.challenge, id: "AQ" } })), denied);
    assert.equal(h.factor("admin").status, "revoked");
    assert.equal(h.writes.length, 0);
});

test("admin enrollment concurrent factor creation prevents atomic install and audit", async () => {
    const f = fixture(), store = f.store();
    const c = await store.beginAdminEnrollment(identity("owner"), owner, enrollmentIntent, f.version());
    f.conflictFactor("admin");
    await assert.rejects(store.finishAdminEnrollment(identity("admin"), admin, owner.deviceId, f.version(), finishProof(c)), stale);
    assert.equal(f.audits.length, 0);
    assert.equal(f.state.adminFactorGeneration, undefined);
    assert.equal(f.factor("admin").id, "AQ");
});
