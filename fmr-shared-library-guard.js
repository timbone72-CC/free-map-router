"use strict";
const { validateRecord } = require("./fmr-shared-sync.js");
const { createSharedSyncTransport, DriveRecordError } = require("./fmr-drive-records.js");
const blocked = () => new DriveRecordError(409,"PROTECTED_REFERENCE","Shared address scope does not match the workspace.");
function createSharedLibraryGuard({workspaceId,subject,folderId,fileId,existingFileIds,fetchImpl,reservations,activeRouteProtectedCheck=null}={}) {
    if (!reservations || typeof reservations.read!=="function" || typeof reservations.compareAndSet!=="function")
        throw Error("Existing durable workspace reservation store required.");
    if(activeRouteProtectedCheck!==null&&typeof activeRouteProtectedCheck!=="function")throw Error("Invalid route reference guard.");
    const parse=raw=>{
        const r=validateRecord(JSON.parse(raw));
        if(r.workspaceId!==workspaceId||r.ownerPrivate.subject!==subject)throw blocked();
        return r;
    };
    // Retain constructor validation of the pinned shared resource.
    createSharedSyncTransport({fetchImpl,folderId,fileId,existingFileIds:Object.values(existingFileIds),parse});
    // Reuse the actual library reservation. Only one of the two files can
    // have a dispatched save, including ambiguous failures, at a time.
    const store=Object.freeze({read:kind=>reservations.read(kind==="sharedSync"?"manualWork":kind),
        compareAndSet:(kind,version,pending,fence)=>reservations.compareAndSet(kind==="sharedSync"?"manualWork":kind,version,pending,fence)});
    async function protectedCheck(token,record,operation){
        // The permanent library is independent of saved address membership.
        // The caller already verifies the owner, per-row removal proof and
        // exact record generation/revision. Retain the governed reservation.
        const allowed = operation.changes.length>0 &&
            (operation.changes.every(c=>c.kind==="delete") ||
                (operation.changes.length===1&&operation.changes[0].kind==="readd"));
        return allowed && (!activeRouteProtectedCheck || await activeRouteProtectedCheck(token,record,operation)===true);
    }
    async function validateTarget(kind,token,target){
        // Library entries may remain active even when the saved address was
        // removed. The governed writer still validates schema and CAS.
    }
    return Object.freeze({store,protectedCheck,validateTarget});
}
module.exports={createSharedLibraryGuard};
