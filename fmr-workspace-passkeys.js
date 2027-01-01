"use strict";

const { createHash } = require("node:crypto");
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions,
    verifyAuthenticationResponse } = require("@simplewebauthn/server");
const { ORIGINS } = require("./fmr-google-authorization.js");
const { TTL_MS } = require("./fmr-privileged-proof.js");
const ALGORITHMS = [-7, -257]; // ES256 and RS256.
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const hash = value => createHash("sha256").update(value);
const validIdentity = (v, environment) => exact(v, ["environment", "workspaceId", "subject"]) &&
    v.environment === environment && typeof v.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v.workspaceId) &&
    typeof v.subject === "string" && v.subject.length > 0 && v.subject.length <= 255 &&
    v.subject.trim() === v.subject && !/[\x00-\x20\x7f]/.test(v.subject);
const counterValid = v => Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff;
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const deny = () => Object.assign(Error("Administrator passkey verification failed."), { code: "PASSKEY_DENIED" });
const unavailable = () => Object.assign(Error("Administrator passkey verification unavailable."), { code: "PASSKEY_UNAVAILABLE" });
function bytes(value, max) {
    if (typeof value !== "string" || !value || value.length > Math.ceil(max * 4 / 3) ||
        !/^[A-Za-z0-9_-]+$/.test(value)) throw deny();
    const decoded = Buffer.from(value, "base64url");
    if (!decoded.length || decoded.length > max || decoded.toString("base64url") !== value) throw deny();
    return decoded;
}
function challengeBytes(challenge) {
    const result = bytes(challenge, 32);
    if (result.length !== 32) throw deny();
    return result;
}
function userHandle(identity) {
    return hash(JSON.stringify([identity.environment, identity.workspaceId, identity.subject])).digest();
}
function validFactor(factor, identity) {
    if (!exact(factor, ["schemaVersion", "environment", "workspaceId", "subject", "id", "publicKey", "counter",
        "deviceType", "backedUp", "status"]) || factor.schemaVersion !== 1 ||
        factor.environment !== identity.environment || factor.workspaceId !== identity.workspaceId ||
        factor.subject !== identity.subject || !counterValid(factor.counter) ||
        !["singleDevice", "multiDevice"].includes(factor.deviceType) || typeof factor.backedUp !== "boolean" ||
        (factor.deviceType === "singleDevice" && factor.backedUp) || !["active", "revoked"].includes(factor.status)) return false;
    try { bytes(factor.id, 1024); bytes(factor.publicKey, 4096); return true; } catch { return false; }
}

// Bound browser response sizes and reject cross-origin ceremonies. Signature,
// authenticator data, challenge, RP ID, origin and UV checks are delegated to
// SimpleWebAuthn, not implemented with custom cryptography.
function responseInput(value, registration) {
    if (!value || typeof value !== "object" || Array.isArray(value) || value.type !== "public-key" ||
        !value.response || typeof value.response !== "object" || Array.isArray(value.response) ||
        !value.clientExtensionResults || typeof value.clientExtensionResults !== "object" ||
        Array.isArray(value.clientExtensionResults)) throw deny();
    bytes(value.id, 1024);
    if (value.rawId !== value.id) throw deny();
    let data;
    try {
        data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes(value.response.clientDataJSON, 8192)));
    } catch { throw deny(); }
    if (!data || typeof data !== "object" || (data.crossOrigin !== undefined && data.crossOrigin !== false) ||
        Object.hasOwn(data, "topOrigin")) throw deny();
    const response = { clientDataJSON: value.response.clientDataJSON };
    if (registration) {
        bytes(value.response.attestationObject, 65536);
        response.attestationObject = value.response.attestationObject;
    } else {
        bytes(value.response.authenticatorData, 8192);
        bytes(value.response.signature, 4096);
        Object.assign(response, { authenticatorData: value.response.authenticatorData, signature: value.response.signature });
        if (value.response.userHandle !== undefined && value.response.userHandle !== null) {
            bytes(value.response.userHandle, 64);
            response.userHandle = value.response.userHandle;
        }
    }
    // No client extension is requested or trusted as authority.
    return { id: value.id, rawId: value.rawId, type: "public-key", response, clientExtensionResults: {} };
}

