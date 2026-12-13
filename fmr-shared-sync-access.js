"use strict";

// Internal request-bound adapter. Actual workspace session authentication
// happens upstream; this closure never accepts browser policy flags.
const { DriveRecordError } = require("./fmr-drive-records.js");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const deny = () => new DriveRecordError(403, "SHARED_ACCESS_DENIED", "Shared data access is not authorized.");
const nonempty = v => typeof v === "string" && v.length > 0;

function createSharedSyncAccess({ workspaceStore, grant, workspaceId, subject, folderId, fileId, existingFileIds,
    clock = Date.now, allowRemoval = false } = {}) {
    if (typeof workspaceStore?.authorizeSharedSync !== "function" ||
        typeof grant?.currentBinding !== "function" || typeof grant?.access !== "function" ||
        ![workspaceId, subject, folderId, fileId].every(nonempty) ||
        !existingFileIds || Object.keys(existingFileIds).length !== FILE_KINDS.length ||
        !FILE_KINDS.every(k => nonempty(existingFileIds[k])) ||
        new Set([folderId, fileId, ...Object.values(existingFileIds)]).size !== 8)
        throw Error("Verified workspace resource configuration required.");
    const pins = Object.freeze({ ...existingFileIds });

    // Binding a session does not cache an authorization. Each gate checks the
    // approved device, current license/role and globally claimed file again.
    function bind({ actor, credential, sessionExpiresAt, revalidateSession = null, verifyOperation = null } = {}) {
        if (actor?.environment !== "candidate" || actor.workspaceId !== workspaceId || actor.subject !== subject ||
            !nonempty(credential?.deviceId) || !nonempty(credential?.secret) ||
            !Number.isSafeInteger(sessionExpiresAt) ||
            (revalidateSession !== null && typeof revalidateSession !== "function") ||
            (verifyOperation !== null && typeof verifyOperation !== "function")) throw deny();
        const identity = Object.freeze({ ...actor }), device = Object.freeze({ ...credential });
        function expiry() { if (clock() >= sessionExpiresAt) throw deny(); }
        function check(d) {
            if (!d || d.environment !== "candidate" || d.workspaceId !== workspaceId || d.subject !== subject ||
                d.role !== "owner" || d.deviceId !== device.deviceId || d.grantSubject !== subject ||
                d.folderId !== folderId || d.sharedSyncFileId !== fileId || !nonempty(d.version) ||
                !d.fileIds || Object.keys(d.fileIds).length !== FILE_KINDS.length ||
                !FILE_KINDS.every(k => d.fileIds[k] === pins[k])) throw deny();
            return d;
        }
        // Retain only the expected identity/version from this request's first
        // successful read. Never cache authorization or a Drive access token.
        let readBasis = null;
        return async ({ action, operation, confirmOnly = false } = {}) => {
            if (!["read","write"].includes(action) || typeof confirmOnly !== "boolean" ||
                (confirmOnly && (action !== "read" || operation || !readBasis))) throw deny();
            const write = action === "write";
            const removal = write && operation?.changes?.some(c => ["delete","readd"].includes(c.kind));
            if (write && (!verifyOperation || !revalidateSession ||
                !Array.isArray(operation?.changes) ||
                (removal && (!allowRemoval || (operation.changes.length!==1 && !operation.changes.every(c=>c.kind==="delete")))) ||
                verifyOperation(operation) !== true)) throw deny();
            const intent = removal ? "delete" : action;
            expiry();
            if (revalidateSession && await revalidateSession() !== true) throw deny();
            const first = confirmOnly ? null : check(await workspaceStore.authorizeSharedSync(identity, device, intent));
            const binding = await grant.currentBinding();
            if (binding?.subject !== subject || !nonempty(binding.generation)) throw deny();
            let access;
            if (confirmOnly) {
                // Provider I/O has ended. Revalidate the exact grant and current
                // workspace/claim decision; no bearer will be used or returned.
                if (binding.generation !== readBasis.generation || binding.email !== readBasis.email) throw deny();
            } else {
                access = await grant.access(binding);
                if (access?.subject !== subject || access.generation !== binding.generation ||
                    !nonempty(access.accessToken)) throw deny();
                const latestBinding = await grant.currentBinding();
                if (latestBinding?.subject !== subject || latestBinding.generation !== binding.generation) throw deny();
            }
            const last = check(await workspaceStore.authorizeSharedSync(identity, device, intent));
            if (revalidateSession && await revalidateSession() !== true) throw deny();
            expiry();
            if (confirmOnly ? last.version !== readBasis.version : first.version !== last.version) throw deny();
            if (action === "read" && !confirmOnly)
                readBasis = Object.freeze({ generation: binding.generation, email: binding.email, version: last.version });
            return { environment: "candidate", workspaceId, subject, role: last.role,
                deviceId: last.deviceId, fullOwnerScope: true, folderId, fileId,
                grantSubject: subject, policyVersion: last.version,
                grantGeneration: binding.generation, ...(confirmOnly ? {} : { accessToken: access.accessToken }),
                ...(write ? { observedBasesVerified: true } : {}) };
        };
    }
    return Object.freeze({ bind });
}
module.exports = { createSharedSyncAccess };
