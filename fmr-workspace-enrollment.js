"use strict";

const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const { createOwnerBootstrapProof } = require("./fmr-owner-bootstrap.js");
const { createOwnerRecoveryProof } = require("./fmr-owner-recovery.js");
const { createOwnerDeliveryProof } = require("./fmr-owner-delivery.js");
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const denied = () => Object.assign(Error("Enrollment not authorized."), { code: "ENROLLMENT_DENIED" });

// Private HTTP composition only. No provisioning, public approval secret
// generation, session issuance, recovery-code storage or logging here.
function createWorkspaceEnrollment({ environment, identity, passkeys, challengeStore,
    approval = null, request, clock = Date.now, enabled = false } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof identity?.verifyIdentity !== "function" ||
        typeof enabled !== "boolean") throw Error("Enrollment configuration incomplete.");
    const verifyIdentity = proof => identity.verifyIdentity(proof);
    const common = { environment, verifyIdentity, passkeys, store: challengeStore, clock };
    const bootstrap = createOwnerBootstrapProof({ ...common, approval });
    const recovery = createOwnerRecoveryProof(common);
    const delivery = createOwnerDeliveryProof(common);
    const workspace = createFirestoreWorkspaceStore({ environment, request, clock, allowDeviceRegistration: enabled,
        verifyOwnerBootstrap: bootstrap.verify, ownerRecovery: recovery, ownerDelivery: delivery });
    async function handle(path, { actor, credential, loginProof, input } = {}) {
        if (!enabled || !exact(actor, ["environment", "workspaceId", "subject"]) || actor.environment !== environment ||
            !token(loginProof)) throw denied();
        const verified = await verifyIdentity(loginProof);
        if (!exact(verified, ["environment", "workspaceId", "subject"]) ||
            Object.keys(actor).some(k => actor[k] !== verified[k])) throw denied();
        if (path === "/workspace-auth/device/inspect") {
            if (!exact(input, [])) throw denied();
            return workspace.inspectInstallation(actor, credential);
        }
        if (path === "/workspace-auth/device/register") {
            if (!exact(input, ["label"]) || typeof input.label !== "string") throw denied();
            return workspace.registerPendingDevice(actor, input.label);
        }
        if (path === "/workspace-auth/owner/codes/begin") {
            if (!exact(input, ["action"]) || !["acknowledge", "replace"].includes(input.action)) throw denied();
            return workspace.beginOwnerDelivery(actor, credential, input.action, loginProof);
        }
        if (path === "/workspace-auth/owner/codes/finish") {
            if (!["acknowledge", "replace"].includes(input?.action) ||
                !exact(input, ["action", "version", "challenge", "assertion", ...(input.action === "acknowledge" ? ["savedCode"] : [])]) ||
                !stamp(input.version) || !token(input.challenge) ||
                (input.action === "acknowledge" && !token(input.savedCode))) throw denied();
            return workspace.finishOwnerDelivery(actor, credential, input.action, input.version,
                { loginProof, challenge: input.challenge, assertion: input.assertion }, input.savedCode ?? null);
        }
        const first = ["/workspace-auth/owner/bootstrap/begin", "/workspace-auth/owner/bootstrap/finish"].includes(path);
        const restoring = ["/workspace-auth/owner/recovery/begin", "/workspace-auth/owner/recovery/finish"].includes(path);
        if (!first && !restoring) throw denied();
        if (first && !approval) throw denied();
        const begin = path.endsWith("/begin");
        const keys = ["version", ...(first ? ["approvalSecret"] : begin ? [] : ["recoveryCode"]),
            ...(begin ? [] : ["registrationChallenge", "possessionChallenge", "registration", "assertion"])];
        if (!exact(input, keys) || !stamp(input.version) || (first && !token(input.approvalSecret)) ||
            (restoring && !begin && (typeof input.recoveryCode !== "string" || input.recoveryCode.length > 128))) throw denied();
        if (begin) {
            const context = await workspace.ownerPendingContext(actor, credential, input.version, first ? "bootstrap" : "recover");
            return first ? bootstrap.begin(context, input.approvalSecret, loginProof) : recovery.begin(context, loginProof);
        }
        const proof = { loginProof, registrationChallenge: input.registrationChallenge,
            possessionChallenge: input.possessionChallenge, registration: input.registration, assertion: input.assertion };
        return first ? workspace.bootstrapOwnerDevice(actor, credential, input.version, { ...proof, secret: input.approvalSecret }) :
            workspace.recoverOwnerDevice(actor, credential, input.version, input.recoveryCode, proof);
    }
    return Object.freeze({ handle });
}
module.exports = { createWorkspaceEnrollment };
