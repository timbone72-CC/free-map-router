"use strict";

// Server-only workspace resolution. Inputs come from authenticated server state,
// never directly from HTTP bodies, query strings or browser storage. This is
// not a complete authorization gate: device, entitlement and field policy
// checks must be composed before any business endpoint uses it.
const ENVIRONMENTS = new Set(["candidate", "production"]);
const ROLES = new Set(["owner", "admin", "user"]);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const FILE_ID = /^[A-Za-z0-9_-]{1,256}$/;
const FILE_KINDS = Object.freeze([
    "corrections", "manualWork", "workbookInbox", "routeOrder", "gigHandoff", "backup",
]);

class WorkspaceAccessError extends Error {
    constructor(code) {
        super(code === "WORKSPACE_UNAVAILABLE"
            ? "Workspace access is temporarily unavailable."
            : "Workspace access is not authorized.");
        this.name = "WorkspaceAccessError";
        this.code = code;
    }
}

const denied = () => new WorkspaceAccessError("WORKSPACE_DENIED");
const unavailable = () => new WorkspaceAccessError("WORKSPACE_UNAVAILABLE");
const object = value => value !== null && typeof value === "object" &&
    !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
const validId = value => typeof value === "string" && ID.test(value);
const validFileId = value => typeof value === "string" && FILE_ID.test(value);
const validSubject = value => typeof value === "string" && value.length > 0 &&
    value.length <= 255 && value.trim() === value && !/[\x00-\x20\x7f]/.test(value);

function createWorkspaceAccess({ environment, readAccessSnapshot } = {}) {
    if (!ENVIRONMENTS.has(environment) || typeof readAccessSnapshot !== "function") {
        throw Error("Workspace access configuration is incomplete.");
    }

    // The adapter must read a consistent workspace/membership/resources snapshot
    // from trusted storage. It must not auto-create a workspace or membership.
    async function resolve(identity) {
        if (!exact(identity, ["environment", "workspaceId", "subject"]) ||
            identity.environment !== environment || !validId(identity.workspaceId) ||
            !validSubject(identity.subject)) throw denied();
        const { workspaceId, subject } = identity;
        let snapshot;
        try { snapshot = await readAccessSnapshot({ environment, workspaceId, subject }); }
        catch { throw unavailable(); }
        if (snapshot === null) throw denied();
        if (!exact(snapshot, ["workspace", "membership", "resources"])) throw unavailable();
        const { workspace, membership, resources } = snapshot;
        if (!exact(workspace, ["schemaVersion", "environment", "workspaceId", "ownerSubject", "status"]) ||
            workspace.schemaVersion !== 1 || !validSubject(workspace.ownerSubject) ||
            workspace.environment !== environment || workspace.workspaceId !== workspaceId ||
            workspace.status !== "active") throw denied();
        if (!exact(membership, ["workspaceId", "subject", "role", "status"]) ||
            membership.workspaceId !== workspaceId || membership.subject !== subject ||
            membership.status !== "active" || !ROLES.has(membership.role) ||
            (membership.role === "owner") !== (subject === workspace.ownerSubject)) throw denied();
        return { membership: Object.freeze({ environment, workspaceId, subject, role: membership.role }),
            ownerSubject: workspace.ownerSubject, resources };
    }

    async function resolveMembership(identity) {
        return (await resolve(identity)).membership;
    }

    // Initial owner-workspace migration only. Do not return the owner grant
    // or raw file pins to other members, even admins. A future permission-aware
    // server provider must resolve scoped resources independently.
    async function resolveOwnerResources(identity) {
        const { membership, ownerSubject, resources } = await resolve(identity);
        if (membership.role !== "owner") throw denied();
        if (!exact(resources, ["environment", "workspaceId", "grantSubject", "folderId", "fileIds"]) ||
            resources.environment !== environment || resources.workspaceId !== membership.workspaceId ||
            resources.grantSubject !== ownerSubject || !validFileId(resources.folderId) ||
            !exact(resources.fileIds, FILE_KINDS)) throw unavailable();
        const ids = FILE_KINDS.map(kind => resources.fileIds[kind]);
        if (ids.some(id => !validFileId(id) || id === resources.folderId) ||
            new Set(ids).size !== ids.length) throw unavailable();
        // This is a trusted internal mapping, not a credential or a Drive grant
        // validation. Runtime composition must verify the actual renewable
        // grant, file metadata, and exclusive workspace resource allocation.
        return Object.freeze({
            ...membership, grantSubject: ownerSubject, folderId: resources.folderId,
            fileIds: Object.freeze(Object.fromEntries(FILE_KINDS.map(kind => [kind, resources.fileIds[kind]]))),
        });
    }

    return Object.freeze({ resolveMembership, resolveOwnerResources });
}

module.exports = { createWorkspaceAccess, WorkspaceAccessError, FILE_KINDS };
