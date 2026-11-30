"use strict";

const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { TTL_MS } = require("./fmr-privileged-proof.js");
const { ORIGINS } = require("./fmr-google-authorization.js");
const { recoveryCodeHash } = require("./fmr-owner-bootstrap.js");

const MAX_ATTEMPTS = 5;
const COOLDOWN_MS = 15 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
const hashValid = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const nonceValid = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) &&
    Buffer.from(v, "base64url").toString("base64url") === v;
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const identityValid = (v, environment) => exact(v, ["environment", "workspaceId", "subject"]) &&
    v.environment === environment && typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
    typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
    v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
const same = (a, b) => hashValid(a) && hashValid(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const deny = () => Object.assign(Error("Owner recovery is not authorized."), { code: "OWNER_RECOVERY_DENIED" });
const unavailable = () => Object.assign(Error("Owner recovery unavailable; inspect before retrying."), { code: "OWNER_RECOVERY_UNAVAILABLE" });
const cooldown = () => Object.assign(Error("Recovery attempts temporarily limited."), { code: "OWNER_RECOVERY_COOLDOWN" });

function validRecoveryRecord(record, identity) {
    return exact(record, ["schemaVersion", "environment", "workspaceId", "subject", "codeHashes",
        "failedAttempts", "cooldownUntil", "createdAt"]) && record.schemaVersion === 1 &&
        record.environment === identity.environment && record.workspaceId === identity.workspaceId &&
        record.subject === identity.subject && Array.isArray(record.codeHashes) &&
        record.codeHashes.length === 8 && Array.from(record.codeHashes).every(hashValid) &&
        new Set(record.codeHashes).size === 8 && Number.isSafeInteger(record.failedAttempts) &&
        record.failedAttempts >= 0 && record.failedAttempts <= MAX_ATTEMPTS &&
        Number.isSafeInteger(record.cooldownUntil) && record.cooldownUntil >= 0 &&
        Number.isSafeInteger(record.createdAt) && record.createdAt >= 0 &&
        (record.failedAttempts === MAX_ATTEMPTS ? record.cooldownUntil > record.createdAt : record.cooldownUntil === 0);
}

// Reserve one attempt BEFORE checking any code. A successful conditional
// reservation is required for every comparison, across process restarts.
// Only full recovery resets the budget; abandoned valid attempts also count.
function reserveAttempt(record, identity, time) {
    if (!validRecoveryRecord(record, identity) || !Number.isSafeInteger(time) || time < record.createdAt ||
        time > 8640000000000000 - COOLDOWN_MS) throw unavailable();
    if (record.cooldownUntil > time) throw cooldown();
    const failedAttempts = (record.cooldownUntil ? 0 : record.failedAttempts) + 1;
    return { ...record, failedAttempts, cooldownUntil: failedAttempts === MAX_ATTEMPTS ? time + COOLDOWN_MS : 0 };
}

function matchesRecoveryCode(record, code) {
    // Compare all eight hashes, including for invalid formatting. Raw codes
    // are never stored or logged. Call ONLY after the durable attempt claim.
    const candidate = nonceValid(code) ? recoveryCodeHash(code) : digest("invalid-recovery-code");
    let matched = false;
    for (const stored of record.codeHashes) matched = same(stored, candidate) || matched;
    return nonceValid(code) && matched;
}

// Server-only ceremony, not a public recovery endpoint. The workspace store
// independently enforces owner identity, pending device possession, code
// attempt budget, entitlement and atomic replacement. No elevated session.
function createOwnerRecoveryProof({ environment, verifyIdentity, passkeys, store, clock = Date.now } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || typeof verifyIdentity !== "function" ||
        ["registrationOptions", "verifyRegistration", "verifyNewAssertion"].some(key => typeof passkeys?.[key] !== "function") ||
        ["create", "read", "consume"].some(key => typeof store?.[key] !== "function") ||
        typeof clock !== "function") throw Error("Invalid owner recovery configuration.");

    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - TTL_MS) throw unavailable();
        return time;
    }
    async function authorize(context, loginProof) {
        if (!exact(context, ["identity", "deviceId", "version"]) || !identityValid(context.identity, environment) ||
            typeof context.deviceId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(context.deviceId) ||
            !stamp(context.version)) throw deny();
        const identity = context.identity;
        let verified;
        try { verified = await verifyIdentity(loginProof); } catch { throw deny(); }
        if (!identityValid(verified, environment) || Object.keys(identity).some(key => verified[key] !== identity[key])) throw deny();
        return true;
    }
    function binding(context, registration, possession) {
        const { identity, deviceId, version } = context;
        return digest(JSON.stringify(["owner-recovery-v1", identity.environment, identity.workspaceId, identity.subject,
            deviceId, version, registration, possession]));
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function begin(context, loginProof) {
        await authorize(context, loginProof);
        const registration = randomBytes(32).toString("base64url"), possession = randomBytes(32).toString("base64url");
        const createdAt = now(), expiresAt = createdAt + TTL_MS;
        const options = await passkeys.registrationOptions(context.identity, registration);
        if (options?.challenge !== registration || now() >= expiresAt) throw deny();
        if (await storage("create", digest(registration), { binding: binding(context, registration, possession), createdAt, expiresAt }) !== true) throw unavailable();
        return { registrationOptions: options, possessionChallenge: possession, rpID: new URL(ORIGINS[environment]).hostname, expiresAt };
    }
    async function verify(context, proof) {
        if (!exact(proof, ["loginProof", "registrationChallenge", "possessionChallenge", "registration", "assertion"]) ||
            !nonceValid(proof.registrationChallenge) || !nonceValid(proof.possessionChallenge) ||
            proof.registrationChallenge === proof.possessionChallenge) throw deny();
        await authorize(context, proof.loginProof);
        const key = digest(proof.registrationChallenge), row = await storage("read", key), time = now();
        const record = row?.record;
        if (!exact(record, ["binding", "createdAt", "expiresAt"]) ||
            !same(record.binding, binding(context, proof.registrationChallenge, proof.possessionChallenge)) ||
            !stamp(row.version) || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
            record.createdAt > time || record.expiresAt !== record.createdAt + TTL_MS || time >= record.expiresAt) throw deny();
        if (await storage("consume", key, row.version) !== true) throw deny();
        let factor;
        try {
            const registered = await passkeys.verifyRegistration(context.identity, proof.registrationChallenge, proof.registration);
            factor = await passkeys.verifyNewAssertion(context.identity, proof.possessionChallenge, proof.assertion, registered);
        } catch { throw deny(); }
        if (now() < time || now() >= record.expiresAt) throw deny();
        return { factor, expiresAt: record.expiresAt };
    }
    return Object.freeze({ authorize, begin, verify });
}

module.exports = { MAX_ATTEMPTS, COOLDOWN_MS, validRecoveryRecord, reserveAttempt, matchesRecoveryCode, createOwnerRecoveryProof };
