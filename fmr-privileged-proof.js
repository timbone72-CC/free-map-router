"use strict";

const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { GRANTS } = require("./fmr-workspace-role-policy.js");
const TTL_MS = 5 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const hash = value => createHash("sha256").update(value).digest("hex");
const validToken = value => typeof value === "string" && TOKEN.test(value);
const validId = value => typeof value === "string" && UUID.test(value);
const validSubject = value => typeof value === "string" && value.length > 0 && value.length <= 255 &&
    value.trim() === value && !/[\x00-\x20\x7f]/.test(value);
const validVersion = value => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const sameHash = (a, b) => typeof a === "string" && HASH.test(a) && typeof b === "string" &&
    HASH.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const denied = () => Object.assign(Error("Administrative verification is not authorized."), { code: "PRIVILEGED_PROOF_DENIED" });
const unavailable = () => Object.assign(Error("Administrative verification is temporarily unavailable."), { code: "PRIVILEGED_PROOF_UNAVAILABLE" });

function normalizeIntent(value) {
    if (!value || typeof value.action !== "string") throw denied();
    const { action } = value;
    if (["sharing.manage", "sharing.setCeiling"].includes(action)) {
        if (!exact(value, ["action", "targetSubject", "grants"]) || !validSubject(value.targetSubject) ||
            !Array.isArray(value.grants) || value.grants.length > GRANTS.length ||
            !Array.from(value.grants).every(grant => GRANTS.includes(grant)) ||
            new Set(value.grants).size !== value.grants.length) throw denied();
        return { action, targetSubject: value.targetSubject, grants: [...value.grants].sort() };
    }
    if (["admin.enrollFactor", "owner.enrollProductionFactor"].includes(action)) {
        if (!exact(value, ["action", "targetSubject", "deviceId"]) || !validSubject(value.targetSubject) ||
            !validId(value.deviceId)) throw denied();
        return { action, targetSubject: value.targetSubject, deviceId: value.deviceId };
    }
    if (action === "member.prepareInvite" || action === "member.invite" || action === "member.revoke" || action === "member.assignRole") {
        const extra = action === "member.revoke" ? ["reason"] : action === "member.assignRole" ? ["role"] : [];
        if (!exact(value, ["action", "targetSubject", ...extra]) || !validSubject(value.targetSubject) ||
            (action === "member.assignRole" && !["admin", "user"].includes(value.role)) ||
            (action === "member.revoke" && !["departure", "security", "retired", "other"].includes(value.reason))) throw denied();
        return { action, targetSubject: value.targetSubject, ...Object.fromEntries(extra.map(key => [key, value[key]])) };
    }
    if (["device.approve", "device.revoke", "device.replace"].includes(action)) {
        const replacement = action === "device.replace";
        if (!exact(value, ["action", "deviceId", "reason", ...(replacement ? ["replacementId"] : [])]) ||
            !validId(value.deviceId) || (replacement && !validId(value.replacementId)) ||
            !["new", "lost", "stolen", "broken", "reset", "retired", "other"].includes(value.reason)) throw denied();
        return { action, deviceId: value.deviceId, reason: value.reason, ...(replacement ? { replacementId: value.replacementId } : {}) };
    }
    // Bulk deletion is intentionally not included until exact impact and
    // confirmation data have a governed representation.
    throw denied();
}

