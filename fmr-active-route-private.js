"use strict";

// Private operator runner only, never HTTP. No invocation, provisioning or
// recovery is authorized by adding this module. Actual writer quiescence and
// exact owner approval must be established outside this process before use.
const {createHash,randomUUID}=require("node:crypto");
const {FILE_KINDS}=require("./fmr-workspace-access.js");
const {createFirestoreWorkspaceStore}=require("./fmr-workspace-store.js");
const {createFirestoreDriveSaveStore,createSharedSyncTransport,createActiveRouteTransport,readText}=require("./fmr-drive-records.js");
const {createActiveRouteStorage}=require("./fmr-active-route-storage.js");
const {ownerOnly}=require("./fmr-shared-provision.js");
const {WORKBOOK_FOLDER_ID,DRIVE_FOLDER_NAME}=require("./google-drive.js");
const {createCredentialVault,createGoogleAuthorization}=require("./fmr-google-authorization.js");
const {createGrantCoordinator,createFirestoreGrantStore}=require("./fmr-grant-coordinator.js");
const shared=require("./fmr-shared-sync.js"),engine=require("./fmr-active-route-sync.js");
const BASE="https://www.googleapis.com/drive/v3/files";
const NAME="Field Route Navigator Active Route.json";
const SHARED="Field Route Navigator Shared Data.json";
const ID=/^[A-Za-z0-9_-]{1,256}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const id=v=>typeof v==="string"&&ID.test(v)&&v!==WORKBOOK_FOLDER_ID;
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const hash=raw=>createHash("sha256").update(raw,"utf8").digest("hex");
const check=(ok,code)=>{if(!ok)throw Error(code);};

