"use strict";

// Server-only, inactive request binding. Actual sessions and device
// credentials come from the existing trusted workspace session owner.
const { createHmac, timingSafeEqual } = require("node:crypto");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const { DriveRecordError } = require("./fmr-drive-records.js");
const engine = require("./fmr-active-route-sync.js");
const HEX=/^[0-9a-f]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,256}$/.test(v);
const text=v=>typeof v==="string"&&v.length>0;
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const deny=()=>new DriveRecordError(403,"ROUTE_SYNC_ACCESS_DENIED","Active route authorization could not be confirmed.");
const stale=()=>new DriveRecordError(409,"ROUTE_SYNC_STORAGE_CHANGED","Current route changed. Local work is kept.");
const match=(a,b)=>typeof a==="string"&&HEX.test(a)&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));

function createActiveRouteProof({key,workspaceId,subject,fileId,sharedFileId}={}) {
    if(typeof key!=="string"||!HEX.test(key)||![workspaceId,subject,fileId,sharedFileId].every(id)||fileId===sharedFileId)
        throw Error("Verified route proof scope required.");
    const secret=Buffer.from(key,"hex");
    const mac=(device,selector)=>createHmac("sha256",secret).update(JSON.stringify([
        "fnr-active-route-proof-v1","candidate",workspaceId,subject,fileId,sharedFileId,device,selector])).digest("hex");
    function issueBase({record,digest},device) {
        if(!exact(record,["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload"])||
            record.schemaVersion!==1||record.workspaceId!==workspaceId||record.subject!==subject||
            !UUID.test(record.epoch)||!UUID.test(record.addressEpoch)||!Number.isSafeInteger(record.revision)||
            record.revision<0||typeof digest!=="string"||!HEX.test(digest)||typeof device!=="string"||!UUID.test(device))throw deny();
        engine.validatePayload(record.payload);
        const {epoch,revision}=record;
        return {epoch,revision,digest,token:mac(device,["base",epoch,revision,digest])};
    }
    function baseOk(base,device) {
        return typeof device==="string"&&UUID.test(device)&&exact(base,["epoch","revision","digest","token"])&&
            typeof base.epoch==="string"&&UUID.test(base.epoch)&&Number.isSafeInteger(base.revision)&&base.revision>=0&&
            typeof base.digest==="string"&&HEX.test(base.digest)&&
            match(base.token,mac(device,["base",base.epoch,base.revision,base.digest]));
    }
    function operationRaw(operation,base,device) {
        if(!baseOk(base,device)||!operation||typeof operation!=="object"||
            operation.schemaVersion!==1||operation.epoch!==base.epoch||operation.baseRevision!==base.revision||
            typeof operation.operationId!=="string"||!operation.operationId.startsWith(base.revision+":")||
            !UUID.test(operation.operationId.slice(String(base.revision).length+1)))throw deny();
        engine.validateOperationShape(operation);
        const raw=JSON.stringify(operation);
        if(Buffer.byteLength(raw)>engine.MAX_BYTES)throw deny();
        return raw;
    }
    // Called only after an authenticated current-base read and the future
    // owning route action's existing confirmation. This binds bytes, not
    // a claim that a human has clicked anything.
    function issueIntent(operation,base,device) {
        return mac(device,["intent",base.token,operationRaw(operation,base,device)]);
    }
    function verify(operation,proof,device) {
        if(!exact(proof,["base","intent"])||
            !match(proof.intent,issueIntent(operation,proof.base,device)))throw deny();
        return proof.base.digest;
    }
    return Object.freeze({issueBase,baseOk,issueIntent,verify});
}

