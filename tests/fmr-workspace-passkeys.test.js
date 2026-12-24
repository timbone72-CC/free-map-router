"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, createHash, randomBytes, sign } = require("node:crypto");
const { ORIGINS } = require("../fmr-google-authorization.js");
const { createWorkspacePasskeys, createFirestorePasskeyStore } = require("../fmr-workspace-passkeys.js");
const { createPrivilegedProofService } = require("../fmr-privileged-proof.js");

const identity = { environment: "candidate", workspaceId: "first", subject: "owner" };
const origin = ORIGINS.candidate, rpID = new URL(origin).hostname;
const start = Date.parse("2026-11-30T12:00:00Z");
const version = new Date(start).toISOString();
const hash = value => createHash("sha256").update(value).digest();
const b64 = value => Buffer.from(value).toString("base64url");
const denied = { code: "PASSKEY_DENIED" };
const unavailable = { code: "PASSKEY_UNAVAILABLE" };
const nonce = () => b64(randomBytes(32));

// Construct a synthetic ES256 authenticator solely for tests. Production
// verification uses the actual pinned SimpleWebAuthn library, not this code.
function authenticator() {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = publicKey.export({ format: "jwk" });
    const cose = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(jwk.x, "base64url"),
        Buffer.from("225820", "hex"), Buffer.from(jwk.y, "base64url")]);
    const id = randomBytes(32), idString = b64(id);
    function clientData(type, challenge, website = origin, extra = {}) {
        return Buffer.from(JSON.stringify({ type, challenge, origin: website, crossOrigin: false, ...extra }));
    }
    function authData(flags, count, domain) {
        const tail = Buffer.alloc(5);
        tail[0] = flags;
        tail.writeUInt32BE(count, 1);
        return Buffer.concat([hash(domain), tail]);
    }
    const outer = response => ({ id: idString, rawId: idString, type: "public-key", response, clientExtensionResults: {} });
    function register(challenge, { website = origin, domain = rpID, flags = 0x45, extra = {} } = {}) {
        const data = Buffer.concat([authData(flags, 0, domain), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
        // Fixed CBOR map: fmt=none, attStmt={}, authData=<bytes>.
        const attestation = Buffer.concat([Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746158", "hex"),
            Buffer.from([data.length]), data]);
        return outer({ clientDataJSON: b64(clientData("webauthn.create", challenge, website, extra)),
            attestationObject: b64(attestation) });
    }
    function assertKey(challenge, count = 1, { website = origin, domain = rpID, flags = 0x05, extra = {}, wrongKey = false } = {}) {
        const client = clientData("webauthn.get", challenge, website, extra), data = authData(flags, count, domain);
        const key = wrongKey ? generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey : privateKey;
        const signature = sign("sha256", Buffer.concat([data, hash(client)]), key);
        return outer({ clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature) });
    }
    return { register, assertKey, id: idString };
}
function fixture() {
    const device = authenticator();
    let factor = null, currentVersion = version, serial = 0;
    const writes = [];
    const factors = {
        async read(who) {
            return who.environment === identity.environment && who.workspaceId === identity.workspaceId &&
                who.subject === identity.subject && factor ? { factor: structuredClone(factor), version: currentVersion } : null;
        },
        async advance(who, expected, next) {
            if (!factor || expected !== currentVersion) return false;
            writes.push(next);
            factor = structuredClone(next);
            currentVersion = new Date(start + ++serial * 1000).toISOString();
            return true;
        },
    };
    const passkeys = createWorkspacePasskeys({ environment: "candidate", factors });
    async function enroll() {
        const challenge = nonce();
        factor = await passkeys.verifyRegistration(identity, challenge, device.register(challenge));
        return factor;
    }
    return { device, passkeys, factors, enroll, writes, factor: () => factor, revoke: () => {
        factor = { ...factor, status: "revoked" }; currentVersion = new Date(start + ++serial * 1000).toISOString();
    } };
}

test("real registration verification pins origin, RP, user verification and credential public key; no storage write", async () => {
    const f = fixture(), challenge = nonce();
    const options = await f.passkeys.registrationOptions(identity, challenge);
    assert.equal(options.challenge, challenge);
    assert.equal(options.rp.id, rpID);
    assert.equal(options.authenticatorSelection.userVerification, "required");
    assert.equal(options.attestation, "none");
    const factor = await f.passkeys.verifyRegistration(identity, challenge, f.device.register(challenge));
    assert.equal(factor.id, f.device.id);
    assert.equal(factor.counter, 0);
    assert.equal(factor.deviceType, "singleDevice");
    assert.ok(factor.publicKey.length > 40);
    assert.equal(f.factor(), null);
    assert.equal(f.writes.length, 0);
    await assert.rejects(f.passkeys.authenticationOptions(identity, challenge), denied);
});

test("registration rejects wrong origin, RP hash, challenge, missing UV and cross-origin ceremony", async () => {
    const f = fixture(), challenge = nonce();
    for (const response of [
        f.device.register(challenge, { website: ORIGINS.production }),
        f.device.register(challenge, { domain: "example.com" }),
        f.device.register(nonce()),
        f.device.register(challenge, { flags: 0x41 }),
        f.device.register(challenge, { extra: { crossOrigin: true, topOrigin: "https://example.com" } }),
    ]) await assert.rejects(f.passkeys.verifyRegistration(identity, challenge, response), denied);
    assert.equal(f.writes.length, 0);
});

test("real assertion verifies ES256 signature and commits the counter only for the enrolled passkey", async () => {
    const f = fixture(), factor = await f.enroll(), challenge = nonce();
    const options = await f.passkeys.authenticationOptions(identity, challenge);
    assert.equal(options.challenge, challenge);
    assert.equal(options.rpId, rpID);
    assert.equal(options.userVerification, "required");
    assert.equal(options.allowCredentials[0].id, factor.id);
    assert.equal(await f.passkeys.verifyAssertion({ identity, challenge, assertion: f.device.assertKey(challenge) }), true);
    assert.equal(f.factor().counter, 1);
    assert.equal(f.writes.length, 1);
    await assert.rejects(f.passkeys.verifyAssertion({ identity, challenge, assertion: f.device.assertKey(challenge) }), denied);
});

