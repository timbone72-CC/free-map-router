"use strict";

const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { ORIGINS } = require("./fmr-google-authorization.js");
const { TTL_MS } = require("./fmr-privileged-proof.js");
const { validFactor } = require("./fmr-workspace-passkeys.js");
const digest = value => createHash("sha256").update(value).digest("hex");
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, "base64url").toString("base64url") === v;
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const same = (a, b) => typeof a === "string" && /^[a-f0-9]{64}$/.test(a) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const denied = () => Object.assign(Error("Recovery-code delivery is not authorized."), { code: "OWNER_DELIVERY_DENIED" });
const unavailable = () => Object.assign(Error("Recovery-code delivery unavailable; inspect before retrying."), { code: "OWNER_DELIVERY_UNAVAILABLE" });
function validIdentity(v, environment) {
    return exact(v, ["environment", "workspaceId", "subject"]) && v.environment === environment &&
        typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
        typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
        v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
}

// Server-only ceremony for the installed, restricted owner device. No
// recovery factor is restored or created by this service. The mutation must
// check the exact pending delivery and device secret, plus factor/version.
function createOwnerDeliveryProof({ environment, verifyIdentity, passkeys, store, clock = Date.now } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || typeof verifyIdentity !== "function" ||
        typeof passkeys?.verifyNewAssertion !== "function" ||
        ["create", "read", "consume"].some(k => typeof store?.[k] !== "function") ||
        typeof clock !== "function") throw Error("Owner delivery configuration incomplete.");
    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - TTL_MS) throw unavailable();
        return time;
    }
    async function authorize(context, loginProof) {
        if (!exact(context, ["identity", "deviceId", "version", "generation", "action"]) ||
            !validIdentity(context.identity, environment) || !uuid(context.deviceId) ||
            !uuid(context.generation) || !stamp(context.version) ||
            !["acknowledge", "replace"].includes(context.action)) throw denied();
        let verified;
        try { verified = await verifyIdentity(loginProof); } catch { throw denied(); }
        if (!validIdentity(verified, environment) || Object.keys(context.identity).some(k => verified[k] !== context.identity[k])) throw denied();
    }
    function binding(context, challenge, factor) {
        const { identity, deviceId, version, generation, action } = context;
        return digest(JSON.stringify(["owner-delivery-v1", identity.environment, identity.workspaceId,
            identity.subject, deviceId, version, generation, action, factor.id, factor.publicKey, challenge]));
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function begin(context, loginProof, factor) {
        await authorize(context, loginProof);
        if (!validFactor(factor, context.identity) || factor.status !== "active") throw denied();
        const challenge = randomBytes(32).toString("base64url"), createdAt = now(), expiresAt = createdAt + TTL_MS;
        if (await storage("create", digest(challenge), { binding: binding(context, challenge, factor), createdAt, expiresAt }) !== true) throw unavailable();
        return { options: { challenge, rpId: new URL(ORIGINS[environment]).hostname,
            allowCredentials: [{ id: factor.id, type: "public-key" }], userVerification: "required", timeout: TTL_MS }, expiresAt };
    }
    async function verify(context, proof, factor) {
        if (!exact(proof, ["loginProof", "challenge", "assertion"]) || !token(proof.challenge)) throw denied();
        await authorize(context, proof.loginProof);
        if (!validFactor(factor, context.identity) || factor.status !== "active") throw denied();
        const key = digest(proof.challenge), row = await storage("read", key), time = now(), record = row?.record;
        if (!exact(record, ["binding", "createdAt", "expiresAt"]) ||
            !same(record.binding, binding(context, proof.challenge, factor)) || !stamp(row.version) ||
            !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 || record.createdAt > time ||
            record.expiresAt !== record.createdAt + TTL_MS || time >= record.expiresAt) throw denied();
        if (await storage("consume", key, row.version) !== true) throw denied();
        let updated;
        try { updated = await passkeys.verifyNewAssertion(context.identity, proof.challenge, proof.assertion, factor); }
        catch { throw denied(); }
        if (now() < time || now() >= record.expiresAt) throw denied();
        return { factor: updated, expiresAt: record.expiresAt };
    }
    return Object.freeze({ begin, verify });
}

module.exports = { createOwnerDeliveryProof };
