"use strict";

const { createHash, randomUUID, randomBytes, timingSafeEqual } = require("node:crypto");
const { createWorkspaceAccess, FILE_KINDS } = require("./fmr-workspace-access.js");
const { createWorkspaceRolePolicy, GRANTS } = require("./fmr-workspace-role-policy.js");
const { MAX_USERS, MAX_DEVICES, validEntitlements, usage, requireCapacity, requireFeature } = require("./fmr-workspace-entitlements.js");

const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const BASE = "https://firestore.googleapis.com/v1/" + ROOT;
const MAX_BYTES = 128 * 1024;
const MAX_MEMBERS = MAX_USERS; // Storage bound, not a licensed seat allowance.
const MAX_DEVICE_RECORDS = MAX_DEVICES; // Technical bound, not a licensed allowance.
const MAX_PENDING_PER_SUBJECT = 5;
const PENDING_MS = 24 * 60 * 60 * 1000;
const deviceKey = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
const deviceSecret = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const deviceDigest = value => createHash("sha256").update(value, "utf8").digest("hex");
const validLabel = value => typeof value === "string" && value.length >= 1 && value.length <= 80 &&
    value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
const deviceDenied = () => Object.assign(Error("Device action is not authorized."), { code: "DEVICE_DENIED" });
const deviceLimit = () => Object.assign(Error("Device allowance or registration capacity reached."), { code: "DEVICE_LIMIT" });
const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const subject = value => typeof value === "string" && value.length > 0 && value.length <= 255 &&
    value.trim() === value && !/[\x00-\x20\x7f]/.test(value);
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const unavailable = () => Error("Workspace metadata unavailable; verify before retrying.");
const stamp = value => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));

function defaultRequest() {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    return async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
}

const validGrants = list => Array.isArray(list) && list.length <= GRANTS.length &&
    Array.from(list).every(grant => GRANTS.includes(grant)) && new Set(list).size === list.length;
const denied = () => Object.assign(Error("Permission change is not authorized."), { code: "WORKSPACE_ACTION_DENIED" });
const stale = () => Object.assign(Error("Workspace permissions changed. Reload before editing."), { code: "WORKSPACE_POLICY_STALE" });