test("assertion rejects invalid signature, changed challenge, foreign origin/RP, absent UV and mismatched user handle", async () => {
    const f = fixture(); await f.enroll();
    const challenge = nonce(), valid = f.device.assertKey(challenge);
    for (const assertion of [
        f.device.assertKey(challenge, 1, { wrongKey: true }),
        f.device.assertKey(nonce()),
        f.device.assertKey(challenge, 1, { website: ORIGINS.production }),
        f.device.assertKey(challenge, 1, { domain: "example.com" }),
        f.device.assertKey(challenge, 1, { flags: 0x01 }),
        f.device.assertKey(challenge, 1, { extra: { crossOrigin: true } }),
        { ...valid, response: { ...valid.response, userHandle: b64(randomBytes(32)) } },
        { ...valid, id: b64(randomBytes(32)), rawId: b64(randomBytes(32)) },
        { verified: true },
    ]) await assert.rejects(f.passkeys.verifyAssertion({ identity, challenge, assertion }), denied);
    assert.equal(f.writes.length, 0);
});

test("unknown, foreign or revoked factor cannot authorize; counter commit conflicts fail closed", async () => {
    const f = fixture(); await f.enroll();
    const challenge = nonce(), assertion = f.device.assertKey(challenge);
    await assert.rejects(f.passkeys.verifyAssertion({ identity: { ...identity, subject: "other" }, challenge, assertion }), denied);
    await assert.rejects(f.passkeys.verifyAssertion({ identity: { ...identity, workspaceId: "other" }, challenge, assertion }), denied);
    f.factors.advance = async () => false;
    await assert.rejects(f.passkeys.verifyAssertion({ identity, challenge, assertion }), denied);
    f.revoke();
    await assert.rejects(f.passkeys.verifyAssertion({ identity, challenge, assertion }), denied);
    assert.equal(f.writes.length, 0);
});

test("zero-counter passkey still requires conditional persistence; concurrent assertion cannot both advance one factor version", async () => {
    const f = fixture(); await f.enroll();
    const challenge = nonce();
    const results = await Promise.allSettled([1, 2].map(() => f.passkeys.verifyAssertion({
        identity, challenge, assertion: f.device.assertKey(challenge, 0),
    })));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(f.writes.length, 1);
    assert.equal(f.factor().counter, 0);
});

test("actual signed assertion integrates with the single-use administrator challenge service", async () => {
    const f = fixture(); await f.enroll();
    const token = b64(randomBytes(32)), credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: b64(randomBytes(32)) };
    const data = new Map();
    const service = createPrivilegedProofService({ environment: "candidate", clock: () => start,
        sessions: { authenticate: async () => ({ ...identity, deviceId: credential.deviceId }) },
        workspaceStore: { listMembers: async () => ({ version, members: [{ subject: "owner", role: "owner", status: "active" }] }) },
        store: {
            create: async (key, record) => { data.set(key, { record, version }); return true; },
            read: async key => data.get(key) ?? null,
            consume: async key => data.delete(key),
        }, verifyAssertion: f.passkeys.verifyAssertion });
    const intent = { action: "member.revoke", targetSubject: "employee", reason: "departure" };
    const expected = { identity, actorDeviceId: credential.deviceId, intent, version };
    const { challenge } = await service.begin(token, credential, intent, version);
    const proof = { challenge, assertion: f.device.assertKey(challenge) };
    assert.equal(await service.verify(token, credential, expected, proof), true);
    await assert.rejects(service.verify(token, credential, expected, proof), { code: "PRIVILEGED_PROOF_DENIED" });
    assert.equal(f.factor().counter, 1);
});

test("Firestore factor read and conditional counter update are identity scoped; no direct registration setter", async () => {
    const f = fixture(), factor = await f.enroll();
    const requests = [];
    const store = createFirestorePasskeyStore({ environment: "candidate", request: async options => {
        requests.push(options);
        const url = new URL(options.url), name = url.pathname.slice("/v1/".length);
        return { name, updateTime: version, fields: options.data?.fields ?? { factor: { stringValue: JSON.stringify(factor) } } };
    } });
    const row = await store.read(identity);
    assert.deepEqual(row, { factor, version });
    assert.equal(await store.advance(identity, version, { ...factor, counter: 1 }), true);
    assert.deepEqual(Object.keys(store).sort(), ["advance", "read"]);
    assert.match(requests[0].url, /\/fmr_candidate_admin_passkeys\/[a-f0-9]{64}$/);
    assert.match(requests[1].url, /currentDocument\.updateTime=/);
    await assert.rejects(store.read({ ...identity, subject: "other" }), unavailable);
    const conflict = createFirestorePasskeyStore({ environment: "candidate", request: async () => {
        throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } };
    } });
    assert.equal(await conflict.advance(identity, version, factor), false);
});


const { createOwnerBootstrapProof, ownerRecoveryDocumentPath, recoveryCodeHash } = require("../fmr-owner-bootstrap.js");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { passkeyDocumentPath } = require("../fmr-workspace-passkeys.js");

