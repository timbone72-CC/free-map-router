"use strict";

const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { TTL_MS } = require("./fmr-privileged-proof.js");
const { ORIGINS } = require("./fmr-google-authorization.js");
const { validFactor } = require("./fmr-workspace-passkeys.js");
const digest = v => createHash("sha256").update(v).digest("hex");
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, "base64url").toString("base64url") === v;
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const identityValid = (v, environment) => exact(v, ["environment", "workspaceId", "subject"]) &&
    v.environment === environment && typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
    typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
    v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
const same = (a, b) => typeof a === "string" && /^[a-f0-9]{64}$/.test(a) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const denied = () => Object.assign(Error("Administrator enrollment not authorized."), { code: "ADMIN_ENROLLMENT_DENIED" });
const unavailable = () => Object.assign(Error("Administrator enrollment unavailable."), { code: "ADMIN_ENROLLMENT_UNAVAILABLE" });

// Private service. Only the workspace store may issue a ceremony after
// independent owner proof. The target must prove fresh Google identity,
// approved-device possession and the newly registered passkey.
function createAdminEnrollmentProof({ environment, verifyIdentity, passkeys, store, clock = Date.now, ownerProduction = false } = {}) {
    if (typeof ownerProduction !== "boolean" || (ownerProduction && environment !== "candidate") || !Object.hasOwn(ORIGINS, environment) || typeof verifyIdentity !== "function" ||
        ["registrationOptions", "verifyRegistration", "verifyNewAssertion"].some(k => typeof passkeys?.[k] !== "function") ||
        ["create", "read", "consume"].some(k => typeof store?.[k] !== "function") ||
        typeof clock !== "function") throw Error("Invalid administrator enrollment configuration.");
    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - TTL_MS) throw unavailable();
        return time;
    }
    function validate(context) {
        if (!exact(context, ["identity", "deviceId", "ownerDeviceId", "version", "factorVersion", ...(ownerProduction ? ["anchor"] : [])]) ||
            !identityValid(context.identity, environment) || !uuid(context.deviceId) ||
            !uuid(context.ownerDeviceId) || context.deviceId === context.ownerDeviceId || !stamp(context.version) ||
            (context.factorVersion !== null && !stamp(context.factorVersion)) ||
            (ownerProduction && !/^[a-f0-9]{64}$/.test(context.anchor))) throw denied();
    }
    const kind = ownerProduction ? "owner-production-enrollment-v1" : "admin-enrollment-v1";
    const key = challenge => digest(kind + ":" + challenge);
    function binding(context, registration, possession) {
        const { identity, deviceId, ownerDeviceId, version, factorVersion } = context;
        return digest(JSON.stringify([kind, identity.environment, identity.workspaceId,
            identity.subject, deviceId, ownerDeviceId, version, factorVersion, registration, possession,
            ...(ownerProduction ? [context.anchor] : [])]));
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function begin(context) {
        validate(context);
        const registration = randomBytes(32).toString("base64url"), possession = randomBytes(32).toString("base64url");
        const createdAt = now(), expiresAt = createdAt + TTL_MS;
        const options = await passkeys.registrationOptions(context.identity, registration);
        if (options?.challenge !== registration || (ownerProduction && options.rp?.id !== new URL(ORIGINS.production).hostname) || now() < createdAt || now() >= expiresAt) throw denied();
        if (await storage("create", key(registration), { binding: binding(context, registration, possession), createdAt, expiresAt }) !== true) throw unavailable();
        return { registrationOptions: options, possessionChallenge: possession, ownerDeviceId: context.ownerDeviceId,
            version: context.version, rpID: new URL(ORIGINS[ownerProduction ? "production" : environment]).hostname, expiresAt };
    }
    async function verify(context, proof) {
        validate(context);
        if (!exact(proof, ["loginProof", "registrationChallenge", "possessionChallenge", "registration", "assertion"]) ||
            !token(proof.registrationChallenge) || !token(proof.possessionChallenge) ||
            proof.registrationChallenge === proof.possessionChallenge) throw denied();
        let verified;
        try { verified = await verifyIdentity(proof.loginProof); } catch { throw denied(); }
        if (!identityValid(verified, environment) || Object.keys(context.identity).some(k => verified[k] !== context.identity[k])) throw denied();
        const id = key(proof.registrationChallenge), row = await storage("read", id), record = row?.record, time = now();
        if (!exact(record, ["binding", "createdAt", "expiresAt"]) || !stamp(row.version) ||
            !same(record.binding, binding(context, proof.registrationChallenge, proof.possessionChallenge)) ||
            !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 || record.createdAt > time ||
            record.expiresAt !== record.createdAt + TTL_MS || time >= record.expiresAt) throw denied();
        if (await storage("consume", id, row.version) !== true) throw denied();
        let factor;
        try {
            const registered = await passkeys.verifyRegistration(context.identity, proof.registrationChallenge, proof.registration);
            factor = await passkeys.verifyNewAssertion(context.identity, proof.possessionChallenge, proof.assertion, registered);
        } catch { throw denied(); }
        if (!validFactor(factor, context.identity) || factor.status !== "active" ||
            now() < time || now() >= record.expiresAt) throw denied();
        return { factor, expiresAt: record.expiresAt };
    }
    return Object.freeze({ begin, verify });
}

module.exports = { createAdminEnrollmentProof };