// Registration methods are internal ceremony primitives, not an enrollment
// authorization or persistence API. A future privately authorized, one-use
// bootstrap/recovery transaction must consume its own bound registration
// challenge, verify possession, and atomically install the returned factor.
function createWorkspacePasskeys({ environment, hostEnvironment = environment, factors } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || !Object.hasOwn(ORIGINS, hostEnvironment) || typeof factors?.read !== "function" ||
        typeof factors?.advance !== "function") throw Error("Passkey configuration incomplete.");
    const origin = ORIGINS[hostEnvironment], rpID = new URL(origin).hostname;
    function validate(identity, challenge) {
        if (!validIdentity(identity, environment)) throw deny();
        return challengeBytes(challenge);
    }
    async function registrationOptions(identity, challenge) {
        const nonce = validate(identity, challenge);
        return generateRegistrationOptions({
            rpName: "Field Route Navigator", rpID, userName: userHandle(identity).toString("base64url"),
            userDisplayName: "Workspace administrator", userID: new Uint8Array(userHandle(identity)),
            challenge: new Uint8Array(nonce), timeout: TTL_MS, attestationType: "none",
            authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
            supportedAlgorithmIDs: ALGORITHMS,
        });
    }
    async function verifyRegistration(identity, challenge, response) {
        validate(identity, challenge);
        identity = Object.freeze({ ...identity });
        const input = responseInput(response, true);
        try {
            const result = await verifyRegistrationResponse({
                response: input, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
                requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: ALGORITHMS,
            });
            if (result.verified !== true || !result.registrationInfo) throw deny();
            const info = result.registrationInfo, credential = info.credential;
            const factor = { schemaVersion: 1, ...identity, id: credential.id,
                publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter,
                deviceType: info.credentialDeviceType, backedUp: info.credentialBackedUp, status: "active" };
            if (factor.id !== input.id || !validFactor(factor, identity)) throw deny();
            return Object.freeze(factor);
        } catch { throw deny(); }
    }
    async function read(identity) {
        let row;
        try { row = await factors.read(identity); } catch { throw unavailable(); }
        if (!row || !stamp(row.version) || !validFactor(row.factor, identity) || row.factor.status !== "active") throw deny();
        return row;
    }
    async function authenticationOptions(identity, challenge) {
        const nonce = validate(identity, challenge);
        const { factor } = await read(Object.freeze({ ...identity }));
        return generateAuthenticationOptions({ rpID, challenge: new Uint8Array(nonce), timeout: TTL_MS,
            allowCredentials: [{ id: factor.id }], userVerification: "required" });
    }
    // Verify possession of a newly registered or current public credential.
    // The caller must independently consume a bound, fresh ceremony challenge.
    // This primitive cannot install a factor or authorize a business action.
    async function verifyNewAssertion(identity, challenge, assertion, factor) {
        validate(identity, challenge);
        identity = Object.freeze({ ...identity });
        if (!validFactor(factor, identity) || factor.status !== "active") throw deny();
        factor = Object.freeze({ ...factor });
        const input = responseInput(assertion, false);
        if (input.id !== factor.id || (input.response.userHandle &&
            input.response.userHandle !== userHandle(identity).toString("base64url"))) throw deny();
        let info;
        try {
            const result = await verifyAuthenticationResponse({
                response: input, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
                requireUserVerification: true,
                credential: { id: factor.id, publicKey: new Uint8Array(bytes(factor.publicKey, 4096)), counter: factor.counter },
            });
            if (result.verified !== true) throw deny();
            info = result.authenticationInfo;
            if (info.userVerified !== true || info.credentialID !== factor.id ||
                info.credentialDeviceType !== factor.deviceType || !counterValid(info.newCounter) ||
                (factor.counter !== 0 || info.newCounter !== 0) && info.newCounter <= factor.counter ||
                typeof info.credentialBackedUp !== "boolean") throw deny();
        } catch { throw deny(); }
        return Object.freeze({ ...factor, counter: info.newCounter, backedUp: info.credentialBackedUp });
    }
    // Current enrolled factor only, with conditional persistence.
    async function verifyAssertion({ identity, challenge, assertion } = {}) {
        validate(identity, challenge);
        identity = Object.freeze({ ...identity });
        const row = await read(identity);
        const next = await verifyNewAssertion(identity, challenge, assertion, row.factor);
        let committed;
        try { committed = await factors.advance(identity, row.version, next); } catch { throw unavailable(); }
        if (committed !== true) throw deny();
        return true;
    }
    return Object.freeze({ rpID, registrationOptions, verifyRegistration, authenticationOptions, verifyAssertion, verifyNewAssertion });
}

