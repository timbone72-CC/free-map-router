"use strict";
const { createHash } = require("node:crypto");
const { ORIGINS } = require("./fmr-google-authorization.js");
const INVITE_MS = 24 * 60 * 60 * 1000, ENROLL_MS = 300000;
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const subject = v => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\x00-\x20\x7f]/.test(v);
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, "base64url").toString("base64url") === v;
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const denied = () => Object.assign(Error("Invitation or enrollment not authorized."), { code: "DELIVERY_DENIED" });
const unavailable = () => Object.assign(Error("Invitation or enrollment unavailable."), { code: "DELIVERY_UNAVAILABLE" });
const identityValid = (v, env) => exact(v, ["environment", "workspaceId", "subject"]) && v.environment === env &&
    typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) && subject(v.subject);
const sameIdentity = (a, b) => a.environment === b.environment && a.workspaceId === b.workspaceId && a.subject === b.subject;
const inviteKey = identity => hash(["invite-v1", identity.environment, identity.workspaceId, identity.subject]);
const enrollKey = (identity, deviceId, ownerProduction) => hash([ownerProduction ? "owner-production-enroll-v1" : "enroll-v1", identity.environment, identity.workspaceId, identity.subject, deviceId]);
function validRecord(r, environment, ownerProduction = false) {
    if (!r || !identityValid(r.identity, environment) || !Number.isSafeInteger(r.createdAt) || r.createdAt < 0 ||
        !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= r.createdAt || !stamp(r.version)) return false;
    if (r.kind === "invite") return exact(r, ["kind", "identity", "actorSubject", "actorDeviceId", "version", "createdAt", "expiresAt", "acceptedAt"]) &&
        subject(r.actorSubject) && r.actorSubject !== r.identity.subject && uuid(r.actorDeviceId) &&
        r.expiresAt === r.createdAt + INVITE_MS && (r.acceptedAt === null ||
            Number.isSafeInteger(r.acceptedAt) && r.acceptedAt >= r.createdAt && r.acceptedAt < r.expiresAt);
    const c = r.ceremony;
    return r.kind === "enrollment" && exact(r, ["kind", "identity", "deviceId", "version", "createdAt", "expiresAt", "ceremony"]) &&
        uuid(r.deviceId) && exact(c, ["registrationOptions", "possessionChallenge", "ownerDeviceId", "version", "rpID", "expiresAt"]) &&
        c.version === r.version && c.expiresAt === r.expiresAt && r.expiresAt <= r.createdAt + ENROLL_MS &&
        uuid(c.ownerDeviceId) && c.ownerDeviceId !== r.deviceId && c.rpID === new URL(ORIGINS[ownerProduction ? "production" : environment]).hostname &&
        c.registrationOptions?.rp?.id === c.rpID && token(c.registrationOptions.challenge) &&
        token(c.possessionChallenge) && c.possessionChallenge !== c.registrationOptions.challenge &&
        c.registrationOptions.authenticatorSelection?.userVerification === "required";
}
// Private CAS mailbox. No e-mail address as authority, public discovery,
// raw Google proofs, signed assertions or recovery codes stored here.
function createWorkspaceDelivery({ environment, store, clock = Date.now, ownerProduction = false } = {}) {
    if (typeof ownerProduction !== "boolean" || (ownerProduction && environment !== "candidate") || !Object.hasOwn(ORIGINS, environment) || ["read", "write", "consume"].some(k => typeof store?.[k] !== "function"))
        throw Error("Delivery configuration incomplete.");
    function now() {
        const t = clock();
        if (!Number.isSafeInteger(t) || t < 0 || t > 8640000000000000 - INVITE_MS) throw unavailable();
        return t;
    }
    async function read(key) {
        const row = await store.read(key);
        if (row === null) return null;
        if (!stamp(row?.version) || !validRecord(row.record, environment, ownerProduction)) throw unavailable();
        return row;
    }
    function live(row, identity, kind, time = now()) {
        const r = row?.record;
        return r?.kind === kind && sameIdentity(r.identity, identity) && r.createdAt <= time && time < r.expiresAt;
    }
    async function issue({ identity, actorDeviceId, intent, version } = {}) {
        if (!identityValid(identity, environment) || !uuid(actorDeviceId) || !stamp(version) ||
            !exact(intent, ["action", "targetSubject"]) || intent.action !== "member.invite" ||
            !subject(intent.targetSubject) || intent.targetSubject === identity.subject) throw denied();
        const target = { ...identity, subject: intent.targetSubject }, key = inviteKey(target), prior = await read(key), time = now();
        // Same invitation can be inspected/finalized; a new approved issue
        // explicitly replaces stale or expired invitations, not live consent.
        if (live(prior, target, "invite", time) && prior.record.version === version) {
            if (prior.record.actorSubject !== identity.subject || prior.record.actorDeviceId !== actorDeviceId) throw denied();
            return { invitationPending: true, accepted: prior.record.acceptedAt !== null, expiresAt: prior.record.expiresAt };
        }
        const record = { kind: "invite", identity: target, actorSubject: identity.subject, actorDeviceId,
            version, createdAt: time, expiresAt: time + INVITE_MS, acceptedAt: null };
        if (await store.write(key, record, prior?.version ?? null) !== true) throw unavailable();
        return { invitationPending: true, accepted: false, expiresAt: record.expiresAt };
    }
    async function canAccept(identity) {
        if (!identityValid(identity, environment)) return false;
        return live(await read(inviteKey(identity)), identity, "invite");
    }
    async function accept(identity) {
        if (!identityValid(identity, environment)) throw denied();
        const key = inviteKey(identity), row = await read(key), time = now();
        if (!live(row, identity, "invite", time)) throw denied();
        if (row.record.acceptedAt !== null) return { accepted: true };
        if (await store.write(key, { ...row.record, acceptedAt: time }, row.version) !== true) throw unavailable();
        return { accepted: true };
    }
    async function consume({ identity, actorDeviceId, intent, version } = {}) {
        if (!identityValid(identity, environment) || !uuid(actorDeviceId) || !stamp(version) ||
            !exact(intent, ["action", "targetSubject"]) || intent.action !== "member.invite" || !subject(intent.targetSubject)) throw denied();
        const target = { ...identity, subject: intent.targetSubject }, key = inviteKey(target), row = await read(key);
        if (!live(row, target, "invite") || row.record.acceptedAt === null ||
            row.record.actorSubject !== identity.subject || row.record.actorDeviceId !== actorDeviceId || row.record.version !== version) throw denied();
        if (await store.consume(key, row.version) !== true || now() >= row.record.expiresAt) throw denied();
        return { subject: target.subject };
    }
    async function deliver({ identity, deviceId, ceremony } = {}) {
        const time = now(), record = { kind: "enrollment", identity, deviceId, version: ceremony?.version,
            createdAt: time, expiresAt: ceremony?.expiresAt, ceremony };
        if (!validRecord(record, environment, ownerProduction)) throw denied();
        const key = enrollKey(identity, deviceId, ownerProduction), prior = await read(key);
        if (live(prior, identity, "enrollment", time) && prior.record.version === record.version) throw denied();
        return store.write(key, record, prior?.version ?? null);
    }
    async function take({ identity, deviceId, version } = {}) {
        if (!identityValid(identity, environment) || !uuid(deviceId) || !stamp(version)) throw denied();
        const key = enrollKey(identity, deviceId, ownerProduction), row = await read(key);
        if (!live(row, identity, "enrollment") || row.record.deviceId !== deviceId || row.record.version !== version) throw denied();
        if (await store.consume(key, row.version) !== true || now() >= row.record.expiresAt) throw denied();
        return row.record.ceremony;
    }
    return Object.freeze({ issue, canAccept, accept, consume, deliver, take });
}
function createFirestoreWorkspaceDeliveryStore({ environment, request, ownerProduction = false } = {}) {
    if (typeof ownerProduction !== "boolean" || (ownerProduction && environment !== "candidate") || !Object.hasOwn(ORIGINS, environment) || (request !== undefined && typeof request !== "function"))
        throw Error("Delivery storage configuration incomplete.");
    const root = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_workspace_" +
        (environment === "candidate" ? "candidate_" : "") + "delivery";
    let send = request;
    if (!send) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        send = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    const path = key => {
        if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) throw denied();
        return root + "/" + key;
    };
    async function call(options, conflicts) {
        try { return await send(options); }
        catch (e) { if (conflicts.includes(e?.response?.data?.error?.status)) return null; throw unavailable(); }
    }
    return Object.freeze({
        async read(key) {
            const url = path(key), doc = await call({ method: "GET", url }, ["NOT_FOUND"]);
            if (!doc) return null;
            const fields = doc.fields, raw = fields?.record?.stringValue;
            if (doc.name !== url.slice("https://firestore.googleapis.com/v1/".length) || !stamp(doc.updateTime) ||
                !exact(fields, ["record", "expiresAt"]) || !exact(fields.record, ["stringValue"]) ||
                !exact(fields.expiresAt, ["timestampValue"]) || typeof raw !== "string" || Buffer.byteLength(raw) > 32768) throw unavailable();
            let record;
            try { record = JSON.parse(raw); } catch { throw unavailable(); }
            if (!validRecord(record, environment, ownerProduction) || Date.parse(fields.expiresAt.timestampValue) !== record.expiresAt) throw unavailable();
            return { record, version: doc.updateTime };
        },
        async write(key, record, prior) {
            const url = path(key);
            if (!validRecord(record, environment, ownerProduction) || (prior !== null && !stamp(prior))) throw denied();
            const raw = JSON.stringify(record);
            if (Buffer.byteLength(raw) > 32768) throw denied();
            const data = { fields: { record: { stringValue: raw }, expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() } } };
            const result = await call(prior === null ? { method: "POST", url: root + "?documentId=" + key, data } :
                { method: "PATCH", url: url + "?currentDocument.updateTime=" + encodeURIComponent(prior), data },
                ["ALREADY_EXISTS", "NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]);
            if (!result) return false;
            if (result.name !== url.slice("https://firestore.googleapis.com/v1/".length) || !stamp(result.updateTime)) throw unavailable();
            return true;
        },
        async consume(key, prior) {
            if (!stamp(prior)) throw denied();
            const result = await call({ method: "DELETE", url: path(key) + "?currentDocument.updateTime=" + encodeURIComponent(prior) },
                ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]);
            return result !== null;
        },
    });
}
module.exports = { createWorkspaceDelivery, createFirestoreWorkspaceDeliveryStore };
