"use strict";
const { createSharedSyncAccess } = require("./fmr-shared-sync-access.js");
const { createSharedSyncProof } = require("./fmr-shared-sync-proof.js");
const { createSharedSyncStorage } = require("./fmr-shared-sync-storage.js");
const { SyncError } = require("./fmr-shared-sync.js");
const { DriveRecordError,createIsolatedWorkbookInboxReader,createGovernedDriveReader } = require("./fmr-drive-records.js");
const {validWorkbookIntent}=require("./fmr-workbook-readd-proof.js");
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const fail = (status,code) => new DriveRecordError(status,code,"Shared data operation could not be confirmed. Keep local work.");

function createSharedSyncService({ workspaceId, subject, folderId, fileId, existingFileIds,
    key, workspaceStore, grant, fetchImpl, request, store, clock = Date.now, protectedCheck = null, workbookEnabled=false } = {}) {
    const allowRemoval = typeof protectedCheck === "function";
    if (allowRemoval && !store) throw Error("Shared and library writer reservation required.");
    const access = createSharedSyncAccess({ workspaceId, subject, folderId, fileId, existingFileIds,
        workspaceStore, grant, clock, allowRemoval });
    const proofs = createSharedSyncProof({ key, workspaceId, subject, fileId, allowRemoval });
    const workbookRead=workbookEnabled&&allowRemoval?createIsolatedWorkbookInboxReader({fetchImpl,folderId,fileId:existingFileIds.workbookInbox,evidence:true}):null;
    const workbookCorrections=workbookRead?createGovernedDriveReader({fetchImpl,folderId,
        fileIds:{corrections:existingFileIds.corrections,manualWork:existingFileIds.manualWork}}).corrections:null;
    const storage = createSharedSyncStorage({ environment: "candidate", workspaceId, subject, folderId, fileId,
        existingFileIds: Object.values(existingFileIds), exclusiveWriter: true, fetchImpl, request, store, clock, protectedCheck,
        workbookRead,workbookCorrections });
    // Internal composition only. The same shared-owner access and proof
    // issuer are used by a paired read; no browser-supplied grant or record.
    function bindRead(context) {
        const {actor,credential,sessionExpiresAt,revalidateSession}=context??{};
        if(typeof revalidateSession!=="function")throw fail(403,"SHARED_ACCESS_DENIED");
        return Object.freeze({
            authorize:access.bind({actor,credential,sessionExpiresAt,revalidateSession}),
            issue:record=>({record,proofs:proofs.issue(record,credential.deviceId)})
        });
    }
    async function handle(method, context) {
        const { actor, credential, input, sessionExpiresAt, revalidateSession } = context ?? {};
        if (typeof revalidateSession !== "function") throw fail(403,"SHARED_ACCESS_DENIED");
        try {
            const bound = { actor, credential, sessionExpiresAt, revalidateSession };
            if (method === "GET") {
                const read=bindRead(bound);
                const {record}=await storage.read(read.authorize);
                return read.issue(record);
            }
            if(method!=="POST")throw fail(400,"INVALID_SHARED_DATA");
            const checking=exact(input,["workbookCheck"]),envelope=checking?input.workbookCheck:input;
            if(!exact(envelope,["operation","proof"]))throw fail(400,"INVALID_SHARED_DATA");
            const operation=structuredClone(envelope.operation),proof=structuredClone(envelope.proof);
            const workbook=proof?.workbook??null;
            if(Object.hasOwn(proof||{},"workbook")){
                if(!exact(proof,["root","changes","workbook"])||!validWorkbookIntent(workbook)||
                    operation?.changes?.length!==1||operation.changes[0].kind!=="readd")throw fail(400,"INVALID_SHARED_DATA");
                delete proof.workbook;
            }else if(checking)throw fail(400,"INVALID_SHARED_DATA");
            const verifyOperation = op => proofs.verify(op,proof,credential.deviceId);
            verifyOperation(operation);
            const authorize=access.bind({...bound,verifyOperation});
            if(checking)return await storage.checkWorkbook(authorize,operation,workbook);
            return await storage.save(authorize,operation,workbook);
        } catch (e) {
            if (e instanceof SyncError) {
                const status = ["BASELINE_INVALID","INVALID_SHARED_DATA","INVALID_BASE"].includes(e.code) ? 400 :
                    e.code === "SHARED_LIMIT" ? 413 : e.code === "FORBIDDEN" ? 403 : 409;
                throw fail(status,e.code);
            }
            throw e;
        }
    }
    return Object.freeze({ handle,bindRead });
}
module.exports = { createSharedSyncService };
