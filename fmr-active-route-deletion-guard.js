"use strict";

// Inactive guard for the future coordinated delete path. It may be composed
// with the existing shared writer's protectedCheck, which is called both
// before and inside its durable reservation. This is not reference retirement.
const { createActiveRouteTransport } = require("./fmr-drive-records.js");
const engine=require("./fmr-active-route-sync.js");
const shared=require("./fmr-shared-sync.js");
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
        const refs=current.payload.generations;
        if(Object.entries(refs).some(([id,g])=>record.stops[id]?.generation!==g))return false;
        return operation.changes.every(c=>["delete","readd"].includes(c.kind)&&!Object.hasOwn(refs,c.id));
    };
}
module.exports={createActiveRouteDeletionGuard};
