"use strict";

const { randomBytes } = require("node:crypto");
const { OAuthError } = require("./fmr-google-authorization.js");

const VERSION = /^[1-9][0-9]{0,19}$/;
const ID = /^[A-Za-z0-9_-]{43}$/;
const BASE = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_auth_grants";
const makeId = () => randomBytes(32).toString("base64url");
const error = (code, message) => new OAuthError(code, message);
const busy = () => error("CREDENTIAL_BUSY", "Google connection is being updated. Retry shortly.");
const recovery = () => error("CREDENTIAL_RECOVERY_REQUIRED", "Google connection needs credential recovery.");
const reconnect = () => error("REAUTHORIZATION_REQUIRED", "Reconnect the approved Google account.");

function binding(value) {
    return { subject: value.subject, email: value.email, generation: value.generation };
}
function sameBinding(a, b) {
    return Boolean(a && b && a.subject === b.subject && a.email === b.email && a.generation === b.generation);
}
function validPointer(value) {
    return value === null || (value && typeof value.subject === "string" && value.subject.length > 0 &&
        value.subject.length <= 255 && typeof value.email === "string" && value.email.length > 0 &&
        typeof value.generation === "string" && ID.test(value.generation) &&
        typeof value.version === "string" && VERSION.test(value.version));
}
function validState(state) {
    if (!state || !validPointer(state.active) || typeof state.reconnect !== "boolean") return false;
    const p = state.pending;
    return p === null || (p && typeof p.id === "string" && ID.test(p.id) &&
        ["login", "refresh"].includes(p.kind) && Number.isSafeInteger(p.startedAt) &&
        ["running", "staged"].includes(p.phase) &&
        (p.phase === "running" ? p.next === null : p.next !== null && validPointer(p.next)));
}
const empty = () => ({ active: null, reconnect: false, pending: null });

function createGrantCoordinator({ store, vault, authorization, allowedEmail, clock = Date.now } = {}) {
    const approved = String(allowedEmail ?? "").trim().toLowerCase();
    if (!approved || !store || !vault || !authorization) throw new Error("Grant configuration is incomplete.");
    let cache = null;
    async function read() {
        const item = await store.read();
        if (item === null) return { state: empty(), version: null };
        if (!validState(item.state) || typeof item.version !== "string" || !item.version) throw recovery();
        return item;
    }
    async function write(item, state) {
        if (!validState(state)) throw recovery();
        if (!await store.compareAndSet(item.version, state)) throw busy();
        return read();
    }
    async function finalize(item) {
        const pending = item.state.pending;
        if (pending?.phase !== "staged") throw recovery();
        const grant = await vault.readGrant(pending.next.version);
        if (!sameBinding(grant, pending.next) || grant.email !== approved ||
            grant.operationId !== pending.id) throw recovery();
        return write(item, { active: pending.next, reconnect: false, pending: null });
    }
    async function ready() {
        let item = await read();
        if (item.state.pending?.phase === "staged") item = await finalize(item);
        if (item.state.pending) {
            // A timeout does not prove the old request stopped. Never steal its lock.
            if (clock() - item.state.pending.startedAt >= 120000) throw recovery();
            throw busy();
        }
        return item;
    }
    async function reserve(item, kind) {
        const pending = { id: makeId(), kind, startedAt: clock(), phase: "running", next: null };
        const locked = await write(item, { ...item.state, pending });
        if (locked.state.pending?.id !== pending.id || locked.state.pending.phase !== "running") throw busy();
        return locked;
    }
    async function load(pointer) {
        const grant = await vault.readGrant(pointer.version);
        if (!sameBinding(grant, pointer) || grant.email !== approved) throw recovery();
        return grant;
    }
    async function unlock(item, needsReconnect = item.state.reconnect) {
        await write(item, { active: item.state.active, reconnect: needsReconnect, pending: null });
    }
    async function stage(item, grant) {
        const id = item.state.pending.id;
        const version = await vault.appendGrant({ ...grant, operationId: id });
        if (typeof version !== "string" || !VERSION.test(version)) throw recovery();
        const next = { ...binding(grant), version };
        const staged = await write(item, { ...item.state, pending: { ...item.state.pending, phase: "staged", next } });
        if (staged.state.pending?.id !== id) throw busy();
        const committed = await finalize(staged);
        if (!sameBinding(committed.state.active, next) || committed.state.active.version !== version ||
            committed.state.pending || committed.state.reconnect) throw busy();
        return next;
    }
    function setCache(pointer, result) {
        if (typeof result.accessToken !== "string" || !result.accessToken ||
            !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= clock()) throw recovery();
        cache = { pointer, accessToken: result.accessToken, expiresAt: result.expiresAt };
        return { ...binding(pointer), accessToken: cache.accessToken, expiresAt: cache.expiresAt };
    }
    return Object.freeze({
        // Internal recovery only; caller must establish old worker quiescence before calling.
        // Never infer quiescence from an expired timeout or accept an arbitrary latest version.
        async recoverInterrupted({ operationId, secretVersion, confirmedQuiescent } = {}) {
            const item = await read();
            const pending = item.state.pending;
            if (confirmedQuiescent !== true || !pending || pending.id !== operationId ||
                pending.phase !== "running" || typeof secretVersion !== "string" || !VERSION.test(secretVersion)) throw recovery();
            const grant = await vault.readGrant(secretVersion);
            const old = item.state.active;
            if (grant.operationId !== operationId || grant.email !== approved ||
                (old && (grant.subject !== old.subject || (!item.state.reconnect && grant.generation !== old.generation))) ||
                !ID.test(grant.generation)) throw recovery();
            const next = { ...binding(grant), version: secretVersion };
            const staged = await write(item, { ...item.state, pending: { ...pending, phase: "staged", next } });
            if (staged.state.pending?.id !== operationId) throw busy();
            const committed = await finalize(staged);
            cache = null;
            return binding(committed.state.active);
        },
        // If no recoverable version exists, a verified-quiescent operation can be
        // abandoned only by requiring a fresh explicit reconnect, not by retrying blindly.
        async abandonInterrupted({ operationId, confirmedQuiescent } = {}) {
            const item = await read();
            const pending = item.state.pending;
            if (confirmedQuiescent !== true || !pending || pending.id !== operationId || pending.phase !== "running") throw recovery();
            await unlock(item, true);
            cache = null;
        },
        async currentBinding() {
            const { state } = await ready();
            return state.active && !state.reconnect ? binding(state.active) : null;
        },
        // Call only after durable browser-bound login state was consumed.
        async connect(exchangeInput) {
            const item = await reserve(await ready(), "login");
            const old = item.state.active;
            let result;
            try {
                result = await authorization.exchange(exchangeInput);
            } catch (e) {
                // Known rejected exchanges cannot have returned a replacement credential.
                if (e instanceof OAuthError && ["LOGIN_EXPIRED", "CREDENTIAL_UNAVAILABLE", "GOOGLE_RETRY_LATER", "ACCOUNT_NOT_ALLOWED"].includes(e.code)) {
                    await unlock(item);
                }
                throw e;
            }
            if (result.email !== approved || !result.subject || (old && old.subject !== result.subject)) {
                await unlock(item);
                throw error("ACCOUNT_NOT_ALLOWED", "Use the approved company Google account.");
            }
            if (!result.refreshToken) {
                if (!old || item.state.reconnect) { await unlock(item); throw reconnect(); }
                // Existing same-subject grant is retained, never overwritten with null.
                let prior;
                try { prior = await load(old); }
                catch (e) { await unlock(item); throw e; }
                if (prior.scope !== result.scope) { await unlock(item); throw error("SCOPE_NOT_GRANTED", "Google did not confirm the existing limited access."); }
                await unlock(item);
                cache = null;
                return binding(old);
            }
            const generation = old && !item.state.reconnect ? old.generation : makeId();
            const pointer = await stage(item, { ...binding({ ...result, generation }), scope: result.scope, refreshToken: result.refreshToken });
            cache = null;
            return binding(pointer);
        },
        // Session binding is checked again at the shared pointer before any refresh/cache use.
        async access(expectedBinding) {
            const item = await ready();
            const old = item.state.active;
            if (!old || item.state.reconnect || !sameBinding(old, expectedBinding)) throw reconnect();
            if (cache && sameBinding(cache.pointer, old) && cache.pointer.version === old.version &&
                cache.expiresAt - clock() > 60000) {
                return { ...binding(old), accessToken: cache.accessToken, expiresAt: cache.expiresAt };
            }
            const locked = await reserve(item, "refresh");
            let grant;
            try { grant = await load(old); }
            catch (e) { await unlock(locked); throw e; }
            let result;
            try { result = await authorization.refresh(grant); }
            catch (e) {
                if (e instanceof OAuthError && e.code === "REAUTHORIZATION_REQUIRED") {
                    cache = null;
                    await unlock(locked, true);
                } else if (e instanceof OAuthError && ["CREDENTIAL_UNAVAILABLE", "GOOGLE_RETRY_LATER"].includes(e.code)) {
                    await unlock(locked);
                }
                // Transport/unknown outcomes remain locked for explicit reconciliation.
                throw e;
            }
            if (result.subject !== old.subject || result.email !== old.email || result.scope !== grant.scope) throw recovery();
            let pointer = old;
            if (result.refreshToken !== grant.refreshToken) {
                pointer = await stage(locked, { ...binding(old), scope: grant.scope, refreshToken: result.refreshToken });
            } else {
                await unlock(locked);
            }
            return setCache(pointer, result);
        },
    });
}

function defaultRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}

function createFirestoreGrantStore({ environment, request } = {}) {
    if (!["candidate", "production"].includes(environment)) throw new Error("Grant environment is required.");
    const url = BASE + "/" + environment;
    const send = request || defaultRequest();
    async function call(options, conflicts) {
        try { return { data: await send(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw error("CREDENTIAL_UNAVAILABLE", "Google credential coordination is unavailable.");
        }
    }
    return Object.freeze({
        async read() {
            const result = await call({ method: "GET", url }, ["NOT_FOUND"]);
            if (!result) return null;
            let state;
            try {
                const raw = result.data.fields.state.stringValue;
                if (typeof raw !== "string" || raw.length > 8192) throw recovery();
                state = JSON.parse(raw);
            } catch { throw recovery(); }
            if (!validState(state) || typeof result.data.updateTime !== "string") throw recovery();
            return { state, version: result.data.updateTime };
        },
        async compareAndSet(version, state) {
            if (!validState(state) || (version !== null && (typeof version !== "string" || !version))) throw recovery();
            // Serialize only allowlisted metadata, not arbitrary provider objects or tokens.
            const cleanPointer = p => p ? { ...binding(p), version: p.version } : null;
            const p = state.pending;
            const clean = { active: cleanPointer(state.active), reconnect: state.reconnect, pending: p ?
                { id: p.id, kind: p.kind, startedAt: p.startedAt, phase: p.phase, next: cleanPointer(p.next) } : null };
            const data = { fields: { state: { stringValue: JSON.stringify(clean) } } };
            const condition = version === null ? "currentDocument.exists=false" : "currentDocument.updateTime=" + encodeURIComponent(version);
            return Boolean(await call({ method: "PATCH", url: url + "?" + condition, data },
                ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]));
        },
    });
}

module.exports = { createGrantCoordinator, createFirestoreGrantStore };