function bootstrapFixture({ enabled = true, approved = true, allowance = 1 } = {}) {
    const f = fixture(), secret = nonce(), deviceCredential = {
        deviceId: "00000000-0000-4000-8000-000000000001", secret: nonce(),
    };
    const sibling = { deviceId: "00000000-0000-4000-8000-000000000002", secret: nonce() };
    const state = {
        workspace: { schemaVersion: 1, environment: "candidate", workspaceId: "first", ownerSubject: "owner", status: "active" },
        memberships: [{ workspaceId: "first", subject: "owner", role: "owner", status: "active" }],
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId: "folder",
            fileIds: Object.fromEntries(FILE_KINDS.map(kind => [kind, "file-" + kind])) },
        devices: [deviceCredential, sibling].map((item, i) => ({
            deviceId: item.deviceId, subject: "owner", label: "Pending " + i,
            status: "pending", credentialHash: hash(item.secret).toString("hex"), createdAt: start, changedAt: start,
        })),
        entitlements: { schemaVersion: 1, status: "active", userAllowance: 1, deviceAllowance: allowance,
            expiresAt: start + 86400000, features: ["routing"] },
    };
    const root = "projects/free-map-router/databases/fmr-auth/documents", name = root + "/fmr_workspaces/candidate-first";
    const challengeRows = new Map(), docs = new Map(), commits = [];
    let time = start, currentVersion = version, conflict = false, ambiguous = false;
    const bootstrap = createOwnerBootstrapProof({
        environment: "candidate", approval: approved ? { identity, deviceId: deviceCredential.deviceId, version,
            secretHash: hash(secret).toString("hex"), expiresAt: start + 600000 } : null,
        verifyIdentity: async proof => proof === "verified-owner" ? { ...identity } : null,
        passkeys: f.passkeys, clock: () => time,
        store: {
            async create(key, record) {
                if (challengeRows.has(key)) return false;
                challengeRows.set(key, { record, version });
                return true;
            },
            async read(key) { return challengeRows.get(key) ?? null; },
            async consume(key, expected) {
                if (challengeRows.get(key)?.version !== expected) return false;
                return challengeRows.delete(key);
            },
        },
    });
    const request = async options => {
        if (options.method === "GET") {
            assert.equal(options.url, "https://firestore.googleapis.com/v1/" + name);
            return { name, updateTime: currentVersion, fields: { state: { stringValue: JSON.stringify(state) } } };
        }
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + root + ":commit");
        const writes = options.data.writes;
        commits.push(writes);
        if (conflict || writes[0].currentDocument.updateTime !== currentVersion ||
            writes.slice(1).some(write => docs.has(write.update.name))) {
            throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } };
        }
        assert.equal(writes.length, 4);
        assert.equal(writes[0].update.name, name);
        assert.ok(writes.slice(1).every(write => write.currentDocument.exists === false));
        Object.assign(state, JSON.parse(writes[0].update.fields.state.stringValue));
        for (const write of writes.slice(1)) docs.set(write.update.name, write.update.fields);
        currentVersion = new Date(start + 1000).toISOString();
        if (ambiguous) throw Error("private provider error");
        return { commitTime: currentVersion, writeResults: writes.map(() => ({ updateTime: currentVersion })) };
    };
    const store = createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => time,
        allowDeviceRegistration: enabled, verifyOwnerBootstrap: bootstrap.verify });
    const context = { identity, deviceId: deviceCredential.deviceId, version };
    async function ceremony() {
        const issued = await bootstrap.begin(context, secret, "verified-owner");
        const registrationChallenge = issued.registrationOptions.challenge;
        return { secret, loginProof: "verified-owner", registrationChallenge, possessionChallenge: issued.possessionChallenge,
            registration: f.device.register(registrationChallenge), assertion: f.device.assertKey(issued.possessionChallenge) };
    }
    const complete = proof => store.bootstrapOwnerDevice(identity, deviceCredential, version, proof);
    return { ...f, bootstrap, store, context, secret, state, docs, commits, challengeRows, deviceCredential, sibling,
        ceremony, complete, advance: ms => { time += ms; }, conflict: () => { conflict = true; },
        ambiguous: () => { ambiguous = true; }, currentVersion: () => currentVersion };
}

test("controlled first-device ceremony verifies actual possession and atomically installs device, factor, eight recovery hashes and audit", async () => {
    const f = bootstrapFixture(), proof = await f.ceremony();
    assert.equal(await f.store.authenticateDevice(identity, f.deviceCredential), null);
    const result = await f.complete(proof);
    assert.equal(result.device.status, "approved");
    assert.equal(result.device.deviceId, f.deviceCredential.deviceId);
    assert.equal(result.recoveryCodes.length, 8);
    assert.equal(new Set(result.recoveryCodes).size, 8);
    assert.equal(f.challengeRows.size, 0);
    assert.equal(f.commits.length, 1);
    const root = "projects/free-map-router/databases/fmr-auth/documents/";
    const factor = JSON.parse(f.docs.get(root + passkeyDocumentPath(identity)).factor.stringValue);
    assert.equal(factor.id, f.device.id);
    assert.equal(factor.counter, 1);
    const recovery = JSON.parse(f.docs.get(root + ownerRecoveryDocumentPath(identity)).recovery.stringValue);
    assert.deepEqual(recovery.codeHashes, result.recoveryCodes.map(recoveryCodeHash));
    assert.equal(recovery.failedAttempts, 0);
    assert.equal(recovery.cooldownUntil, 0);
    const serialized = JSON.stringify(f.commits);
    for (const value of [f.secret, f.deviceCredential.secret, ...result.recoveryCodes, proof.registrationChallenge, proof.possessionChallenge]) {
        assert.ok(!serialized.includes(value));
    }
    assert.equal(result.acknowledgmentRequired, true);
    assert.equal(await f.store.authenticateDevice(identity, f.deviceCredential), null);
    await assert.rejects(f.store.authorizeLicensedAction(identity, f.deviceCredential, { action: "route.build" }), { code: "DEVICE_DENIED" });
    assert.equal(await f.store.authenticateDevice(identity, f.sibling), null);
    assert.equal(f.state.devices[1].status, "revoked");
    await assert.rejects(f.complete(proof), { code: "WORKSPACE_POLICY_STALE" });
    await assert.rejects(f.store.bootstrapOwnerDevice(identity, f.sibling, f.currentVersion(), proof), { code: "DEVICE_DENIED" });
});

