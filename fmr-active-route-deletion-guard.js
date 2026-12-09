"use strict";

// Inactive guard for canonical deletion followed by tombstone-based retirement.
// Called before and within the shared writer reservation.
const { createActiveRouteTransport } = require("./fmr-drive-records.js");
const engine=require("./fmr-active-route-sync.js");
const shared=require("./fmr-shared-sync.js");
const {planRetirement}=require("./fmr-active-route-retirement.js");
function createActiveRouteDeletionGuard({workspaceId,subject,folderId,fileId,sharedFileId,existingFileIds,fetchImpl}={}) {
    const parse=raw=>{
        const r=engine.validateRecord(JSON.parse(raw));
        if(r.workspaceId!==workspaceId||r.subject!==subject)throw Error("Route scope mismatch.");
        return r;
    };
    const transport=createActiveRouteTransport({folderId,fileId,sharedFileId,existingFileIds,fetchImpl,parse,maxBytes:engine.MAX_BYTES});
    return async function protectedCheck(token,record,operation) {
        shared.validateRecord(record);shared.validateOperation(operation);
        if(record.workspaceId!==workspaceId||record.ownerPrivate.subject!==subject)return false;
        const current=parse((await transport.read(token)).contents);
        if(current.addressEpoch!==record.epoch)return false;
        // Canonical deletion is authoritative. A stale reference is
        // acceptable only if exact tombstones make it safely retireable.
        planRetirement(current,record);
        return operation.changes.every(c=>["delete","readd"].includes(c.kind));
    };
}
module.exports={createActiveRouteDeletionGuard};
