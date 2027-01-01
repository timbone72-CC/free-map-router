"use strict";

// Inactive server-only adapter. All future route, shared-address and library
// writers must cooperate on the SAME workspace manualWork reservation.
// Drive does not offer a cross-file transaction against external writers.
const { createHash, randomUUID } = require("node:crypto");
const { createActiveRouteTransport, createSharedSyncTransport, createFirestoreDriveSaveStore, DriveRecordError, validWorkbookFence } = require("./fmr-drive-records.js");
const engine = require("./fmr-active-route-sync.js");
const shared = require("./fmr-shared-sync.js");
const {planRetirement}=require("./fmr-active-route-retirement.js");
const KIND = "manualWork";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const text = v => typeof v === "string" && v.length > 0;
const hash = raw => createHash("sha256").update(raw,"utf8").digest("hex");
const fail = (status,code) => new DriveRecordError(status,code,"Active route sync could not be confirmed. Local work and manual backup are kept.");
const denied = () => fail(403,"ROUTE_SYNC_ACCESS_DENIED");
const stale = () => fail(409,"ROUTE_SYNC_STORAGE_CHANGED");
const uncertain = () => fail(503,"ROUTE_SYNC_RECOVERY_REQUIRED");
const versionOf = row => row?.version ?? null;
const stable = (a,b) => a.file.version === b.file.version && a.digest === b.digest;
function createActiveRouteStorage({environment,workspaceId,subject,folderId,fileId,sharedFileId,existingFileIds,
    exclusiveWriter,fetchImpl,request,store,clock=Date.now}={}) {
    if (environment !== "candidate" || exclusiveWriter !== true ||
        typeof workspaceId !== "string" || !ID.test(workspaceId) || typeof subject !== "string" || !ID.test(subject))
        throw Error("Verified candidate owner and cooperative writer isolation required.");
    const parseRoute = raw => {
        const r=engine.validateRecord(JSON.parse(raw));
        if(r.workspaceId!==workspaceId||r.subject!==subject)throw denied();
        return r;
    };
    const parseShared = raw => {
        const r=shared.validateRecord(JSON.parse(raw));
        if(r.workspaceId!==workspaceId||r.ownerPrivate.subject!==subject)throw denied();
        return r;
    };
    const routeTransport=createActiveRouteTransport({fetchImpl,folderId,fileId,sharedFileId,existingFileIds,
        parse:parseRoute,maxBytes:engine.MAX_BYTES,parseShared});
    const addressTransport=createSharedSyncTransport({fetchImpl,folderId,fileId:sharedFileId,existingFileIds,parse:parseShared});
    const reservations=store??createFirestoreDriveSaveStore({environment,workspaceId,request});
    if(typeof reservations.read!=="function"||typeof reservations.compareAndSet!=="function")
        throw Error("Durable shared reservation required.");

    // authorize MUST be a trusted server closure, not a client decision.
    // Future binding must independently check device, resource claims,
    // observed route base proof and exact replacement intent.
    async function gate(authorize,action,operation=null,previous=null,confirmOnly=false) {
        if(typeof authorize!=="function"||(confirmOnly&&(action!=="read"||!previous||operation)))throw denied();
        const g=await authorize({action,...(operation?{operation:structuredClone(operation)}:{}),
            ...(confirmOnly?{confirmOnly:true}:{})});
        if(!g||g.environment!==environment||g.workspaceId!==workspaceId||g.subject!==subject||
            g.role!=="owner"||g.fullOwnerScope!==true||g.folderId!==folderId||g.fileId!==fileId||
            g.sharedFileId!==sharedFileId||g.grantSubject!==subject||
            (action!=="reconcile"&&(typeof g.deviceId!=="string"||!UUID.test(g.deviceId)))||
            !text(g.policyVersion)||!text(g.grantGeneration)||(!confirmOnly&&(!text(g.accessToken)||/[\r\n]/.test(g.accessToken)))||
            (action==="write"&&(g.observedBaseVerified!==true||g.replacementIntentVerified!==true||typeof g.observedDigest!=="string"||!HASH.test(g.observedDigest)))||
            (action==="reconcile"&&(g.recoveryAuthorized!==true||g.recoveryPrincipal!=="private-active-route-admin")))throw denied();
        if(previous&&["deviceId","policyVersion","grantGeneration","observedDigest","recoveryPrincipal"].some(k=>g[k]!==previous[k]))throw denied();
        return {deviceId:g.deviceId,policyVersion:g.policyVersion,grantGeneration:g.grantGeneration,...(confirmOnly?{}:{accessToken:g.accessToken}),observedDigest:g.observedDigest,recoveryPrincipal:g.recoveryPrincipal};
    }
    async function current() {
        const row=await reservations.read(KIND);
        if(row!==null&&(!row||!text(row.version)||!Object.hasOwn(row,"pending")))throw uncertain();
        return row;
    }
    async function idle() {
        const row=await current();
        if(row?.pending!==null&&row!==null)throw uncertain();
        return row;
    }
    async function held(p) {
        const row=await current();
        const found=row?.pending;
        if(!found||Object.keys(found).length!==6||
            ["id","fileId","baseVersion","baseDigest","targetDigest","startedAt"].some(k=>found[k]!==p[k]))throw uncertain();
        return row;
    }
    async function release(p) {
        const row=await held(p);
        if(!await reservations.compareAndSet(KIND,row.version,null))throw uncertain();
    }
    function snapshotValue(raw,parse,pin) {
        if(raw.file?.id!==pin||typeof raw.contents!=="string")throw uncertain();
        return {file:raw.file,record:parse(raw.contents),digest:hash(raw.contents)};
    }
    async function snapshot(transport,parse,token,pin) {
        return snapshotValue(await transport.read(token),parse,pin);
    }
    const route=token=>snapshot(routeTransport,parseRoute,token,fileId);
    const addresses=token=>snapshot(addressTransport,parseShared,token,sharedFileId);
    function verifyRefs(record,address) {
        if(record.addressEpoch!==address.epoch)throw fail(409,"ROUTE_SYNC_ADDRESS_SCOPE");
        for(const [id,generation] of Object.entries(record.payload.generations))
            if(!Object.hasOwn(address.stops,id)||address.stops[id].generation!==generation)
                throw fail(409,"ROUTE_SYNC_REFERENCE_CONFLICT");
        if(engine.retainedIndependentGigs(record.payload,address).length!==(record.payload.independentGigs??[]).length)
            throw fail(409,"ROUTE_SYNC_REFERENCE_CONFLICT");
    }
    // Shared access uses its existing server-only closure. Require the same
    // owner, device, policy, resource and grant as the route decision.
    async function sharedGate(authorizeShared,g,confirmOnly=false){
        const a=await authorizeShared({action:"read",...(confirmOnly?{confirmOnly:true}:{})});
        if(!a||a.environment!==environment||a.workspaceId!==workspaceId||a.subject!==subject||
            a.role!=="owner"||a.fullOwnerScope!==true||a.folderId!==folderId||
            a.fileId!==sharedFileId||a.grantSubject!==subject||
            ["deviceId","policyVersion","grantGeneration"].some(k=>a[k]!==g[k])||
            (!confirmOnly&&(!text(a.accessToken)||/[\r\n]/.test(a.accessToken))))throw denied();
        return a;
    }
    function verifySharedIdle(row){
        // The ordinary shared reader also checks the exact reservation shape
        // and any workbook fence. Preserve that boundary in the paired read.
        if(row!==null&&(![2,3].includes(Object.keys(row).length)||
            !Object.hasOwn(row,"version")||row.pending!==null||
            (Object.keys(row).length===3&&(!Object.hasOwn(row,"workbookFence")||
                !validWorkbookFence(row.workbookFence)))))throw uncertain();
    }
    async function readPair(authorize,authorizeShared=null) {
        const g=await gate(authorize,"read");
        const s=authorizeShared?await sharedGate(authorizeShared,g):null;
        const before=await idle();
        if(s)verifySharedIdle(before);
        const pair=await routeTransport.readPair(s?s.accessToken:g.accessToken);
        const r=snapshotValue(pair.activeRoute,parseRoute,fileId),
            a=snapshotValue(pair.sharedSync,parseShared,sharedFileId);
        verifyRefs(r.record,a.record);
        await gate(authorize,"read",null,g,true);
        const after=await idle();
        if(versionOf(before)!==versionOf(after))throw stale();
        if(s){
            verifySharedIdle(after);
            await sharedGate(authorizeShared,g,true);
        }
        const {lastOperation,...record}=r.record;
        const route={record,digest:r.digest,addressRevision:a.record.revision};
        if(!s)return route;
        const {receipts,...sharedRecord}=a.record;
        return {route,sharedRecord};
    }
    const read=authorize=>readPair(authorize);
    async function readCombined(authorize,authorizeShared){
        if(typeof authorizeShared!=="function")throw denied();
        return readPair(authorize,authorizeShared);
    }
    async function retireDeletedReferences(authorize) {
        const first=await gate(authorize,"retire");
        const row=await idle();
        const base=await route(first.accessToken),a=await addresses(first.accessToken);
        const projection=planRetirement(base.record,a.record,clock());
        if(!projection){
            await gate(authorize,"retire",null,first);
            if(versionOf(await idle())!==versionOf(row))throw stale();
            return {retired:[]};
        }
        const op={schemaVersion:1,epoch:base.record.epoch,baseRevision:base.record.revision,
            operationId:base.record.revision+":"+randomUUID(),payload:projection.payload};
        const prepared=engine.prepareRouteUpdate(base.record,op,{environment,workspaceId,subject,
            deviceId:first.deviceId,role:"owner",sharedRecord:a.record,authorize:()=>true,retireCanonicalReferences:true});
        verifyRefs(prepared.record,a.record);
        await commitPrepared(authorize,"retire",null,first,row,base,a,prepared);
        return {retired:projection.retired};
    }
    async function save(authorize,operation) {
        // Size limit here is supplementary: future HTTP transport must bound
        // parsed request size before any call into this trusted JSON adapter.
        if(!operation||typeof operation!=="object"||Buffer.byteLength(JSON.stringify(operation))>engine.MAX_BYTES)
            throw fail(400,"ROUTE_SYNC_INVALID");
        operation=structuredClone(operation);
        const first=await gate(authorize,"write",operation);
        const row=await idle();
        const base=await route(first.accessToken), a=await addresses(first.accessToken);
        verifyRefs(base.record,a.record);
        const prepared=engine.prepareRouteUpdate(base.record,operation,{environment,workspaceId,subject,
            deviceId:first.deviceId,role:"owner",sharedRecord:a.record,authorize:()=>true,
            independentDeletionAuthorized:true});
        // Replay is authenticated by the engine's exact last operation ID,
        // device and request digest. All other writes/no-ops must match the
        // actual observed bytes, not only a numeric revision.
        if(prepared.receipt.outcome!=="replay"&&first.observedDigest!==base.digest)throw stale();
        verifyRefs(prepared.record,a.record);
        if(!prepared.writeRequired) {
            await gate(authorize,"write",operation,first);
            if(versionOf(await idle())!==versionOf(row))throw stale();
            return {receipt:prepared.receipt,digest:base.digest};
        }
        return commitPrepared(authorize,"write",operation,first,row,base,a,prepared);
    }
    async function commitPrepared(authorize,action,operation,first,row,base,a,prepared){
        const contents=JSON.stringify(prepared.record);
        const p={id:randomUUID(),fileId,baseVersion:base.file.version,baseDigest:base.digest,
            targetDigest:hash(contents),startedAt:clock()};
        if(!Number.isSafeInteger(p.startedAt)||p.startedAt<0)throw uncertain();
        if(!await reservations.compareAndSet(KIND,versionOf(row),p))throw stale();
        let dispatched=false;
        try {
            // Both records are re-read after obtaining the same durable
            // reservation used by the actual shared/library writers.
            const ready=await gate(authorize,action,operation,first);
            const fresh=await route(ready.accessToken), freshA=await addresses(ready.accessToken);
            if(!stable(base,fresh)||!stable(a,freshA))throw stale();
            verifyRefs(prepared.record,freshA.record);
            await held(p);
            const dispatch=await gate(authorize,action,operation,ready);
            dispatched=true;
            try {
                const updated=await routeTransport.update(dispatch.accessToken,fresh.file,contents);
                const confirmed=await route(dispatch.accessToken);
                if(confirmed.file.version!==updated.version||confirmed.digest!==p.targetDigest||
                    BigInt(confirmed.file.version)<=BigInt(p.baseVersion))throw uncertain();
            } catch {
                // One read-only confirmation, never a second PATCH.
                const confirmed=await route(dispatch.accessToken);
                if(confirmed.digest!==p.targetDigest||BigInt(confirmed.file.version)<=BigInt(p.baseVersion))throw uncertain();
            }
            const checked=await addresses(dispatch.accessToken);
            if(!stable(freshA,checked))throw uncertain();
            verifyRefs(prepared.record,checked.record);
            await release(p);
        } catch(e) {
            if(dispatched)throw uncertain();
            try {await release(p);}catch{throw uncertain();}
            throw e;
        }
        await gate(authorize,action,operation,first);
        return {receipt:{...prepared.receipt,outcome:"committed"},digest:p.targetDigest};
    }
    // Private operator only after independently establishing writer quiescence.
    // Never release another file's reservation or retry a possibly sent write.
    async function reconcile(authorize,{operationId,confirmedQuiescent=false}={}) {
        if(confirmedQuiescent!==true)throw uncertain();
        const g=await gate(authorize,"reconcile");
        const p=(await current())?.pending;
        if(!p||p.fileId!==fileId||p.id!==operationId||typeof p.id!=="string"||!UUID.test(p.id)||
            typeof p.baseVersion!=="string"||!/^\d{1,40}$/.test(p.baseVersion)||
            typeof p.baseDigest!=="string"||!HASH.test(p.baseDigest)||typeof p.targetDigest!=="string"||!HASH.test(p.targetDigest))
            throw uncertain();
        await held(p);
        const actual=await route(g.accessToken),a=await addresses(g.accessToken);
        const saved=actual.digest===p.targetDigest&&BigInt(actual.file.version)>BigInt(p.baseVersion);
        if(!saved&&!(actual.digest===p.baseDigest&&actual.file.version===p.baseVersion))throw uncertain();
        if(saved)verifyRefs(actual.record,a.record);
        else planRetirement(actual.record,a.record,clock());
        await gate(authorize,"reconcile",null,g);
        await release(p);
        return {saved};
    }
    return Object.freeze({read,readCombined,save,reconcile,retireDeletedReferences});
}
module.exports={createActiveRouteStorage};