function createActiveRouteAccess({workspaceStore,grant,workspaceId,subject,folderId,fileId,sharedFileId,
    existingFileIds,proofs,clock=Date.now}={}) {
    if(typeof workspaceStore?.authorizeActiveRoute!=="function"||typeof grant?.currentBinding!=="function"||
        typeof grant?.access!=="function"||typeof proofs?.verify!=="function"||
        ![workspaceId,subject,folderId,fileId,sharedFileId].every(id)||!exact(existingFileIds,FILE_KINDS)||
        !Object.values(existingFileIds).every(id)||
        new Set([folderId,fileId,sharedFileId,...Object.values(existingFileIds)]).size!==9)throw Error("Verified route access scope required.");
    const pins=Object.freeze({...existingFileIds});
    function bind({actor,credential,sessionExpiresAt,revalidateSession,proof=null}={}) {
        if(!exact(actor,["environment","workspaceId","subject"])||actor.environment!=="candidate"||
            actor.workspaceId!==workspaceId||actor.subject!==subject||typeof credential?.deviceId!=="string"||
            !UUID.test(credential.deviceId)||!text(credential.secret)||!Number.isSafeInteger(sessionExpiresAt)||
            typeof revalidateSession!=="function")throw deny();
        const identity=Object.freeze({...actor}),device=Object.freeze({...credential});
        const submitted=structuredClone(proof);
        async function session() {
            if(clock()>=sessionExpiresAt||await revalidateSession()!==true||clock()>=sessionExpiresAt)throw deny();
        }
        function check(d) {
            if(!d||d.environment!=="candidate"||d.workspaceId!==workspaceId||d.subject!==subject||d.role!=="owner"||
                d.deviceId!==device.deviceId||d.grantSubject!==subject||d.folderId!==folderId||
                d.activeRouteFileId!==fileId||d.sharedSyncFileId!==sharedFileId||!text(d.version)||
                !exact(d.fileIds,FILE_KINDS)||!FILE_KINDS.every(k=>d.fileIds[k]===pins[k]))throw deny();
            return d;
        }
        // Expected request identity only; permissions and grant remain fresh.
        let readBasis=null;
        return async ({action,operation,confirmOnly=false}={})=>{
            if(!["read","write","retire"].includes(action)||typeof confirmOnly!=="boolean"||
                (confirmOnly&&(action!=="read"||operation||!readBasis)))throw deny();
            const policyAction=action==="retire"?"write":action;
            const observedDigest=action==="write"?proofs.verify(operation,submitted,device.deviceId):null;
            await session();
            const first=confirmOnly?null:check(await workspaceStore.authorizeActiveRoute(identity,device,policyAction));
            const binding=await grant.currentBinding();
            if(binding?.subject!==subject||!text(binding.generation))throw deny();
            let access;
            if(confirmOnly){
                // Terminal read confirmation needs no Drive bearer.
                if(binding.generation!==readBasis.generation||binding.email!==readBasis.email)throw deny();
            }else{
                access=await grant.access(binding);
                if(access?.subject!==subject||access.generation!==binding.generation||!text(access.accessToken)||
                    /[\r\n]/.test(access.accessToken))throw deny();
                const latestBinding=await grant.currentBinding();
                if(latestBinding?.subject!==subject||latestBinding.generation!==binding.generation)throw deny();
            }
            const last=check(await workspaceStore.authorizeActiveRoute(identity,device,policyAction));
            await session();
            if(confirmOnly?last.version!==readBasis.version:first.version!==last.version)throw deny();
            if(action==="read"&&!confirmOnly)
                readBasis=Object.freeze({generation:binding.generation,email:binding.email,version:last.version});
            return {environment:"candidate",workspaceId,subject,role:last.role,deviceId:device.deviceId,
                fullOwnerScope:true,folderId,fileId,sharedFileId,grantSubject:subject,policyVersion:last.version,
                grantGeneration:binding.generation,...(confirmOnly?{}:{accessToken:access.accessToken}),
                ...(action==="write"?{observedBaseVerified:true,replacementIntentVerified:true,observedDigest}:{})};
        };
    }
    return Object.freeze({bind});
}

function createActiveRouteService({storage,access,proofs}={}) {
    if(typeof storage?.read!=="function"||typeof storage?.save!=="function"||typeof storage?.retireDeletedReferences!=="function"||typeof access?.bind!=="function"||
        typeof proofs?.issueBase!=="function"||typeof proofs?.issueIntent!=="function"||typeof proofs?.baseOk!=="function")
        throw Error("Verified inactive route service configuration required.");
    async function read(context) {
        const result=await storage.read(access.bind(context));
        return {...result,base:proofs.issueBase(result,context.credential.deviceId)};
    }
    async function readCombined(context,sharedRead) {
        if(typeof storage.readCombined!=="function"||typeof sharedRead?.authorize!=="function"||
            typeof sharedRead.issue!=="function")throw deny();
        const result=await storage.readCombined(access.bind(context),sharedRead.authorize);
        return {route:{...result.route,base:proofs.issueBase(result.route,context.credential.deviceId)},
            shared:sharedRead.issue(result.sharedRecord)};
    }
    async function prepareIntent(context,operation,base) {
        operation=structuredClone(operation);base=structuredClone(base);
        const device=context.credential.deviceId;
        if(!proofs.baseOk(base,device))throw deny();
        const latest=await read(context);
        if(latest.record.epoch!==base.epoch||latest.record.revision!==base.revision||latest.digest!==base.digest)throw stale();
        return {base,intent:proofs.issueIntent(operation,base,device)};
    }
    async function save(context,operation,proof) {
        return storage.save(access.bind({...context,proof:structuredClone(proof)}),structuredClone(operation));
    }
    async function retireDeletedReferences(context) {
        // Explicit internal maintenance, not a side effect of GET.
        return storage.retireDeletedReferences(access.bind(context));
    }
    // No HTTP route or private recovery method is exposed here.
    return Object.freeze({read,readCombined,prepareIntent,save,retireDeletedReferences});
}
module.exports={createActiveRouteProof,createActiveRouteAccess,createActiveRouteService};
