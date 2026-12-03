"use strict";

const { createHash } = require("node:crypto");
const minute = 60 * 1000;
// Initial conservative server-side policy. A verified actor is charged
// independently of the trusted ingress source; never use a browser header
// or a claimed account to select the actor bucket.
const POLICIES = Object.freeze({
    login: Object.freeze({ windowMs: 5 * minute, source: 30, actor: 10 }),
    session: Object.freeze({ windowMs: 5 * minute, source: 120, actor: 60 }),
    syncRead: Object.freeze({ windowMs: 5 * minute, source: 360, actor: 180 }),
    syncWrite: Object.freeze({ windowMs: 5 * minute, source: 120, actor: 60 }),
    routing: Object.freeze({ windowMs: 5 * minute, source: 120, actor: 60 }),
    privileged: Object.freeze({ windowMs: 5 * minute, source: 40, actor: 12 }),
    enrollment: Object.freeze({ windowMs: 5 * minute, source: 30, actor: 10 }),
    recovery: Object.freeze({ windowMs: 15 * minute, source: 30, actor: 12 }),
    delivery: Object.freeze({ windowMs: 5 * minute, source: 30, actor: 10 }),
});
const HASH = /^[a-f0-9]{64}$/;
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const digest = v => createHash("sha256").update(v).digest("hex");
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const unavailable = () => Object.assign(Error("Authentication request temporarily unavailable."), { code: "AUTH_RATE_UNAVAILABLE" });
const denied = () => Object.assign(Error("Invalid authentication admission context."), { code: "AUTH_RATE_DENIED" });
const limited = ms => Object.assign(Error("Too many authentication requests. Try again later."), {
    code: "AUTH_RATE_LIMITED", retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)),
});
const validTime = v => Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000;
function validRecord(v) {
    return exact(v, ["startedAt", "expiresAt", "count"]) && validTime(v.startedAt) &&
        validTime(v.expiresAt) && v.expiresAt > v.startedAt &&
        Number.isSafeInteger(v.count) && v.count >= 1;
}
function validIdentity(v, environment) {
    return exact(v, ["environment", "workspaceId", "subject"]) && v.environment === environment &&
        typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
        typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
        v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
}

function createAuthRateLimiter({ environment, store, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        typeof store?.read !== "function" || typeof store?.write !== "function" ||
        typeof clock !== "function") throw Error("Authentication rate configuration incomplete.");
    function now(windowMs) {
        const value = clock();
        if (!validTime(value) || value > 8640000000000000 - windowMs) throw unavailable();
        return value;
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function consume(lane, scope, selector) {
        if (typeof lane !== "string" || !Object.hasOwn(POLICIES, lane)) throw denied();
        const policy = POLICIES[lane], limit = policy[scope];
        const key = digest(JSON.stringify(["fmr-auth-rate-v1", environment, lane, scope, selector]));
        // Retry only confirmed version conflicts, never an ambiguous write.
        // Each admitted request reserves its count before performing work.
        for (let i = 0; i < 5; i++) {
            const row = await storage("read", key), time = now(policy.windowMs);
            let next = { startedAt: time, expiresAt: time + policy.windowMs, count: 1 };
            if (row !== null) {
                if (!exact(row, ["version", "record"]) || !stamp(row.version) || !validRecord(row.record) ||
                    row.record.expiresAt - row.record.startedAt !== policy.windowMs ||
                    row.record.startedAt > time || row.record.count > limit) throw unavailable();
                if (time < row.record.expiresAt) {
                    if (row.record.count >= limit) throw limited(row.record.expiresAt - time);
                    next = { ...row.record, count: row.record.count + 1 };
                }
            }
            const result = await storage("write", key, row === null ? null : row.version, next);
            if (result === true) return;
            if (result !== false) throw unavailable();
        }
        throw unavailable();
    }
    // Both methods are private admission boundaries. HTTP composition must
    // obtain a stable keyed digest from a trusted ingress (not XFF supplied
    // by a caller), and call consumeSource before expensive work. Call
    // consumeActor only after cryptographic identity verification, before
    // the protected action. Never accept these selectors from request JSON.
    return Object.freeze({
        consumeSource(lane, sourceKey) {
            if (typeof sourceKey !== "string" || !HASH.test(sourceKey)) throw denied();
            return consume(lane, "source", sourceKey);
        },
        consumeActor(lane, identity) {
            if (!validIdentity(identity, environment)) throw denied();
            return consume(lane, "actor", [identity.workspaceId, identity.subject]);
        },
    });
}

function createFirestoreAuthRateStore({ environment, request } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        (request !== undefined && typeof request !== "function")) throw Error("Invalid authentication rate storage configuration.");
    const collection = environment === "candidate" ? "fmr_auth_rate_candidate" : "fmr_auth_rate";
    const root = "projects/free-map-router/databases/fmr-auth/documents/" + collection;
    const send = request || (async options => {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        return (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    });
    const name = key => {
        if (typeof key !== "string" || !HASH.test(key)) throw denied();
        return root + "/" + key;
    };
    const url = key => "https://firestore.googleapis.com/v1/" + name(key);
    async function call(options, conflicts) {
        try { return { data: await send(options) }; }
        catch (error) {
            if (conflicts.includes(error?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    function decode(doc, key) {
        const fields = doc?.fields;
        if (doc?.name !== name(key) || !stamp(doc.updateTime) ||
            !exact(fields, ["startedAt", "expiresAt", "count"]) ||
            !exact(fields.startedAt, ["timestampValue"]) || !exact(fields.expiresAt, ["timestampValue"]) ||
            !exact(fields.count, ["integerValue"]) ||
            typeof fields.count.integerValue !== "string" || !/^[1-9][0-9]*$/.test(fields.count.integerValue)) throw unavailable();
        const record = { startedAt: Date.parse(fields.startedAt.timestampValue),
            expiresAt: Date.parse(fields.expiresAt.timestampValue), count: Number(fields.count.integerValue) };
        if (!validRecord(record)) throw unavailable();
        return { version: doc.updateTime, record };
    }
    return Object.freeze({
        async read(key) {
            const result = await call({ method: "GET", url: url(key) }, ["NOT_FOUND"]);
            return result === null ? null : decode(result.data, key);
        },
        async write(key, version, record) {
            if ((version !== null && !stamp(version)) || !validRecord(record)) throw denied();
            const precondition = version === null ? "currentDocument.exists=false" :
                "currentDocument.updateTime=" + encodeURIComponent(version);
            const data = { fields: {
                startedAt: { timestampValue: new Date(record.startedAt).toISOString() },
                expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() },
                count: { integerValue: String(record.count) },
            } };
            const result = await call({ method: "PATCH", url: url(key) + "?" + precondition, data },
                ["FAILED_PRECONDITION", "ALREADY_EXISTS", "NOT_FOUND", "ABORTED"]);
            if (result === null) return false;
            const confirmed = decode(result.data, key).record;
            if (Object.keys(record).some(k => record[k] !== confirmed[k])) throw unavailable();
            return true;
        },
    });
}

module.exports = { POLICIES, createAuthRateLimiter, createFirestoreAuthRateStore };