test("private approval cannot be substituted by Google login, another device, workspace, version or absent approval", async () => {
    const f = bootstrapFixture();
    for (const [context, secret, proof] of [
        [f.context, nonce(), "verified-owner"],
        [f.context, f.secret, "unverified"],
        [{ ...f.context, deviceId: f.sibling.deviceId }, f.secret, "verified-owner"],
        [{ ...f.context, identity: { ...identity, workspaceId: "other" } }, f.secret, "verified-owner"],
        [{ ...f.context, version: new Date(start + 1000).toISOString() }, f.secret, "verified-owner"],
    ]) await assert.rejects(f.bootstrap.begin(context, secret, proof), { code: "OWNER_BOOTSTRAP_DENIED" });
    const g = bootstrapFixture({ approved: false });
    await assert.rejects(g.ceremony(), { code: "OWNER_BOOTSTRAP_DENIED" });
    assert.equal(f.challengeRows.size, 0);
    assert.equal(f.commits.length, 0);
});

test("no enrollment with invalid pending credential, disabled store, expired approval or existing trusted-device history", async () => {
    const f = bootstrapFixture(), proof = await f.ceremony();
    await assert.rejects(f.store.bootstrapOwnerDevice(identity, { ...f.deviceCredential, secret: nonce() }, version, proof), { code: "DEVICE_DENIED" });
    f.state.devices[1].status = "revoked";
    await assert.rejects(f.complete(proof), { code: "DEVICE_DENIED" });
    const g = bootstrapFixture({ enabled: false });
    await assert.rejects(g.complete(await g.ceremony()), { code: "DEVICE_DENIED" });
    const h = bootstrapFixture(), expired = await h.ceremony();
    h.advance(300000);
    await assert.rejects(h.complete(expired), { code: "DEVICE_DENIED" });
    assert.equal(h.commits.length, 0);
});

test("new-key possession is mandatory; altered registration/possession challenge cannot grant device access", async () => {
    const f = bootstrapFixture(), proof = await f.ceremony();
    await assert.rejects(f.complete({ ...proof, possessionChallenge: nonce() }), { code: "DEVICE_DENIED" });
    assert.equal(f.challengeRows.size, 1);
    await assert.rejects(f.complete({ ...proof, assertion: f.device.assertKey(proof.possessionChallenge, 1, { wrongKey: true }) }), { code: "DEVICE_DENIED" });
    assert.equal(f.challengeRows.size, 0);
    assert.equal(f.commits.length, 0);
    await assert.rejects(f.complete(proof), { code: "DEVICE_DENIED" });
});

test("first-device enrollment denies expired entitlement and does not consume challenge or persist new credentials", async () => {
    const f = bootstrapFixture(), proof = await f.ceremony();
    f.state.entitlements.expiresAt = start;
    await assert.rejects(f.complete(proof), { code: "ENTITLEMENT_INACTIVE" });
    assert.equal(f.commits.length, 0);
    assert.equal(f.challengeRows.size, 1);
});