function createFirestoreWorkspaceStore({ environment, request, allowProvisioning = false,
    verifyPrivileged = null, verifyLicenseChange = null, verifyMemberIdentity = null, verifyOwnerBootstrap = null, ownerRecovery = null, ownerDelivery = null, adminEnrollment = null, ownerProductionEnrollment = null,
    allowDeviceRegistration = false, allowMembershipChanges = false, clock = Date.now } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof allowProvisioning !== "boolean" ||
        (request !== undefined && typeof request !== "function") ||
        (verifyPrivileged !== null && typeof verifyPrivileged !== "function") ||
        (verifyLicenseChange !== null && typeof verifyLicenseChange !== "function") ||
        (verifyMemberIdentity !== null && typeof verifyMemberIdentity !== "function") ||
        (verifyOwnerBootstrap !== null && typeof verifyOwnerBootstrap !== "function") ||
        (ownerRecovery !== null && (typeof ownerRecovery.authorize !== "function" || typeof ownerRecovery.verify !== "function")) ||
        (ownerDelivery !== null && (typeof ownerDelivery.begin !== "function" || typeof ownerDelivery.verify !== "function")) ||
        (adminEnrollment !== null && (typeof adminEnrollment.begin !== "function" || typeof adminEnrollment.verify !== "function")) ||
        (ownerProductionEnrollment !== null && (environment !== "candidate" || typeof ownerProductionEnrollment.begin !== "function" || typeof ownerProductionEnrollment.verify !== "function")) ||
        typeof allowMembershipChanges !== "boolean" ||
        typeof allowDeviceRegistration !== "boolean" || typeof clock !== "function") throw Error("Invalid workspace store configuration.");
    const send = request || defaultRequest();

    function path(workspaceId) {
        if (!id(workspaceId)) throw Error("Invalid workspace identity.");
        return "fmr_workspaces/" + environment + "-" + workspaceId;
    }

    // Global across environment namespaces. A different workspace/environment
    // cannot claim a physical resource already allocated by this store.
    function claimPath(fileId) {
        return "fmr_workspace_resource_claims/" +
            createHash("sha256").update(fileId, "utf8").digest("hex");
    }

    async function call(options, conflicts = []) {
        try { return { data: await send(options) }; }
        catch (error) {
            const code = error?.response?.data?.error?.status;
            if (conflicts.includes(code)) return null;
            throw unavailable();
        }
    }

    async function validateState(state, workspaceId) {
        if (!exact(state, ["workspace", "memberships", "resources",
            ...["permissions", "devices", "deviceAllowance", "entitlements", "ownerDelivery", "adminFactorGeneration", "sharedSyncFileId", "activeRouteFileId"].filter(key => state && Object.hasOwn(state, key))]) ||
            !exact(state.workspace, ["schemaVersion", "environment", "workspaceId", "ownerSubject", "status"]) ||
            state.workspace.schemaVersion !== 1 || state.workspace.environment !== environment ||
            state.workspace.workspaceId !== workspaceId || !subject(state.workspace.ownerSubject) ||
            !["active", "suspended"].includes(state.workspace.status) ||
            !Array.isArray(state.memberships) || !state.memberships.length ||
            state.memberships.length > MAX_MEMBERS) throw unavailable();
        const ownerSubject = state.workspace.ownerSubject;
        const seen = new Set();
        for (const member of state.memberships) {
            if (!exact(member, ["workspaceId", "subject", "role", "status"]) ||
                member.workspaceId !== workspaceId || !subject(member.subject) || seen.has(member.subject) ||
                !["owner", "admin", "user"].includes(member.role) ||
                !["active", "revoked"].includes(member.status) ||
                (member.role === "owner") !== (member.subject === ownerSubject)) throw unavailable();
            seen.add(member.subject);
        }
        if (!seen.has(ownerSubject)) throw unavailable();
        if (Object.hasOwn(state, "permissions")) {
            if (!Array.isArray(state.permissions) || state.permissions.length > state.memberships.length) throw unavailable();
            const assigned = new Set();
            for (const row of state.permissions) {
                if (!exact(row, ["subject", "grants", "ceiling"]) || !seen.has(row.subject) ||
                    assigned.has(row.subject) || !validGrants(row.grants) || !validGrants(row.ceiling)) throw unavailable();
                assigned.add(row.subject);
            }
        }
        if (Object.hasOwn(state, "entitlements") && !validEntitlements(state.entitlements)) throw unavailable();
        if (Object.hasOwn(state, "deviceAllowance") && (!Number.isSafeInteger(state.deviceAllowance) ||
            state.deviceAllowance < 0 || state.deviceAllowance > MAX_DEVICE_RECORDS)) throw unavailable();
        if (Object.hasOwn(state, "devices")) {
            if (!Array.isArray(state.devices) || state.devices.length > MAX_DEVICE_RECORDS) throw unavailable();
            const ids = new Set(), digests = new Set();
            for (const device of state.devices) {
                if (!exact(device, ["deviceId", "subject", "label", "status", "credentialHash", "createdAt", "changedAt"]) ||
                    !deviceKey(device.deviceId) || ids.has(device.deviceId) || !seen.has(device.subject) ||
                    !validLabel(device.label) || !["pending", "approved", "revoked"].includes(device.status) ||
                    typeof device.credentialHash !== "string" || !/^[a-f0-9]{64}$/.test(device.credentialHash) ||
                    digests.has(device.credentialHash) || !Number.isSafeInteger(device.createdAt) ||
                    !Number.isSafeInteger(device.changedAt) || device.createdAt < 0 || device.changedAt < device.createdAt) throw unavailable();
                ids.add(device.deviceId);
                digests.add(device.credentialHash);
            }
        }
        if (Object.hasOwn(state, "adminFactorGeneration") && !deviceKey(state.adminFactorGeneration)) throw unavailable();
        if (Object.hasOwn(state, "ownerDelivery")) {
            const delivery = state.ownerDelivery;
            if (!exact(delivery, ["deviceId", "generation"]) || !deviceKey(delivery.deviceId) ||
                !deviceKey(delivery.generation) || !state.devices?.some(device => device.deviceId === delivery.deviceId &&
                    device.subject === ownerSubject && device.status === "approved")) throw unavailable();
        }
        if (Object.hasOwn(state, "sharedSyncFileId") &&
            (environment !== "candidate" || typeof state.sharedSyncFileId !== "string" ||
             !/^[A-Za-z0-9_-]{1,256}$/.test(state.sharedSyncFileId) ||
             state.sharedSyncFileId === state.resources?.folderId ||
             Object.values(state.resources?.fileIds ?? {}).includes(state.sharedSyncFileId))) throw unavailable();
        if (Object.hasOwn(state, "activeRouteFileId") &&
            (environment !== "candidate" || !state.sharedSyncFileId ||
             typeof state.activeRouteFileId !== "string" ||
             !/^[A-Za-z0-9_-]{1,256}$/.test(state.activeRouteFileId) ||
             [state.sharedSyncFileId, state.resources?.folderId,
                ...Object.values(state.resources?.fileIds ?? {})].includes(state.activeRouteFileId))) throw unavailable();
        // Use the same strict resource validator as the access resolver.
        // Normalize status only for structural validation, never for a real access decision.
        const validator = createWorkspaceAccess({ environment, readAccessSnapshot: async () => ({
            workspace: { ...state.workspace, status: "active" },
            membership: { workspaceId, subject: ownerSubject, role: "owner", status: "active" },
            resources: state.resources,
        }) });
        try { await validator.resolveOwnerResources({ environment, workspaceId, subject: ownerSubject }); }
        catch { throw unavailable(); }
        return state;
    }

    function createWrite(documentPath, field, value) {
        const raw = JSON.stringify(value);
        if (Buffer.byteLength(raw) > MAX_BYTES) throw unavailable();
        return {
            update: { name: ROOT + "/" + documentPath, fields: { [field]: { stringValue: raw } } },
            currentDocument: { exists: false },
        };
    }

    function validIdentity(identity) {
        return exact(identity, ["environment", "workspaceId", "subject"]) &&
            identity.environment === environment && id(identity.workspaceId) && subject(identity.subject);
    }

    async function readState(workspaceId) {
        const documentPath = path(workspaceId);
        const response = await call({ method: "GET", url: BASE + "/" + documentPath }, ["NOT_FOUND"]);
        if (!response) return null;
        const data = response.data;
        const raw = data?.fields?.state?.stringValue;
        if (data?.name !== ROOT + "/" + documentPath || !stamp(data.updateTime) ||
            !exact(data.fields, ["state"]) || !exact(data.fields.state, ["stringValue"]) ||
            typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) throw unavailable();
        let state;
        try { state = JSON.parse(raw); } catch { throw unavailable(); }
        await validateState(state, workspaceId);
        return { state, version: data.updateTime };
    }

    async function readAccessSnapshot(identity) {
        if (!validIdentity(identity)) throw Error("Invalid workspace identity.");
        const row = await readState(identity.workspaceId);
        if (!row) return null;
        const { state } = row;
        const membership = state.memberships.find(member => member.subject === identity.subject);
        if (!membership) return null;
        return { workspace: state.workspace, membership, resources: state.resources };
    }

    // Missing legacy permission rows never imply grants or delegation rights.
    const permission = (state, who) => state.permissions?.find(row => row.subject === who) ??
        { subject: who, grants: [], ceiling: [] };

    function snapshot(state, identity, targetSubject) {
        const membership = state.memberships.find(member => member.subject === identity.subject);
        if (!membership) return null;
        const targetMembership = state.memberships.find(member => member.subject === targetSubject) ?? null;
        return {
            workspace: state.workspace, membership, targetMembership,
            grants: [...permission(state, identity.subject).grants],
            targetCeiling: targetMembership ? [...permission(state, targetSubject).ceiling] : [],
        };
    }

    async function readPolicySnapshot(input) {
        if (!exact(input, ["environment", "workspaceId", "subject", "targetSubject"])) throw denied();
        const { targetSubject, ...identity } = input;
        if (!validIdentity(identity) || (targetSubject !== null && !subject(targetSubject))) throw denied();
        const row = await readState(identity.workspaceId);
        return row ? snapshot(row.state, identity, targetSubject) : null;
    }

    const policyFor = state => createWorkspaceRolePolicy({ environment,
        readPolicySnapshot: async ({ targetSubject, ...identity }) => snapshot(state, identity, targetSubject) });

    // Internal administrative read; the returned version is the exact
    // snapshot the operator is editing. No whole-workspace or raw file export.
    async function readPermissionSettings(identity, credential, targetSubject) {
        if (!validIdentity(identity) || !subject(targetSubject) || !exact(credential, ["deviceId", "secret"])) throw denied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw denied();
        requireCapacity(row.state, now());
        await policyFor(row.state).authorize(identity, { action: "sharing.manage", targetSubject, grants: [] });
        requireCapacity(row.state, now());
        const target = permission(row.state, targetSubject);
        return { version: row.version, grants: [...target.grants], ceiling: [...target.ceiling] };
    }

    // No public entry point. The trusted verifier must consume a fresh,
    // independent administrator proof bound to this actor, approved device,
    // exact change and observed version. No browser confirmation or constant true.
    // All device, entitlement, role/grant decisions and the write use the
    // same versioned state.
    async function updatePermissionSettings(identity, credential, intent, expectedVersion) {
        if (!verifyPrivileged || !validIdentity(identity) || !exact(credential, ["deviceId", "secret"]) || !stamp(expectedVersion) ||
            !exact(intent, ["action", "targetSubject", "grants"]) ||
            !["sharing.manage", "sharing.setCeiling"].includes(intent.action) ||
            !subject(intent.targetSubject) || !validGrants(intent.grants)) throw denied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        intent = Object.freeze({ ...intent, grants: Object.freeze([...intent.grants].sort()) });
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        const { state } = row;
        const actorDevice = matchDevice(state, identity, credential);
        if (actorDevice?.status !== "approved") throw denied();
        const time = now();
        requireCapacity(state, time);
        const policy = policyFor(state);
        const old = permission(state, intent.targetSubject);
        const decision = await policy.authorize(identity, { action: "sharing.manage",
            targetSubject: intent.targetSubject, grants: intent.action === "sharing.manage" ? intent.grants : [] });
        if (intent.action === "sharing.setCeiling") {
            // The ceiling limits admin delegation; it does not revoke grants
            // already explicitly assigned by the owner.
            if (decision.role !== "owner" ||
                state.memberships.find(member => member.subject === intent.targetSubject)?.role !== "user") throw denied();
        } else if (decision.role === "admin") {
            // A full replacement must not silently strip owner-assigned
            // permissions the admin cannot delegate or revoke.
            const removed = old.grants.filter(grant => !intent.grants.includes(grant));
            const own = permission(state, identity.subject).grants;
            if (removed.some(grant => !own.includes(grant) || !old.ceiling.includes(grant))) throw denied();
        }
        let verified;
        try { verified = await verifyPrivileged({ identity, actorDeviceId: actorDevice.deviceId, intent, version: expectedVersion }); }
        catch { throw denied(); }
        if (verified !== true) throw denied();
        const changedAt = now();
        if (changedAt < time) throw denied();
        requireCapacity(state, changedAt);
        const field = intent.action === "sharing.manage" ? "grants" : "ceiling";
        if (old[field].length === intent.grants.length && old[field].every(grant => intent.grants.includes(grant))) {
            return { changed: false, version: row.version };
        }
        const next = { ...state, permissions: [...(state.permissions ?? []).filter(item => item.subject !== intent.targetSubject),
            { ...old, [field]: [...intent.grants] }] };
        await validateState(next, identity.workspaceId);
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const audit = createWrite("fmr_workspace_policy_audit/" + randomUUID(), "event", {
            schemaVersion: 1, environment, workspaceId: identity.workspaceId, actor: identity.subject,
            actorDeviceId: actorDevice.deviceId, target: intent.targetSubject, action: intent.action,
            before: old[field], after: intent.grants, at: new Date(changedAt).toISOString(),
        });
        const finalTime = now();
        if (finalTime < changedAt) throw denied();
        requireCapacity(state, finalTime);
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, audit] } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 2 || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        return { changed: true, version: result.data.writeResults[0].updateTime };
    }

    const records = state => state.devices ?? [];
    function now() {
        const time = clock();
        if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000) throw unavailable();
        return time;
    }

    function matchDevice(state, identity, credential, restrictedDelivery = false) {
        if (!exact(credential, ["deviceId", "secret"]) || !deviceKey(credential.deviceId) ||
            !deviceSecret(credential.secret) || state.workspace.status !== "active" ||
            !state.memberships.some(member => member.subject === identity.subject && member.status === "active")) return null;
        const device = records(state).find(row => row.deviceId === credential.deviceId && row.subject === identity.subject);
        if (!device || !timingSafeEqual(Buffer.from(device.credentialHash, "hex"),
            Buffer.from(deviceDigest(credential.secret), "hex"))) return null;
        if (!restrictedDelivery && state.ownerDelivery && identity.subject === state.workspace.ownerSubject &&
            device.status === "approved") return null;
        return device;
    }

    function deviceView(device) {
        const { deviceId, subject, label, status, createdAt, changedAt } = device;
        return { deviceId, subject, label, status, createdAt, changedAt };
    }

    // Read-only resume information for the exact verified installation.
    // Never return other devices, account selectors or credential hashes.
    async function inspectInstallation(identity, credential) {
        if (!allowDeviceRegistration || !validIdentity(identity)) throw deviceDenied();
        const row = await readState(identity.workspaceId);
        if (!row) throw deviceDenied();
        const state = row.state, target = matchDevice(state, identity, credential, true);
        if (!target) throw deviceDenied();
        const owner = state.workspace.ownerSubject === identity.subject;
        const pending = target.status === "pending" && now() >= target.createdAt && now() - target.createdAt < PENDING_MS;
        const all = records(state);
        const stage = target.status === "revoked" ? "revoked" :
            target.status === "pending" && !pending ? "expired" :
            pending && owner && state.memberships.length === 1 && all.every(d => d.status === "pending") ? "bootstrap" :
            pending && owner && all.some(d => d.subject === identity.subject && d.status !== "pending") ? "recovery" :
            pending ? "pending" : owner && state.ownerDelivery?.deviceId === target.deviceId ? "codes" : "approved";
        return { stage, version: row.version };
    }

    // Challenge issuance must use the actual pending owner installation,
    // not just a claimed device ID. Final mutations independently recheck.
    async function ownerPendingContext(identity, credential, expectedVersion, action) {
        if (!allowDeviceRegistration || !validIdentity(identity) || !stamp(expectedVersion) ||
            !["bootstrap", "recover"].includes(action)) throw deviceDenied();
        const row = await readState(identity.workspaceId);
        if (!row || row.version !== expectedVersion) throw stale();
        const state = row.state, all = records(state), time = now();
        const target = matchDevice(state, identity, credential);
        if (state.workspace.ownerSubject !== identity.subject || target?.status !== "pending" ||
            time < target.createdAt || time - target.createdAt >= PENDING_MS) throw deviceDenied();
        if (action === "bootstrap") {
            if (state.memberships.length !== 1 || all.some(d => d.status !== "pending")) throw deviceDenied();
            requireCapacity(state, time, { addedDevices: 1 });
        } else {
            if (!all.some(d => d.subject === identity.subject && d.status !== "pending")) throw deviceDenied();
            requireCapacity({ ...state, devices: all.map(d => d.subject !== identity.subject || d.status === "revoked" ?
                d : { ...d, status: d.deviceId === target.deviceId ? "approved" : "revoked" }) }, time);
        }
        return Object.freeze({ identity: Object.freeze({ ...identity }), deviceId: target.deviceId, version: row.version });
    }

    // First installation only. Trusted private proof must consume the pinned
    // owner enrollment challenge, verify current Google identity and verify
    // both WebAuthn registration and fresh possession of the new key.
    // Nothing is enabled by default; this is not a public HTTP route.
    async function bootstrapOwnerDevice(identity, credential, expectedVersion, proof) {
        if (!allowDeviceRegistration || !verifyOwnerBootstrap || !validIdentity(identity) || !stamp(expectedVersion) ||
            !exact(credential, ["deviceId", "secret"]) || !deviceKey(credential.deviceId) || !deviceSecret(credential.secret)) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row) throw deviceDenied();
        if (row.version !== expectedVersion) throw stale();
        const state = row.state, all = records(state);
        if (state.workspace.ownerSubject !== identity.subject || state.memberships.length !== 1 ||
            state.memberships[0].role !== "owner" || state.memberships[0].status !== "active" ||
            all.some(device => device.status !== "pending")) throw deviceDenied();
        const target = matchDevice(state, identity, credential), time = now();
        if (target?.status !== "pending" || time < target.createdAt || time - target.createdAt >= PENDING_MS) throw deviceDenied();
        requireCapacity(state, time, { addedDevices: 1 });
        let verified;
        try { verified = await verifyOwnerBootstrap(Object.freeze({ identity, deviceId: target.deviceId, version: expectedVersion }), proof); }
        catch { throw deviceDenied(); }
        const { validFactor, passkeyDocumentPath } = require("./fmr-workspace-passkeys.js");
        const { ownerRecoveryDocumentPath, generateRecoveryCodes } = require("./fmr-owner-bootstrap.js");
        const committedAt = now();
        if (!exact(verified, ["factor", "expiresAt"]) || !validFactor(verified.factor, identity) ||
            verified.factor.status !== "active" || !Number.isSafeInteger(verified.expiresAt) ||
            committedAt < time || committedAt >= verified.expiresAt || committedAt - target.createdAt >= PENDING_MS ||
            all.some(device => committedAt < device.changedAt)) throw deviceDenied();
        requireCapacity(state, committedAt, { addedDevices: 1 });
        const factor = Object.freeze({ ...verified.factor });
        const next = { ...state, ownerDelivery: { deviceId: target.deviceId, generation: randomUUID() },
            devices: all.map(device => ({ ...device,
            status: device.deviceId === target.deviceId ? "approved" : "revoked", changedAt: committedAt })) };
        await validateState(next, identity.workspaceId);
        const { codes, codeHashes } = generateRecoveryCodes();
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const factorWrite = createWrite(passkeyDocumentPath(identity), "factor", factor);
        const recovery = createWrite(ownerRecoveryDocumentPath(identity), "recovery", {
            schemaVersion: 1, ...identity, codeHashes, failedAttempts: 0, cooldownUntil: 0, createdAt: committedAt,
        });
        const audit = createWrite("fmr_workspace_device_audit/" + randomUUID(), "event", {
            schemaVersion: 1, ...identity, actor: identity.subject, action: "owner.bootstrap",
            deviceId: target.deviceId, revokedDevices: all.filter(device => device.deviceId !== target.deviceId).map(device => device.deviceId),
            at: new Date(committedAt).toISOString(),
        });
        // All four writes are atomic: no device approval without the factor,
        // initial recovery set and audit event. Existing factor/recovery rows
        // or a changed workspace prevent initial enrollment from replaying.
        const finalTime = now();
        if (finalTime < committedAt || finalTime >= verified.expiresAt ||
            finalTime - target.createdAt >= PENDING_MS) throw deviceDenied();
        requireCapacity(state, finalTime, { addedDevices: 1 });
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, factorWrite, recovery, audit] } },
            ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 4 || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        // Raw recovery codes are returned once, only after a confirmed commit.
        // The private caller must deliver securely and handle lost receipts;
        // no automatic retry, re-issuance or response logging.
        return { device: deviceView(next.devices.find(device => device.deviceId === target.deviceId)),
            version: result.data.writeResults[0].updateTime, recoveryCodes: codes, acknowledgmentRequired: true };
    }

    // Recovery is separate from first-device bootstrap. It is disabled
    // without a trusted fresh identity and registration/possession verifier.
    // The pending installation itself grants no access.
    async function recoverOwnerDevice(identity, credential, expectedVersion, code, proof) {
        if (!allowDeviceRegistration || !ownerRecovery || !validIdentity(identity) || !stamp(expectedVersion) ||
            !exact(credential, ["deviceId", "secret"]) || !deviceKey(credential.deviceId) || !deviceSecret(credential.secret) ||
            !exact(proof, ["loginProof", "registrationChallenge", "possessionChallenge", "registration", "assertion"])) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row) throw deviceDenied();
        if (row.version !== expectedVersion) throw stale();
        const state = row.state, all = records(state), time = now();
        const owner = state.memberships.find(member => member.subject === identity.subject);
        const target = matchDevice(state, identity, credential);
        if (state.workspace.ownerSubject !== identity.subject || owner?.role !== "owner" || owner.status !== "active" ||
            target?.status !== "pending" || time < target.createdAt || time - target.createdAt >= PENDING_MS ||
            !all.some(device => device.subject === identity.subject && device.status !== "pending")) throw deviceDenied();
        const replaceDevices = at => all.map(device => device.subject !== identity.subject || device.status === "revoked"
            ? device : { ...device, status: device.deviceId === target.deviceId ? "approved" : "revoked", changedAt: at });
        // A replacement consumes the owner's existing seat, not an extra slot.
        // Other members and their devices are never changed.
        requireCapacity({ ...state, devices: replaceDevices(time) }, time);
        const context = Object.freeze({ identity, deviceId: target.deviceId, version: row.version });
        let authorized;
        try { authorized = await ownerRecovery.authorize(context, proof.loginProof); } catch { throw deviceDenied(); }
        if (authorized !== true) throw deviceDenied();
        const { ownerRecoveryDocumentPath, generateRecoveryCodes } = require("./fmr-owner-bootstrap.js");
        const { validRecoveryRecord, reserveAttempt, matchesRecoveryCode } = require("./fmr-owner-recovery.js");
        const { validFactor, passkeyDocumentPath, createFirestorePasskeyStore } = require("./fmr-workspace-passkeys.js");
        const recoveryPath = ownerRecoveryDocumentPath(identity);
        const response = await call({ method: "GET", url: BASE + "/" + recoveryPath }, ["NOT_FOUND"]);
        if (!response) throw deviceDenied();
        const doc = response.data, raw = doc?.fields?.recovery?.stringValue;
        if (doc?.name !== ROOT + "/" + recoveryPath || !stamp(doc.updateTime) ||
            !exact(doc.fields, ["recovery"]) || !exact(doc.fields.recovery, ["stringValue"]) ||
            typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) throw unavailable();
        let recovery;
        try { recovery = JSON.parse(raw); } catch { throw unavailable(); }
        if (!validRecoveryRecord(recovery, identity)) throw unavailable();
        const attemptTime = now();
        if (attemptTime < time || attemptTime - target.createdAt >= PENDING_MS) throw deviceDenied();
        requireCapacity({ ...state, devices: replaceDevices(attemptTime) }, attemptTime);
        const reserved = reserveAttempt(recovery, identity, attemptTime);
        const claim = createWrite(recoveryPath, "recovery", reserved);
        claim.currentDocument = { updateTime: doc.updateTime };
        // Reserve an attempt before comparing any code. Also fence the
        // verified workspace snapshot. No retry on conflict/unknown result.
        const claimed = await call({ method: "POST", url: BASE + ":commit", data: { writes: [
            claim, { verify: ROOT + "/" + path(identity.workspaceId), currentDocument: { updateTime: row.version } },
        ] } }, ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!claimed) throw stale();
        if (!stamp(claimed.data?.commitTime) || !Array.isArray(claimed.data.writeResults) ||
            claimed.data.writeResults.length !== 2 || !stamp(claimed.data.writeResults[0]?.updateTime)) throw unavailable();
        const recoveryVersion = claimed.data.writeResults[0].updateTime;
        if (!matchesRecoveryCode(reserved, code)) throw deviceDenied();
        let verified;
        try { verified = await ownerRecovery.verify(context, proof); } catch { throw deviceDenied(); }
        const previous = await createFirestorePasskeyStore({ environment, request: send }).read(identity);
        const changedAt = now();
        if (!previous || !validFactor(verified?.factor, identity) || verified.factor.status !== "active" ||
            verified.factor.id === previous.factor.id || verified.factor.publicKey === previous.factor.publicKey ||
            !Number.isSafeInteger(verified.expiresAt) || changedAt < attemptTime || changedAt >= verified.expiresAt ||
            changedAt - target.createdAt >= PENDING_MS ||
            all.some(device => device.subject === identity.subject && changedAt < device.changedAt)) throw deviceDenied();
        const next = { ...state, devices: replaceDevices(changedAt),
            ownerDelivery: { deviceId: target.deviceId, generation: randomUUID() } };
        requireCapacity(next, changedAt);
        await validateState(next, identity.workspaceId);
        const { codes, codeHashes } = generateRecoveryCodes();
        const workspaceWrite = createWrite(path(identity.workspaceId), "state", next);
        workspaceWrite.currentDocument = { updateTime: row.version };
        const factorWrite = createWrite(passkeyDocumentPath(identity), "factor", verified.factor);
        factorWrite.currentDocument = { updateTime: previous.version };
        const recoveryWrite = createWrite(recoveryPath, "recovery", {
            schemaVersion: 1, ...identity, codeHashes, failedAttempts: 0, cooldownUntil: 0, createdAt: changedAt,
        });
        recoveryWrite.currentDocument = { updateTime: recoveryVersion };
        const eventId = randomUUID();
        const audit = createWrite("fmr_workspace_device_audit/" + eventId, "event", {
            schemaVersion: 1, ...identity, actor: identity.subject, action: "owner.recover", deviceId: target.deviceId,
            revokedDevices: all.filter(device => device.subject === identity.subject && device.deviceId !== target.deviceId &&
                device.status !== "revoked").map(device => device.deviceId), at: new Date(changedAt).toISOString(),
        });
        // Durable notification intent, no destination or secrets supplied by
        // the browser. A trusted delivery worker must resolve the independently
        // verified owner channel and deliver before claiming notification sent.
        const notification = createWrite("fmr_owner_security_notifications/" + eventId, "notification", {
            schemaVersion: 1, ...identity, eventId, action: "owner.recover", status: "pending", createdAt: changedAt,
        });
        const finalTime = now();
        if (finalTime < changedAt || finalTime >= verified.expiresAt || finalTime - target.createdAt >= PENDING_MS) throw deviceDenied();
        requireCapacity(next, finalTime);
        const writes = [workspaceWrite, factorWrite, recoveryWrite, audit, notification];
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes } },
            ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== writes.length || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        return { device: deviceView(next.devices.find(device => device.deviceId === target.deviceId)),
            version: result.data.writeResults[0].updateTime, recoveryCodes: codes, notificationPending: true, acknowledgmentRequired: true };
    }

    // Restricted owner delivery: the device is reserved in the license,
    // but cannot authenticate for business or administrator operations.
    // Only this narrow ceremony can bypass the delivery restriction.
    async function deliveryContext(identity, credential, action, expectedVersion = null) {
        if (!ownerDelivery || !validIdentity(identity) || !["acknowledge", "replace"].includes(action) ||
            (expectedVersion !== null && !stamp(expectedVersion))) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row) throw deviceDenied();
        if (expectedVersion !== null && row.version !== expectedVersion) throw stale();
        const state = row.state, pending = state.ownerDelivery;
        const device = matchDevice(state, identity, credential, true);
        if (!pending || identity.subject !== state.workspace.ownerSubject ||
            device?.status !== "approved" || pending.deviceId !== device.deviceId) throw deviceDenied();
        requireCapacity(state, now());
        const { createFirestorePasskeyStore } = require("./fmr-workspace-passkeys.js");
        const factor = await createFirestorePasskeyStore({ environment, request: send }).read(identity);
        if (!factor || factor.factor.status !== "active") throw deviceDenied();
        const context = Object.freeze({ identity, deviceId: device.deviceId, version: row.version,
            generation: pending.generation, action });
        return { row, context, factor };
    }

    async function beginOwnerDelivery(identity, credential, action, loginProof) {
        const { context, factor } = await deliveryContext(identity, credential, action);
        const issued = await ownerDelivery.begin(context, loginProof, factor.factor);
        return { ...issued, version: context.version, generation: context.generation };
    }

    async function finishOwnerDelivery(identity, credential, action, expectedVersion, proof, savedCode = null) {
        if (!stamp(expectedVersion)) throw deviceDenied();
        const { row, context, factor } = await deliveryContext(identity, credential, action, expectedVersion);
        identity = context.identity;
        const { ownerRecoveryDocumentPath, generateRecoveryCodes } = require("./fmr-owner-bootstrap.js");
        const { validRecoveryRecord, matchesRecoveryCode } = require("./fmr-owner-recovery.js");
        const { validFactor, passkeyDocumentPath } = require("./fmr-workspace-passkeys.js");
        const recoveryPath = ownerRecoveryDocumentPath(identity);
        const response = await call({ method: "GET", url: BASE + "/" + recoveryPath }, ["NOT_FOUND"]);
        if (!response) throw deviceDenied();
        const doc = response.data, raw = doc?.fields?.recovery?.stringValue;
        if (doc?.name !== ROOT + "/" + recoveryPath || !stamp(doc.updateTime) ||
            !exact(doc.fields, ["recovery"]) || !exact(doc.fields.recovery, ["stringValue"]) ||
            typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) throw unavailable();
        let recovery;
        try { recovery = JSON.parse(raw); } catch { throw unavailable(); }
        if (!validRecoveryRecord(recovery, identity)) throw unavailable();
        let verified;
        try { verified = await ownerDelivery.verify(context, proof, factor.factor); } catch { throw deviceDenied(); }
        const changedAt = now();
        if (!exact(verified, ["factor", "expiresAt"]) || !validFactor(verified.factor, identity) ||
            verified.factor.status !== "active" || verified.factor.id !== factor.factor.id ||
            verified.factor.publicKey !== factor.factor.publicKey || !Number.isSafeInteger(verified.expiresAt) ||
            changedAt >= verified.expiresAt) throw deviceDenied();
        // Check a saved code only after a fresh owner/device/passkey proof.
        // It proves receipt of this generation, not that all codes are
        // physically stored. The UI must require explicit saved confirmation.
        if (action === "acknowledge" && !matchesRecoveryCode(recovery, savedCode)) throw deviceDenied();
        if (action === "replace" && savedCode !== null) throw deviceDenied();
        const next = { ...row.state };
        let codes, recoveryWrite;
        if (action === "acknowledge") {
            delete next.ownerDelivery;
            recoveryWrite = { verify: ROOT + "/" + recoveryPath, currentDocument: { updateTime: doc.updateTime } };
        } else {
            const generated = generateRecoveryCodes();
            codes = generated.codes;
            next.ownerDelivery = { deviceId: context.deviceId, generation: randomUUID() };
            recoveryWrite = createWrite(recoveryPath, "recovery", { ...recovery,
                codeHashes: generated.codeHashes, failedAttempts: 0, cooldownUntil: 0, createdAt: changedAt });
            recoveryWrite.currentDocument = { updateTime: doc.updateTime };
        }
        await validateState(next, identity.workspaceId);
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const factorWrite = createWrite(passkeyDocumentPath(identity), "factor", verified.factor);
        factorWrite.currentDocument = { updateTime: factor.version };
        const audit = createWrite("fmr_workspace_device_audit/" + randomUUID(), "event", {
            schemaVersion: 1, ...identity, actor: identity.subject, deviceId: context.deviceId,
            action: action === "acknowledge" ? "owner.codesAcknowledged" : "owner.codesReplacedBeforeAcknowledgment",
            at: new Date(changedAt).toISOString(),
        });
        const finalTime = now();
        if (finalTime < changedAt || finalTime >= verified.expiresAt) throw deviceDenied();
        requireCapacity(next, finalTime);
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, factorWrite, recoveryWrite, audit] } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED", "ALREADY_EXISTS"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 4 ||
            [0, 1, 3, ...(action === "replace" ? [2] : [])].some(i => !stamp(result.data.writeResults[i]?.updateTime))) throw unavailable();
        return { version: result.data.writeResults[0].updateTime, acknowledgmentRequired: action === "replace",
            ...(action === "replace" ? { recoveryCodes: codes } : {}) };
    }

    // Used by future session authentication. Credential and membership are
    // checked again each time; never interpret a label or ID as proof.
    async function authenticateDevice(identity, credential) {
        if (!validIdentity(identity)) throw deviceDenied();
        const row = await readState(identity.workspaceId);
        if (!row) return null;
        const device = matchDevice(row.state, identity, credential);
        return device?.status === "approved" ? Object.freeze(deviceView(device)) : null;
    }

    async function commitDeviceChange(identity, row, nextDevices, event) {
        const next = { ...row.state, devices: nextDevices };
        await validateState(next, identity.workspaceId);
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const audit = createWrite("fmr_workspace_device_audit/" + randomUUID(), "event", {
            schemaVersion: 1, environment, workspaceId: identity.workspaceId, actor: identity.subject,
            ...event, at: new Date(now()).toISOString(),
        });
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, audit] } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 2 || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        return result.data.writeResults[0].updateTime;
    }

    // Only a server-authenticated active member may request a pending
    // installation. No approval, business access or slot reservation occurs.
    // Return the random secret exactly once, over a future protected channel.
    async function registerPendingDevice(identity, label) {
        if (!allowDeviceRegistration || !validIdentity(identity) || !validLabel(label)) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        const row = await readState(identity.workspaceId);
        if (!row || row.state.workspace.status !== "active" ||
            !row.state.memberships.some(member => member.subject === identity.subject && member.status === "active")) throw deviceDenied();
        const time = now();
        requireCapacity(row.state, time);
        const all = records(row.state);
        // Retain expired/revoked IDs; expiration is not a license release or reapproval.
        if (all.length >= MAX_DEVICE_RECORDS || all.filter(device => device.subject === identity.subject &&
            device.status === "pending" && time >= device.createdAt && time - device.createdAt < PENDING_MS).length >= MAX_PENDING_PER_SUBJECT) throw deviceLimit();
        const secret = randomBytes(32).toString("base64url");
        const device = { deviceId: randomUUID(), subject: identity.subject, label, status: "pending",
            credentialHash: deviceDigest(secret), createdAt: time, changedAt: time };
        const version = await commitDeviceChange(identity, row, [...all, device],
            { action: "device.register", target: identity.subject, deviceId: device.deviceId, reason: "registration" });
        return { device: deviceView(device), secret, version };
    }

    async function listDevices(identity, credential) {
        if (!validIdentity(identity)) throw deviceDenied();
        const row = await readState(identity.workspaceId);
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw deviceDenied();
        const actor = await policyFor(row.state).authorize(identity, { action: "device.list" });
        const allowedSubjects = new Set(row.state.memberships.filter(member => actor.role === "owner" ||
            member.role === "user" || member.subject === identity.subject).map(member => member.subject));
        return { version: row.version, devices: records(row.state).filter(device => allowedSubjects.has(device.subject))
            .map(device => ({ ...deviceView(device), current: device.deviceId === credential.deviceId })) };
    }

    // Fresh independent proof must be bound to the authenticated approving
    // device, exact action/target/replacement/reason and observed version.
    // A pending device cannot approve itself, including under the same subject.
    async function updateDevice(identity, credential, intent, expectedVersion) {
        if (!allowDeviceRegistration || !verifyPrivileged || !validIdentity(identity) || !stamp(expectedVersion) ||
            !intent || !["device.approve", "device.revoke", "device.replace"].includes(intent.action) ||
            !exact(intent, ["action", "deviceId", "reason", ...(intent.action === "device.replace" ? ["replacementId"] : [])]) ||
            !deviceKey(intent.deviceId) || (intent.action === "device.replace" && !deviceKey(intent.replacementId)) ||
            !["new", "lost", "stolen", "broken", "reset", "retired", "other"].includes(intent.reason)) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        intent = Object.freeze({ ...intent });
        const row = await readState(identity.workspaceId);
        if (!row) throw deviceDenied();
        if (row.version !== expectedVersion) throw stale();
        const { state } = row;
        const actorDevice = matchDevice(state, identity, credential);
        if (actorDevice?.status !== "approved") throw deviceDenied();
        const all = records(state);
        const target = all.find(device => device.deviceId === intent.deviceId);
        const replacement = intent.action === "device.replace" ? all.find(device => device.deviceId === intent.replacementId) : null;
        if (!target || target.deviceId === actorDevice.deviceId || target.status === "revoked" ||
            (intent.action === "device.approve" && target.status !== "pending") ||
            (intent.action === "device.replace" && (target.status !== "approved" || !replacement ||
                replacement.deviceId === actorDevice.deviceId || replacement.subject !== target.subject ||
                replacement.status !== "pending"))) throw deviceDenied();
        await policyFor(state).authorize(identity, { action: intent.action, targetSubject: target.subject });
        const time = now();
        const pending = intent.action === "device.approve" ? target : replacement;
        if (pending && (time < pending.createdAt || time - pending.createdAt >= PENDING_MS)) throw deviceDenied();
        if (intent.action !== "device.revoke") {
            // The former deviceAllowance field is readable metadata only;
            // it cannot grant licensed access without current entitlements.
            requireCapacity(state, time, { addedDevices: intent.action === "device.approve" ? 1 : 0 });
        }
        let verified;
        try { verified = await verifyPrivileged({ identity, actorDeviceId: actorDevice.deviceId, intent, version: expectedVersion }); }
        catch { throw deviceDenied(); }
        if (verified !== true) throw deviceDenied();
        const committedAt = now();
        if (committedAt < time || committedAt < target.changedAt ||
            (pending && (committedAt < pending.changedAt || committedAt - pending.createdAt >= PENDING_MS))) throw deviceDenied();
        if (intent.action !== "device.revoke") {
            requireCapacity(state, committedAt, { addedDevices: intent.action === "device.approve" ? 1 : 0 });
        }
        const next = all.map(device => device.deviceId === target.deviceId ?
            { ...device, status: intent.action === "device.approve" ? "approved" : "revoked", changedAt: committedAt } :
            replacement && device.deviceId === replacement.deviceId ? { ...device, status: "approved", changedAt: committedAt } : device);
        const version = await commitDeviceChange(identity, row, next, {
            action: intent.action, actorDeviceId: actorDevice.deviceId, target: target.subject,
            deviceId: target.deviceId, ...(replacement ? { replacementId: replacement.deviceId } : {}), reason: intent.reason,
        });
        return { changed: true, version };
    }

    // Internal protected business-operation check. All decisions use the same
    // workspace version: device, role, category policy, license and usage.
    // The returned version must be bound to any subsequent governed write.
    async function authorizeLicensedAction(identity, credential, intent) {
        if (!validIdentity(identity) || !intent || typeof intent.action !== "string") throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        // Business selectors are primitives. Reject other action shapes in the
        // existing role policy; do not let a caller choose the feature key.
        intent = Object.freeze({ ...intent });
        const row = await readState(identity.workspaceId);
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw deviceDenied();
        requireFeature(row.state, now(), intent.action);
        const actor = await policyFor(row.state).authorize(identity, intent);
        requireFeature(row.state, now(), intent.action);
        return Object.freeze({ ...actor, deviceId: credential.deviceId, version: row.version });
    }

    // Internal business dispatch decision from ONE validated state revision.
    // Resource pins are server-only, never serialized to the browser.
    async function businessDecision(identity, credential, intents, ownerOnly, row) {
        if (!validIdentity(identity) || !Array.isArray(intents) || !intents.length || intents.length > 24 ||
            typeof ownerOnly !== "boolean") throw denied();
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw deviceDenied();
        const policy = policyFor(row.state);
        let actor;
        for (const intent of intents) {
            requireFeature(row.state, now(), intent.action);
            actor = await policy.authorize(identity, intent);
            if (ownerOnly && actor.role !== "owner") throw denied();
        }
        for (const intent of intents) requireFeature(row.state, now(), intent.action);
        const resources = row.state.resources;
        return Object.freeze({ environment, workspaceId: identity.workspaceId, subject: identity.subject, role: actor.role,
            version: row.version, deviceId: credential.deviceId, grantSubject: resources.grantSubject,
            folderId: resources.folderId, fileIds: Object.freeze({ ...resources.fileIds }),
            entitlementExpiresAt: row.state.entitlements.expiresAt });
    }


    async function authorizeBusiness(identity, credential, intents, ownerOnly = false) {
        if (!validIdentity(identity)) throw denied();
        return businessDecision(identity, credential, intents, ownerOnly, await readState(identity.workspaceId));
    }

    // Private operator migration. Input must be obtained from verified Drive
    // metadata and the owner grant; no browser handler or auto-provisioning.
    // Preflight does not reserve or write anything.
    async function inspectSharedSyncProvisioning(input, registeredFileId = null) {
        if (!allowProvisioning || environment !== "candidate" ||
            !exact(input, ["workspaceId","ownerSubject","folderId","fileIds"]) ||
            !id(input.workspaceId) || !subject(input.ownerSubject) ||
            !exact(input.fileIds, FILE_KINDS) ||
            (registeredFileId !== null && (typeof registeredFileId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(registeredFileId)))) throw denied();
        const row = await readState(input.workspaceId);
        if (!row) throw denied();
        const state = row.state;
        if (state.workspace.ownerSubject !== input.ownerSubject ||
            state.resources.folderId !== input.folderId ||
            FILE_KINDS.some(k => state.resources.fileIds[k] !== input.fileIds[k])) throw denied();
        requireFeature(state, now(), "shared.read");
        if (!state.memberships.some(m => m.subject === input.ownerSubject && m.role === "owner" && m.status === "active") ||
            state.memberships.some(m => m.subject !== input.ownerSubject && m.status === "active") ||
            (registeredFileId === null ? Object.hasOwn(state, "sharedSyncFileId") : state.sharedSyncFileId !== registeredFileId)) throw denied();
        if (registeredFileId !== null) {
            const claim = await call({ method:"GET",url:BASE+"/"+claimPath(registeredFileId) },["NOT_FOUND"]);
            if (!claim || claim.data?.name !== ROOT+"/"+claimPath(registeredFileId) || !stamp(claim.data.updateTime) ||
                !exact(claim.data.fields,["claim"]) || !exact(claim.data.fields.claim,["stringValue"]) ||
                typeof claim.data.fields.claim.stringValue !== "string" || Buffer.byteLength(claim.data.fields.claim.stringValue)>4096) throw denied();
            const v=JSON.parse(claim.data.fields.claim.stringValue);
            if (!exact(v,["schemaVersion","environment","workspaceId","resourceId"]) || v.schemaVersion!==1 ||
                v.environment!==environment || v.workspaceId!==input.workspaceId || v.resourceId!==registeredFileId) throw denied();
            if ((await readState(input.workspaceId))?.version!==row.version) throw stale();
        }
        return { version: row.version };
    }

    // The workspace revision and globally unique claim commit together.
    async function registerSharedSyncResource(input) {
        if (!allowProvisioning || environment !== "candidate" ||
            !exact(input, ["workspaceId","ownerSubject","folderId","fileId","expectedVersion"]) ||
            !id(input.workspaceId) || !subject(input.ownerSubject) || !stamp(input.expectedVersion) ||
            typeof input.fileId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(input.fileId)) throw denied();
        const row = await readState(input.workspaceId);
        if (!row || row.version !== input.expectedVersion) throw stale();
        const state = row.state;
        if (state.workspace.status !== "active" || state.workspace.ownerSubject !== input.ownerSubject ||
            state.resources.folderId !== input.folderId || Object.hasOwn(state, "sharedSyncFileId")) throw denied();
        requireCapacity(state, now());
        const next = { ...state, sharedSyncFileId: input.fileId };
        await validateState(next, input.workspaceId);
        const write = createWrite(path(input.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const claim = createWrite(claimPath(input.fileId), "claim", { schemaVersion: 1,
            environment, workspaceId: input.workspaceId, resourceId: input.fileId });
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, claim] } },
            ["ALREADY_EXISTS", "FAILED_PRECONDITION", "ABORTED", "NOT_FOUND"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || result.data.writeResults?.length !== 2 ||
            !result.data.writeResults.every(r => stamp(r.updateTime))) throw unavailable();
        return { version: result.data.writeResults[0].updateTime };
    }

    // Uses the actual licensed role/device policy; the additional claim is
    // checked on every decision, including after grant and provider I/O.
    async function authorizeSharedSync(identity, credential, action) {
        if (environment !== "candidate" || !validIdentity(identity) ||
            !["read", "write", "delete"].includes(action)) throw denied();
        const row = await readState(identity.workspaceId);
        if (!row?.state.sharedSyncFileId) throw denied();
        const intents = ["addresses", "pins", "propertyNotes"].flatMap(category => [
            { action: "shared.read", category },
            ...(action === "read" ? [] : [{ action: "shared.write", category }]),
            ...(action === "delete" ? [{ action: "shared.delete", category }] : []),
        ]);
        intents.push({ action: "private.read", category: "home", targetSubject: identity.subject });
        intents.push({ action: "private.read", category: "preferences", targetSubject: identity.subject });
        if (action !== "read") {
            intents.push({ action: "private.write", category: "home", targetSubject: identity.subject });
            intents.push({ action: "private.write", category: "preferences", targetSubject: identity.subject });
        }
        if (action === "delete") intents.push({ action: "shared.read", category: "manualWork" });
        const decision = await businessDecision(identity, credential, intents, true, row);
        const fileId = row.state.sharedSyncFileId;
        const documentPath = claimPath(fileId);
        const claim = await call({ method: "GET", url: BASE + "/" + documentPath }, ["NOT_FOUND"]);
        if (!claim) throw denied();
        const data = claim.data;
        let value;
        try {
            if (data.name !== ROOT + "/" + documentPath || !stamp(data.updateTime) ||
                !exact(data.fields, ["claim"]) || !exact(data.fields.claim, ["stringValue"]) ||
                typeof data.fields.claim.stringValue !== "string" || Buffer.byteLength(data.fields.claim.stringValue) > 4096) throw Error();
            value = JSON.parse(data.fields.claim.stringValue);
        } catch { throw unavailable(); }
        if (!exact(value, ["schemaVersion","environment","workspaceId","resourceId"]) ||
            value.schemaVersion !== 1 || value.environment !== environment ||
            value.workspaceId !== identity.workspaceId || value.resourceId !== fileId) throw denied();
        const latest = await readState(identity.workspaceId);
        if (!latest || latest.version !== row.version) throw stale();
        for (const intent of intents) requireFeature(latest.state, now(), intent.action);
        return Object.freeze({ ...decision, sharedSyncFileId: fileId });
    }

    // Inactive current-route claim: reuse the same global claim namespace and
    // workspace CAS. Only a private, verified create/readback workflow may register.
    async function routeClaim(workspaceId, fileId) {
        const documentPath = claimPath(fileId);
        const claim = await call({method:"GET",url:BASE+"/"+documentPath},["NOT_FOUND"]);
        if (!claim) throw denied();
        const data=claim.data;
        let v;
        try {
            if(data.name!==ROOT+"/"+documentPath || !stamp(data.updateTime) ||
                !exact(data.fields,["claim"]) || !exact(data.fields.claim,["stringValue"]) ||
                typeof data.fields.claim.stringValue!=="string" ||
                Buffer.byteLength(data.fields.claim.stringValue)>4096) throw Error();
            v=JSON.parse(data.fields.claim.stringValue);
        } catch { throw unavailable(); }
        if(!exact(v,["schemaVersion","environment","workspaceId","resourceId"]) ||
            v.schemaVersion!==1 || v.environment!==environment || v.workspaceId!==workspaceId ||
            v.resourceId!==fileId) throw denied();
    }
    function activeRouteScope(state, input) {
        if(state.workspace.status!=="active" || state.workspace.ownerSubject!==input.ownerSubject ||
            state.resources.grantSubject!==input.ownerSubject || state.resources.folderId!==input.folderId ||
            FILE_KINDS.some(k=>state.resources.fileIds[k]!==input.fileIds[k]) ||
            state.sharedSyncFileId!==input.sharedFileId ||
            !state.memberships.some(m=>m.subject===input.ownerSubject&&m.role==="owner"&&m.status==="active") ||
            state.memberships.some(m=>m.subject!==input.ownerSubject&&m.status==="active")) throw denied();
        requireFeature(state,now(),"route.build");
        requireFeature(state,now(),"shared.read");
    }
    async function inspectActiveRouteProvisioning(input,registeredFileId=null) {
        if(!allowProvisioning || environment!=="candidate" ||
            !exact(input,["workspaceId","ownerSubject","folderId","fileIds","sharedFileId"]) ||
            !id(input.workspaceId)||!subject(input.ownerSubject)||!exact(input.fileIds,FILE_KINDS) ||
            typeof input.sharedFileId!=="string"||!input.sharedFileId||
            (registeredFileId!==null&&(typeof registeredFileId!=="string"||
                !/^[A-Za-z0-9_-]{1,256}$/.test(registeredFileId)))) throw denied();
        const row=await readState(input.workspaceId);
        if(!row || (registeredFileId===null?Object.hasOwn(row.state,"activeRouteFileId"):
            row.state.activeRouteFileId!==registeredFileId)) throw denied();
        activeRouteScope(row.state,input);
        await routeClaim(input.workspaceId,input.sharedFileId);
        if(registeredFileId!==null)await routeClaim(input.workspaceId,registeredFileId);
        const latest=await readState(input.workspaceId);
        if(!latest||latest.version!==row.version)throw stale();
        activeRouteScope(latest.state,input);
        return {version:row.version};
    }
    async function registerActiveRouteResource(input) {
        if(!exact(input,["workspaceId","ownerSubject","folderId","fileIds","sharedFileId","fileId","expectedVersion"]) ||
            !stamp(input.expectedVersion)||typeof input.fileId!=="string"||
            !/^[A-Za-z0-9_-]{1,256}$/.test(input.fileId))throw denied();
        const {fileId,expectedVersion,...scope}=input;
        if((await inspectActiveRouteProvisioning(scope)).version!==expectedVersion)throw stale();
        const row=await readState(scope.workspaceId);
        if(!row||row.version!==expectedVersion)throw stale();
        activeRouteScope(row.state,scope);
        if(Object.hasOwn(row.state,"activeRouteFileId"))throw denied();
        const next={...row.state,activeRouteFileId:fileId};
        await validateState(next,scope.workspaceId);
        const write=createWrite(path(scope.workspaceId),"state",next);
        write.currentDocument={updateTime:row.version};
        const claim=createWrite(claimPath(fileId),"claim",{schemaVersion:1,environment,workspaceId:scope.workspaceId,resourceId:fileId});
        const result=await call({method:"POST",url:BASE+":commit",data:{writes:[write,claim]}},
            ["ALREADY_EXISTS","FAILED_PRECONDITION","ABORTED","NOT_FOUND"]);
        if(!result)throw stale();
        if(!stamp(result.data?.commitTime)||result.data.writeResults?.length!==2||
            !result.data.writeResults.every(r=>stamp(r.updateTime)))throw unavailable();
        return {version:result.data.writeResults[0].updateTime};
    }
    async function authorizeActiveRoute(identity, credential, action) {
        if(environment!=="candidate"||!validIdentity(identity)||!["read","write"].includes(action))throw denied();
        const row=await readState(identity.workspaceId);
        if(!row?.state.activeRouteFileId||!row.state.sharedSyncFileId ||
            row.state.memberships.some(m=>m.subject!==identity.subject&&m.status==="active"))throw denied();
        const intents=[{action:"route.build"},{action:"shared.read",category:"addresses"},
            {action:"shared.read",category:"pins"},
            ...(action==="write"?[{action:"shared.write",category:"addresses"}]:[])];
        const decision=await businessDecision(identity,credential,intents,true,row);
        if(decision.grantSubject!==identity.subject)throw denied();
        await routeClaim(identity.workspaceId,row.state.sharedSyncFileId);
        await routeClaim(identity.workspaceId,row.state.activeRouteFileId);
        const latest=await readState(identity.workspaceId);
        if(!latest||latest.version!==row.version)throw stale();
        for(const intent of intents)requireFeature(latest.state,now(),intent.action);
        return Object.freeze({...decision,sharedSyncFileId:row.state.sharedSyncFileId,activeRouteFileId:row.state.activeRouteFileId});
    }

    // Capacity planning only, not an invitation or reservation. Future
    // membership activation must check the prospective count inside its own
    // CAS operation on this same workspace document.
    async function readUserCapacity(identity, credential) {
        if (!validIdentity(identity)) throw deviceDenied();
        const row = await readState(identity.workspaceId);
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw deviceDenied();
        const actor = await policyFor(row.state).authorize(identity, { action: "device.list" });
        if (!["owner", "admin"].includes(actor.role)) throw denied();
        const config = requireCapacity(row.state, now());
        const current = usage(row.state);
        return { version: row.version, userAllowance: config.userAllowance, activeUsers: current.users,
            deviceAllowance: config.deviceAllowance, approvedDevices: current.devices };
    }

    // Restricted private licensing operation, not a workspace-owner action.
    // The injected verifier must authenticate the platform operator and bind
    // fresh approval to the exact configuration, workspace and version.
    // It must never derive platform authority from a workspace role.
    async function updateEntitlements(workspaceId, config, expectedVersion) {
        if (!verifyLicenseChange || !id(workspaceId) || !stamp(expectedVersion) || !validEntitlements(config)) throw denied();
        config = Object.freeze({ ...config, features: Object.freeze([...config.features].sort()) });
        const row = await readState(workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        const current = usage(row.state);
        if (config.status === "active" && (config.expiresAt <= now() ||
            current.users > config.userAllowance || current.devices > config.deviceAllowance)) throw deviceLimit();
        let actor;
        try { actor = await verifyLicenseChange({ environment, workspaceId, config, version: expectedVersion }); }
        catch { throw denied(); }
        if (!exact(actor, ["operatorId"]) || !subject(actor.operatorId)) throw denied();
        if (config.status === "active" && config.expiresAt <= now()) throw denied();
        const previous = row.state.entitlements ?? null;
        if (previous && previous.schemaVersion === config.schemaVersion && previous.status === config.status &&
            previous.userAllowance === config.userAllowance && previous.deviceAllowance === config.deviceAllowance &&
            previous.expiresAt === config.expiresAt && previous.features.length === config.features.length &&
            previous.features.every(feature => config.features.includes(feature))) return { changed: false, version: row.version };
        const next = { ...row.state, entitlements: config };
        await validateState(next, workspaceId);
        const write = createWrite(path(workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const audit = createWrite("fmr_workspace_license_audit/" + randomUUID(), "event", {
            schemaVersion: 1, environment, workspaceId, operatorId: actor.operatorId, action: "license.configure",
            before: previous, after: config, at: new Date(now()).toISOString(),
        });
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, audit] } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 2 || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        return { changed: true, version: result.data.writeResults[0].updateTime };
    }

    // Internal administrative list, not a public directory or permission grant.
    async function listMembers(identity, credential) {
        if (!validIdentity(identity)) throw deviceDenied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row || matchDevice(row.state, identity, credential)?.status !== "approved") throw deviceDenied();
        const actor = await policyFor(row.state).authorize(identity, { action: "device.list" });
        return { version: row.version, members: row.state.memberships.filter(member => actor.role === "owner" ||
            member.role === "user" || member.subject === actor.subject).map(member => ({ ...member })) };
    }

    // Owner approval is for one named administrator, approved installation,
    // workspace revision and prior factor version. No enrollment from login alone.
    async function adminEnrollmentContext(row, targetIdentity, targetDeviceId, ownerDeviceId, productionOwner = false) {
        const { state } = row;
        const target = state.memberships.find(member => member.subject === targetIdentity.subject);
        const owner = state.memberships.find(member => member.subject === state.workspace.ownerSubject);
        if (target?.role !== (productionOwner ? "owner" : "admin") || target.status !== "active" || owner?.role !== "owner" ||
            owner.status !== "active" || state.ownerDelivery || targetDeviceId === ownerDeviceId ||
            !records(state).some(d => d.deviceId === targetDeviceId && d.subject === targetIdentity.subject && d.status === "approved") ||
            !records(state).some(d => d.deviceId === ownerDeviceId && d.subject === owner.subject && d.status === "approved")) throw denied();
        requireCapacity(state, now());
        const { createFirestorePasskeyStore, createProductionOwnerPasskeyStore, ownerFactorAnchor } = require("./fmr-workspace-passkeys.js");
        const primary = await createFirestorePasskeyStore({ environment, request: send }).read(targetIdentity);
        let prior = primary, anchor;
        if (productionOwner) {
            if (targetIdentity.subject !== state.workspace.ownerSubject || primary?.factor.status !== "active") throw denied();
            anchor = ownerFactorAnchor(primary.factor);
            prior = await createProductionOwnerPasskeyStore({ request: send }).readAdditional(targetIdentity);
            if (prior?.factor.status === "active" && prior.anchor === anchor) throw denied();
        } else if (prior?.factor.status === "active") throw denied();
        return { prior, primary, context: Object.freeze({ identity: Object.freeze({ ...targetIdentity }),
            deviceId: targetDeviceId, ownerDeviceId, version: row.version, factorVersion: prior?.version ?? null,
            ...(productionOwner ? { anchor } : {}) }) };
    }

    async function beginAdminEnrollment(identity, credential, intent, expectedVersion, productionOwner = false) {
        const ceremony = productionOwner ? ownerProductionEnrollment : adminEnrollment;
        if (!allowMembershipChanges || !verifyPrivileged || !ceremony || !validIdentity(identity) ||
            !exact(credential, ["deviceId", "secret"]) || !stamp(expectedVersion) ||
            !exact(intent, ["action", "targetSubject", "deviceId"]) || intent.action !== (productionOwner ? "owner.enrollProductionFactor" : "admin.enrollFactor") ||
            !subject(intent.targetSubject) || !deviceKey(intent.deviceId)) throw denied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        intent = Object.freeze({ ...intent });
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        if (identity.subject !== row.state.workspace.ownerSubject ||
            matchDevice(row.state, identity, credential)?.status !== "approved") throw denied();
        const target = { ...identity, subject: intent.targetSubject };
        const { context } = await adminEnrollmentContext(row, target, intent.deviceId, credential.deviceId, productionOwner);
        const time = now();
        let verified;
        try { verified = await verifyPrivileged({ identity, actorDeviceId: credential.deviceId, intent, version: expectedVersion }); }
        catch { throw denied(); }
        if (verified !== true || now() < time) throw denied();
        requireCapacity(row.state, now());
        return ceremony.begin(context);
    }

    async function finishAdminEnrollment(identity, credential, ownerDeviceId, expectedVersion, proof, productionOwner = false) {
        const ceremony = productionOwner ? ownerProductionEnrollment : adminEnrollment;
        if (!allowMembershipChanges || !ceremony || !validIdentity(identity) ||
            !exact(credential, ["deviceId", "secret"]) || !deviceKey(ownerDeviceId) || !stamp(expectedVersion)) throw denied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        if (matchDevice(row.state, identity, credential)?.status !== "approved") throw denied();
        const { prior, primary, context } = await adminEnrollmentContext(row, identity, credential.deviceId, ownerDeviceId, productionOwner);
        const time = now();
        let verified;
        try { verified = await ceremony.verify(context, proof); } catch { throw denied(); }
        const { validFactor, passkeyDocumentPath, productionOwnerPasskeyPath, ownerFactorAnchor } = require("./fmr-workspace-passkeys.js");
        const factor = verified?.factor;
        const changedAt = now();
        if (!validFactor(factor, identity) || factor.status !== "active" ||
            (prior && (prior.factor.id === factor.id || prior.factor.publicKey === factor.publicKey)) ||
            (productionOwner && (primary.factor.id === factor.id || primary.factor.publicKey === factor.publicKey)) ||
            !Number.isSafeInteger(verified.expiresAt) || changedAt < time || changedAt >= verified.expiresAt) throw denied();
        requireCapacity(row.state, changedAt);
        // Change a non-authorizing generation marker so every previously
        // issued version-bound administrative challenge becomes stale.
        const next = { ...row.state, adminFactorGeneration: randomUUID() };
        await validateState(next, identity.workspaceId);
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const factorWrite = createWrite(productionOwner ? productionOwnerPasskeyPath(identity) : passkeyDocumentPath(identity), "factor", factor);
        if (productionOwner) factorWrite.update.fields.anchor = { stringValue: context.anchor };
        if (prior) factorWrite.currentDocument = { updateTime: prior.version };
        const audit = createWrite("fmr_workspace_member_audit/" + randomUUID(), "event", {
            schemaVersion: 1, environment, workspaceId: identity.workspaceId, actor: row.state.workspace.ownerSubject,
            actorDeviceId: ownerDeviceId, target: identity.subject, targetDeviceId: credential.deviceId,
            action: productionOwner ? "owner.enrollProductionFactor" : "admin.enrollFactor", at: new Date(changedAt).toISOString(),
        });
        const finalTime = now();
        if (finalTime < changedAt || finalTime >= verified.expiresAt) throw denied();
        requireCapacity(row.state, finalTime);
        const writes = [write, audit, factorWrite];
        if (productionOwner) {
            const current = await require("./fmr-workspace-passkeys.js").createFirestorePasskeyStore({ environment, request: send }).read(identity);
            const commitTime = now();
            if (current?.factor.status !== "active" || ownerFactorAnchor(current.factor) !== context.anchor || commitTime < finalTime || commitTime >= verified.expiresAt) throw denied();
            requireCapacity(row.state, commitTime);
            writes.push({ verify: ROOT + "/" + passkeyDocumentPath(identity), currentDocument: { updateTime: current.version } });
        }
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED", "ALREADY_EXISTS"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== writes.length || result.data.writeResults.slice(0, 3).some(item => !stamp(item?.updateTime))) throw unavailable();
        return { enrolled: true, version: result.data.writeResults[0].updateTime };
    }

    // Invitation preparation is not activation: no membership or seat
    // is written until the target consents and the final mutation succeeds.
    async function prepareMemberInvitation(identity, credential, intent, expectedVersion) {
        if (!allowMembershipChanges || !verifyPrivileged || !validIdentity(identity) || !stamp(expectedVersion) ||
            !exact(intent, ["action", "targetSubject"]) || intent.action !== "member.prepareInvite" || !subject(intent.targetSubject)) throw denied();
        const row = await readState(identity.workspaceId);
        if (!row || row.version !== expectedVersion) throw stale();
        if (matchDevice(row.state, identity, credential)?.status !== "approved" || row.state.memberships.length >= MAX_MEMBERS) throw denied();
        await policyFor(row.state).authorize(identity, { action: "member.invite", targetSubject: intent.targetSubject });
        requireCapacity(row.state, now(), { addedUsers: 1 });
        const context = { identity: Object.freeze({ ...identity }), actorDeviceId: credential.deviceId,
            intent: Object.freeze({ ...intent }), version: expectedVersion };
        if (await verifyPrivileged(context) !== true) throw denied();
        requireCapacity(row.state, now(), { addedUsers: 1 });
        return { ...context, intent: { action: "member.invite", targetSubject: intent.targetSubject } };
    }

    // Trusted membership changes only. The activation path takes the exact
    // Google subject independently verified by a future identity/consent
    // provider, not an email address or a claim asserted by a browser.
    // No invitation sending, public registration, or reactivation here.
    async function updateMembership(identity, credential, intent, expectedVersion) {
        if (!allowMembershipChanges || !verifyPrivileged || !validIdentity(identity) || !stamp(expectedVersion) ||
            !intent || !["member.invite", "member.assignRole", "member.revoke"].includes(intent.action) ||
            !exact(intent, ["action", "targetSubject", ...(intent.action === "member.assignRole" ? ["role"] : []),
                ...(intent.action === "member.revoke" ? ["reason"] : [])]) ||
            !subject(intent.targetSubject) ||
            (intent.action === "member.assignRole" && !["admin", "user"].includes(intent.role)) ||
            (intent.action === "member.revoke" && !["departure", "security", "retired", "other"].includes(intent.reason))) throw denied();
        identity = Object.freeze({ ...identity });
        credential = Object.freeze({ ...credential });
        intent = Object.freeze({ ...intent });
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        const { state } = row;
        const actorDevice = matchDevice(state, identity, credential);
        if (actorDevice?.status !== "approved") throw deviceDenied();
        const { action, targetSubject } = intent;
        const target = state.memberships.find(member => member.subject === targetSubject);
        const policyIntent = { action, targetSubject, ...(action === "member.assignRole" ? { role: intent.role } : {}) };
        await policyFor(state).authorize(identity, policyIntent);
        const time = now();
        // Removing access must remain possible when a license is inactive.
        // Promotion, demotion and enrollment are separate from revocation.
        if (action !== "member.revoke") requireCapacity(state, time, { addedUsers: action === "member.invite" ? 1 : 0 });
        if (action === "member.invite" && (!verifyMemberIdentity || state.memberships.length >= MAX_MEMBERS)) throw denied();
        let verified;
        try {
            verified = await verifyPrivileged({ identity, actorDeviceId: actorDevice.deviceId, intent, version: expectedVersion });
        } catch { throw denied(); }
        if (verified !== true) throw denied();
        if (action === "member.invite") {
            // Provider must verify the named individual's accepted enrollment
            // and bind it to this exact workspace and version. No Google login
            // alone, client assertion, email match or constant true is enough.
            let accepted;
            try { accepted = await verifyMemberIdentity({ identity, actorDeviceId: actorDevice.deviceId,
                intent, version: expectedVersion }); } catch { throw denied(); }
            if (!exact(accepted, ["subject"]) || accepted.subject !== targetSubject) throw denied();
        }
        const changedAt = now();
        if (changedAt < time) throw denied();
        if (action !== "member.revoke") requireCapacity(state, changedAt, { addedUsers: action === "member.invite" ? 1 : 0 });
        if (action === "member.assignRole" && target.role === intent.role) return { changed: false, version: row.version };
        let memberships = state.memberships, permissions = state.permissions ?? [], devices = records(state);
        let revokedDevices = [];
        if (action === "member.invite") {
            memberships = [...memberships, { workspaceId: identity.workspaceId, subject: targetSubject, role: "user", status: "active" }];
            permissions = [...permissions, { subject: targetSubject, grants: [], ceiling: [] }];
        } else if (action === "member.assignRole") {
            memberships = memberships.map(member => member.subject === targetSubject ? { ...member, role: intent.role } : member);
            // Preserve explicitly granted category access, but reset delegation
            // ceiling on role change. Admin authority comes from current role.
            permissions = permissions.map(entry => entry.subject === targetSubject ? { ...entry, ceiling: [] } : entry);
        } else {
            memberships = memberships.map(member => member.subject === targetSubject ? { ...member, status: "revoked" } : member);
            permissions = permissions.filter(entry => entry.subject !== targetSubject);
            const affected = devices.filter(device => device.subject === targetSubject && device.status !== "revoked");
            if (affected.some(device => changedAt < device.changedAt)) throw denied();
            revokedDevices = affected.map(device => device.deviceId);
            devices = devices.map(device => revokedDevices.includes(device.deviceId) ? { ...device, status: "revoked", changedAt } : device);
        }
        // Role transitions and departure must not leave a usable old
        // administrator factor. Fence even an absent factor against a
        // competing enrollment. A new appointment requires fresh enrollment.
        let factorWrite = null, factorRetired = false;
        if (action !== "member.invite") {
            const { createFirestorePasskeyStore, passkeyDocumentPath } = require("./fmr-workspace-passkeys.js");
            const targetIdentity = { ...identity, subject: targetSubject };
            const factorPath = passkeyDocumentPath(targetIdentity);
            const prior = await createFirestorePasskeyStore({ environment, request: send }).read(targetIdentity);
            if (prior) {
                factorRetired = prior.factor.status === "active";
                factorWrite = createWrite(factorPath, "factor", { ...prior.factor, status: "revoked" });
                factorWrite.currentDocument = { updateTime: prior.version };
            } else {
                factorWrite = { verify: ROOT + "/" + factorPath, currentDocument: { exists: false } };
            }
        }
        const next = { ...state, memberships, permissions, devices };
        await validateState(next, identity.workspaceId);
        const write = createWrite(path(identity.workspaceId), "state", next);
        write.currentDocument = { updateTime: row.version };
        const audit = createWrite("fmr_workspace_member_audit/" + randomUUID(), "event", {
            schemaVersion: 1, environment, workspaceId: identity.workspaceId, actor: identity.subject,
            actorDeviceId: actorDevice.deviceId, target: targetSubject, action,
            before: target ?? null, after: memberships.find(member => member.subject === targetSubject),
            revokedDevices, ...(factorWrite ? { factorRetired } : {}),
            ...(action === "member.revoke" ? { reason: intent.reason } : {}),
            at: new Date(changedAt).toISOString(),
        });
        const finalTime = now();
        if (finalTime < changedAt) throw denied();
        if (action !== "member.revoke") requireCapacity(state, finalTime, { addedUsers: action === "member.invite" ? 1 : 0 });
        const writes = [write, audit, ...(factorWrite ? [factorWrite] : [])];
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED", "ALREADY_EXISTS"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== writes.length ||
            [0, 1, ...(factorWrite?.update ? [2] : [])].some(i => !stamp(result.data.writeResults[i]?.updateTime))) throw unavailable();
        return { changed: true, version: result.data.writeResults[0].updateTime, revokedDeviceCount: revokedDevices.length };
    }

    // Trusted operator enrollment only, after independent owner proof and exact
    // Drive metadata/grant verification. Not an HTTP handler or automatic login action.
    // No overwrites, delete, claim release, or cross-environment adoption here.
    // Private operator-only inspection. No raw subjects, resource pins,
    // credentials, labels, recovery codes or business records in receipts.
    async function inspectCandidateProvisioning(input) {
        if (!allowProvisioning || environment !== "candidate" ||
            !exact(input, ["workspaceId", "ownerSubject", "folderId", "fileIds"]) ||
            !id(input.workspaceId) || !subject(input.ownerSubject) || !exact(input.fileIds, FILE_KINDS)) throw denied();
        const row = await readState(input.workspaceId);
        if (!row) return { exists: false };
        const state = row.state, resources = state.resources;
        if (state.workspace.ownerSubject !== input.ownerSubject || resources.folderId !== input.folderId ||
            FILE_KINDS.some(kind => resources.fileIds[kind] !== input.fileIds[kind])) throw denied();
        const time = now(), devices = records(state);
        const pending = devices.filter(d => d.subject === input.ownerSubject && d.status === "pending" &&
            time >= d.createdAt && time - d.createdAt < PENDING_MS);
        let licensed = false;
        try { requireCapacity(state, time); licensed = true; } catch {}
        const bootstrapEligible = licensed && state.workspace.status === "active" &&
            state.memberships.length === 1 && state.memberships[0].status === "active" &&
            devices.every(d => d.status === "pending") && pending.length === 1;
        return { exists: true, version: row.version, licensed, approvedDevices: devices.filter(d => d.status === "approved").length,
            pendingDevices: pending.length, bootstrapEligible, pendingDeviceId: bootstrapEligible ? pending[0].deviceId : null,
            ownerDeliveryPending: Boolean(state.ownerDelivery) };
    }

    async function createInitialOwnerWorkspace(input, initial = null) {
        if (!allowProvisioning) throw Error("Workspace provisioning is disabled.");
        if (!exact(input, ["workspaceId", "ownerSubject", "folderId", "fileIds"]) ||
            !id(input.workspaceId) || !subject(input.ownerSubject)) throw Error("Invalid workspace enrollment.");
        const { workspaceId, ownerSubject, folderId, fileIds } = input;
        // Existing unlicensed provisioning remains unchanged. The private
        // candidate command may atomically initialize the explicit license
        // and owner grants, not silently update any existing workspace.
        if (initial !== null && (environment !== "candidate" ||
            !exact(initial, ["entitlements", "ownerGrants", "operatorId"]) ||
            !validEntitlements(initial.entitlements) || initial.entitlements.status !== "active" ||
            initial.entitlements.expiresAt <= now() || !validGrants(initial.ownerGrants) || !subject(initial.operatorId)))
            throw denied();
        const state = {
            workspace: { schemaVersion: 1, environment, workspaceId, ownerSubject, status: "active" },
            memberships: [{ workspaceId, subject: ownerSubject, role: "owner", status: "active" }],
            resources: { environment, workspaceId, grantSubject: ownerSubject, folderId, fileIds },
            permissions: initial === null ? [] : [{ subject: ownerSubject, grants: [...initial.ownerGrants].sort(), ceiling: [] }],
            ...(initial === null ? {} : { entitlements: { ...initial.entitlements, features: [...initial.entitlements.features].sort() } }),
        };
        await validateState(state, workspaceId);
        const writes = [createWrite(path(workspaceId), "state", state)];
        for (const resourceId of [folderId, ...FILE_KINDS.map(kind => fileIds[kind])]) {
            writes.push(createWrite(claimPath(resourceId), "claim", {
                schemaVersion: 1, environment, workspaceId, resourceId,
            }));
        }
        if (initial !== null) {
            if (state.entitlements.expiresAt <= now()) throw denied();
            writes.push(createWrite("fmr_workspace_license_audit/" + randomUUID(), "event", {
                schemaVersion: 1, environment, workspaceId, operatorId: initial.operatorId, action: "license.configure",
                before: null, after: state.entitlements, at: new Date(now()).toISOString(),
            }));
        }
        // Firestore commit is atomic; exists:false applies to every document.
        // Do not retry an uncertain commit or return success on a collision.
        const response = await call({ method: "POST", url: BASE + ":commit", data: { writes } },
            ["ALREADY_EXISTS", "FAILED_PRECONDITION"]);
        if (!response) return false;
        if (!stamp(response.data?.commitTime) || !Array.isArray(response.data.writeResults) ||
            response.data.writeResults.length !== writes.length ||
            response.data.writeResults.some(result => !stamp(result?.updateTime))) throw unavailable();
        return true;
    }

    return Object.freeze({ readAccessSnapshot, createInitialOwnerWorkspace, inspectCandidateProvisioning, readPolicySnapshot,
        readPermissionSettings, updatePermissionSettings, registerPendingDevice, authenticateDevice, listDevices, updateDevice,
        authorizeLicensedAction, authorizeBusiness, authorizeSharedSync, inspectSharedSyncProvisioning, registerSharedSyncResource, authorizeActiveRoute, inspectActiveRouteProvisioning, registerActiveRouteResource, readUserCapacity, updateEntitlements, listMembers, updateMembership, bootstrapOwnerDevice, recoverOwnerDevice, beginOwnerDelivery, finishOwnerDelivery,
        beginAdminEnrollment, finishAdminEnrollment, ownerPendingContext, inspectInstallation, prepareMemberInvitation });
}

module.exports = { createFirestoreWorkspaceStore };
