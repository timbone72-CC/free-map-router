"use strict";

const { randomBytes, createHash } = require("node:crypto");

const DAY = 24 * 60 * 60 * 1000;
const IDLE_MS = 30 * DAY;
const ABSOLUTE_MS = 90 * DAY;
const COOKIE_NAME = "__Host-fmr-session";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const KEY = /^[a-f0-9]{64}$/;

function digest(value) {
    return createHash("sha256").update(value).digest("hex");
}

function sessionCsrfToken(token) {
    if (typeof token !== "string" || !TOKEN.test(token)) throw new Error("Invalid session token.");
    return digest("fmr-session-csrf:" + token);
}

function sessionCookie(token) {
    if (!TOKEN.test(token)) throw new Error("Invalid session token.");
    return COOKIE_NAME + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + ABSOLUTE_MS / 1000;
}

function clearSessionCookie() {
    return COOKIE_NAME + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0";
}

function readSessionCookie(header) {
    if (typeof header !== "string" || header.length > 16384) return null;
    const matches = header.split(";").map(part => part.trim())
        .filter(part => part.startsWith(COOKIE_NAME + "="));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(COOKIE_NAME.length + 1);
    return TOKEN.test(token) ? token : null;
}

function normalizeBinding(value, allowedEmail) {
    const subject = value?.subject;
    const generation = value?.generation;
    const email = typeof value?.email === "string" ? value.email.trim().toLowerCase() : "";
    if (typeof subject !== "string" || !subject || subject.length > 255 ||
        typeof generation !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(generation) ||
        email !== allowedEmail) return null;
    return { subject, email, generation };
}

function validRecord(record, binding, now) {
    if (!record || record.subject !== binding.subject || record.email !== binding.email ||
        record.generation !== binding.generation) return false;
    const { createdAt, lastActivityAt, expiresAt } = record;
    return [createdAt, lastActivityAt, expiresAt].every(Number.isSafeInteger) &&
        createdAt >= 0 && createdAt <= lastActivityAt && lastActivityAt <= now &&
        expiresAt === Math.min(createdAt + ABSOLUTE_MS, lastActivityAt + IDLE_MS) &&
        now < expiresAt;
}

function createSessionService({ store, allowedEmail, clock = Date.now } = {}) {
    const approved = String(allowedEmail ?? "").trim().toLowerCase();
    if (!approved || !store || ["create", "read", "replace", "remove"].some(name => typeof store[name] !== "function")) {
        throw new Error("Session configuration is incomplete.");
    }
    function now() {
        const value = clock();
        if (!Number.isSafeInteger(value) || value < 0 || value > 8640000000000000 - ABSOLUTE_MS) throw new Error("Invalid session clock.");
        return value;
    }
    return Object.freeze({
        async issue(verifiedGrant, deviceLabel = "") {
            const binding = normalizeBinding(verifiedGrant, approved);
            if (!binding) throw new Error("Invalid verified grant binding.");
            const createdAt = now();
            const record = {
                ...binding, createdAt, lastActivityAt: createdAt,
                expiresAt: createdAt + IDLE_MS,
                deviceLabel: typeof deviceLabel === "string" ? deviceLabel.trim().slice(0, 80) : "",
            };
            for (let attempt = 0; attempt < 3; attempt++) {
                const token = randomBytes(32).toString("base64url");
                if (await store.create(digest(token), record)) {
                    return { token, cookie: sessionCookie(token), expiresAt: record.expiresAt };
                }
            }
            throw new Error("Session creation failed.");
        },
        async authenticate(token, currentVerifiedGrant) {
            const binding = normalizeBinding(currentVerifiedGrant, approved);
            if (!binding || typeof token !== "string" || !TOKEN.test(token)) return null;
            const key = digest(token);
            for (let attempt = 0; attempt < 4; attempt++) {
                const stored = await store.read(key);
                const time = now();
                if (!validRecord(stored?.record, binding, time)) return null;
                const record = stored.record;
                const next = {
                    ...record,
                    lastActivityAt: time,
                    expiresAt: Math.min(record.createdAt + ABSOLUTE_MS, time + IDLE_MS),
                };
                // A conditional replacement must never recreate a deleted session.
                if (await store.replace(key, stored.version, next)) {
                    return {
                        ...binding, expiresAt: next.expiresAt,
                        csrfToken: sessionCsrfToken(token),
                    };
                }
            }
            throw new Error("Session changed concurrently; retry request.");
        },
        async revoke(token) {
            if (typeof token === "string" && TOKEN.test(token)) await store.remove(digest(token));
            return clearSessionCookie();
        },
    });
}

