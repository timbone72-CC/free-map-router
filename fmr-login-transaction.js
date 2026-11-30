"use strict";

const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { OAuthError } = require("./fmr-google-authorization.js");

const COOKIE_NAME = "__Host-fmr-login";
const WORKSPACE_COOKIE_NAME = "__Host-fmr-workspace-login";
const LOGIN_MS = 600000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const KEY = /^[a-f0-9]{64}$/;
const opaque = value => typeof value === "string" && TOKEN.test(value);
const keyValid = value => typeof value === "string" && KEY.test(value);
const hash = value => createHash("sha256").update(value).digest("hex");
const expired = () => new OAuthError("LOGIN_EXPIRED", "Start Google sign-in again.");
const unavailable = () => new OAuthError("CREDENTIAL_UNAVAILABLE", "Google sign-in storage is unavailable.");

function readLoginCookie(header, cookieName = COOKIE_NAME) {
    if (typeof header !== "string" || header.length > 16384) return null;
    const matches = header.split(";").map(part => part.trim()).filter(part => part.startsWith(cookieName + "="));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(cookieName.length + 1);
    return opaque(token) ? token : null;
}

function loginCookie(token, cookieName = COOKIE_NAME) {
    return cookieName + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600";
}
function clearLoginCookie() {
    return COOKIE_NAME + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0";
}

function validRecord(record) {
    return Boolean(record && keyValid(record.browserHash) && opaque(record.nonce) &&
        opaque(record.verifier) && Number.isSafeInteger(record.expiresAt) && record.expiresAt > 0);
}
function sameHash(a, b) {
    return keyValid(a) && keyValid(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function createLoginTransactions({ store, authorization, clock = Date.now, workspace = false } = {}) {
    if (typeof workspace !== "boolean" || !store || !authorization || typeof authorization.begin !== "function" ||
        ["create", "read", "consume"].some(name => typeof store[name] !== "function")) {
        throw new Error("Login transaction configuration is incomplete.");
    }
    const cookieName = workspace ? WORKSPACE_COOKIE_NAME : COOKIE_NAME;
    return Object.freeze({
        async begin({ consent = false } = {}) {
            const now = clock();
            const { url, transaction } = authorization.begin({ consent: consent === true });
            const browser = randomBytes(32).toString("base64url");
            const record = { browserHash: hash(browser), nonce: transaction?.nonce,
                verifier: transaction?.verifier, expiresAt: transaction?.expiresAt };
            if (!opaque(transaction?.state) || !validRecord(record) ||
                record.expiresAt <= now || record.expiresAt > now + LOGIN_MS + 1000) throw unavailable();
            if (!await store.create(hash(transaction.state), record)) throw unavailable();
            return { url, cookie: loginCookie(browser, cookieName) };
        },
        async consume({ state, cookieHeader } = {}) {
            const browser = readLoginCookie(cookieHeader, cookieName);
            if (!opaque(state) || !browser) throw expired();
            const key = hash(state);
            const item = await store.read(key);
            const record = item?.record;
            const now = clock();
            if (!validRecord(record) || typeof item.version !== "string" || !item.version ||
                record.expiresAt <= now || record.expiresAt > now + LOGIN_MS + 1000 ||
                !sameHash(record.browserHash, hash(browser))) throw expired();
            // Only the winner of the exact-version delete may exchange the code.
            if (!await store.consume(key, item.version)) throw expired();
            if (record.expiresAt <= clock()) throw expired();
            return { state, nonce: record.nonce, verifier: record.verifier, expiresAt: record.expiresAt };
        },
    });
}

function defaultRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}

function createFirestoreLoginStore({ environment, request, workspace = false } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof workspace !== "boolean") throw new Error("Login environment is required.");
    const collection = workspace
        ? (environment === "candidate" ? "fmr_workspace_candidate_logins" : "fmr_workspace_logins")
        : (environment === "candidate" ? "fmr_auth_candidate_logins" : "fmr_auth_logins");
    const base = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/" + collection;
    const send = request || defaultRequest();
    function url(key) {
        if (!keyValid(key)) throw new Error("Invalid login key.");
        return base + "/" + key;
    }
    async function call(options, conflicts = []) {
        try { return { data: await send(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    return Object.freeze({
        async create(key, record) {
            url(key);
            if (!validRecord(record)) throw unavailable();
            const data = { fields: {
                browserHash: { stringValue: record.browserHash },
                nonce: { stringValue: record.nonce },
                verifier: { stringValue: record.verifier },
                expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() },
            } };
            return Boolean(await call({ method: "POST", url: base + "?documentId=" + key, data }, ["ALREADY_EXISTS"]));
        },
        async read(key) {
            const result = await call({ method: "GET", url: url(key) }, ["NOT_FOUND"]);
            if (!result) return null;
            const f = result.data?.fields;
            const record = { browserHash: f?.browserHash?.stringValue, nonce: f?.nonce?.stringValue,
                verifier: f?.verifier?.stringValue, expiresAt: Date.parse(f?.expiresAt?.timestampValue ?? "") };
            if (!validRecord(record) || typeof result.data.updateTime !== "string" || !result.data.updateTime) throw unavailable();
            return { record, version: result.data.updateTime };
        },
        async consume(key, version) {
            if (typeof version !== "string" || !version) throw unavailable();
            return Boolean(await call({ method: "DELETE", url: url(key) + "?currentDocument.updateTime=" + encodeURIComponent(version) },
                ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]));
        },
    });
}

module.exports = { COOKIE_NAME, WORKSPACE_COOKIE_NAME, LOGIN_MS, readLoginCookie, clearLoginCookie, createLoginTransactions, createFirestoreLoginStore };
