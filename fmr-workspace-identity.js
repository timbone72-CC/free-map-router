"use strict";

const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { CLIENT_ID, ORIGINS } = require("./fmr-google-authorization.js");
const { createLoginTransactions, createFirestoreLoginStore } = require("./fmr-login-transaction.js");
const { createWorkspaceAccess } = require("./fmr-workspace-access.js");

const PROOF_COOKIE = "__Host-fmr-workspace-proof";
const LOGIN_MS = 600000, PROOF_MS = 300000, CANDIDATE_OWNER_PROOF_MS = 1800000;
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, "base64url").toString("base64url") === v;
const hash = v => createHash("sha256").update(v).digest("hex");
const keyValid = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const random = () => randomBytes(32).toString("base64url");
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const subjectValid = v => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\x00-\x20\x7f]/.test(v);
const workspaceValid = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const credential = v => typeof v === "string" && v.length > 0 && v.length <= 16384 && !/[\x00-\x20\x7f]/.test(v);
const denied = () => Object.assign(Error("Workspace identity verification failed."), { code: "WORKSPACE_IDENTITY_DENIED" });
const unavailable = () => Object.assign(Error("Workspace identity verification unavailable."), { code: "WORKSPACE_IDENTITY_UNAVAILABLE" });
function same(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}
function now(clock, horizon = LOGIN_MS) {
    const time = clock();
    if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000 - horizon) throw unavailable();
    return time;
}
function defaultVerifier() {
    const { OAuth2Client } = require("google-auth-library");
    const client = new OAuth2Client(CLIENT_ID);
    return async idToken => (await client.verifyIdToken({ idToken, audience: CLIENT_ID })).getPayload();
}

// Separate identity-only OAuth flow. No Drive consent, offline grant,
// refresh-token storage, owner-grant access, or automatic membership creation.
// The exact new redirect must be registered before a future HTTP rollout.
function createWorkspaceGoogleAuthorization({ environment, readClientSecret, fetchImpl = globalThis.fetch,
    verifyIdToken = null, clock = Date.now } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || typeof readClientSecret !== "function" ||
        typeof fetchImpl !== "function" || (verifyIdToken !== null && typeof verifyIdToken !== "function") ||
        typeof clock !== "function") throw Error("Workspace Google identity configuration incomplete.");
    const verify = verifyIdToken || defaultVerifier();
    const redirectUri = ORIGINS[environment] + "/workspace-auth/callback";
    function begin() {
        const transaction = { state: random(), nonce: random(), verifier: random(), expiresAt: now(clock) + LOGIN_MS };
        const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        url.search = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri,
            response_type: "code", scope: "openid email", access_type: "online",
            include_granted_scopes: "false", state: transaction.state, nonce: transaction.nonce,
            code_challenge: createHash("sha256").update(transaction.verifier).digest("base64url"),
            code_challenge_method: "S256" }).toString();
        return { url: url.toString(), transaction };
    }
    async function exchange({ code, state, transaction } = {}) {
        if (!credential(code) || !token(state) || !token(transaction?.state) || !same(state, transaction.state) ||
            !token(transaction.nonce) || !token(transaction.verifier) || !Number.isSafeInteger(transaction.expiresAt) ||
            transaction.expiresAt <= now(clock) || transaction.expiresAt > now(clock) + LOGIN_MS) throw denied();
        let secret, body;
        try {
            secret = await readClientSecret();
            if (!credential(secret)) throw Error();
            const response = await fetchImpl("https://oauth2.googleapis.com/token", {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
                headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
                body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret, grant_type: "authorization_code",
                    code, redirect_uri: redirectUri, code_verifier: transaction.verifier }),
            });
            if (!response.ok) throw Error();
            body = await response.json();
        } catch { throw unavailable(); }
        if (!credential(body?.id_token) || !credential(body?.access_token) ||
            String(body.token_type ?? "").toLowerCase() !== "bearer" ||
            typeof body.scope !== "string" || body.scope.length > 4096) throw denied();
        const scopes = new Set(body.scope.trim().split(/\s+/));
        if (!scopes.has("openid") || !(scopes.has("email") || scopes.has("https://www.googleapis.com/auth/userinfo.email")) ||
            [...scopes].some(s => !["openid", "email", "https://www.googleapis.com/auth/userinfo.email"].includes(s))) throw denied();
        let claims;
        try { claims = await verify(body.id_token); } catch { throw denied(); }
        if (!subjectValid(claims?.sub) || claims.email_verified !== true ||
            typeof claims.email !== "string" || claims.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(claims.email) ||
            !same(claims.nonce, transaction.nonce) ||
            (claims.at_hash !== undefined && !same(claims.at_hash,
                createHash("sha256").update(body.access_token).digest().subarray(0, 16).toString("base64url"))) ||
            now(clock) >= transaction.expiresAt) throw denied();
        // Never return Google tokens or use email as membership authority.
        return Object.freeze({ subject: claims.sub });
    }
    return Object.freeze({ begin, exchange });
}

