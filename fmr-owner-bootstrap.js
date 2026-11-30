"use strict";

const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { TTL_MS } = require("./fmr-privileged-proof.js");
const { ORIGINS } = require("./fmr-google-authorization.js");
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const token = value => typeof value === "string" && TOKEN.test(value) &&
    Buffer.from(value, "base64url").toString("base64url") === value;
const stamp = value => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const validIdentity = (v, environment) => exact(v, ["environment", "workspaceId", "subject"]) &&
    v.environment === environment && typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
    typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
    v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
const same = (a, b) => typeof a === "string" && HASH.test(a) && typeof b === "string" && HASH.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const denied = () => Object.assign(Error("First-device enrollment not authorized."), { code: "OWNER_BOOTSTRAP_DENIED" });
const unavailable = () => Object.assign(Error("First-device enrollment unavailable; inspect before retrying."), { code: "OWNER_BOOTSTRAP_UNAVAILABLE" });

function ownerRecoveryDocumentPath(identity) {
    if (!identity || !["candidate", "production"].includes(identity.environment) || !validIdentity(identity, identity.environment)) throw denied();
    return "fmr_owner_recovery/" + digest(JSON.stringify([identity.environment, identity.workspaceId, identity.subject]));
}
function recoveryCodeHash(code) {
    if (!token(code)) throw denied();
    return digest("fmr-owner-recovery-v1:" + code);
}
function generateRecoveryCodes() {
    const codes = Array.from({ length: 8 }, () => randomBytes(32).toString("base64url"));
    const codeHashes = codes.map(recoveryCodeHash);
    if (new Set(codeHashes).size !== 8) throw unavailable();
    return { codes, codeHashes };
}

// Private operator pins one pending installation, owner, workspace version,
// and hash of a random out-of-band approval secret. No public provisioning
// or ordinary-login-only bootstrap. verifyIdentity must validate a current
// server-side verified Google identity proof; never echo request claims.
// The actual caller, identity proof and secret delivery remain unwired.
function createOwnerBootstrapProof({ environment, approval = null, verifyIdentity, passkeys, store, clock = Date.now } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || typeof verifyIdentity !== "function" ||
        ["registrationOptions", "verifyRegistration", "verifyNewAssertion"].some(key => typeof passkeys?.[key] !== "function") ||
        ["create", "read", "consume"].some(key => typeof store?.[key] !== "function") || typeof clock !== "function") {
        throw Error("Invalid first-device enrollment configuration.");
    }
    if (approval !== null && (!exact(approval, ["identity", "deviceId", "version", "secretHash", "expiresAt"]) ||
        !validIdentity(approval.identity, environment) || typeof approval.deviceId !== "string" || !UUID.test(approval.deviceId) ||
        !stamp(approval.version) || typeof approval.secretHash !== "string" || !HASH.test(approval.secretHash) ||
        !Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= 0)) throw Error("Invalid first-device approval.");
    const pinned = approval === null ? null : Object.freeze({ ...approval, identity: Object.freeze({ ...approval.identity }) });
    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - TTL_MS) throw unavailable();
        return time;
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function authorize(context, secret, loginProof) {
        if (!pinned || !exact(context, ["identity", "deviceId", "version"]) || !validIdentity(context.identity, environment) ||
            Object.keys(pinned.identity).some(key => pinned.identity[key] !== context.identity[key]) ||
            context.deviceId !== pinned.deviceId || context.version !== pinned.version || !token(secret) ||
            !same(pinned.secretHash, digest(secret)) || now() >= pinned.expiresAt) throw denied();
        let verified;
        try { verified = await verifyIdentity(loginProof); } catch { throw denied(); }
        if (!validIdentity(verified, environment) || Object.keys(pinned.identity).some(key => verified[key] !== pinned.identity[key]) ||
            now() >= pinned.expiresAt) throw denied();
    }
    function binding(registrationChallenge, possessionChallenge) {
        return digest(JSON.stringify(["owner-bootstrap-v1", pinned.identity.environment, pinned.identity.workspaceId,
            pinned.identity.subject, pinned.deviceId, pinned.version, pinned.secretHash, pinned.expiresAt,
            registrationChallenge, possessionChallenge]));
    }
    async function begin(context, secret, loginProof) {
        await authorize(context, secret, loginProof);
        const registrationChallenge = randomBytes(32).toString("base64url");
        const possessionChallenge = randomBytes(32).toString("base64url");
        const createdAt = now(), expiresAt = createdAt + TTL_MS;
        if (createdAt >= pinned.expiresAt) throw denied();
        const options = await passkeys.registrationOptions(pinned.identity, registrationChallenge);
        if (options?.challenge !== registrationChallenge || now() >= Math.min(expiresAt, pinned.expiresAt)) throw denied();
        if (await storage("create", digest(registrationChallenge), {
            binding: binding(registrationChallenge, possessionChallenge), createdAt, expiresAt,
        }) !== true) throw unavailable();
        return { registrationOptions: options, possessionChallenge, rpID: new URL(ORIGINS[environment]).hostname,
            expiresAt: Math.min(expiresAt, pinned.expiresAt) };
    }
    // Only passed into the gated workspace-store mutation. This is not a
    // reusable receipt or a public verification endpoint. The store checks
    // pending device credential and exact workspace version separately.
    async function verify(context, proof) {
        if (!exact(proof, ["secret", "loginProof", "registrationChallenge", "possessionChallenge", "registration", "assertion"]) ||
            !token(proof.registrationChallenge) || !token(proof.possessionChallenge) ||
            proof.registrationChallenge === proof.possessionChallenge) throw denied();
        const { secret, loginProof, registrationChallenge, possessionChallenge, registration, assertion } = proof;
        await authorize(context, secret, loginProof);
        const key = digest(registrationChallenge), row = await storage("read", key), time = now();
        const record = row?.record;
        if (!exact(record, ["binding", "createdAt", "expiresAt"]) || !same(record.binding, binding(registrationChallenge, possessionChallenge)) ||
            !stamp(row.version) || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
            record.createdAt > time || record.expiresAt !== record.createdAt + TTL_MS ||
            time >= Math.min(record.expiresAt, pinned.expiresAt)) throw denied();
        if (await storage("consume", key, row.version) !== true) throw denied();
        const expiresAt = Math.min(record.expiresAt, pinned.expiresAt);
        let factor;
        try {
            const registered = await passkeys.verifyRegistration(pinned.identity, registrationChallenge, registration);
            factor = await passkeys.verifyNewAssertion(pinned.identity, possessionChallenge, assertion, registered);
        } catch { throw denied(); }
        if (now() < time || now() >= expiresAt) throw denied();
        return { factor, expiresAt };
    }
    return Object.freeze({ begin, verify });
}

module.exports = { createOwnerBootstrapProof, ownerRecoveryDocumentPath, recoveryCodeHash, generateRecoveryCodes };
