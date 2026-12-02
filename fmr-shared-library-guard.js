"use strict";
const { addressKey } = require("./contract.js");
const { validateRecord } = require("./fmr-shared-sync.js");
const { parseManualWorkRecord } = require("./manual-work-library.js");
const { createSharedSyncTransport, createGovernedDriveReader, DriveRecordError } = require("./fmr-drive-records.js");
const keys = value => [value.address,...(value.addressAliases||[])].map(addressKey);
const blocked = () => new DriveRecordError(409,"PROTECTED_REFERENCE","Archive the matching Manual Work Library property before removing the saved address.");
function createSharedLibraryGuard({workspaceId,subject,folderId,fileId,existingFileIds,fetchImpl,reservations}={}) {
    if (!reservations || typeof reservations.read!=="function" || typeof reservations.compareAndSet!=="function")
        throw Error("Existing durable workspace reservation store required.");
    const parse=raw=>{
        const r=validateRecord(JSON.parse(raw));
        if(r.workspaceId!==workspaceId||r.ownerPrivate.subject!==subject)throw blocked();
        return r;
    };
    const shared=createSharedSyncTransport({fetchImpl,folderId,fileId,existingFileIds:Object.values(existingFileIds),parse});
    const library=createGovernedDriveReader({fetchImpl,folderId,fileIds:{
        corrections:existingFileIds.corrections,manualWork:existingFileIds.manualWork}});
    // Reuse the actual library reservation. Only one of the two files can
    // have a dispatched save, including ambiguous failures, at a time.
    const store=Object.freeze({read:kind=>reservations.read(kind==="sharedSync"?"manualWork":kind),
        compareAndSet:(kind,version,pending)=>reservations.compareAndSet(kind==="sharedSync"?"manualWork":kind,version,pending)});
    async function protectedCheck(token,record,operation){
        const change=operation.changes[0];
        const old=record.stops[change.id];
        const tomb=record.tombstones[change.id+":"+change.generation];
        const affected=change.kind==="delete"?(old?keys(old.identity.value):tomb?.addressKeys):
            [...(tomb?.addressKeys||[]),...keys(change.identity)];
        if(!Array.isArray(affected)||!affected.length)return false;
        const raw=await library.manualWork(token);
        if(typeof raw.contents!=="string")throw blocked();
        const current=parseManualWorkRecord(raw.contents);
        return !current.properties.some(p=>!p.archived&&keys(p).some(k=>affected.includes(k)));
    }
    async function validateTarget(kind,token,target){
        if(kind!=="manualWork")return;
        const raw=await shared.read(token);
        const record=parse(raw.contents);
        const deleted=new Set(Object.values(record.tombstones).flatMap(t=>t.addressKeys.filter(k=>!record.stops[t.id]||!keys(record.stops[t.id].identity.value).includes(k))));
        if(target.properties.some(p=>!p.archived&&keys(p).some(k=>deleted.has(k))))throw blocked();
    }
    return Object.freeze({store,protectedCheck,validateTarget});
}
module.exports={createSharedLibraryGuard};