// One active passkey per named administrator for initial rollout. No public
// create/replace/delete method. Future factor installation/revocation must
// be in an atomic workspace lifecycle commit (including workspace version)
// and use this same scoped document. Counter writes intentionally do not
// change the workspace version, since the challenge binds that version.
function passkeyDocumentPath(identity) {
    if (!identity || !Object.hasOwn(ORIGINS, identity.environment) || !validIdentity(identity, identity.environment)) throw deny();
    return (identity.environment === "candidate" ? "fmr_candidate_admin_passkeys/" : "fmr_admin_passkeys/") + userHandle(identity).toString("hex");
}

function createFirestorePasskeyStore({ environment, request } = {}) {
    if (!Object.hasOwn(ORIGINS, environment) || (request !== undefined && typeof request !== "function")) {
        throw Error("Passkey storage configuration incomplete.");
    }
    const root = "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/";
    const path = identity => {
        if (!validIdentity(identity, environment)) throw deny();
        return root + passkeyDocumentPath(identity);
    };
    let send = request;
    if (!send) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        send = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    async function call(options, conflicts = []) {
        try { return { data: await send(options) }; }
        catch (error) {
            if (conflicts.includes(error?.response?.data?.error?.status)) return null;
            throw unavailable();
        }
    }
    return Object.freeze({
        async read(identity) {
            const url = path(identity), result = await call({ method: "GET", url }, ["NOT_FOUND"]);
            if (!result) return null;
            const data = result.data, raw = data?.fields?.factor?.stringValue;
            if (data?.name !== url.slice("https://firestore.googleapis.com/v1/".length) ||
                !stamp(data.updateTime) || !exact(data.fields, ["factor"]) || !exact(data.fields.factor, ["stringValue"]) ||
                typeof raw !== "string" || Buffer.byteLength(raw) > 16384) throw unavailable();
            let factor;
            try { factor = JSON.parse(raw); } catch { throw unavailable(); }
            if (!validFactor(factor, identity)) throw unavailable();
            return { factor, version: data.updateTime };
        },
        async advance(identity, version, factor) {
            if (!stamp(version) || !validFactor(factor, identity) || factor.status !== "active") throw deny();
            const result = await call({ method: "PATCH",
                url: path(identity) + "?currentDocument.updateTime=" + encodeURIComponent(version),
                data: { fields: { factor: { stringValue: JSON.stringify(factor) } } } },
                ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]);
            if (!result) return false;
            if (result.data?.name !== path(identity).slice("https://firestore.googleapis.com/v1/".length) ||
                !stamp(result.data.updateTime) || !exact(result.data.fields, ["factor"]) ||
                result.data.fields.factor?.stringValue !== JSON.stringify(factor)) throw unavailable();
            return true;
        },
    });
}