// Server-only proof boundary. The trusted assertion verifier must use the
// enrolled passkey public key, exact origin/RP ID, challenge, user verification
// and required authenticator checks. A caller boolean is never an assertion.
// No verifier or public route is enabled by this module.
function createPrivilegedProofService({ environment, sessions, workspaceStore, store,
    verifyAssertion = null, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        typeof sessions?.authenticate !== "function" || typeof workspaceStore?.listMembers !== "function" ||
        ["create", "read", "consume"].some(name => typeof store?.[name] !== "function") ||
        (verifyAssertion !== null && typeof verifyAssertion !== "function") || typeof clock !== "function") {
        throw Error("Administrative verification configuration is incomplete.");
    }
    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - TTL_MS) throw unavailable();
        return time;
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function scope(token, credential, intent, version) {
        if (!verifyAssertion || !validToken(token) || !exact(credential, ["deviceId", "secret"]) ||
            !validId(credential.deviceId) || !validToken(credential.secret) || !validVersion(version)) throw denied();
        credential = Object.freeze({ ...credential });
        intent = normalizeIntent(intent);
        let session;
        try { session = await sessions.authenticate(token, credential); } catch { throw unavailable(); }
        if (!session || session.environment !== environment || session.deviceId !== credential.deviceId ||
            !validSubject(session.subject) || typeof session.workspaceId !== "string" ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(session.workspaceId)) throw denied();
        const identity = Object.freeze({ environment, workspaceId: session.workspaceId, subject: session.subject });
        let list;
        try { list = await workspaceStore.listMembers(identity, credential); }
        catch (error) {
            if (["DEVICE_DENIED", "WORKSPACE_ACTION_DENIED", "WORKSPACE_DENIED"].includes(error?.code)) throw denied();
            throw unavailable();
        }
        const actor = list?.members?.find(member => member.subject === identity.subject);
        if (list?.version !== version || actor?.status !== "active" || !["owner", "admin"].includes(actor.role) ||
            (["sharing.setCeiling", "member.assignRole", "admin.enrollFactor", "owner.enrollProductionFactor"].includes(intent.action) && actor.role !== "owner")) throw denied();
        const binding = hash(JSON.stringify({ identity, deviceId: credential.deviceId, sessionHash: hash(token), intent, version }));
        return { identity, actorDeviceId: credential.deviceId, intent, version, binding };
    }
    async function begin(token, credential, intent, version) {
        const context = await scope(token, credential, intent, version);
        const createdAt = now(), expiresAt = createdAt + TTL_MS;
        for (let attempt = 0; attempt < 3; attempt++) {
            const challenge = randomBytes(32).toString("base64url");
            if (await storage("create", hash(challenge), { binding: context.binding, createdAt, expiresAt }) === true) {
                return { challenge, expiresAt };
            }
        }
        throw unavailable();
    }
    async function verify(token, credential, expected, proof) {
        if (!exact(expected, ["identity", "actorDeviceId", "intent", "version"]) ||
            !exact(proof, ["challenge", "assertion"]) || !validToken(proof.challenge) ||
            !proof.assertion || typeof proof.assertion !== "object" || Array.isArray(proof.assertion)) throw denied();
        const context = await scope(token, credential, expected.intent, expected.version);
        if (!exact(expected.identity, ["environment", "workspaceId", "subject"]) ||
            Object.keys(context.identity).some(key => context.identity[key] !== expected.identity[key]) ||
            context.actorDeviceId !== expected.actorDeviceId) throw denied();
        const challenge = proof.challenge;
        const key = hash(challenge), row = await storage("read", key), time = now();
        const record = row?.record;
        if (!exact(record, ["binding", "createdAt", "expiresAt"]) || !sameHash(record.binding, context.binding) ||
            !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 || record.createdAt > time ||
            record.expiresAt !== record.createdAt + TTL_MS || time >= record.expiresAt ||
            !validVersion(row.version)) throw denied();
        // Delete conditionally before verification. Concurrent attempts cannot
        // both consume the same challenge, even across server instances.
        // A failed assertion requires a new challenge; no proof cache.
        if (await storage("consume", key, row.version) !== true) throw denied();
        let verified;
        try { verified = await verifyAssertion({ identity: context.identity, challenge, assertion: proof.assertion }); }
        catch { throw denied(); }
        if (verified !== true || now() >= record.expiresAt) throw denied();
        const current = await scope(token, credential, context.intent, context.version);
        if (!sameHash(current.binding, context.binding) || now() >= record.expiresAt) throw denied();
        return true;
    }
    return Object.freeze({ begin, verify });
}

// Dedicated metadata only. Expiration is enforced by the service, not TTL.
// Configure database TTL/rate limits before any public exposure.
function createFirestorePrivilegedChallengeStore({ environment, request } = {}) {
    if (!["candidate", "production"].includes(environment) || (request !== undefined && typeof request !== "function")) {
        throw Error("Invalid administrative verification storage configuration.");
    }
    const collection = environment === "candidate" ? "fmr_privileged_candidate_challenges" : "fmr_privileged_challenges";
    const root = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/" + collection;
    const send = request || (async options => {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        return (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    });
    const url = key => {
        if (typeof key !== "string" || !HASH.test(key)) throw denied();
        return root + "/" + key;
    };
    async function call(options, conflicts = []) {
        try { return { data: await send(options) }; }
        catch (error) {
            if (conflicts.includes(error?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    return Object.freeze({
        async create(key, record) {
            url(key);
            if (!exact(record, ["binding", "createdAt", "expiresAt"]) || typeof record.binding !== "string" ||
                !HASH.test(record.binding) || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
                record.createdAt > 8640000000000000 - TTL_MS || record.expiresAt !== record.createdAt + TTL_MS) throw denied();
            const data = { fields: { binding: { stringValue: record.binding },
                createdAt: { timestampValue: new Date(record.createdAt).toISOString() },
                expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() } } };
            return Boolean(await call({ method: "POST", url: root + "?documentId=" + key, data }, ["ALREADY_EXISTS"]));
        },
        async read(key) {
            const address = url(key), result = await call({ method: "GET", url: address }, ["NOT_FOUND"]);
            if (!result) return null;
            const data = result.data, fields = data?.fields;
            if (data?.name !== address.slice("https://firestore.googleapis.com/v1/".length) ||
                !validVersion(data.updateTime) || !exact(fields, ["binding", "createdAt", "expiresAt"]) ||
                !exact(fields.binding, ["stringValue"]) || !exact(fields.createdAt, ["timestampValue"]) ||
                !exact(fields.expiresAt, ["timestampValue"])) throw unavailable();
            return { version: data.updateTime, record: { binding: fields.binding.stringValue,
                createdAt: Date.parse(fields.createdAt.timestampValue), expiresAt: Date.parse(fields.expiresAt.timestampValue) } };
        },
        async consume(key, version) {
            if (!validVersion(version)) throw denied();
            return Boolean(await call({ method: "DELETE", url: url(key) + "?currentDocument.updateTime=" + encodeURIComponent(version) },
                ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]));
        },
    });
}

module.exports = { TTL_MS, createPrivilegedProofService, createFirestorePrivilegedChallengeStore };