function readWorkspaceProofCookie(header) {
    if (typeof header !== "string" || header.length > 16384) return null;
    const matches = header.split(";").map(v => v.trim()).filter(v => v.startsWith(PROOF_COOKIE + "="));
    if (matches.length !== 1) return null;
    const value = matches[0].slice(PROOF_COOKIE.length + 1);
    return token(value) ? value : null;
}
function proofCookie(value, seconds) {
    return PROOF_COOKIE + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + seconds;
}
function validRecord(record, environment, hostEnvironment = environment) {
    return exact(record, ["environment", "workspaceId", "subject", "createdAt", "expiresAt"]) &&
        record.environment === environment && workspaceValid(record.workspaceId) && subjectValid(record.subject) &&
        Number.isSafeInteger(record.createdAt) && record.createdAt >= 0 &&
        Number.isSafeInteger(record.expiresAt) && (record.expiresAt === record.createdAt + PROOF_MS ||
            (hostEnvironment === "candidate" && environment === "candidate" && record.expiresAt === record.createdAt + CANDIDATE_OWNER_PROOF_MS));
}

// One server-selected workspace for this rollout. Login cannot select another
// workspace, issue a membership, or authorize business access. A short-lived
// identity proof is reusable only for identity checks during the same
// ceremony; session issuance consumes it conditionally. The independently
// bound one-use enrollment/recovery challenges remain mandatory.
function createWorkspaceIdentityService({ environment, hostEnvironment = environment, workspaceId, authorization, loginStore, proofStore,
    workspaceStore, clock = Date.now, invitations = null } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || !Object.hasOwn(ORIGINS, hostEnvironment) || !workspaceValid(workspaceId) ||
        typeof authorization?.exchange !== "function" ||
        ["create", "read", "consume"].some(k => typeof proofStore?.[k] !== "function") ||
        typeof workspaceStore?.readAccessSnapshot !== "function" || typeof clock !== "function" ||
        (invitations !== null && typeof invitations.canAccept !== "function")) {
        throw Error("Workspace identity service configuration incomplete.");
    }
    const login = createLoginTransactions({ store: loginStore, authorization, workspace: true, clock });
    const access = createWorkspaceAccess({ environment, readAccessSnapshot: identity => workspaceStore.readAccessSnapshot(identity) });
    async function membership(identity) {
        try { return await access.resolveMembership(identity); } catch { throw denied(); }
    }
    async function storage(method, ...args) {
        try { return await proofStore[method](...args); } catch { throw unavailable(); }
    }
    async function finish({ code, state, cookieHeader } = {}, admitIdentity = null) {
        if (admitIdentity !== null && typeof admitIdentity !== "function") throw denied();
        // Existing browser/PKCE/nonce state transaction is consumed first.
        const transaction = await login.consume({ state, cookieHeader });
        const verified = await authorization.exchange({ code, state, transaction });
        if (!exact(verified, ["subject"]) || !subjectValid(verified.subject)) throw denied();
        const identity = Object.freeze({ environment, workspaceId, subject: verified.subject });
        // Charge the verified actor before looking up any invitation.
        if (admitIdentity) await admitIdentity(identity);
        let member;
        try { member = await membership(identity); }
        catch (e) { if (!invitations || await invitations.canAccept(identity) !== true) throw e; }
        // Candidate owner setup includes out-of-band approval and offline code saving.
        // Bound the longer proof to the verified owner; other actors and production stay at five minutes.
        const duration = hostEnvironment === "candidate" && environment === "candidate" && member?.role === "owner" ? CANDIDATE_OWNER_PROOF_MS : PROOF_MS;
        const createdAt = now(clock, duration), expiresAt = createdAt + duration;
        const proof = random();
        if (await storage("create", hash(proof), { ...identity, createdAt, expiresAt }) !== true) throw unavailable();
        return { cookie: proofCookie(proof, duration / 1000), expiresAt };
    }
    async function check(proof, consume, invitationOnly = false) {
        if (!token(proof)) throw denied();
        const key = hash(proof), row = await storage("read", key), time = now(clock, PROOF_MS);
        const record = row?.record;
        if (!validRecord(record, environment, hostEnvironment) || record.workspaceId !== workspaceId ||
            record.createdAt > time || time >= record.expiresAt || !stamp(row.version)) throw denied();
        const identity = Object.freeze({ environment, workspaceId, subject: record.subject });
        const extended = record.expiresAt - record.createdAt === CANDIDATE_OWNER_PROOF_MS;
        if (extended && invitationOnly) throw denied();
        if (invitationOnly) {
            if (!invitations || await invitations.canAccept(identity) !== true) throw denied();
        } else {
            const member = await membership(identity);
            if (extended && member.role !== "owner") throw denied();
        }
        if (now(clock, PROOF_MS) >= record.expiresAt) throw denied();
        if (consume && await storage("consume", key, row.version) !== true) throw denied();
        if (now(clock, PROOF_MS) >= record.expiresAt) throw denied();
        return identity;
    }
    return Object.freeze({ begin: login.begin, finish, verifyIdentity: proof => check(proof, false),
        verifyInvitation: proof => check(proof, false, true),
        verifyLogin: proof => check(proof, true), clearProofCookie: () => proofCookie("", 0) });
}

