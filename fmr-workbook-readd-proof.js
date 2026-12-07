"use strict";
const {createHash}=require("node:crypto");
const {isDeepStrictEqual:equal}=require("node:util");
const {parseAddressInbox,applyAddressInbox}=require("./inbox.js");
const {applyCorrectionsToInbox,parseCorrectionRecord}=require("./address-corrections.js");
const {addressKey}=require("./contract.js");
const {DriveRecordError,validWorkbookFence}=require("./fmr-drive-records.js");
const fail=()=>new DriveRecordError(409,"WORKBOOK_FRESHNESS_REQUIRED","Returning address needs a fresh verified workbook send or review.");
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const digest=v=>createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const keys=s=>[s.address,...(s.addressAliases||[])].map(addressKey);
function validWorkbookIntent(w){
    return exact(w,["digest","updatedAt","orderIds"])&&typeof w.digest==="string"&&/^[a-f0-9]{64}$/.test(w.digest)&&
        typeof w.updatedAt==="string"&&Number.isFinite(Date.parse(w.updatedAt))&&new Date(w.updatedAt).toISOString()===w.updatedAt&&
        Array.isArray(w.orderIds)&&w.orderIds.length>0&&w.orderIds.length<=1000&&
        w.orderIds.every(x=>typeof x==="string"&&x.length>0&&x.length<=256&&x===x.trim())&&new Set(w.orderIds).size===w.orderIds.length;
}
function observation(record,raw,clock){
    const inbox=parseAddressInbox(raw.contents);
    const fence={epoch:record.epoch,revision:record.revision,fileId:raw.file.id,
        inboxVersion:raw.file.version,exportTime:inbox.updatedAt,observedAt:clock()};
    if(!validWorkbookFence(fence))throw fail();
    return fence;
}
function verifyWorkbookReadd(record,fence,operation,intent,raw,corrections,clock){
    if(!validWorkbookIntent(intent)||operation.changes.length!==1||operation.changes[0].kind!=="readd"||
        !validWorkbookFence(fence)||fence.epoch!==record.epoch||fence.revision>record.revision||
        raw.file?.id!==fence.fileId||!/^[1-9]\d{0,39}$/.test(raw.file?.version||"")||
        BigInt(raw.file.version)<=BigInt(fence.inboxVersion))throw fail();
    const c=operation.changes[0],t=record.tombstones[c.id+":"+c.generation];
    if(!t||record.stops[c.id]||t.deletedRevision!==c.deletedRevision||t.deletedRevision>fence.revision||
        Object.values(record.tombstones).some(x=>x.id===c.id&&x.generation>c.generation))throw fail();
    const value=JSON.parse(raw.contents),inbox=parseAddressInbox(raw.contents);
    const at=Date.parse(inbox.updatedAt);
    // Version order proves a content write after the post-deletion read.
    // The server-generated producer timestamp also rejects copied old
    // exports, and a future or equal/ambiguous time fails closed.
    if(!Number.isFinite(at)||at<=fence.observedAt||at>clock()||
        (fence.exportTime!==null&&at<=Date.parse(fence.exportTime))||
        inbox.updatedAt!==intent.updatedAt||digest(value)!==intent.digest)throw fail();
    const all=new Set(),assignments=new Map();
    const stamp=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
    for(const row of value.addresses){
        if(!row||typeof row.address!=="string"||!Array.isArray(row.orderIds)||!row.orderIds.length||
            row.orderIds.some(id=>typeof id!=="string"||!id||id!==id.trim()||id.length>256||all.has(id))||
            Object.keys(row).some(k=>!["address","originalAddress","source","orderIds","expectedPay","expectedPayComplete","assignmentEvidence"].includes(k)))throw fail();
        for(const id of row.orderIds){if(all.has(id))throw fail();all.add(id);}
        if(Object.hasOwn(row,"assignmentEvidence")){
            const evidence=row.assignmentEvidence;
            if(!["GIS","DCFS"].includes(row.source)||!Array.isArray(evidence)||evidence.length!==row.orderIds.length)throw fail();
            for(const [i,e] of evidence.entries()){
                if(!exact(e,["orderId","importedAt","acceptedAt"])||e.orderId!==row.orderIds[i]||
                    !stamp(e.importedAt)||!stamp(e.acceptedAt)||
                    Date.parse(e.importedAt)>Date.parse(e.acceptedAt)||Date.parse(e.acceptedAt)>at)throw fail();
                assignments.set(e.orderId,e);
            }
        }
    }
    const corrected=applyCorrectionsToInbox(inbox,parseCorrectionRecord(corrections));
    if(corrected.addresses.some(x=>x.streetCorrectionConflict))throw fail();
    const mapped=applyAddressInbox([],corrected);
    const matches=mapped.stops.filter(s=>keys(s).some(k=>t.addressKeys.includes(k)));
    if(matches.length!==1)throw fail();
    const s=matches[0],ids=mapped.orderIdsByStopId[s.id];
    const expected={identity:{address:s.address,addressAliases:s.addressAliases},
        pin:{latitude:s.latitude,longitude:s.longitude,placeId:s.placeId,pinStatus:s.pinStatus},label:s.label,source:s.source,notes:s.notes};
    if(!equal(ids,intent.orderIds)||!ids.every(id=>{
        const e=assignments.get(id);
        return e&&Date.parse(e.importedAt)>fence.observedAt&&Date.parse(e.acceptedAt)>fence.observedAt;
    })||!equal(expected,Object.fromEntries(Object.keys(expected).map(k=>[k,c[k]])))||
        s.label||s.notes)throw fail();
    return true;
}
module.exports={validWorkbookIntent,observation,verifyWorkbookReadd,digest};
