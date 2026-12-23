"use strict";
const { createPrivateKey, createPublicKey, createHash, sign } = require("node:crypto");
const MAX_MS = 24 * 60 * 60 * 1000;
const { ORIGINS } = require("./fmr-google-authorization.js");
function createOfflineLeaseSigner({ privateKey, durationMs, hostEnvironment = "candidate", clock = Date.now } = {}) {
    if (!Object.hasOwn(ORIGINS, hostEnvironment) || typeof privateKey !== "string" || !Number.isSafeInteger(durationMs) || durationMs < 60000 || durationMs > MAX_MS)
        throw Error("Offline lease requires a pinned P-256 signing key and bounded duration.");
    let key;
    try { key = createPrivateKey(privateKey); } catch { throw Error("Offline signing key invalid."); }
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
        throw Error("Offline signing key must use P-256.");
    const publicKey = createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64url");
    function issue({ actor, credential, decision, sessionExpiresAt, activeRouteTestUntil=null, activeRouteEnabled=false }) {
        const issuedAt = clock();
        if(typeof activeRouteEnabled!=="boolean"||(activeRouteEnabled&&(activeRouteTestUntil!==null||actor.workspaceId==="frn-284-isolated-acceptance")))
            throw Error("Owner route lease not authorized.");
        if(activeRouteTestUntil!==null&&(hostEnvironment!=="candidate"||actor.workspaceId!=="frn-284-isolated-acceptance"||
            !Number.isSafeInteger(activeRouteTestUntil)||activeRouteTestUntil<=issuedAt||
            activeRouteTestUntil-issuedAt>7*86400000||activeRouteTestUntil>decision.entitlementExpiresAt))
            throw Error("Isolated route test lease not authorized.");
        const expiresAt = Math.min(issuedAt + durationMs, sessionExpiresAt, decision.entitlementExpiresAt,
            activeRouteTestUntil??Infinity);
        if (actor.environment !== "candidate" || decision.environment !== actor.environment || decision.role !== "owner" ||
            decision.subject !== actor.subject || decision.workspaceId !== actor.workspaceId ||
            decision.deviceId !== credential.deviceId || !Number.isSafeInteger(issuedAt) || issuedAt < 0 ||
            !Number.isSafeInteger(expiresAt) || expiresAt <= issuedAt ||
            typeof credential.secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(credential.secret)) throw Error("Offline lease not authorized.");
        const claim = { schema: 1, origin: ORIGINS[hostEnvironment], workspaceId: actor.workspaceId, subject: actor.subject, deviceId: credential.deviceId,
            deviceDigest: createHash("sha256").update(credential.secret).digest("hex"), issuedAt, expiresAt,
            ...(activeRouteTestUntil!==null?{activeRouteTestUntil}:{}),
            ...(activeRouteEnabled?{activeRouteEnabled:true}:{}) };
        const payload = Buffer.from(JSON.stringify(claim)).toString("base64url");
        return { payload, signature: sign("sha256", Buffer.from(payload), { key, dsaEncoding: "ieee-p1363" }).toString("base64url") };
    }
    return Object.freeze({ publicKey, issue });
}
module.exports = { createOfflineLeaseSigner, MAX_MS };