function createFirestoreWorkspaceProofStore({ environment, hostEnvironment = environment, request } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || !Object.hasOwn(ORIGINS, hostEnvironment) || (request !== undefined && typeof request !== "function")) throw Error("Workspace proof storage configuration incomplete.");
    const collection = hostEnvironment === "candidate" ? "fmr_workspace_candidate_identity_proofs" : "fmr_workspace_identity_proofs";
    const root = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/" + collection;
    let send = request;
    if (!send) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        send = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    const path = key => {
        if (!keyValid(key)) throw denied();
        return root + "/" + key;
    };
    async function call(options, conflicts = []) {
        try { return { data: await send(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    return Object.freeze({
        async create(key, record) {
            path(key);
            if (!validRecord(record, environment, hostEnvironment)) throw denied();
            return Boolean(await call({ method: "POST", url: root + "?documentId=" + key, data: { fields: {
                environment: { stringValue: record.environment }, workspaceId: { stringValue: record.workspaceId },
                subject: { stringValue: record.subject }, createdAt: { timestampValue: new Date(record.createdAt).toISOString() },
                expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() },
            } } }, ["ALREADY_EXISTS"]));
        },
        async read(key) {
            const url = path(key), result = await call({ method: "GET", url }, ["NOT_FOUND"]);
            if (!result) return null;
            const doc = result.data, fields = doc?.fields;
            if (doc?.name !== url.slice("https://firestore.googleapis.com/v1/".length) || !stamp(doc.updateTime) ||
                !exact(fields, ["environment", "workspaceId", "subject", "createdAt", "expiresAt"]) ||
                !["environment", "workspaceId", "subject"].every(k => exact(fields[k], ["stringValue"])) ||
                !["createdAt", "expiresAt"].every(k => exact(fields[k], ["timestampValue"]))) throw unavailable();
            const record = { environment: fields.environment.stringValue, workspaceId: fields.workspaceId.stringValue,
                subject: fields.subject.stringValue, createdAt: Date.parse(fields.createdAt.timestampValue),
                expiresAt: Date.parse(fields.expiresAt.timestampValue) };
            if (!validRecord(record, environment, hostEnvironment)) throw unavailable();
            return { record, version: doc.updateTime };
        },
        async consume(key, version) {
            if (!stamp(version)) throw denied();
            return Boolean(await call({ method: "DELETE", url: path(key) + "?currentDocument.updateTime=" + encodeURIComponent(version) },
                ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]));
        },
    });
}

module.exports = { createWorkspaceGoogleAuthorization, createWorkspaceIdentityService, createFirestoreWorkspaceProofStore,
    readWorkspaceProofCookie, PROOF_COOKIE, PROOF_MS };
