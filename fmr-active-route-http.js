"use strict";

// Uses the existing workspace HTTP/session owner. This factory is not
// connected to the configured runtime until the complete projection and
// protected-writer lifecycle is accepted.
const { createActiveRouteProof, createActiveRouteAccess, createActiveRouteService }=require("./fmr-active-route-access.js");
const { createActiveRouteStorage }=require("./fmr-active-route-storage.js");
const { DriveRecordError }=require("./fmr-drive-records.js");
const { RouteSyncError, MAX_BYTES }=require("./fmr-active-route-sync.js");
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const fail=(status,code)=>new DriveRecordError(status,code,"Active route operation could not be confirmed. Keep local work.");
const WRITE_BODY_MAX=MAX_BYTES+4096;
function createActiveRouteHttpService({workspaceId,subject,folderId,fileId,sharedFileId,existingFileIds,key,workspaceStore,
    grant,fetchImpl,store,clock=Date.now,exclusiveWriter=false,sharedSync=null}={}){
    if(exclusiveWriter!==true||typeof store?.read!=="function"||typeof store?.compareAndSet!=="function")
        throw Error("Existing cooperative writer reservation required.");
    const scope={workspaceId,subject,folderId,fileId,sharedFileId};
    const proofs=createActiveRouteProof({...scope,key});
    const access=createActiveRouteAccess({...scope,existingFileIds,workspaceStore,grant,proofs,clock});
    const storage=createActiveRouteStorage({...scope,environment:"candidate",existingFileIds:Object.values(existingFileIds),
        exclusiveWriter,fetchImpl,store,clock});
    const service=createActiveRouteService({storage,access,proofs});
    async function handle(kind,context){
        const {actor,credential,sessionExpiresAt,revalidateSession,input}=context??{};
        if(actor?.environment!=="candidate"||actor.workspaceId!==workspaceId||actor.subject!==subject||
            !credential||typeof revalidateSession!=="function"||!Number.isSafeInteger(sessionExpiresAt))
            throw fail(403,"ROUTE_SYNC_ACCESS_DENIED");
        const bound={actor,credential,sessionExpiresAt,revalidateSession};
        try{
            if(kind==="activeRouteRead"){
                if(input!==null&&input!==undefined)throw fail(400,"ROUTE_SYNC_INVALID");
                return await service.read(bound);
            }
            if(kind==="activeRouteCombinedRead"){
                if(input!==null&&input!==undefined)throw fail(400,"ROUTE_SYNC_INVALID");
                if(typeof sharedSync?.bindRead!=="function")throw fail(404,"NOT_FOUND");
                return await service.readCombined(bound,sharedSync.bindRead(bound));
            }
            if(kind==="activeRouteIntent"||kind==="activeRouteSave"){
                if(!exact(input,kind==="activeRouteIntent"?["operation","base"]:["operation","proof"])||
                    !input.operation||typeof input.operation!=="object"||Array.isArray(input.operation)||
                    Buffer.byteLength(JSON.stringify(input.operation),"utf8")>MAX_BYTES)throw fail(400,"ROUTE_SYNC_INVALID");
                return kind==="activeRouteIntent"?
                    await service.prepareIntent(bound,input.operation,input.base):
                    await service.save(bound,input.operation,input.proof);
            }
            if(kind==="activeRouteRetire"){
                if(!exact(input,[]))throw fail(400,"ROUTE_SYNC_INVALID");
                return await service.retireDeletedReferences(bound);
            }
            throw fail(400,"ROUTE_SYNC_INVALID");
        }catch(e){
            if(e instanceof DriveRecordError)throw e;
            if(e instanceof RouteSyncError){
                const status=e.code==="ROUTE_SYNC_ACCESS_DENIED"?403:e.code==="ROUTE_SYNC_LIMIT"?413:
                    ["ROUTE_SYNC_INVALID","ROUTE_SYNC_INVALID_HISTORY","ROUTE_SYNC_REFERENCE_INVALID"].includes(e.code)?400:409;
                throw fail(status,e.code);
            }
            if(["GIG_SYNC_SCOPE","GIG_SYNC_INVALID","GIG_SYNC_LIMIT","GIG_SYNC_CONFLICT","GIG_SYNC_ROUTE_REVIEW",
                "GIG_SYNC_DELETE_REVIEW","GIG_SYNC_IDENTITY","GIG_SYNC_GENERATION"].includes(e?.code))
                throw fail(e.code==="GIG_SYNC_LIMIT"?413:["GIG_SYNC_SCOPE","GIG_SYNC_INVALID"].includes(e.code)?400:409,e.code);
            if(["ROUTE_SYNC_TIMING_REVIEW","ROUTE_TIMING_REVIEW","ROUTE_TIMING_STALE","ROUTE_TIMING_PLANNING"].includes(e?.code))
                throw fail(409,e.code);
            // Work/timing validation errors carry only fixed internal codes.
            if(["ROUTE_WORK_REVIEW","ROUTE_WORK_LIMIT","ROUTE_WORK_INVALID","ROUTE_WORK_SCOPE","ROUTE_WORK_IDENTITY",
                "ROUTE_WORK_GIG_REQUIRED"].includes(e?.code))throw fail(400,e.code);
            throw fail(503,"ROUTE_SYNC_UNCONFIRMED");
        }
    }
    return Object.freeze({handle});
}
module.exports={createActiveRouteHttpService,WRITE_BODY_MAX};