test("concurrent owner enrollment cannot issue two initial recovery sets or passkeys", async () => {
    const f = bootstrapFixture(), a = await f.ceremony(), b = await f.ceremony();
    const results = await Promise.allSettled([f.complete(a), f.complete(b)]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(f.docs.size, 3);
    assert.equal(f.state.devices.filter(device => device.status === "approved").length, 1);
});

test("conditional or ambiguous bootstrap commit fails closed without returning recovery codes or retrying", async () => {
    const f = bootstrapFixture(), proof = await f.ceremony();
    f.conflict();
    await assert.rejects(f.complete(proof), { code: "WORKSPACE_POLICY_STALE" });
    assert.equal(f.commits.length, 1);
    assert.equal(f.state.devices[0].status, "pending");
    assert.equal(f.docs.size, 0);
    const g = bootstrapFixture(), second = await g.ceremony();
    g.ambiguous();
    await assert.rejects(g.complete(second), /Workspace metadata unavailable/);
    assert.equal(g.commits.length, 1);
    assert.equal(g.state.devices[0].status, "approved");
    assert.equal(g.docs.size, 3);
    await assert.rejects(g.complete(second), { code: "WORKSPACE_POLICY_STALE" });
});


const { createOwnerRecoveryProof, COOLDOWN_MS } = require("../fmr-owner-recovery.js");

async function recoveryFixture(hostEnvironment = "candidate") {
    const original = bootstrapFixture();
    const initial = await original.complete(await original.ceremony());
    const state = structuredClone(original.state), docs = new Map(), commits = [];
    // This recovery fixture starts from a previously acknowledged enrollment.
    delete state.ownerDelivery;
    const root = "projects/free-map-router/databases/fmr-auth/documents/";
    const workspaceName = root + "fmr_workspaces/candidate-first";
    const recoveryName = root + ownerRecoveryDocumentPath(identity), factorName = root + passkeyDocumentPath(identity);
    let time = start + 2000, serial = 2, workspaceVersion = new Date(time).toISOString();
    for (const [name, fields] of original.docs) docs.set(name, { name, fields: structuredClone(fields), updateTime: workspaceVersion });
    const replacement = { deviceId: "00000000-0000-4000-8000-000000000003", secret: nonce() };
    state.devices.push({ deviceId: replacement.deviceId, subject: "owner", label: "Replacement", status: "pending",
        credentialHash: hash(replacement.secret).toString("hex"), createdAt: time, changedAt: time });
    // Preserve another member's approved device while replacing the owner.
    state.memberships.push({ workspaceId: "first", subject: "employee", role: "user", status: "active" });
    state.entitlements.userAllowance = 2;
    state.entitlements.deviceAllowance = 2;
    const employee = { deviceId: "00000000-0000-4000-8000-000000000004", secret: nonce() };
    state.devices.push({ deviceId: employee.deviceId, subject: "employee", label: "Employee", status: "approved",
        credentialHash: hash(employee.secret).toString("hex"), createdAt: time, changedAt: time });
    const challengeRows = new Map(), device = authenticator();
    const ceremonyHost = { website: ORIGINS[hostEnvironment], domain: new URL(ORIGINS[hostEnvironment]).hostname };
    const passkeys = createWorkspacePasskeys({ environment: "candidate", hostEnvironment, factors: fixture().factors });
    let ambiguousFinal = false, rejectFinal = false;
    const request = async options => {
        if (options.method === "GET") {
            const name = new URL(options.url).pathname.slice("/v1/".length);
            if (name === workspaceName) return { name, updateTime: workspaceVersion,
                fields: { state: { stringValue: JSON.stringify(state) } } };
            if (docs.has(name)) return structuredClone(docs.get(name));
            throw { response: { data: { error: { status: "NOT_FOUND" } } } };
        }
        if (options.method === "PATCH") {
            const url = new URL(options.url), name = url.pathname.slice("/v1/".length);
            const prior = docs.get(name);
            if (!prior || prior.updateTime !== url.searchParams.get("currentDocument.updateTime"))
                throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } };
            const next = { name, fields: structuredClone(options.data.fields), updateTime: new Date(start + ++serial * 1000).toISOString() };
            docs.set(name, next);
            return structuredClone(next);
        }
        assert.equal(options.url, "https://firestore.googleapis.com/v1/" + root.slice(0, -1) + ":commit");
        const writes = options.data.writes;
        commits.push(structuredClone(writes));
        const conflict = () => { throw { response: { data: { error: { status: "FAILED_PRECONDITION" } } } }; };
        for (const write of writes) {
            const name = write.update?.name ?? write.verify;
            const current = name === workspaceName ? workspaceVersion : docs.get(name)?.updateTime;
            if (write.currentDocument.exists === false ? current !== undefined : current !== write.currentDocument.updateTime) conflict();
        }
        if (writes.length === 5 && rejectFinal) conflict();
        const stamp = new Date(start + ++serial * 1000).toISOString();
        for (const write of writes) {
            if (!write.update) continue;
            const { name, fields } = write.update;
            if (name === workspaceName) {
                for (const key of Object.keys(state)) delete state[key];
                Object.assign(state, JSON.parse(fields.state.stringValue));
                workspaceVersion = stamp;
            } else docs.set(name, { name, fields: structuredClone(fields), updateTime: stamp });
        }
        if (writes.length === 5 && ambiguousFinal) throw Error("private transport error");
        return { commitTime: stamp, writeResults: writes.map(write => write.verify ? {} : { updateTime: stamp }) };
    };
    const makeStore = () => createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => time,
        allowDeviceRegistration: true, ownerRecovery: createOwnerRecoveryProof({
            environment: "candidate", verifyIdentity: async proof => proof === "verified-owner" ? { ...identity } : null,
            passkeys, clock: () => time, store: challengeStore,
        }), ownerDelivery: createOwnerDeliveryProof({ environment: "candidate", verifyIdentity: async proof =>
            proof === "verified-owner" ? { ...identity } : null, passkeys, clock: () => time, store: challengeStore }) });
    const challengeStore = {
        async create(key, record) { if (challengeRows.has(key)) return false; challengeRows.set(key, { record, version }); return true; },
        async read(key) { return challengeRows.get(key) ?? null; },
        async consume(key, expected) {
            if (challengeRows.get(key)?.version !== expected) return false;
            return challengeRows.delete(key);
        },
    };
    const recovery = createOwnerRecoveryProof({ environment: "candidate", verifyIdentity: async proof =>
        proof === "verified-owner" ? { ...identity } : null, passkeys, clock: () => time, store: challengeStore });
    async function ceremony() {
        const context = { identity, deviceId: replacement.deviceId, version: workspaceVersion };
        const issued = await recovery.begin(context, "verified-owner");
        const registrationChallenge = issued.registrationOptions.challenge;
        assert.equal(issued.rpID, ceremonyHost.domain);
        assert.equal(issued.registrationOptions.rp.id, ceremonyHost.domain);
        return { loginProof: "verified-owner", registrationChallenge, possessionChallenge: issued.possessionChallenge,
            registration: device.register(registrationChallenge, ceremonyHost), assertion: device.assertKey(issued.possessionChallenge, 1, ceremonyHost) };
    }
    const complete = (code, proof, store = makeStore()) => store.recoverOwnerDevice(identity, replacement, workspaceVersion, code, proof);
    return { state, docs, commits, device, replacement, employee, original, initial, recoveryName, factorName, ceremony, request, clock: () => time,
        workspaceVersion: () => workspaceVersion,
        complete, makeStore, challengeRows, ceremonyHost, advance: ms => { time += ms; },
        recoveryRecord: () => JSON.parse(docs.get(recoveryName).fields.recovery.stringValue),
        reject: () => { rejectFinal = true; }, ambiguous: () => { ambiguousFinal = true; } };
}

test("owner recovery replaces devices and passkey at license capacity, rotates all codes and queues notification atomically", async () => {
    const f = await recoveryFixture(), proof = await f.ceremony(), oldCode = f.initial.recoveryCodes[0];
    const result = await f.complete(oldCode, proof);
    assert.equal(result.device.deviceId, f.replacement.deviceId);
    assert.equal(result.recoveryCodes.length, 8);
    assert.equal(result.notificationPending, true);
    assert.equal(f.commits.length, 2);
    assert.equal(f.commits[1].length, 5);
    assert.equal(f.state.devices.find(row => row.deviceId === f.original.deviceCredential.deviceId).status, "revoked");
    assert.equal(await f.makeStore().authenticateDevice(identity, f.original.deviceCredential), null);
    assert.equal(result.acknowledgmentRequired, true);
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    assert.equal((await f.makeStore().authenticateDevice({ ...identity, subject: "employee" }, f.employee)).status, "approved");
    assert.deepEqual(f.recoveryRecord().codeHashes, result.recoveryCodes.map(recoveryCodeHash));
    assert.equal(f.recoveryRecord().failedAttempts, 0);
    assert.ok(!f.recoveryRecord().codeHashes.includes(recoveryCodeHash(oldCode)));
    assert.equal(JSON.parse(f.docs.get(f.factorName).fields.factor.stringValue).id, f.device.id);
    const notification = [...f.docs.values()].find(doc => doc.fields.notification);
    assert.equal(JSON.parse(notification.fields.notification.stringValue).status, "pending");
    for (const secret of [...f.initial.recoveryCodes, ...result.recoveryCodes, f.replacement.secret, proof.registrationChallenge]) {
        assert.ok(!JSON.stringify(f.commits).includes(secret));
    }
    await assert.rejects(f.complete(oldCode, proof), { code: "DEVICE_DENIED" });
});

