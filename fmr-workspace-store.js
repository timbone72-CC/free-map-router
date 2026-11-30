"use strict";

const { createHash } = require("node:crypto");
const { createWorkspaceAccess, FILE_KINDS } = require("./fmr-workspace-access.js");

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

function createFirestoreWorkspaceStore({ environment, request, allowProvisioning = false } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof allowProvisioning !== "boolean" ||
        (request !== undefined && typeof request !== "function")) throw Error("Invalid workspace store configuration.");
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
        if (!exact(state, ["workspace", "memberships", "resources"]) ||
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

    async function readAccessSnapshot(identity) {
        if (!exact(identity, ["environment", "workspaceId", "subject"]) ||
            identity.environment !== environment || !id(identity.workspaceId) ||
            !subject(identity.subject)) throw Error("Invalid workspace identity.");
        const documentPath = path(identity.workspaceId);
        const response = await call({ method: "GET", url: BASE + "/" + documentPath }, ["NOT_FOUND"]);
        if (!response) return null;
        const data = response.data;
        const raw = data?.fields?.state?.stringValue;
        if (data?.name !== ROOT + "/" + documentPath || !stamp(data.updateTime) ||
            !exact(data.fields, ["state"]) || !exact(data.fields.state, ["stringValue"]) ||
            typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) throw unavailable();
        let state;
        try { state = JSON.parse(raw); } catch { throw unavailable(); }
        await validateState(state, identity.workspaceId);
        const membership = state.memberships.find(member => member.subject === identity.subject);
        if (!membership) return null;
        return { workspace: state.workspace, membership, resources: state.resources };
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

    return Object.freeze({ readAccessSnapshot, createInitialOwnerWorkspace });
}

module.exports = { createFirestoreWorkspaceStore };