const FIELD_NAMES = ["subject", "email", "generation", "deviceLabel", "createdAt", "lastActivityAt", "expiresAt"];
const TIME_FIELDS = new Set(["createdAt", "lastActivityAt", "expiresAt"]);
const WORKSPACE_FIELDS = ["environment", "workspaceId", "subject", "deviceId", "createdAt", "lastActivityAt", "expiresAt"];

function encodeRecord(record, fields = FIELD_NAMES) {
    return { fields: Object.fromEntries(fields.map(name => [
        name, TIME_FIELDS.has(name) ? { timestampValue: new Date(record[name]).toISOString() } : { stringValue: record[name] },
    ])) };
}

function decodeDocument(data, fields = FIELD_NAMES) {
    if (!data || typeof data.updateTime !== "string" || !data.fields) throw new Error("Invalid session document.");
    const record = {};
    for (const name of fields) {
        const value = data.fields[name];
        record[name] = TIME_FIELDS.has(name) ? Date.parse(value?.timestampValue ?? "") : value?.stringValue;
        if (TIME_FIELDS.has(name) ? !Number.isSafeInteger(record[name]) : typeof record[name] !== "string") {
            throw new Error("Invalid session document.");
        }
    }
    return { record, version: data.updateTime };
}

function defaultFirestoreRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}

function createSessionStore({ environment, request, workspace = false } = {}) {
    if (!["candidate", "production"].includes(environment)) throw new Error("Session environment is required.");
    const collection = workspace
        ? (environment === "candidate" ? "fmr_workspace_candidate_sessions" : "fmr_workspace_sessions")
        : (environment === "candidate" ? "fmr_auth_candidate_sessions" : "fmr_auth_sessions");
    const fields = workspace ? WORKSPACE_FIELDS : FIELD_NAMES;
    const base = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/" + collection;
    const send = request || defaultFirestoreRequest();
    function documentUrl(key) {
        if (typeof key !== "string" || !KEY.test(key)) throw new Error("Invalid session key.");
        return base + "/" + key;
    }
    async function call(options, expectedErrors = []) {
        try {
            return { data: await send(options) };
        } catch (error) {
            const status = error?.response?.data?.error?.status;
            if (expectedErrors.includes(status)) return null;
            // Do not propagate client errors containing authorization headers or session data.
            throw new Error("Session storage unavailable.");
        }
    }
    return Object.freeze({
        async create(key, record) {
            documentUrl(key);
            return Boolean(await call({ method: "POST", url: base + "?documentId=" + key, data: encodeRecord(record, fields) }, ["ALREADY_EXISTS"]));
        },
        async read(key) {
            const result = await call({ method: "GET", url: documentUrl(key) }, ["NOT_FOUND"]);
            if (!result) return null;
            if (workspace && (result.data?.name !== documentUrl(key).slice("https://firestore.googleapis.com/v1/".length) ||
                !result.data.fields || Object.keys(result.data.fields).length !== fields.length ||
                !Number.isFinite(Date.parse(result.data.updateTime)))) throw new Error("Invalid session document.");
            return decodeDocument(result.data, fields);
        },
        async replace(key, version, record) {
            if (typeof version !== "string" || !version) throw new Error("Session version is required.");
            const url = documentUrl(key) + "?currentDocument.updateTime=" + encodeURIComponent(version);
            return Boolean(await call({ method: "PATCH", url, data: encodeRecord(record, fields) }, ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]));
        },
        async remove(key) {
            await call({ method: "DELETE", url: documentUrl(key) }, ["NOT_FOUND"]);
        },
    });
}

function createFirestoreSessionStore({ environment, request } = {}) {
    return createSessionStore({ environment, request });
}

// Different collections prevent legacy owner-grant cookies from being accepted
// as workspace/device sessions. Legacy adapter behavior remains unchanged.
function createFirestoreWorkspaceSessionStore({ environment, request } = {}) {
    return createSessionStore({ environment, request, workspace: true });
}

module.exports = {
    IDLE_MS, ABSOLUTE_MS, COOKIE_NAME, readSessionCookie, clearSessionCookie,
    createSessionService, createFirestoreSessionStore, createFirestoreWorkspaceSessionStore, sessionCsrfToken,
};