test("five failed recovery attempts persist across reconstructed services and cooldown expires after fifteen minutes", async () => {
    const f = await recoveryFixture(), proof = await f.ceremony();
    for (let count = 1; count <= 5; count++) {
        await assert.rejects(f.complete("bad code", proof), { code: "DEVICE_DENIED" });
        assert.equal(f.recoveryRecord().failedAttempts, count);
    }
    const count = f.commits.length;
    await assert.rejects(f.complete(f.initial.recoveryCodes[0], proof), { code: "OWNER_RECOVERY_COOLDOWN" });
    assert.equal(f.commits.length, count);
    f.advance(COOLDOWN_MS);
    await assert.rejects(f.complete("bad code", await f.ceremony()), { code: "DEVICE_DENIED" });
    assert.equal(f.recoveryRecord().failedAttempts, 1);
    assert.equal(f.recoveryRecord().cooldownUntil, 0);
});

test("unverified owner proof cannot consume attempts or grant recovery", async () => {
    const f = await recoveryFixture(), proof = await f.ceremony();
    await assert.rejects(f.complete(f.initial.recoveryCodes[0], { ...proof, loginProof: "unverified" }), { code: "DEVICE_DENIED" });
    assert.equal(f.commits.length, 0);
    assert.equal(f.recoveryRecord().failedAttempts, 0);
});

test("valid recovery code alone cannot replace an owner without signed new-key possession", async () => {
    const f = await recoveryFixture(), proof = await f.ceremony();
    await assert.rejects(f.complete(f.initial.recoveryCodes[0], {
        ...proof, assertion: f.device.assertKey(proof.possessionChallenge, 1, { wrongKey: true }),
    }), { code: "DEVICE_DENIED" });
    assert.equal(f.commits.length, 1);
    assert.equal(f.recoveryRecord().failedAttempts, 1);
    assert.equal(f.challengeRows.size, 0);
    assert.equal((await f.makeStore().authenticateDevice(identity, f.original.deviceCredential)).status, "approved");
});

