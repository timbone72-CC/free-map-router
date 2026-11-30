"use strict";

const { randomBytes, createHash } = require("node:crypto");
const { IDLE_MS, ABSOLUTE_MS } = require("./fmr-server-session.js");
const COOKIE_NAME = "__Host-fmr-workspace-session";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash = value => createHash("sha256").update(value).digest("hex");
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const tokenValid = token => typeof token === "string" && TOKEN.test(token);
const validIdentity = (value, environment) => exact(value, ["environment", "workspaceId", "subject"]) &&
    value.environment === environment && typeof value.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value.workspaceId) &&
    typeof value.subject === "string" && value.subject.length > 0 && value.subject.length <= 255 &&
    value.subject.trim() === value.subject && !/[\x00-\x20\x7f]/.test(value.subject);
const validCredential = value => exact(value, ["deviceId", "secret"]) &&
    typeof value.deviceId === "string" && UUID.test(value.deviceId) && tokenValid(value.secret);
const denied = () => Object.assign(Error("Workspace session is not authorized."), { code: "WORKSPACE_SESSION_DENIED" });
const unavailable = () => Object.assign(Error("Workspace session is temporarily unavailable."), { code: "WORKSPACE_SESSION_UNAVAILABLE" });

function readWorkspaceSessionCookie(header) {
    if (typeof header !== "string" || header.length > 16384) return null;
    const matches = header.split(";").map(value => value.trim()).filter(value => value.startsWith(COOKIE_NAME + "="));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(COOKIE_NAME.length + 1);
    return tokenValid(token) ? token : null;
}
function cookie(token, seconds) {
    return COOKIE_NAME + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + seconds;
}
function validRecord(record, environment, time) {
    if (!exact(record, ["environment", "workspaceId", "subject", "deviceId", "createdAt", "lastActivityAt", "expiresAt"])) return false;
    const { environment: env, workspaceId, subject, deviceId, createdAt, lastActivityAt, expiresAt } = record;
    return validIdentity({ environment: env, workspaceId, subject }, environment) && typeof deviceId === "string" && UUID.test(deviceId) &&
        [createdAt, lastActivityAt, expiresAt].every(Number.isSafeInteger) && createdAt >= 0 &&
        createdAt <= lastActivityAt && lastActivityAt <= time &&
        expiresAt === Math.min(createdAt + ABSOLUTE_MS, lastActivityAt + IDLE_MS) && time < expiresAt;
}

// Server-only. verifyLogin must independently verify/consume the Google
// identity proof and resolve its authorized workspace; it must never echo a
// browser-provided identity. No live provider, HTTP route or cookie delivery
// is connected in this batch. The device credential is a separate proof on
// every request, not a display label or a field inside the session cookie.
function createWorkspaceSessionService({ environment, store, workspaceStore, verifyLogin, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        ["create", "read", "replace", "remove"].some(name => typeof store?.[name] !== "function") ||
        typeof workspaceStore?.authenticateDevice !== "function" || typeof verifyLogin !== "function" ||
        typeof clock !== "function") throw Error("Workspace session configuration is incomplete.");
    function now() {
        const value = clock();
        if (!Number.isSafeInteger(value) || value < 0 || value > 8640000000000000 - ABSOLUTE_MS) throw unavailable();
        return value;
    }
    async function deviceApproved(identity, credential) {
        try {
            const device = await workspaceStore.authenticateDevice(identity, credential);
            return device?.status === "approved" && device.deviceId === credential.deviceId && device.subject === identity.subject;
        } catch { throw unavailable(); }
    }
    async function storage(method, ...args) {
        try { return await store[method](...args); } catch { throw unavailable(); }
    }
    async function issue(loginProof, credential) {
        if (!validCredential(credential)) throw denied();
        credential = Object.freeze({ ...credential });
        let identity;
        try { identity = await verifyLogin(loginProof); } catch { throw denied(); }
        if (!validIdentity(identity, environment)) throw denied();
        identity = Object.freeze({ ...identity });
        if (!await deviceApproved(identity, credential)) throw denied();
        const createdAt = now();
        const record = { ...identity, deviceId: credential.deviceId, createdAt, lastActivityAt: createdAt,
            expiresAt: createdAt + IDLE_MS };
        for (let attempt = 0; attempt < 3; attempt++) {
            const token = randomBytes(32).toString("base64url"), key = hash(token);
            if (await storage("create", key, record) === true) {
                // Revocation after creation cannot turn this receipt into
                // authority: recheck current device before returning and
                // again on every future authenticate.
                if (!await deviceApproved(identity, credential)) {
                    await storage("remove", key);
                    throw denied();
                }
                return { token, cookie: cookie(token, ABSOLUTE_MS / 1000), expiresAt: record.expiresAt };
            }
        }
        throw unavailable();
    }

    async function authenticate(token, credential) {
        if (!tokenValid(token) || !validCredential(credential)) return null;
        credential = Object.freeze({ ...credential });
        const key = hash(token);
        for (let attempt = 0; attempt < 4; attempt++) {
            const stored = await storage("read", key);
            const time = now();
            if (!validRecord(stored?.record, environment, time) ||
                stored.record.deviceId !== credential.deviceId || typeof stored.version !== "string" || !stored.version) return null;
            const record = stored.record;
            const identity = Object.freeze({ environment, workspaceId: record.workspaceId, subject: record.subject });
            if (!await deviceApproved(identity, credential)) return null;
            const renewedAt = now();
            if (!validRecord(record, environment, renewedAt) || renewedAt < time) return null;
            const next = { ...record, lastActivityAt: renewedAt,
                expiresAt: Math.min(record.createdAt + ABSOLUTE_MS, renewedAt + IDLE_MS) };
            if (await storage("replace", key, stored.version, next) === true) {
                // Recheck membership/device after conditional session renewal.
                // A later protected operation still needs current entitlement,
                // role, record scope and dispatch authorization. This is not
                // an atomic transaction spanning the session and workspace.
                if (!await deviceApproved(identity, credential)) return null;
                const checkedAt = now();
                if (checkedAt < renewedAt || checkedAt >= next.expiresAt) return null;
                return Object.freeze({ ...identity, deviceId: record.deviceId, expiresAt: next.expiresAt,
                    csrfToken: hash("fmr-workspace-session-csrf:" + token) });
            }
        }
        throw unavailable();
    }

    async function revoke(token, credential) {
        // Sign-out can clear this browser's cookie without deleting any
        // local business data. A copied session token alone cannot delete
        // a different installation's server-side session.
        if (tokenValid(token) && validCredential(credential)) {
            credential = Object.freeze({ ...credential });
            const key = hash(token), stored = await storage("read", key);
            if (validRecord(stored?.record, environment, now()) && stored.record.deviceId === credential.deviceId) {
                const identity = { environment, workspaceId: stored.record.workspaceId, subject: stored.record.subject };
                if (await deviceApproved(identity, credential)) await storage("remove", key);
            }
        }
        return cookie("", 0);
    }
    return Object.freeze({ issue, authenticate, revoke });
}

module.exports = { COOKIE_NAME, readWorkspaceSessionCookie, createWorkspaceSessionService };
