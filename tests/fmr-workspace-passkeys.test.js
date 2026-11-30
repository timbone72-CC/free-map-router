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