test("concurrent recovery attempts cannot both rotate credentials or issue recovery sets", async () => {
    const f = await recoveryFixture(), a = await f.ceremony(), b = await f.ceremony();
    const results = await Promise.allSettled([f.complete(f.initial.recoveryCodes[0], a), f.complete(f.initial.recoveryCodes[1], b)]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(f.state.devices.filter(row => row.subject === "owner" && row.status === "approved").length, 1);
    assert.equal([...f.docs.values()].filter(doc => doc.fields.notification).length, 1);
});

test("recovery transaction conflict or unknown result never returns codes or blindly retries", async () => {
    const f = await recoveryFixture(), proof = await f.ceremony();
    f.reject();
    await assert.rejects(f.complete(f.initial.recoveryCodes[0], proof), { code: "WORKSPACE_POLICY_STALE" });
    assert.equal(f.commits.length, 2);
    assert.equal((await f.makeStore().authenticateDevice(identity, f.original.deviceCredential)).status, "approved");
    const g = await recoveryFixture(), second = await g.ceremony();
    g.ambiguous();
    await assert.rejects(g.complete(g.initial.recoveryCodes[0], second), /Workspace metadata unavailable/);
    assert.equal(g.commits.length, 2);
    assert.equal(await g.makeStore().authenticateDevice(identity, g.replacement), null);
    assert.equal([...g.docs.values()].filter(doc => doc.fields.notification).length, 1);
});


const { createOwnerDeliveryProof } = require("../fmr-owner-delivery.js");

async function deliveryFixture(hostEnvironment = "candidate") {
    const f = await recoveryFixture(hostEnvironment);
    const result = await f.complete(f.initial.recoveryCodes[0], await f.ceremony());
    let counter = 1;
    const issue = async (action, loginProof = "verified-owner", credential = f.replacement) => {
        const issued = await f.makeStore().beginOwnerDelivery(identity, credential, action, loginProof);
        assert.equal(issued.options.rpId, f.ceremonyHost.domain);
        return { version: issued.version, proof: { loginProof, challenge: issued.options.challenge,
            assertion: f.device.assertKey(issued.options.challenge, ++counter, f.ceremonyHost) } };
    };
    const finish = (action, issued, savedCode = null, credential = f.replacement) =>
        f.makeStore().finishOwnerDelivery(identity, credential, action, issued.version, issued.proof, savedCode);
    return { ...f, result, issue, finish };
}

test("owner access stays restricted until fresh signed acknowledgment of a delivered recovery code", async () => {
    const f = await deliveryFixture();
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    await assert.rejects(f.makeStore().authorizeLicensedAction(identity, f.replacement, { action: "route.build" }), { code: "DEVICE_DENIED" });
    const issued = await f.issue("acknowledge");
    const result = await f.finish("acknowledge", issued, f.result.recoveryCodes[0]);
    assert.equal(result.acknowledgmentRequired, false);
    assert.equal(Object.hasOwn(result, "recoveryCodes"), false);
    assert.equal(Object.hasOwn(f.state, "ownerDelivery"), false);
    assert.equal((await f.makeStore().authenticateDevice(identity, f.replacement)).status, "approved");
    assert.equal((await f.makeStore().authorizeLicensedAction(identity, f.replacement, { action: "route.build" })).role, "owner");
    assert.deepEqual(f.recoveryRecord().codeHashes, f.result.recoveryCodes.map(recoveryCodeHash));
    await assert.rejects(f.finish("acknowledge", issued, f.result.recoveryCodes[0]), { code: "WORKSPACE_POLICY_STALE" });
});

test("code delivery requires verified owner, exact replacement device, current code and action-bound passkey", async () => {
    const f = await deliveryFixture();
    await assert.rejects(f.issue("acknowledge", "unverified"), { code: "OWNER_DELIVERY_DENIED" });
    await assert.rejects(f.issue("acknowledge", "verified-owner", f.original.deviceCredential), { code: "DEVICE_DENIED" });
    const issued = await f.issue("acknowledge");
    await assert.rejects(f.finish("replace", issued), { code: "DEVICE_DENIED" });
    await assert.rejects(f.finish("acknowledge", issued, f.initial.recoveryCodes[0]), { code: "DEVICE_DENIED" });
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    await assert.rejects(f.finish("acknowledge", issued, f.result.recoveryCodes[0]), { code: "DEVICE_DENIED" });
});

test("interrupted delivery can rotate only the unacknowledged set using installed passkey, never restore old access", async () => {
    const f = await deliveryFixture();
    const originalGeneration = f.state.ownerDelivery.generation;
    const replacement = await f.finish("replace", await f.issue("replace"));
    assert.equal(replacement.acknowledgmentRequired, true);
    assert.equal(replacement.recoveryCodes.length, 8);
    assert.notEqual(f.state.ownerDelivery.generation, originalGeneration);
    assert.ok(f.recoveryRecord().codeHashes.every(code => !f.result.recoveryCodes.map(recoveryCodeHash).includes(code)));
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    assert.equal(await f.makeStore().authenticateDevice(identity, f.original.deviceCredential), null);
    await assert.rejects(f.finish("acknowledge", await f.issue("acknowledge"), f.result.recoveryCodes[0]), { code: "DEVICE_DENIED" });
    await f.finish("acknowledge", await f.issue("acknowledge"), replacement.recoveryCodes[0]);
    assert.equal((await f.makeStore().authenticateDevice(identity, f.replacement)).status, "approved");
    await assert.rejects(f.issue("replace"), { code: "DEVICE_DENIED" });
    for (const code of [...f.result.recoveryCodes, ...replacement.recoveryCodes]) assert.ok(!JSON.stringify(f.commits).includes(code));
});

test("concurrent delivery replacements cannot both issue a new recovery set", async () => {
    const f = await deliveryFixture(), a = await f.issue("replace"), b = await f.issue("replace");
    const results = await Promise.allSettled([f.finish("replace", a), f.finish("replace", b)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
});

test("production passkey ceremonies pin canonical origin and RP while retaining workspace identity", async () => {
    const f = fixture(), challenge = nonce();
    const passkeys = createWorkspacePasskeys({ environment: "candidate", hostEnvironment: "production", factors: f.factors });
    const canonical = { website: ORIGINS.production, domain: new URL(ORIGINS.production).hostname };
    const options = await passkeys.registrationOptions(identity, challenge);
    assert.equal(options.rp.id, canonical.domain);
    await assert.rejects(passkeys.verifyRegistration(identity, challenge, f.device.register(challenge)), denied);
    const factor = await passkeys.verifyRegistration(identity, challenge, f.device.register(challenge, canonical));
    assert.equal(factor.environment, "candidate");
    const assertion = nonce();
    await assert.rejects(passkeys.verifyNewAssertion(identity, assertion, f.device.assertKey(assertion), factor), denied);
    const verified = await passkeys.verifyNewAssertion(identity, assertion, f.device.assertKey(assertion, 1, canonical), factor);
    assert.equal(verified.counter, 1);
});

test("production owner recovery and code delivery use canonical RP with existing candidate workspace ownership", async () => {
    const f = await deliveryFixture("production");
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    const replacement = await f.finish("replace", await f.issue("replace"));
    assert.equal(replacement.recoveryCodes.length, 8);
    assert.equal(await f.makeStore().authenticateDevice(identity, f.replacement), null);
    await f.finish("acknowledge", await f.issue("acknowledge"), replacement.recoveryCodes[0]);
    assert.equal((await f.makeStore().authenticateDevice(identity, f.replacement)).status, "approved");
    assert.equal(await f.makeStore().authenticateDevice(identity, f.original.deviceCredential), null);
    assert.equal((await f.makeStore().authenticateDevice({ ...identity, subject: "employee" }, f.employee)).status, "approved");
});

test("existing owner authorizes canonical enrollment with real signed passkeys without changing devices or recovery codes", async () => {
    const { createProductionOwnerPasskeyStore, productionOwnerPasskeyPath } = require("../fmr-workspace-passkeys.js");
    const { createAdminEnrollmentProof } = require("../fmr-admin-enrollment.js");
    const { createWorkspaceDelivery } = require("../fmr-workspace-delivery.js");
    const { createWorkspaceManagement } = require("../fmr-workspace-management.js");
    const f = await recoveryFixture(), old = f.original.deviceCredential, target = f.replacement;
    f.state.devices.find(d => d.deviceId === target.deviceId).status = "approved";
    f.state.entitlements.deviceAllowance = 6;
    const originalState = structuredClone(f.state), originalRecovery = structuredClone(f.docs.get(f.recoveryName));
    const primary = createFirestorePasskeyStore({ environment: "candidate", request: f.request });
    const candidates = createWorkspacePasskeys({ environment: "candidate", factors: primary });
    const additional = createProductionOwnerPasskeyStore({ request: f.request });
    const canonical = createWorkspacePasskeys({ environment: "candidate", hostEnvironment: "production", factors: additional });
    const host = { website: ORIGINS.production, domain: new URL(ORIGINS.production).hostname };
    const rows = new Map(), mailbox = new Map();
    const challenges = {
        async create(k, record) { if (rows.has(k)) return false; rows.set(k, { record, version }); return true; },
        async read(k) { return rows.get(k) ?? null; },
        async consume(k, v) { return rows.get(k)?.version === v && rows.delete(k); },
    };
    const mailStore = {
        async read(k) { return mailbox.get(k) ?? null; },
        async write(k, record, v) { if ((mailbox.get(k)?.version ?? null) !== v) return false; mailbox.set(k, { record, version }); return true; },
        async consume(k, v) { return mailbox.get(k)?.version === v && mailbox.delete(k); },
    };
    const verifyIdentity = async proof => proof === "fresh" ? identity : null;
    const delivery = createWorkspaceDelivery({ environment: "candidate", store: mailStore, clock: f.clock });
    const transition = createWorkspaceDelivery({ environment: "candidate", store: mailStore, clock: f.clock, ownerProduction: true });
    const ceremony = createAdminEnrollmentProof({ environment: "candidate", passkeys: canonical, clock: f.clock,
        store: challenges, verifyIdentity, ownerProduction: true });
    const sessionToken = nonce();
    const manager = (mode, passkeys) => createWorkspaceManagement({
        environment: "candidate", clock: f.clock, passkeys, challengeStore: challenges, delivery,
        sessions: { async authenticate(token, credential) { return token === sessionToken ? { ...identity, deviceId: credential.deviceId } : null; } },
        workspaceOptions: { request: f.request, allowMembershipChanges: true, allowDeviceRegistration: true },
        adminEnrollment: { verifyIdentity, deliver: delivery.deliver },
        ownerProduction: { mode, ceremony, delivery: transition },
    });
    const legacy = manager("authorize", candidates), production = manager("finish", canonical);
    const call = (m, path, credential, input, loginProof) => m.handle("/workspace-auth/manage/" + path,
        { actor: identity, credential, sessionToken, input, loginProof });
    const initialVersion = f.workspaceVersion();
    const intent = { action: "owner.enrollProductionFactor", targetSubject: identity.subject, deviceId: target.deviceId };
    const input = { intent, version: initialVersion };
    await assert.rejects(call(production, "challenge", target, input));
    await assert.rejects(call(production, "admin-enrollment/take", target, {}, "fresh"));
    const issued = await call(legacy, "challenge", old, input);
    const challenge = issued.authenticationOptions.challenge;
    assert.equal(issued.authenticationOptions.rpId, rpID);
    const proof = { challenge, assertion: f.original.device.assertKey(challenge, 2) };
    assert.equal((await call(legacy, "change", old, { ...input, proof })).enrollmentPending, true);
    await assert.rejects(call(legacy, "change", old, { ...input, proof }));
    await assert.rejects(call(legacy, "admin-enrollment/take", target, {}, "fresh"));
    await assert.rejects(call(production, "admin-enrollment/take", target, {}, "expired"));
    await assert.rejects(call(production, "admin-enrollment/take", old, {}, "fresh"));
    const received = await call(production, "admin-enrollment/take", target, {}, "fresh");
    assert.equal(received.rpID, host.domain);
    await assert.rejects(call(production, "admin-enrollment/take", target, {}, "fresh"));
    const fresh = authenticator(), registrationChallenge = received.registrationOptions.challenge;
    const finish = { ownerDeviceId: old.deviceId, version: initialVersion, registrationChallenge,
        possessionChallenge: received.possessionChallenge, registration: fresh.register(registrationChallenge, host),
        assertion: fresh.assertKey(received.possessionChallenge, 1, host) };
    await assert.rejects(call(production, "admin-enrollment/finish", old, finish, "fresh"));
    await assert.rejects(call(production, "admin-enrollment/finish", target, finish, "expired"));
    const result = await call(production, "admin-enrollment/finish", target, finish, "fresh");
    assert.equal(result.enrolled, true);
    await assert.rejects(call(production, "admin-enrollment/finish", target, finish, "fresh"));
    const { adminFactorGeneration, ...preserved } = f.state;
    assert.ok(adminFactorGeneration);
    assert.deepEqual(preserved, originalState);
    assert.deepEqual(f.docs.get(f.recoveryName), originalRecovery);
    assert.equal((await primary.read(identity)).factor.id, f.original.device.id);
    assert.equal((await additional.read(identity)).factor.id, fresh.id);
    const canonicalChallenge = nonce(), legacyChallenge = nonce();
    assert.equal(await canonical.verifyAssertion({ identity, challenge: canonicalChallenge, assertion: fresh.assertKey(canonicalChallenge, 2, host) }), true);
    assert.equal(await candidates.verifyAssertion({ identity, challenge: legacyChallenge, assertion: f.original.device.assertKey(legacyChallenge, 3) }), true);
    await assert.rejects(canonical.verifyAssertion({ identity, challenge: nonce(), assertion: f.original.device.assertKey(nonce(), 4) }));
    assert.equal((await additional.readAdditional(identity)).factor.counter, 2);
    // Existing recovery replaces the original factor, making its companion
    // ineligible without deleting or rewriting the existing recovery set here.
    const previous = await primary.read(identity);
    const replacementKey = authenticator(), rc = nonce();
    const replacementFactor = await candidates.verifyRegistration(identity, rc, replacementKey.register(rc));
    assert.equal(await primary.advance(identity, previous.version, replacementFactor), true);
    assert.equal((await additional.read(identity)).factor.id, replacementKey.id);
    const after = nonce();
    await assert.rejects(canonical.verifyAssertion({ identity, challenge: after, assertion: fresh.assertKey(after, 3, host) }));
    assert.ok(f.docs.has("projects/free-map-router/databases/fmr-auth/documents/" + productionOwnerPasskeyPath(identity)));
});