// The canonical owner credential is additional, not a replacement of the
// legacy RP credential. Bind it to the stable original factor identity (not
// its mutable signature counter). Existing recovery/rotation atomically
// changes that primary credential and makes its companion unusable.
function productionOwnerPasskeyPath(identity) {
    if (identity?.environment !== "candidate") throw deny();
    return passkeyDocumentPath(identity) + "-production";
}
function ownerFactorAnchor(factor) {
    return createHash("sha256").update(JSON.stringify([factor.id, factor.publicKey])).digest("hex");
}
function createProductionOwnerPasskeyStore({ request } = {}) {
    const primary = createFirestorePasskeyStore({ environment: "candidate", request });
    const root = "projects/free-map-router/databases/fmr-auth/documents/";
    const base = "https://firestore.googleapis.com/v1/" + root;
    let send = request;
    if (!send) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        send = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    async function call(options, conflicts = []) {
        try { return await send(options); }
        catch (e) { if (conflicts.includes(e?.response?.data?.error?.status)) return null; throw unavailable(); }
    }
    async function readAdditional(identity) {
        const path = productionOwnerPasskeyPath(identity);
        const d = await call({ method: "GET", url: base + path }, ["NOT_FOUND"]);
        if (!d) return null;
        const raw = d.fields?.factor?.stringValue, anchor = d.fields?.anchor?.stringValue;
        if (d.name !== root + path || !stamp(d.updateTime) || !exact(d.fields, ["factor", "anchor"]) ||
            !exact(d.fields.factor, ["stringValue"]) || !exact(d.fields.anchor, ["stringValue"]) ||
            typeof raw !== "string" || Buffer.byteLength(raw) > 16384 ||
            typeof anchor !== "string" || !/^[a-f0-9]{64}$/.test(anchor)) throw unavailable();
        let factor;
        try { factor = JSON.parse(raw); } catch { throw unavailable(); }
        if (!validFactor(factor, identity)) throw unavailable();
        return { factor, anchor, version: d.updateTime };
    }
    const applicable = (prior, extra) => prior?.factor.status === "active" && extra?.factor.status === "active" &&
        extra.anchor === ownerFactorAnchor(prior.factor);
    return Object.freeze({
        readAdditional,
        async read(identity) {
            const prior = await primary.read(identity), extra = await readAdditional(identity);
            return applicable(prior, extra) ? extra : prior;
        },
        async advance(identity, version, factor) {
            const prior = await primary.read(identity), extra = await readAdditional(identity);
            if (!applicable(prior, extra)) {
                if (!prior || prior.version !== version || ownerFactorAnchor(factor) !== ownerFactorAnchor(prior.factor)) return false;
                return primary.advance(identity, version, factor);
            }
            if (extra.version !== version || !validFactor(factor, identity) || factor.status !== "active" ||
                ownerFactorAnchor(factor) !== ownerFactorAnchor(extra.factor)) return false;
            // The anchor and extra credential must still be current at the
            // counter write, including a concurrent lost-owner recovery.
            const result = await call({ method: "POST", url: base.slice(0, -1) + ":commit", data: { writes: [
                { verify: root + passkeyDocumentPath(identity), currentDocument: { updateTime: prior.version } },
                { update: { name: root + productionOwnerPasskeyPath(identity), fields: {
                    factor: { stringValue: JSON.stringify(factor) }, anchor: { stringValue: extra.anchor },
                } }, currentDocument: { updateTime: extra.version } },
            ] } }, ["NOT_FOUND", "FAILED_PRECONDITION", "ABORTED"]);
            if (!result) return false;
            if (!stamp(result.commitTime) || result.writeResults?.length !== 2) throw unavailable();
            return true;
        },
    });
}

module.exports = { createWorkspacePasskeys, createFirestorePasskeyStore, createProductionOwnerPasskeyStore,
    validFactor, passkeyDocumentPath, productionOwnerPasskeyPath, ownerFactorAnchor };
