"use strict";

const { createPrivilegedProofService } = require("./fmr-privileged-proof.js");
const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const { createAdminEnrollmentProof } = require("./fmr-admin-enrollment.js");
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
    workspaceOptions = {}, clock = Date.now, consumeMemberAcceptance = null, adminEnrollment = null, delivery = null, ownerProduction = null } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        ["authenticationOptions", "verifyAssertion"].some(k => typeof passkeys?.[k] !== "function") ||
        !workspaceOptions || typeof workspaceOptions !== "object" || Array.isArray(workspaceOptions) ||
        Object.keys(workspaceOptions).some(k => !["request", "allowDeviceRegistration", "allowMembershipChanges"].includes(k)) ||
        (delivery !== null && ["issue", "consume", "deliver", "take"].some(k => typeof delivery?.[k] !== "function")) ||
        (consumeMemberAcceptance !== null && typeof consumeMemberAcceptance !== "function") ||
        (adminEnrollment !== null && (!exact(adminEnrollment, ["verifyIdentity", "deliver"]) ||
            typeof adminEnrollment.verifyIdentity !== "function" || typeof adminEnrollment.deliver !== "function")) ||
        (ownerProduction !== null && (environment !== "candidate" || !adminEnrollment ||
            !exact(ownerProduction, ["mode", "ceremony", "delivery"]) || !["authorize", "finish"].includes(ownerProduction.mode) ||
            ["begin", "verify"].some(k => typeof ownerProduction.ceremony?.[k] !== "function") ||
            ["deliver", "take"].some(k => typeof ownerProduction.delivery?.[k] !== "function"))))
        throw Error("Management configuration incomplete.");
    const ceremony = adminEnrollment ? createAdminEnrollmentProof({
        environment, clock, passkeys, store: challengeStore, verifyIdentity: adminEnrollment.verifyIdentity,
    }) : null;
    const options = Object.freeze({ ...workspaceOptions, environment, clock, adminEnrollment: ceremony, ownerProductionEnrollment: ownerProduction?.ceremony ?? null });
    const allowed = Object.freeze({ ...mutations,
        ...(consumeMemberAcceptance || delivery ? { "member.invite": "updateMembership" } : {}),
        ...(delivery ? { "member.prepareInvite": "prepareMemberInvitation" } : {}),
        ...(ceremony ? { "admin.enrollFactor": "beginAdminEnrollment" } : {}),
        ...(ownerProduction?.mode === "authorize" ? { "owner.enrollProductionFactor": "beginAdminEnrollment" } : {}),
    });
    const read = createFirestoreWorkspaceStore(options);
    const proofs = createPrivilegedProofService({ environment, sessions, workspaceStore: read, store: challengeStore,
        verifyAssertion: args => passkeys.verifyAssertion(args), clock });
    async function handle(path, { actor, credential, sessionToken, input, loginProof } = {}) {
        if (!exact(actor, ["environment", "workspaceId", "subject"]) || actor.environment !== environment ||
            !subject(actor.subject)) throw denied();
        if (path === "/workspace-auth/manage/overview") {
            const members = await read.listMembers(actor, credential);
            const devices = await read.listDevices(actor, credential);
            if (members.version !== devices.version) throw Object.assign(Error("Management status changed."), { code: "WORKSPACE_POLICY_STALE" });
            const self = members.members.find(member => member.subject === actor.subject);
            if (self?.status !== "active" || !["owner", "admin"].includes(self.role)) throw denied();
            return { version: members.version, self: { subject: self.subject, role: self.role },
                members: members.members, devices: devices.devices,
                invitationAvailable: Boolean(delivery), enrollmentAvailable: Boolean(ceremony), deviceChangesAvailable: options.allowDeviceRegistration === true,
                membershipChangesAvailable: options.allowMembershipChanges === true,
                ...(self.role === "owner" && ownerProduction ? { ownerProductionEnrollment: ownerProduction.mode } : {}) };
        }
        if (path === "/workspace-auth/manage/members") return read.listMembers(actor, credential);
        if (path === "/workspace-auth/manage/devices") return read.listDevices(actor, credential);
        if (path === "/workspace-auth/manage/permissions") {
            if (!exact(input, ["targetSubject"]) || !subject(input.targetSubject)) throw denied();
            return read.readPermissionSettings(actor, credential, input.targetSubject);
        }
        if (path === "/workspace-auth/manage/admin-enrollment/take") {
            if (!ceremony || !delivery || !exact(input, []) || typeof loginProof !== "string") throw denied();
            const verified = await adminEnrollment.verifyIdentity(loginProof);
            if (!exact(verified, ["environment", "workspaceId", "subject"]) ||
                Object.keys(actor).some(k => actor[k] !== verified[k])) throw denied();
            const members = await read.listMembers(actor, credential);
            const member = members.members.find(m => m.subject === actor.subject && m.status === "active");
            const productionOwner = ownerProduction?.mode === "finish" && member?.role === "owner";
            if (member?.role !== "admin" && !productionOwner) throw denied();
            return (productionOwner ? ownerProduction.delivery : delivery).take({
                identity: actor, deviceId: credential.deviceId, version: members.version });
        }
        if (path === "/workspace-auth/manage/admin-enrollment/finish") {
            if (!ceremony || !exact(input, ["ownerDeviceId", "version", "registrationChallenge", "possessionChallenge", "registration", "assertion"]) ||
                !stamp(input.version) || typeof loginProof !== "string") throw denied();
            // The proof cookie is supplied by HTTP, never by request JSON.
            const verified = await adminEnrollment.verifyIdentity(loginProof);
            if (!exact(verified, ["environment", "workspaceId", "subject"]) ||
                Object.keys(actor).some(k => actor[k] !== verified[k])) throw denied();
            const productionOwner = ownerProduction?.mode === "finish" && (await read.listMembers(actor, credential)).members.some(m => m.subject === actor.subject && m.role === "owner" && m.status === "active");
            return read.finishAdminEnrollment(actor, credential, input.ownerDeviceId, input.version, {
                loginProof, registrationChallenge: input.registrationChallenge,
                possessionChallenge: input.possessionChallenge, registration: input.registration, assertion: input.assertion,
            }, productionOwner);
        }
        const begin = path === "/workspace-auth/manage/challenge";
        const prepare = path === "/workspace-auth/manage/invite/prepare";
        if (!begin && !prepare && path !== "/workspace-auth/manage/change") throw denied();
        if (!exact(input, ["intent", "version", ...(begin ? [] : ["proof"])]) || !stamp(input.version) ||
            !input.intent || typeof input.intent.action !== "string" || !Object.hasOwn(allowed, input.intent.action))
            throw denied();
        if (prepare && (!delivery || input.intent.action !== "member.prepareInvite")) throw denied();
        if (!begin && !prepare && input.intent.action === "member.prepareInvite") throw denied();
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
        const store = createFirestoreWorkspaceStore({ ...options,
            // Trusted acceptance provider consumes independently verified
            // consent bound to the exact administrator, target and revision.
            verifyMemberIdentity: delivery ? expected => delivery.consume(expected) : consumeMemberAcceptance, verifyPrivileged: async expected => {
            if (consumed) throw denied();
            consumed = true;
            return proofs.verify(sessionToken, credential, expected, input.proof);
        } });
        if (prepare) {
            const context = await store.prepareMemberInvitation(actor, credential, input.intent, input.version);
            if (!consumed) throw denied();
            return delivery.issue(context);
        }
        const productionOwner = input.intent.action === "owner.enrollProductionFactor";
        if (productionOwner && input.intent.targetSubject !== actor.subject) throw denied();
        const result = await store[allowed[input.intent.action]](actor, credential, input.intent, input.version, ...(productionOwner ? [true] : []));
        if (!consumed) throw denied();
        if (input.intent.action === "admin.enrollFactor" || productionOwner) {
            // No registration material returned to the approving owner's
            // browser. Trusted delivery must bind to the target installation.
            const target = Object.freeze({ ...actor, subject: input.intent.targetSubject });
            const send = productionOwner ? args => ownerProduction.delivery.deliver(args) : delivery ? args => delivery.deliver(args) : adminEnrollment.deliver;
            const delivered = await send(Object.freeze({
                identity: target, deviceId: input.intent.deviceId, ceremony: result,
            }));
            if (delivered !== true) throw Object.assign(Error("Enrollment delivery unavailable."), { code: "ADMIN_ENROLLMENT_UNAVAILABLE" });
            return { enrollmentPending: true, expiresAt: result.expiresAt };
        }
        return result;
    }
    return Object.freeze({ handle });
}

module.exports = { createWorkspaceManagement };
