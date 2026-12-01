"use strict";

const { createPrivilegedProofService } = require("./fmr-privileged-proof.js");
const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const subject = v => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\x00-\x20\x7f]/.test(v);
const stamp = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
const denied = () => Object.assign(Error("Management action not authorized."), { code: "MANAGEMENT_DENIED" });
const mutations = Object.freeze({
    "device.approve": "updateDevice", "device.revoke": "updateDevice", "device.replace": "updateDevice",
    "member.assignRole": "updateMembership", "member.revoke": "updateMembership",
    "sharing.manage": "updatePermissionSettings", "sharing.setCeiling": "updatePermissionSettings",
});

// No general verifier endpoint or reusable elevated session. All writes
// go through the existing policy-owning store, with a request-local proof
// callback invoked inside the mutation. No mutable global request state.
function createWorkspaceManagement({ environment, sessions, passkeys, challengeStore,
    workspaceOptions = {}, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        ["authenticationOptions", "verifyAssertion"].some(k => typeof passkeys?.[k] !== "function") ||
        !workspaceOptions || typeof workspaceOptions !== "object" || Array.isArray(workspaceOptions) ||
        Object.keys(workspaceOptions).some(k => !["request", "allowDeviceRegistration", "allowMembershipChanges"].includes(k)))
        throw Error("Management configuration incomplete.");
    const options = Object.freeze({ ...workspaceOptions, environment, clock });
    const read = createFirestoreWorkspaceStore(options);
    const proofs = createPrivilegedProofService({ environment, sessions, workspaceStore: read, store: challengeStore,
        verifyAssertion: args => passkeys.verifyAssertion(args), clock });
    async function handle(path, { actor, credential, sessionToken, input } = {}) {
        if (!exact(actor, ["environment", "workspaceId", "subject"]) || actor.environment !== environment ||
            !subject(actor.subject)) throw denied();
        if (path === "/workspace-auth/manage/members") return read.listMembers(actor, credential);
        if (path === "/workspace-auth/manage/devices") return read.listDevices(actor, credential);
        if (path === "/workspace-auth/manage/permissions") {
            if (!exact(input, ["targetSubject"]) || !subject(input.targetSubject)) throw denied();
            return read.readPermissionSettings(actor, credential, input.targetSubject);
        }
        const begin = path === "/workspace-auth/manage/challenge";
        if (!begin && path !== "/workspace-auth/manage/change") throw denied();
        if (!exact(input, ["intent", "version", ...(begin ? [] : ["proof"])]) || !stamp(input.version) ||
            !input.intent || typeof input.intent.action !== "string" || !Object.hasOwn(mutations, input.intent.action))
            throw denied();
        if (begin) {
            // Actual policy and target checks still run inside the mutation.
            const issued = await proofs.begin(sessionToken, credential, input.intent, input.version);
            const authenticationOptions = await passkeys.authenticationOptions(actor, issued.challenge);
            if (authenticationOptions?.challenge !== issued.challenge) throw denied();
            return { authenticationOptions, expiresAt: issued.expiresAt };
        }
        if (!exact(input.proof, ["challenge", "assertion"]) ||
            !input.proof.assertion || typeof input.proof.assertion !== "object" || Array.isArray(input.proof.assertion))
            throw denied();
        let consumed = false;
        const store = createFirestoreWorkspaceStore({ ...options, verifyPrivileged: async expected => {
            if (consumed) throw denied();
            consumed = true;
            return proofs.verify(sessionToken, credential, expected, input.proof);
        } });
        const result = await store[mutations[input.intent.action]](actor, credential, input.intent, input.version);
        if (!consumed) throw denied();
        return result;
    }
    return Object.freeze({ handle });
}

module.exports = { createWorkspaceManagement };
