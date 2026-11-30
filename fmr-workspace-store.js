"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { createWorkspaceAccess, FILE_KINDS } = require("./fmr-workspace-access.js");
const { createWorkspaceRolePolicy, GRANTS } = require("./fmr-workspace-role-policy.js");

const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const BASE = "https://firestore.googleapis.com/v1/" + ROOT;
const MAX_BYTES = 128 * 1024;
const MAX_MEMBERS = 100; // Storage bound, not a licensed seat allowance.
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
    verifyPrivileged = null } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof allowProvisioning !== "boolean" ||
        (request !== undefined && typeof request !== "function") ||
        (verifyPrivileged !== null && typeof verifyPrivileged !== "function")) throw Error("Invalid workspace store configuration.");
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
        if (!(exact(state, ["workspace", "memberships", "resources"]) ||
            exact(state, ["workspace", "memberships", "resources", "permissions"])) ||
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
    async function readPermissionSettings(identity, targetSubject) {
        if (!validIdentity(identity) || !subject(targetSubject)) throw denied();
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        await policyFor(row.state).authorize(identity, { action: "sharing.manage", targetSubject, grants: [] });
        const target = permission(row.state, targetSubject);
        return { version: row.version, grants: [...target.grants], ceiling: [...target.ceiling] };
    }

    // No public entry point. The trusted verifier must consume a fresh,
    // independent administrator proof bound to this actor, exact change and
    // observed version; do not use a browser confirmation or constant true.
    // All role/grant decisions and the write use the same versioned state.
    async function updatePermissionSettings(identity, intent, expectedVersion) {
        if (!verifyPrivileged || !validIdentity(identity) || !stamp(expectedVersion) ||
            !exact(intent, ["action", "targetSubject", "grants"]) ||
            !["sharing.manage", "sharing.setCeiling"].includes(intent.action) ||
            !subject(intent.targetSubject) || !validGrants(intent.grants)) throw denied();
        identity = Object.freeze({ ...identity });
        intent = Object.freeze({ ...intent, grants: Object.freeze([...intent.grants].sort()) });
        const row = await readState(identity.workspaceId);
        if (!row) throw denied();
        if (row.version !== expectedVersion) throw stale();
        const { state } = row;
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
        try { verified = await verifyPrivileged({ identity, intent, version: expectedVersion }); }
        catch { throw denied(); }
        if (verified !== true) throw denied();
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
            target: intent.targetSubject, action: intent.action, before: old[field], after: intent.grants,
            at: new Date().toISOString(),
        });
        const result = await call({ method: "POST", url: BASE + ":commit", data: { writes: [write, audit] } },
            ["FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]);
        if (!result) throw stale();
        if (!stamp(result.data?.commitTime) || !Array.isArray(result.data.writeResults) ||
            result.data.writeResults.length !== 2 || result.data.writeResults.some(item => !stamp(item?.updateTime))) throw unavailable();
        return { changed: true, version: result.data.writeResults[0].updateTime };
    }

    // Trusted operator enrollment only, after independent owner proof and exact
    // Drive metadata/grant verification. Not an HTTP handler or automatic login action.
    // No overwrites, delete, claim release, or cross-environment adoption here.
    async function createInitialOwnerWorkspace(input) {
        if (!allowProvisioning) throw Error("Workspace provisioning is disabled.");
        if (!exact(input, ["workspaceId", "ownerSubject", "folderId", "fileIds"]) ||
            !id(input.workspaceId) || !subject(input.ownerSubject)) throw Error("Invalid workspace enrollment.");
        const { workspaceId, ownerSubject, folderId, fileIds } = input;
        const state = {
            workspace: { schemaVersion: 1, environment, workspaceId, ownerSubject, status: "active" },
            memberships: [{ workspaceId, subject: ownerSubject, role: "owner", status: "active" }],
            resources: { environment, workspaceId, grantSubject: ownerSubject, folderId, fileIds },
            permissions: [],
        };
        await validateState(state, workspaceId);
        const writes = [createWrite(path(workspaceId), "state", state)];
        for (const resourceId of [folderId, ...FILE_KINDS.map(kind => fileIds[kind])]) {
            writes.push(createWrite(claimPath(resourceId), "claim", {
                schemaVersion: 1, environment, workspaceId, resourceId,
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

    return Object.freeze({ readAccessSnapshot, createInitialOwnerWorkspace, readPolicySnapshot,
        readPermissionSettings, updatePermissionSettings });
}

module.exports = { createFirestoreWorkspaceStore };
