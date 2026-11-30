"use strict";

const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const timeValid = v => Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000;
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const subject = v => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\x00-\x20\x7f]/.test(v);
const workspace = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const denied = () => Object.assign(Error("Security notification not authorized."), { code: "SECURITY_NOTICE_DENIED" });
const unavailable = () => Object.assign(Error("Security notification unavailable; inspect before retrying."), { code: "SECURITY_NOTICE_UNAVAILABLE" });
const baseKeys = ["schemaVersion", "environment", "workspaceId", "subject", "eventId", "action", "status", "createdAt"];
function validRecord(v, environment, eventId) {
    if (!v || !["pending", "sending", "sent", "reviewRequired"].includes(v.status)) return false;
    const extras = v.status === "pending" ? [] : v.status === "sending" ? ["claimedAt"] : ["claimedAt", "finishedAt"];
    return exact(v, [...baseKeys, ...extras]) && v.schemaVersion === 1 && v.environment === environment &&
        workspace(v.workspaceId) && subject(v.subject) && uuid(eventId) && v.eventId === eventId &&
        v.action === "owner.recover" && timeValid(v.createdAt) &&
        (v.status === "pending" || timeValid(v.claimedAt) && v.claimedAt >= v.createdAt) &&
        (extras.length !== 2 || timeValid(v.finishedAt) && v.finishedAt >= v.claimedAt);
}

// Private worker invoked with a server-discovered event ID. The channel
// resolver must read an independently verified, pinned owner channel, not
// a Google-login email, request destination or unverified contact change.
// The provider must accept this fixed message and return an explicit
// acceptance result. Acceptance is not proof of recipient receipt.
function createSecurityNotificationDelivery({ environment, store, resolveChannel, deliver, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        ["read", "transition"].some(k => typeof store?.[k] !== "function") ||
        typeof resolveChannel !== "function" || typeof deliver !== "function" || typeof clock !== "function")
        throw Error("Security notification configuration incomplete.");
    function now() {
        const t = clock();
        if (!timeValid(t)) throw unavailable();
        return t;
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function run(eventId) {
        if (!uuid(eventId)) throw denied();
        const row = await storage("read", eventId);
        if (!row || !stamp(row.version) || !validRecord(row.record, environment, eventId)) throw denied();
        const record = row.record;
        if (record.status !== "pending") return { status: record.status, changed: false };
        const identity = Object.freeze({ environment, workspaceId: record.workspaceId, subject: record.subject });
        let channel;
        try { channel = await resolveChannel(identity); } catch { throw unavailable(); }
        // Opaque provider routing handle, not an email address or caller data.
        // Trusted resolver owns independent verification and environment isolation.
        if (!exact(channel, ["identity", "channelId"]) || !exact(channel.identity, ["environment", "workspaceId", "subject"]) ||
            Object.keys(identity).some(k => channel.identity[k] !== identity[k]) ||
            typeof channel.channelId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(channel.channelId)) throw denied();
        const claimedAt = now();
        if (claimedAt < record.createdAt) throw unavailable();
        const claimed = { ...record, status: "sending", claimedAt };
        const claim = await storage("transition", eventId, row.version, record, claimed);
        if (claim === false) return { status: "conflict", changed: false };
        if (!stamp(claim)) throw unavailable();
        // No automatic provider retry. A crash or ambiguous response leaves
        // sending/reviewRequired for an operator to reconcile, never resend.
        let accepted = false;
        try {
            accepted = await deliver(Object.freeze({ identity, channelId: channel.channelId, eventId,
                message: "Field Route Navigator: your owner account recovery was completed. If you did not authorize this, contact your trusted support channel immediately." })) === true;
        } catch { /* Never expose provider details or infer acceptance. */ }
        const finishedAt = now();
        if (finishedAt < claimedAt) throw unavailable();
        const status = accepted ? "sent" : "reviewRequired";
        const result = await storage("transition", eventId, claim, claimed, { ...claimed, status, finishedAt });
        if (!stamp(result)) throw unavailable();
        return { status, changed: true };
    }
    return Object.freeze({ run });
}

function createFirestoreSecurityNotificationStore({ environment, request } = {}) {
    if (!["candidate", "production"].includes(environment) || (request !== undefined && typeof request !== "function"))
        throw Error("Invalid notification storage configuration.");
    // Existing recovery outbox uses one collection with environment in each
    // record; strict read/transition validation prevents cross-environment work.
    const root = "projects/free-map-router/databases/fmr-auth/documents/fmr_owner_security_notifications/";
    const url = id => {
        if (!uuid(id)) throw denied();
        return "https://firestore.googleapis.com/v1/" + root + id;
    };
    const send = request || (async options => {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        return (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    });
    async function call(options, conflicts) {
        try { return { data: await send(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    function decode(doc, id) {
        const raw = doc?.fields?.notification?.stringValue;
        if (doc?.name !== root + id || !stamp(doc.updateTime) || !exact(doc.fields, ["notification"]) ||
            !exact(doc.fields.notification, ["stringValue"]) || typeof raw !== "string" || Buffer.byteLength(raw) > 8192)
            throw unavailable();
        let record;
        try { record = JSON.parse(raw); } catch { throw unavailable(); }
        if (!validRecord(record, environment, id)) throw denied();
        return { record, version: doc.updateTime };
    }
    return Object.freeze({
        async read(id) {
            const result = await call({ method: "GET", url: url(id) }, ["NOT_FOUND"]);
            return result ? decode(result.data, id) : null;
        },
        async transition(id, version, before, after) {
            if (!stamp(version) || !validRecord(before, environment, id) || !validRecord(after, environment, id) ||
                baseKeys.filter(k => k !== "status").some(k => before[k] !== after[k]) ||
                !(before.status === "pending" && after.status === "sending" ||
                    before.status === "sending" && ["sent", "reviewRequired"].includes(after.status) &&
                    before.claimedAt === after.claimedAt)) throw denied();
            const result = await call({ method: "PATCH", url: url(id) + "?currentDocument.updateTime=" + encodeURIComponent(version),
                data: { fields: { notification: { stringValue: JSON.stringify(after) } } } },
                ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
            if (!result) return false;
            const confirmed = decode(result.data, id);
            if (Object.keys(after).some(k => confirmed.record[k] !== after[k])) throw unavailable();
            return confirmed.version;
        },
    });
}

module.exports = { createSecurityNotificationDelivery, createFirestoreSecurityNotificationStore };
