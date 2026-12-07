"use strict";
const { createSharedSyncAccess } = require("./fmr-shared-sync-access.js");
const { createSharedSyncProof } = require("./fmr-shared-sync-proof.js");
const { createSharedSyncStorage } = require("./fmr-shared-sync-storage.js");
const { SyncError } = require("./fmr-shared-sync.js");
const { DriveRecordError } = require("./fmr-drive-records.js");
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const fail = (status,code) => new DriveRecordError(status,code,"Shared data operation could not be confirmed. Keep local work.");

function createSharedSyncService({ workspaceId, subject, folderId, fileId, existingFileIds,
    key, workspaceStore, grant, fetchImpl, request, store, clock = Date.now, protectedCheck = null } = {}) {
    const allowRemoval = typeof protectedCheck === "function";
    if (allowRemoval && !store) throw Error("Shared and library writer reservation required.");
    const access = createSharedSyncAccess({ workspaceId, subject, folderId, fileId, existingFileIds,
        workspaceStore, grant, clock, allowRemoval });
    const proofs = createSharedSyncProof({ key, workspaceId, subject, fileId, allowRemoval });
    const storage = createSharedSyncStorage({ environment: "candidate", workspaceId, subject, folderId, fileId,
        existingFileIds: Object.values(existingFileIds), exclusiveWriter: true, fetchImpl, request, store, clock, protectedCheck });
    async function handle(method, context) {
        const { actor, credential, input, sessionExpiresAt, revalidateSession } = context ?? {};
        if (typeof revalidateSession !== "function") throw fail(403,"SHARED_ACCESS_DENIED");
        try {
            const bound = { actor, credential, sessionExpiresAt, revalidateSession };
            if (method === "GET") {
                const { record } = await storage.read(access.bind(bound));
                return { record, proofs: proofs.issue(record,credential.deviceId) };
            }
            if (method !== "POST" || !exact(input,["operation","proof"])) throw fail(400,"INVALID_SHARED_DATA");
            const operation = structuredClone(input.operation), proof = structuredClone(input.proof);
            const verifyOperation = op => proofs.verify(op,proof,credential.deviceId);
            verifyOperation(operation);
            return await storage.save(access.bind({ ...bound, verifyOperation }), operation);
        } catch (e) {
            if (e instanceof SyncError) {
                const status = ["BASELINE_INVALID","INVALID_SHARED_DATA","INVALID_BASE"].includes(e.code) ? 400 :
                    e.code === "SHARED_LIMIT" ? 413 : e.code === "FORBIDDEN" ? 403 : 409;
                throw fail(status,e.code);
            }
            throw e;
        }
    }
    return Object.freeze({ handle });
}
module.exports = { createSharedSyncService };