function config(args,env){
    check(Array.isArray(args)&&args.length===1&&["provision","reconcile"].includes(args[0]),"PRIVATE_ROUTE_COMMAND");
    const recovery=args[0]==="reconcile";
    check(env.FMR_AUTH_MODE==="candidate"&&env.FMR_WORKSPACE_AUTH_MODE==="candidate"&&
        env.FMR_WORKSPACE_ADMIN_JOB==="confirmed"&&env.FMR_WORKSPACE_BUSINESS_MODE==="disabled"&&
        env.FMR_WORKSPACE_ROUTING_UI==="disabled"&&(env.FMR_WORKSPACE_SHARED_SYNC_MODE??"disabled")==="disabled"&&
        (env.FMR_WORKSPACE_ACTIVE_ROUTE_MODE??"disabled")==="disabled"&&
        env.FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED==="confirmed"&&env.FMR_ADMIN_QUIESCENT==="confirmed"&&
        env[recovery?"FMR_ACTIVE_ROUTE_RECOVERY_APPROVED":"FMR_WORKSPACE_PROVISION_APPROVED"]==="confirmed","PRIVATE_ROUTE_APPROVAL");
    const c=JSON.parse(env.FMR_ACTIVE_ROUTE_PRIVATE_CONFIG||"{}");
    const keys=["workspaceId","ownerSubject","folderId","fileIds","sharedFileId",...(recovery?["activeRouteFileId","operationId"]:["sharedDigest"])];
    check(exact(c,keys)&&id(c.workspaceId)&&c.workspaceId===env.FMR_WORKSPACE_ID&&id(c.ownerSubject)&&id(c.folderId)&&
        exact(c.fileIds,FILE_KINDS)&&Object.values(c.fileIds).every(id)&&id(c.sharedFileId)&&
        new Set([c.folderId,c.sharedFileId,...Object.values(c.fileIds)]).size===8&&
        (recovery?id(c.activeRouteFileId)&&![c.folderId,c.sharedFileId,...Object.values(c.fileIds)].includes(c.activeRouteFileId)&&
            typeof c.operationId==="string"&&UUID.test(c.operationId):typeof c.sharedDigest==="string"&&HASH.test(c.sharedDigest)),"PRIVATE_ROUTE_CONFIG");
    return {c,recovery};
}
async function run(args,env,deps={}){
    const {c,recovery}=config(args,env);
    const {workspaceId,ownerSubject,folderId,fileIds,sharedFileId}=c;
    const scope={workspaceId,ownerSubject,folderId,fileIds,sharedFileId};
    const store=deps.store??createFirestoreWorkspaceStore({environment:"candidate",allowProvisioning:true});
    const saves=deps.saves??createFirestoreDriveSaveStore({environment:"candidate",workspaceId});
    const inspect=()=>store.inspectActiveRouteProvisioning(scope,recovery?c.activeRouteFileId:null);
    const before=await inspect();
    const email=String(env.FMR_ALLOWED_EMAIL??"").trim().toLowerCase();
    check(email.length>0,"OWNER_EMAIL_REQUIRED");
    let grant=deps.grant;
    if(!grant){
        const vault=createCredentialVault({environment:"candidate",clientSecretVersion:env.FMR_AUTH_CLIENT_SECRET_VERSION});
        grant=createGrantCoordinator({environment:"candidate",allowedEmail:email,vault,
            store:createFirestoreGrantStore({environment:"candidate"}),
            authorization:createGoogleAuthorization({environment:"candidate",allowedEmail:email,readClientSecret:()=>vault.readClientSecret()})});
    }
    const binding=await grant.currentBinding();
    check(binding?.subject===ownerSubject&&binding.email===email&&typeof binding.generation==="string"&&binding.generation,"OWNER_GRANT_MISMATCH");
    const access=await grant.access(binding);
    check(access?.subject===ownerSubject&&access.generation===binding.generation&&typeof access.accessToken==="string"&&
        access.accessToken&&!/[\r\n]/.test(access.accessToken),"OWNER_GRANT_MISMATCH");
    const token=access.accessToken;
    const checkGrant=async()=>{
        const b=await grant.currentBinding();
        check(b?.subject===ownerSubject&&b.email===email&&b.generation===binding.generation,"OWNER_GRANT_CHANGED");
        check((await inspect()).version===before.version,"WORKSPACE_CHANGED");
    };
    const fetchImpl=deps.fetchImpl??globalThis.fetch;
    async function call(url,opts={}){
        const response=await fetchImpl(url,{method:"GET",...opts,headers:{authorization:"Bearer "+token,...opts.headers},
            redirect:"error",signal:AbortSignal.timeout(15000)});
        check(response.ok,"DRIVE_REQUEST_FAILED");
        return JSON.parse(await readText(response,128*1024));
    }
    const fields="id,name,mimeType,parents,shared,trashed,version,size,driveId,owners(emailAddress),permissions(type,role,emailAddress)";
    const meta=id=>call(BASE+"/"+encodeURIComponent(id)+"?fields="+encodeURIComponent(fields));
    async function privateFile(fileId,name=null){
        const f=await meta(fileId);
        check(f.id===fileId&&(!name||f.name===name)&&f.mimeType==="application/json"&&
            f.parents?.length===1&&f.parents[0]===folderId&&ownerOnly(f,email),"RESOURCE_NOT_PRIVATE");
        return f;
    }
    async function checkPins(){
        const f=await meta(folderId);
        check(f.id===folderId&&f.name===DRIVE_FOLDER_NAME&&f.mimeType==="application/vnd.google-apps.folder"&&ownerOnly(f,email),"FOLDER_NOT_PRIVATE");
        for(const pin of Object.values(fileIds))await privateFile(pin);
        await privateFile(sharedFileId,SHARED);
    }
    async function idle(){
        for(const kind of ["manualWork","sharedSync","corrections"])
            check(!(await saves.read(kind))?.pending,"PENDING_WRITE");
    }
    await checkPins();
    const parseShared=raw=>{
        const record=shared.validateRecord(JSON.parse(raw));
        check(record.workspaceId===workspaceId&&record.ownerPrivate.subject===ownerSubject,"SHARED_SCOPE");
        return record;
    };
    const addressTransport=createSharedSyncTransport({folderId,fileId:sharedFileId,existingFileIds:Object.values(fileIds),fetchImpl,parse:parseShared});
    const sharedSnapshot=()=>addressTransport.read(token);
    const parseRoute=raw=>{
        const record=engine.validateRecord(JSON.parse(raw));
        check(record.workspaceId===workspaceId&&record.subject===ownerSubject,"ROUTE_SCOPE");
        return record;
    };
    if(recovery){
        const fileId=c.activeRouteFileId;
        await privateFile(fileId,NAME);
        const storage=createActiveRouteStorage({environment:"candidate",workspaceId,subject:ownerSubject,folderId,fileId,sharedFileId,
            existingFileIds:Object.values(fileIds),exclusiveWriter:true,fetchImpl,store:saves,clock:deps.clock??Date.now});
        // No synthetic device credential. Private job authority is separate
        // from ordinary licensed device authorization.
        const authorize=async({action})=>{
            check(action==="reconcile","PRIVATE_RECOVERY_ONLY");
            await checkGrant();
            await privateFile(fileId,NAME);await privateFile(sharedFileId,SHARED);
            await checkGrant();
            return {environment:"candidate",workspaceId,subject:ownerSubject,role:"owner",fullOwnerScope:true,
                folderId,fileId,sharedFileId,grantSubject:ownerSubject,policyVersion:before.version,
                grantGeneration:binding.generation,accessToken:token,recoveryAuthorized:true,recoveryPrincipal:"private-active-route-admin"};
        };
        const result=await storage.reconcile(authorize,{operationId:c.operationId,confirmedQuiescent:true});
        return {environment:"candidate",reconciled:true,saved:result.saved,syncEnabled:false};
    }
    await idle();
    const initial=await sharedSnapshot();
    check(hash(initial.contents)===c.sharedDigest,"SHARED_DIGEST_CHANGED");
    const seed=engine.createRecord({workspaceId,subject:ownerSubject,addressEpoch:parseShared(initial.contents).epoch});
    const raw=JSON.stringify(seed);
    const list=await call(BASE+"?"+new URLSearchParams({q:"name = '"+NAME+"' and '"+folderId+"' in parents and trashed = false",
        fields:"nextPageToken,incompleteSearch,files(id,name)",pageSize:"100"}));
    check(list.incompleteSearch!==true&&!list.nextPageToken&&Array.isArray(list.files)&&list.files.length===0,"EXISTING_ROUTE_FILE_INSPECT");
    const generated=await call(BASE+"/generateIds?count=1&space=drive&type=files");
    const fileId=generated.ids?.[0];
    check(generated.ids?.length===1&&id(fileId)&&![folderId,sharedFileId,...Object.values(fileIds)].includes(fileId),"ROUTE_ID_COLLISION");
    async function unchanged(){
        await checkGrant();await idle();
        const current=await sharedSnapshot();
        check(current.file.version===initial.file.version&&hash(current.contents)===c.sharedDigest,"SHARED_DIGEST_CHANGED");
    }
    await unchanged();
    // Create-only generated ID. Never overwrite, adopt, delete or retry.
    const boundary=randomUUID(),metadata={id:fileId,name:NAME,mimeType:"application/json",parents:[folderId],appProperties:{workspace:workspaceId}};
    const body=["--"+boundary,"Content-Type: application/json","",JSON.stringify(metadata),
        "--"+boundary,"Content-Type: application/json","",raw,"--"+boundary+"--",""].join("\r\n");
    const created=await call("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields="+encodeURIComponent(fields),
        {method:"POST",headers:{"content-type":"multipart/related; boundary="+boundary},body});
    check(created.id===fileId&&created.name===NAME&&created.mimeType==="application/json"&&
        created.parents?.length===1&&created.parents[0]===folderId&&ownerOnly(created,email),"CREATED_ROUTE_UNVERIFIED");
    const transport=createActiveRouteTransport({folderId,fileId,sharedFileId,existingFileIds:Object.values(fileIds),
        fetchImpl,parse:parseRoute,maxBytes:engine.MAX_BYTES});
    const verified=await transport.read(token);
    check(verified.contents===raw,"ROUTE_READBACK_MISMATCH");
    await privateFile(fileId,NAME);
    await unchanged();
    const result=await store.registerActiveRouteResource({...scope,fileId,expectedVersion:before.version});
    return {environment:"candidate",created:true,registered:true,version:result.version,syncEnabled:false};
}
async function main(args=process.argv.slice(2),env=process.env,io=console){
    try{io.log(JSON.stringify(await run(args,env)));return 0;}
    catch{io.error("Private active-route action not confirmed. Inspect before retrying.");return 1;}
}
if(require.main===module)void main().then(code=>{process.exitCode=code;});
module.exports={run,main};
