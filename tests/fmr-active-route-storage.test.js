"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { createActiveRouteStorage } = require("../fmr-active-route-storage.js");
const { createSharedSyncStorage } = require("../fmr-shared-sync-storage.js");
const { createSharedLibraryGuard } = require("../fmr-shared-library-guard.js");
const routeEngine = require("../fmr-active-route-sync.js");
const shared = require("../fmr-shared-sync.js");
const routes = require("../route-history.js");
const scope = {workspaceId:"fixture-workspace",subject:"fixture-owner"};
const folderId = "fixture-folder", fileId = "fixture-active", sharedFileId = "fixture-shared";
const pins = {corrections:"corrections",manualWork:"manual",workbookInbox:"inbox",
    routeOrder:"route",gigHandoff:"gig",backup:"backup"};
const deviceId = randomUUID();
const config = {...scope,environment:"candidate",folderId,fileId,sharedFileId,
    existingFileIds:Object.values(pins),exclusiveWriter:true};
const decision = {...scope,environment:"candidate",role:"owner",folderId,fileId,sharedFileId,
    fullOwnerScope:true,grantSubject:scope.subject,deviceId,policyVersion:"v1",grantGeneration:"g1",
    accessToken:"fixture-only",observedBaseVerified:true,replacementIntentVerified:true,recoveryAuthorized:true,recoveryPrincipal:"private-active-route-admin"};
const addressFields = {identity:{address:"1 Example St",addressAliases:[]},
    pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""};
function fixture({routeGuard=false}={}) {
    const initial = shared.createRecord(scope);
    const sharedOp = (record,changes) => ({schemaVersion:1,epoch:record.epoch,baseRevision:record.revision,
        operationId:randomUUID(),changes});
    const added = shared.applyOperation(initial,sharedOp(initial,[{kind:"create",localId:"local-a",...addressFields}]),
        {...scope,deviceId,authorize:()=>true,canDelete:()=>true});
    const addresses = added.record, stopId = added.receipt.idRemap["local-a"];
    const record = routeEngine.createRecord({...scope,addressEpoch:addresses.epoch});
    const valid = new Set([stopId]);
    const pending = routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[stopId],
        "2026-12-06T12:00:00Z",valid,{[stopId]:["WO-1","WO-2"]}).history;
    const active = routes.startPendingRoute(pending,valid).history;
    const op = (base=0,history=active,generations={[stopId]:1}) => ({schemaVersion:1,epoch:record.epoch,
        baseRevision:base,operationId:base+":"+randomUUID(),payload:{history:JSON.parse(JSON.stringify(history)),generations}});
    const files = {
        [fileId]:{name:"Field Route Navigator Active Route.json",raw:JSON.stringify(record),version:1},
        [sharedFileId]:{name:"Field Route Navigator Shared Data.json",raw:JSON.stringify(addresses),version:1},
        [pins.backup]:{name:"Free Map Router Backup.json",raw:"independent backup",version:1}
    };
    const backup = structuredClone(files[pins.backup]);
    const observed=new Map();
    const auth=async ({action,operation}={})=>{
        if(action!=="write")return {...decision};
        if(!observed.has(operation.operationId))observed.set(operation.operationId,createHash("sha256").update(files[fileId].raw).digest("hex"));
        return {...decision,observedDigest:observed.get(operation.operationId)};
    };
    let row=null, version=0, writes=[], afterReserve=null, duringPatch=null, failure="", listMode="", folderReads=0;
    const reads=[];
    const store = {
        async read(kind){assert.equal(kind,"manualWork");return structuredClone(row);},
        async compareAndSet(kind,expected,pending){
            assert.equal(kind,"manualWork");
            if((row?.version??null)!==expected)return false;
            row={version:String(++version),pending:structuredClone(pending)};
            if(pending&&afterReserve)await afterReserve();
            return true;
        }
    };
    const meta = id => ({id,name:files[id].name,mimeType:"application/json",parents:[folderId],
        trashed:false,size:String(Buffer.byteLength(files[id].raw)),version:String(files[id].version)});
    const fetchImpl = async (target,options) => {
        const url = new URL(target), id=url.pathname.split("/").at(-1);
        assert.equal(url.origin,"https://www.googleapis.com");
        assert.equal(options.headers.authorization,"Bearer fixture-only");
        if(options.method==="PATCH"){
            assert.ok(id===fileId||id===sharedFileId);
            writes.push(id);
            if(duringPatch)await duringPatch(id);
            if(failure==="before")throw Error("simulated unavailable response");
            files[id].raw=options.body;files[id].version++;
            if(failure==="lost"||failure==="unconfirmed")throw Error("simulated lost response");
            return Response.json(meta(id));
        }
        assert.equal(options.method,"GET");
        reads.push(url.toString());
        if(failure==="unconfirmed"&&writes.length)throw Error("simulated unavailable read");
        if(id===folderId){
            folderReads++;
            return Response.json({id:folderId,name:listMode==="folder-changed"&&folderReads===2?"Moved folder":"Free Map Router",
                mimeType:"application/vnd.google-apps.folder",trashed:false});
        }
        if(url.pathname==="/drive/v3/files"){
            const q=url.searchParams.get("q");
            const tail=" and '"+folderId+"' in parents and trashed = false";
            const pair="(name = '"+files[fileId].name+"' or name = '"+files[sharedFileId].name+"')"+tail;
            if(q===pair){
                const route=meta(fileId), address=meta(sharedFileId);
                if(listMode==="duplicate")return Response.json({files:[route,address,{...route,id:"duplicate"}]});
                if(listMode==="duplicate-shared")return Response.json({files:[route,address,{...address,id:"duplicate"}]});
                if(listMode==="missing-shared")return Response.json({files:[route]});
                if(listMode==="wrong-pin")return Response.json({files:[route,{...address,id:"different"}]});
                if(listMode==="wrong-parent")return Response.json({files:[route,{...address,parents:["other"]}]});
                if(listMode==="incomplete")return Response.json({files:[route,address],incompleteSearch:true});
                if(listMode==="paginated"||listMode==="late-duplicate"){
                    if(!url.searchParams.has("pageToken"))return Response.json({files:[route],nextPageToken:"next"});
                    assert.equal(url.searchParams.get("pageToken"),"next");
                    return Response.json({files:listMode==="late-duplicate"?[address,{...route,id:"duplicate"}]:[address]});
                }
                return Response.json({files:[route,address]});
            }
            const found=Object.keys(files).find(key=>q==="name = '"+files[key].name+"'"+tail);
            assert.ok(found);
            return Response.json({files:found===fileId&&listMode==="duplicate"?
                [meta(found),{...meta(found),id:"duplicate"}]:[meta(found)]});
        }
        assert.ok(files[id]);
        if(url.searchParams.get("alt")==="media"){
            if(listMode==="shared-version-drift"&&id===sharedFileId)files[id].version++;
            return new Response(files[id].raw);
        }
        return Response.json(meta(id));
    };
    const storage = (extra={})=>createActiveRouteStorage({...config,store,fetchImpl,...extra});
    const guard=createSharedLibraryGuard({...scope,folderId,fileId:sharedFileId,existingFileIds:pins,fetchImpl,reservations:store,
        activeRouteProtectedCheck:routeGuard?require("../fmr-active-route-deletion-guard.js").createActiveRouteDeletionGuard({...config,fetchImpl}):null});
    const addressStorage=createSharedSyncStorage({...scope,environment:"candidate",folderId,fileId:sharedFileId,
        existingFileIds:Object.values(pins),exclusiveWriter:true,fetchImpl,store:guard.store,protectedCheck:guard.protectedCheck});
    const addressAuth=async()=>({...decision,fileId:sharedFileId,observedBasesVerified:true,protectedReferencesClear:true});
    const addressOp=()=>sharedOp(addresses,[{kind:"create",localId:"local-b",...addressFields,
        identity:{address:"2 Example St",addressAliases:[]}}]);
    return {record,addresses,stopId,valid,active,op,storage,addressStorage,addressAuth,addressOp,auth,fetchImpl,store,
        alterRoute:fn=>{const r=JSON.parse(files[fileId].raw);fn(r);files[fileId].raw=JSON.stringify(r);files[fileId].version++;},
        row:()=>structuredClone(row),writes:()=>[...writes],reads:()=>[...reads],
        backupUnchanged:()=>assert.deepEqual(files[pins.backup],backup),
        drift:id=>{files[id].version++;},
        reserve:fn=>{afterReserve=fn;},pause:fn=>{duringPatch=fn;},
        fail:value=>{failure=value;},list:value=>{listMode=value;}};
}

test("verified save/read, exact retry and no-op preserve independent backup",async()=>{
    const f=fixture(),s=f.storage(),op=f.op();
    const saved=await s.save(f.auth,op);
    assert.equal(saved.receipt.outcome,"committed");
    assert.equal(saved.receipt.revision,1);
    const read=await s.read(f.auth);
    assert.equal(read.digest,saved.digest);
    assert.deepEqual(read.record.payload,op.payload);
    assert.equal(read.addressRevision,1);
    assert.equal(Object.hasOwn(read.record,"lastOperation"),false);
    assert.equal((await f.storage().save(f.auth,op)).receipt.outcome,"replay");
    assert.equal((await s.save(f.auth,f.op(1))).receipt.outcome,"unchanged");
    assert.deepEqual(f.writes(),[fileId]);
    assert.equal(f.row().pending,null);
    f.backupUnchanged();
});
test("route and actual shared-address writer cannot dispatch concurrently",async()=>{
    for(const firstKind of ["route","address"]){
        const f=fixture();
        let entered,unblock;
        const started=new Promise(r=>{entered=r;});
        f.pause(()=>{entered();return new Promise(r=>{unblock=r;});});
        const routeWrite=()=>f.storage().save(f.auth,f.op());
        const addressWrite=()=>f.addressStorage.save(f.addressAuth,f.addressOp());
        const first=firstKind==="route"?routeWrite():addressWrite();
        await started;
        try {
            await assert.rejects(f.storage().read(f.auth),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            await assert.rejects(routeWrite(),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            if(firstKind==="route")await assert.rejects(addressWrite(),{code:"SHARED_RECOVERY_REQUIRED"});
            else await assert.rejects(f.storage().reconcile(f.auth,{operationId:f.row().pending.id,
                confirmedQuiescent:true}),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
        } finally {unblock();}
        await first;
        assert.deepEqual(f.writes(),[firstKind==="route"?fileId:sharedFileId]);
        assert.equal(f.row().pending,null);
        f.backupUnchanged();
    }
});
test("stale route or address provider version prevents dispatch",async()=>{
    for(const id of [fileId,sharedFileId]){
        const f=fixture();f.reserve(()=>f.drift(id));
        await assert.rejects(f.storage().save(f.auth,f.op()),{code:"ROUTE_SYNC_STORAGE_CHANGED"});
        assert.deepEqual(f.writes(),[]);
        assert.equal(f.row().pending,null);
    }
});
test("unapproved resource and changed authorization are rejected",async()=>{
    const f=fixture();
    for(const override of [{subject:"other"},{role:"admin"},{fileId:pins.backup},
        {sharedFileId:"other"},{observedBaseVerified:false},{replacementIntentVerified:false}]){
        await assert.rejects(f.storage().save(async x=>({...await f.auth(x),...override}),f.op()),
            {code:"ROUTE_SYNC_ACCESS_DENIED"});
    }
    for(const override of [{fileId:pins.backup},{fileId:sharedFileId},{environment:"production"},{exclusiveWriter:false}]){
        assert.throws(()=>f.storage(override));
    }
    let calls=0;
    await assert.rejects(f.storage().save(async x=>({...await f.auth(x),policyVersion:++calls===1?"v1":"v2"}),f.op()),
        {code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.deepEqual(f.writes(),[]);
    assert.equal(f.row().pending,null);
});
test("lost response verified once; ambiguous write holds lock until reviewed recovery",async()=>{
    for(const failure of ["lost","unconfirmed","before"]){
        const f=fixture(),s=f.storage(),op=f.op();f.fail(failure);
        if(failure==="lost"){
            assert.equal((await s.save(f.auth,op)).receipt.outcome,"committed");
        }else{
            await assert.rejects(s.save(f.auth,op),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            const lock=f.row().pending;
            await assert.rejects(s.reconcile(f.auth,{operationId:lock.id}),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            await assert.rejects(s.reconcile(async()=>({...decision,recoveryAuthorized:false}),
                {operationId:lock.id,confirmedQuiescent:true}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
            await assert.rejects(f.addressStorage.save(f.addressAuth,f.addressOp()),{code:"SHARED_RECOVERY_REQUIRED"});
            f.fail("");
            assert.deepEqual(await s.reconcile(f.auth,{operationId:lock.id,confirmedQuiescent:true}),
                {saved:failure!=="before"});
        }
        assert.deepEqual(f.writes(),[fileId]);
        assert.equal(f.row().pending,null);
        f.backupUnchanged();
    }
});
test("address drift after dispatch retains reservation",async()=>{
    const f=fixture();f.pause(()=>f.drift(sharedFileId));
    await assert.rejects(f.storage().save(f.auth,f.op()),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
    assert.equal(f.row().pending.fileId,fileId);
    assert.deepEqual(f.writes(),[fileId]);
});
test("stale route and clear rejected, duplicate file never selected",async()=>{
    const f=fixture(),s=f.storage();
    await s.save(f.auth,f.op());
    const completed=routes.completeActivePlanStop(f.active,f.stopId,f.valid,"2026-12-06T13:00:00Z");
    await s.save(f.auth,f.op(1,completed));
    await assert.rejects(s.save(f.auth,f.op(1)),{code:"ROUTE_SYNC_STALE"});
    await assert.rejects(s.save(f.auth,f.op(1,routes.normalizeRouteHistory(null),{})),{code:"ROUTE_SYNC_STALE"});
    f.list("duplicate");
    await assert.rejects(s.read(f.auth),{code:"DRIVE_RECORD_DUPLICATE"});
    assert.deepEqual(f.writes(),[fileId,fileId]);
});

test("Firestore adapter reserves the same workspace manualWork document using conditional creation",async()=>{
    const {createFirestoreDriveSaveStore}=require("../fmr-drive-records.js");
    const calls=[];
    const request=async input=>{
        calls.push(input);
        if(input.method==="GET")throw {response:{data:{error:{status:"NOT_FOUND"}}}};
        return {updateTime:"2026-12-06T00:00:00Z"};
    };
    const store=createFirestoreDriveSaveStore({environment:"candidate",workspaceId:scope.workspaceId,request});
    assert.equal(await store.read("manualWork"),null);
    const pending={id:randomUUID(),fileId,baseVersion:"1",baseDigest:"a".repeat(64),
        targetDigest:"b".repeat(64),startedAt:0};
    assert.equal(await store.compareAndSet("manualWork",null,pending),true);
    assert.equal(calls[0].url,calls[1].url.split("?")[0]);
    assert.match(calls[0].url,/candidate-workspace-[a-f0-9]{64}-manualWork$/);
    const query=new URL(calls[1].url).searchParams;
    assert.equal(query.get("currentDocument.exists"),"false");
    assert.deepEqual(query.getAll("updateMask.fieldPaths"),["pending"]);
    assert.deepEqual(JSON.parse(calls[1].data.fields.pending.stringValue),pending);
});
test("read refuses a route whose referenced address was deleted by the existing writer",async()=>{
    const f=fixture(),s=f.storage();await s.save(f.auth,f.op());
    const a=f.addresses;
    await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:a.epoch,baseRevision:a.revision,
        operationId:randomUUID(),changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:a.revision}]});
    await assert.rejects(s.read(f.auth),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    await assert.rejects(s.save(f.auth,f.op(1)),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    assert.deepEqual(f.writes(),[fileId,sharedFileId]);
    f.backupUnchanged();
});

test("route reservation acquire and release preserve the post-deletion workbook fence",async()=>{
    const {createFirestoreDriveSaveStore}=require("../fmr-drive-records.js");
    const fence={epoch:randomUUID(),revision:2,fileId:pins.workbookInbox,inboxVersion:"3",
        exportTime:"2026-12-06T00:00:00.000Z",observedAt:1796515200000};
    let fields={pending:{stringValue:"null"},workbookFence:{stringValue:JSON.stringify(fence)}};
    let version=0;
    const writes=[];
    const request=async input=>{
        if(input.method==="GET")return {fields:structuredClone(fields),updateTime:String(version)};
        const url=new URL(input.url);
        assert.equal(url.searchParams.get("currentDocument.updateTime"),String(version));
        assert.deepEqual(url.searchParams.getAll("updateMask.fieldPaths"),["pending"]);
        assert.deepEqual(Object.keys(input.data.fields),["pending"]);
        fields={...fields,...structuredClone(input.data.fields)};
        writes.push(input.data.fields.pending.stringValue);
        return {updateTime:String(++version)};
    };
    const store=createFirestoreDriveSaveStore({environment:"candidate",workspaceId:scope.workspaceId,request});
    const f=fixture(),s=f.storage({store});
    assert.deepEqual((await store.read("manualWork")).workbookFence,fence);
    await s.save(f.auth,f.op());
    const after=await store.read("manualWork");
    assert.equal(after.pending,null);
    assert.deepEqual(after.workbookFence,fence);
    assert.equal(writes.length,2);
    f.backupUnchanged();
});

test("inactive route service binds real storage read and exact operation proof; stale or changed bytes are rejected",async()=>{
    const {createActiveRouteProof,createActiveRouteAccess,createActiveRouteService}=require("../fmr-active-route-access.js");
    const f=fixture(),storage=f.storage();
    const proofs=createActiveRouteProof({...config,key:"a".repeat(64)});
    let revoked=false,grantGeneration="g1",policyVersion="v1",now=100;
    const ws={authorizeActiveRoute:async (actor,credential,action)=>{
        assert.equal(actor.subject,scope.subject);assert.equal(credential.deviceId,deviceId);
        if(revoked)throw Error("revoked");
        return {...scope,environment:"candidate",role:"owner",deviceId,grantSubject:scope.subject,
            version:policyVersion,folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins};
    }};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:grantGeneration}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const access=createActiveRouteAccess({...config,existingFileIds:pins,workspaceStore:ws,grant,proofs,clock:()=>now});
    const svc=createActiveRouteService({storage,access,proofs});
    const context={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture-secret"},
        sessionExpiresAt:1000,revalidateSession:async()=>!revoked};
    const read=await svc.read(context),op=f.op();
    const proof=await svc.prepareIntent(context,op,read.base);
    const changed=f.op();
    await assert.rejects(svc.save(context,changed,proof),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    await assert.rejects(svc.save(context,op,{...proof,intent:"0".repeat(64)}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.throws(()=>proofs.verify(op,proof,randomUUID()),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.equal(f.writes().length,0);
    const receipt=await svc.save(context,op,proof);
    assert.equal(receipt.receipt.outcome,"committed");
    assert.equal((await svc.save(context,op,proof)).receipt.outcome,"replay");
    await assert.rejects(svc.prepareIntent(context,op,read.base),{code:"ROUTE_SYNC_STORAGE_CHANGED"});
    const read2=await svc.read(context),op2=f.op(1,routes.completeActivePlanStop(f.active,f.stopId,f.valid,"2026-12-06T13:00:00Z"));
    const proof2=await svc.prepareIntent(context,op2,read2.base);
    // Same revision and semantic value, different exact JSON bytes.
    f.alterRoute(r=>{r.lastOperation={...r.lastOperation,digest:"b".repeat(64)};});
    await assert.rejects(svc.save(context,op2,proof2),{code:"ROUTE_SYNC_STORAGE_CHANGED"});
    revoked=true;
    await assert.rejects(svc.read(context));
    revoked=false;now=1001;
    await assert.rejects(svc.read(context),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.deepEqual(f.writes(),[fileId]);
    f.backupUnchanged();
});

test("canonical deletion retires exact active references; unrelated work and backup survive",async()=>{
    const f=fixture({routeGuard:true}),s=f.storage();
    await s.save(f.auth,f.op());
    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const other=added.receipt.idRemap["local-b"];
    const next=await f.addressStorage.read(f.addressAuth),rev=next.record.revision;
    const both=new Set([f.stopId,other]);
    const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[f.stopId,other],
        "2026-12-06T14:00:00Z",both,{[f.stopId]:["WO-1","WO-2"],[other]:["WO-3"]}).history;
    const active=routes.startPendingRoute(pending,both).history;
    await s.save(f.auth,f.op(1,active,{[f.stopId]:1,[other]:1}));
    const remove={schemaVersion:1,epoch:f.addresses.epoch,baseRevision:rev,operationId:randomUUID(),
        changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:1}]};
    await f.addressStorage.save(f.addressAuth,remove);
    await assert.rejects(s.read(f.auth),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    await assert.rejects(s.save(f.auth,f.op(2,active,{[f.stopId]:1,[other]:1})),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    assert.deepEqual(await s.retireDeletedReferences(f.auth),{retired:[f.stopId]});
    const result=(await s.read(f.auth)).record;
    assert.deepEqual(result.payload.generations,{[other]:1});
    assert.equal(result.revision,3);
    assert.equal(result.payload.history.activePlan.planId,active.activePlan.planId);
    assert.deepEqual(result.payload.history.activePlan.workItems.map(x=>x.workItemId),["WO-3"]);
    for(const day of result.payload.history.activePlan.days){
        assert.deepEqual(day.google.routeIds,[other]);assert.deepEqual(day.basic.routeIds,[other]);
    }
    assert.deepEqual(await s.retireDeletedReferences(f.auth),{retired:[]});
    assert.deepEqual(f.writes(),[fileId,sharedFileId,fileId,sharedFileId,fileId]);
    f.backupUnchanged();
});

test("interrupted retirement keeps exact lock; quiescent recovery distinguishes committed and untouched base",async()=>{
    for(const failure of ["before","unconfirmed"]){
        const f=fixture({routeGuard:true}),s=f.storage();
        await s.save(f.auth,f.op());
        const a=f.addresses;
        await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:a.epoch,baseRevision:a.revision,operationId:randomUUID(),
            changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:a.revision}]});
        f.pause(()=>{f.fail(failure);});
        await assert.rejects(s.retireDeletedReferences(f.auth),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
        const lock=f.row().pending;
        assert.equal(lock.fileId,fileId);
        f.pause(null);f.fail("");
        assert.deepEqual(await s.reconcile(f.auth,{operationId:lock.id,confirmedQuiescent:true}),{saved:failure!=="before"});
        if(failure==="before")assert.deepEqual(await s.retireDeletedReferences(f.auth),{retired:[f.stopId]});
        else assert.deepEqual(await s.retireDeletedReferences(f.auth),{retired:[]});
        assert.deepEqual((await s.read(f.auth)).record.payload.generations,{});
        f.backupUnchanged();
    }
});

test("authenticated business route transport uses the actual shared reservation, signed intent and pinned Drive storage",async()=>{
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createWorkspaceBusiness}=require("../fmr-workspace-business.js");
    const f=fixture({routeGuard:true});
    let approved=true,session=true,grantGeneration="g1";
    const ws={
        authorizeBusiness:async()=>{throw Error("wrong authorization owner");},
        authorizeActiveRoute:async(actor,credential)=>{
            if(!approved)throw Error("revoked");
            return {...actor,role:"owner",deviceId:credential.deviceId,grantSubject:scope.subject,version:"v1",
                folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins};
        }
    };
    const grant={currentBinding:async()=>({subject:scope.subject,generation:grantGeneration}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const activeRoute=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const business=createWorkspaceBusiness({workspaceId:scope.workspaceId,workspaceStore:ws,operations:{},
        sharedSync:{handle:async()=>{throw Error("wrong dispatch");}},activeRoute});
    const context={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>session};
    const call=(method,path="",input=null,override={})=>business.handle("/workspace-auth/business/active-route"+path,method,{...context,input,...override});
    const first=await call("GET");
    assert.equal(first.record.revision,0);
    assert.equal(Object.hasOwn(first.record,"lastOperation"),false);
    const operation=f.op(),proof=await call("POST","/intent",{operation,base:first.base});
    await assert.rejects(call("POST","",{operation,proof,subject:"foreign"}),{code:"ROUTE_SYNC_INVALID"});
    await assert.rejects(call("POST","",{operation:f.op(),proof}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    await assert.rejects(call("POST","",{operation,proof},{credential:{deviceId:randomUUID(),secret:"fixture"}}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    session=false;
    await assert.rejects(call("POST","",{operation,proof}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    session=true;
    await assert.rejects(call("GET","",null,{actor:{...context.actor,subject:"foreign"}}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.deepEqual(f.writes(),[]);
    const saved=await call("POST","",{operation,proof});
    assert.equal(saved.receipt.outcome,"committed");
    assert.equal((await call("POST","",{operation,proof})).receipt.outcome,"replay");
    assert.equal((await call("GET")).digest,saved.digest);
    assert.deepEqual(await call("POST","/retire",{}),{retired:[]});
    await assert.rejects(call("POST","/retire",{confirmedQuiescent:true}),{code:"ROUTE_SYNC_INVALID"});
    await assert.rejects(call("POST","/reconcile",{}),{code:"CANDIDATE_DATA_DISABLED"});
    approved=false;
    await assert.rejects(call("GET"),{code:"ROUTE_SYNC_UNCONFIRMED"});
    assert.deepEqual(f.writes(),[fileId]);
    f.backupUnchanged();
});

test("inactive runtime composition carries an offline route through the authenticated service without duplicate storage",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createWorkspaceBusiness}=require("../fmr-workspace-business.js");
    const {createRuntime}=require("../fmr-active-route-runtime.js");
    const {toLocal,toCanonical}=require("../fmr-device-route-sync.js");
    const f=fixture({routeGuard:true}),ws={authorizeBusiness:async()=>{throw Error("unexpected authorization");},
        authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,grantSubject:scope.subject,
            version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const activeRoute=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const business=createWorkspaceBusiness({workspaceId:scope.workspaceId,workspaceStore:ws,operations:{},
        sharedSync:{handle:async()=>{throw Error("unexpected dispatch");}},activeRoute});
    const paths={activeRouteRead:["GET",""],activeRouteIntent:["POST","/intent"],
        activeRouteSave:["POST",""],activeRouteRetire:["POST","/retire"]};
    function device(localId){
        const ownScope={environment:"candidate",...scope,deviceId:randomUUID()};
        const map={workspaceEpoch:f.addresses.epoch,references:[{localId,serverId:f.stopId,generation:1}]};
        let online=true,listener=null;
        const requests=[],records=new Map(),values=new Map();
        const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
        const context={actor:{environment:"candidate",...scope},credential:{deviceId:ownScope.deviceId,secret:"fixture"},
            sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>online};
        const connection={isConnected:()=>online,canUseLocal:()=>true,sharedScope:()=>ownScope,
            subscribe:fn=>{listener=fn;return()=>{listener=null;};},
            request:async(kind,input)=>{
                assert.equal(online,true);requests.push(kind);
                const [method,path]=paths[kind];
                return business.handle("/workspace-auth/business/active-route"+path,method,{...context,input});
            }};
        const doc=new EventTarget(),win=new EventTarget();
        doc.visibilityState="visible";
        const runtime=createRuntime({scope:ownScope,connection,store:{
            read:async k=>structuredClone(records.get(k)??null),replace:async(k,v)=>records.set(k,structuredClone(v))},
            locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,addressController:{withVerifiedRouteMapping:async(_o,fn)=>fn(map)},
            routeStorage:storage,document:doc,window:win,canProject:()=>true,canRun:()=>true});
        return {runtime,map,requests,read:()=>JSON.parse(JSON.stringify(routes.readRouteHistory(storage))),
            write:h=>routes.writeRouteHistory(storage,routes.markRestoreReplacement(h),new Set([localId])),
            online:v=>{online=v;listener?.(v);}};
    }
    const a=device("local-a"),b=device("phone-b");
    await a.runtime.controller.join(await a.runtime.controller.inspectJoin(),"adopt");
    await b.runtime.controller.join(await b.runtime.controller.inspectJoin(),"adopt");
    a.online(false);
    a.write(toLocal({history:JSON.parse(JSON.stringify(f.active)),generations:{[f.stopId]:1}},a.map));
    const before=a.requests.length;
    assert.deepEqual(await a.runtime.localCommitted(),{status:"offline",pending:true});
    assert.equal(a.requests.length,before);
    a.online(true);
    assert.equal((await a.runtime.refresh()).status,"synced");
    assert.equal(f.writes().length,1);
    assert.equal((await b.runtime.refresh()).status,"synced");
    assert.deepEqual(toCanonical(b.read(),b.map),toCanonical(a.read(),a.map));
    assert.ok(!b.requests.includes("activeRouteRetire"));
    assert.equal(f.writes().length,1);
    b.runtime.dispose();a.runtime.dispose();f.backupUnchanged();
});

test("independent gig persistence uses the same authenticated exact intent and current record; route clear preserves it",async()=>{
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createGig}=require("../gig-contract.js");
    const f=fixture({routeGuard:true});
    const ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const read=()=>call("activeRouteRead",null);
    const gig={gig:createGig({id:"independent-1",stopId:f.stopId,source:"Manual",notes:"keep",routeIncluded:false},
        {now:"2026-12-07T12:00:00Z"}),generation:1};
    const op=(r,kind,before,after)=>({schemaVersion:1,epoch:r.record.epoch,baseRevision:r.record.revision,
        operationId:r.record.revision+":"+randomUUID(),gigIntent:{kind,id:gig.gig.id,before,after,observedRevision:r.record.revision}});
    const prepare=(r,operation)=>call("activeRouteIntent",{operation,base:r.base});
    const save=(operation,proof)=>call("activeRouteSave",{operation,proof});
    const r=await read(),create=op(r,"create",null,gig),proof=await prepare(r,create);
    f.fail("lost");
    assert.equal((await save(create,proof)).receipt.outcome,"committed");
    f.fail("");
    assert.equal((await save(create,proof)).receipt.outcome,"replay");
    const created=await read();
    assert.deepEqual(created.record.payload.independentGigs,[gig]);
    assert.deepEqual(created.record.payload.history,r.record.payload.history);
    const route=f.op(1),routeProof=await prepare(created,route);
    await save(route,routeProof);
    const active=await read();
    const forged=f.op(2);
    forged.payload.independentGigs=[];
    await assert.rejects(prepare(active,forged),{code:"GIG_SYNC_SCOPE"});
    const clear=f.op(2,routes.normalizeRouteHistory(null),{});
    await save(clear,await prepare(active,clear));
    const cleared=await read();
    assert.equal(cleared.record.payload.history.activePlan,null);
    assert.deepEqual(cleared.record.payload.independentGigs,[gig]);
    const edit=op(cleared,"edit",gig,{...gig,gig:{...gig.gig,notes:"updated"}});
    await save(edit,await prepare(cleared,edit));
    const updated=await read(),row=updated.record.payload.independentGigs[0];
    const del=op(updated,"delete",row,null);
    await save(del,await prepare(updated,del));
    const deleted=await read();
    assert.deepEqual(deleted.record.payload.independentGigs,[]);
    await assert.rejects(save(create,proof),{code:"ROUTE_SYNC_STALE"});
    assert.deepEqual(f.writes(),Array(5).fill(fileId));
    f.backupUnchanged();
});

test("canonical address deletion retires independent gigs even when there is no route",async()=>{
    const {createGig}=require("../gig-contract.js");
    const f=fixture({routeGuard:true}),s=f.storage();
    const gig={gig:createGig({id:"independent-1",stopId:f.stopId,routeIncluded:false},
        {now:"2026-12-07T12:00:00Z"}),generation:1};
    const op={schemaVersion:1,epoch:f.record.epoch,baseRevision:0,operationId:"0:"+randomUUID(),
        gigIntent:{kind:"create",id:gig.gig.id,before:null,after:gig,observedRevision:0}};
    await s.save(f.auth,op);
    const a=f.addresses;
    await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:a.epoch,baseRevision:a.revision,operationId:randomUUID(),
        changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:a.revision}]});
    await assert.rejects(s.read(f.auth),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    assert.deepEqual(await s.retireDeletedReferences(f.auth),{retired:[f.stopId]});
    const result=(await s.read(f.auth)).record;
    assert.deepEqual(result.payload.independentGigs,[]);
    assert.equal(result.payload.history.activePlan,null);
    assert.deepEqual(f.writes(),[fileId,sharedFileId,fileId]);
    f.backupUnchanged();
});

test("unified outbound uses exact signed queue for offline gig creation, lost response and atomic route membership transfer",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});
    await create().apply(await create().inspect());
    assert.deepEqual(await create().status(),{joined:true,pending:false});
    const gig=gigs.createGig({id:"manual-1",stopId:"local-a",source:"Manual",routeIncluded:false,notes:"keep"},
        {now:"2026-12-07T12:00:00Z"});
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:gig.id,serviceMinutes:30},{now:"2026-12-07T12:00:00Z"});
    online=false;savedGigs=[gig];savedPlanning=[plan];
    const row={gig,generation:1,planning:plan};
    await create().captureGigOwner({
        kind:"gig",action:"create",before:null,after:gig
    });
    assert.equal(sent.length,0);
    await assert.rejects(create().resumeOutbound(),{code:"ROUTE_DEVICE_OFFLINE"});
    online=true;lose=true;
    await assert.rejects(create().resumeOutbound(),/lost receipt/);
    assert.equal((await create().status()).pending,true);
    await assert.rejects(create().inspect(),{code:"ROUTE_DEVICE_PENDING"});
    await assert.rejects(create().inspectConflict(),{
        code:"ROUTE_DEVICE_UNCONFIRMED"
    });
    lose=false;assert.deepEqual(await create().resumeOutbound(),{pending:false,localChanged:false});
    assert.equal(sent[0],sent[1]);assert.equal(f.writes().length,1);
    const routed={...gig,routeIncluded:true,updatedAt:"2026-12-07T13:00:00.000Z"};savedGigs=[routed];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(routes.setGigRouteMembership(
        routes.normalizeRouteHistory(null),routed,true,new Set(["local-a"]))));
    online=false;await create().captureRoute();online=true;await create().resumeOutbound();
    const active=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(active.independentGigs,[]);
    assert.deepEqual(active.work.planning,[plan]);
    assert.equal(active.work.gigs[0].id,gig.id);
    savedGigs=[{...routed,routeIncluded:false,updatedAt:"2026-12-07T14:00:00.000Z"}];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(routes.normalizeRouteHistory(null)));
    await create().captureRoute();await create().resumeOutbound();
    const cleared=(await call("activeRouteRead",null)).record.payload;
    assert.equal(cleared.history.activePlan,null);
    assert.deepEqual(cleared.independentGigs,[{gig:{...savedGigs[0],stopId:f.stopId},generation:1,planning:plan}]);
    assert.equal(f.writes().length,3);

    const previous=copy(savedGigs[0]);
    const edited={...previous,notes:"edited",
        updatedAt:"2026-12-07T15:00:00.000Z"};
    savedGigs=[edited];
    await create().captureGigOwner({
        kind:"gig",action:"edit",before:previous,after:edited
    });
    await create().resumeOutbound();

    const completed={...edited,completedDate:"2026-12-07",
        updatedAt:"2026-12-07T16:00:00.000Z"};
    savedGigs=[completed];
    await create().captureGigOwner({
        kind:"gig",action:"edit",before:edited,after:completed
    });
    await create().resumeOutbound();

    savedGigs=[];
    await assert.rejects(create().captureGigOwner({
        kind:"gig",action:"delete",before:edited,after:null
    }),{code:"GIG_SYNC_CONFLICT"});
    assert.equal(f.writes().length,5);

    await create().captureGigOwner({
        kind:"gig",action:"delete",before:completed,after:null
    });
    await create().resumeOutbound();

    const final=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(final.independentGigs,[]);
    assert.deepEqual(savedPlanning,[plan]);
    assert.equal(f.writes().length,6);
    assert.equal((await create().status()).pending,false);
    assert.equal([...records.keys()].filter(k=>k.startsWith("active-route-device:")).length,1);
    // Commit a new occurrence, then supersede it on another device.
    const fresh=gigs.createGig({
        id:"recovery-gig",stopId:"local-a",
        routeIncluded:false,notes:"first device"
    },{now:"2026-12-07T17:00:00Z"});

    savedGigs=[fresh];

    await create().captureGigOwner({
        kind:"gig",action:"create",before:null,after:fresh
    });

    const deferred={...fresh,notes:"queued local edit"};
    savedGigs=[deferred];
    await create().captureGigOwner({
        kind:"gig",action:"edit",before:fresh,after:deferred
    });
    afterReceipt=async()=>{
        const otherCtx={
            ...ctx,
            credential:{...ctx.credential,deviceId:randomUUID()}
        };
        const other=(kind,input)=>
            service.handle(kind,{...otherCtx,input});

        const current=await other("activeRouteRead",null);
        const before=current.record.payload.independentGigs[0];
        const after={
            ...before,
            gig:{...before.gig,notes:"second device"}
        };

        const operation={
            schemaVersion:1,
            epoch:current.record.epoch,
            baseRevision:current.record.revision,
            operationId:current.record.revision+":"+randomUUID(),
            gigIntent:{
                kind:"edit",id:fresh.id,before,after,
                observedRevision:current.record.revision
            }
        };

        const proof=await other("activeRouteIntent",{
            operation,base:current.base
        });
        await other("activeRouteSave",{operation,proof});
    };

    await assert.rejects(create().resumeOutbound(),{
        code:"ROUTE_DEVICE_REMOTE_CHANGED"
    });

    assert.equal((await create().status()).pending,true);

    const review=await create().inspectConflict();
    assert.ok(review.pendingId);
    assert.equal(review.queuedOperations.length,2);
    assert.equal(review.queuedOperations[1].gigIntent.after.gig.notes,"queued local edit");
    assert.equal((await create().localReviewStatus()).queuedCount,2);

    savedGigs=[{...fresh,notes:"new local edit"}];

    await assert.rejects(create().acceptRemote(review),{
        code:"ROUTE_DEVICE_REVIEW_CHANGED"
    });

    savedGigs=[deferred];
    const sends=sent.length;

    await create().acceptRemote(await create().inspectConflict());

    assert.equal(savedGigs[0].notes,"second device");
    assert.equal((await create().status()).pending,false);
    assert.equal(sent.length,sends);

    // An unsent competing edit requires explicit reviewed adoption.
    const prior=copy(savedGigs[0]);
    savedGigs=[{...prior,notes:"unsent edit"}];

    online=false;
    await create().captureGigOwner({
        kind:"gig",action:"edit",
        before:prior,after:savedGigs[0]
    });

    online=true;
    await create().acceptRemote(await create().inspectConflict());

    assert.deepEqual(savedGigs,[prior]);
    assert.equal((await create().status()).pending,false);
    assert.equal(sent.length,sends);
    f.backupUnchanged();
});

test("reviewed pristine device seed uses authenticated storage; automatic reception preserves newer local edits",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});

    const runtime=create();
    const localGig=gigs.createGig({id:"seed-gig",stopId:"local-a",source:"Manual",
        routeIncluded:true,notes:"local route"},{now:"2026-12-07T12:00:00Z"});
    const initialPlan=planning.createPlanningRecord({
        kind:"gig",workItemId:localGig.id,serviceMinutes:15
    },{now:"2026-12-07T12:00:00Z"});
    savedPlanning=[initialPlan];
    savedGigs=[localGig];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(
        routes.setGigRouteMembership(routes.normalizeRouteHistory(null),localGig,true,new Set(["local-a"]))
    ));
    assert.deepEqual(await runtime.receiveNewer(),{status:"review",code:"ROUTE_DEVICE_JOIN"});
    const review=await runtime.inspectLocalJoin();
    assert.equal(sent.length,0);
    savedGigs=[{...localGig,notes:"changed during review"}];
    await assert.rejects(runtime.joinLocal(review),{code:"ROUTE_DEVICE_REVIEW_CHANGED"});
    savedGigs=[localGig];
    assert.deepEqual(await runtime.joinLocal(review),{pending:true});
    assert.equal(sent.length,0);
    assert.equal((await create().status()).pending,true);
    await create().resumeOutbound();
    assert.equal(f.writes().length,1);
    assert.equal((await call("activeRouteRead",null)).record.payload.work.gigs[0].notes,"local route");
    await assert.rejects(runtime.inspectLocalJoin(),{code:"ROUTE_DEVICE_JOINED"});
    const otherCtx={...ctx,credential:{...ctx.credential,deviceId:randomUUID()}};
    const other=(kind,input)=>service.handle(kind,{...otherCtx,input});
    const current=await other("activeRouteRead",null);
    const payload=copy(current.record.payload);
    payload.work.gigs[0].notes="second device";
    const operation={schemaVersion:1,epoch:current.record.epoch,
        baseRevision:current.record.revision,operationId:current.record.revision+":"+randomUUID(),payload};
    const proof=await other("activeRouteIntent",{operation,base:current.base});
    await other("activeRouteSave",{operation,proof});
    savedGigs=[{...localGig,notes:"new local edit"}];
    assert.deepEqual(await runtime.receiveNewer(),{
        status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"
    });
    assert.equal(savedGigs[0].notes,"new local edit");
    savedGigs=[localGig];
    assert.deepEqual(await runtime.receiveNewer(),{status:"synced",projected:true});
    assert.equal(savedGigs[0].notes,"second device");
    assert.equal(sent.length,1);
    assert.equal(f.writes().length,2);
    assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});

    // A routed occurrence edit retains the exact plan, work identity,
    // independent collection and revision-bound signed envelope.
    const prior=copy(savedGigs[0]),beforeRoute=(await call("activeRouteRead",null)).record.payload;
    const completed={...prior,completedDate:"2026-12-07",notes:"field completion",
        updatedAt:"2026-12-07T13:00:00.000Z"};
    savedGigs=[completed];
    await assert.rejects(runtime.captureGigOwner({kind:"gig",action:"edit",
        before:localGig,after:completed}),{code:"GIG_SYNC_IDENTITY"});
    assert.deepEqual(await runtime.captureGigOwner({kind:"gig",action:"edit",
        before:prior,after:completed}),{pending:true});
    await runtime.resumeOutbound();
    const editedRoute=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(editedRoute.history,beforeRoute.history);
    assert.deepEqual(editedRoute.work.planning,beforeRoute.work.planning);
    assert.equal(editedRoute.work.gigs[0].completedDate,"2026-12-07");

    // Entire plan clear retains the selected gig as independent work.
    routes.writeRouteHistory(routeStorage,require("../route-work-clear.js").clearEntireLocalPlan(
        routes.readRouteHistory(routeStorage),new Set(["local-a"])));
    await runtime.captureRoute({retainSelection:true});
    await runtime.resumeOutbound();
    let shared=(await call("activeRouteRead",null)).record.payload;
    assert.equal(shared.independentGigs[0].gig.routeIncluded,true);

    // Planning-only edit to that occurrence does not replace the route.
    const nextPlan={...initialPlan,serviceMinutes:35,revision:2,
        updatedAt:"2026-12-07T14:00:00.000Z"};
    savedPlanning=[nextPlan];
    const planningEvent={kind:"planning",action:"save",workItemKind:"gig",
        workItemId:completed.id,before:initialPlan,after:nextPlan};
    await assert.rejects(runtime.capturePlanningOwner({
        ...planningEvent,before:{...initialPlan,serviceMinutes:999}
    }),{code:"GIG_SYNC_PLANNING_REVIEW"});
    await runtime.capturePlanningOwner(planningEvent);
    await runtime.resumeOutbound();
    shared=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(shared.independentGigs[0].planning,nextPlan);

    // Create another routed occurrence, then clear both selected flags
    // using the existing actual local clear owner and one signed save.
    const routed=gigs.createGig({id:"second-routed",stopId:"local-a",source:"Manual",
        routeIncluded:true,notes:"keep both records"},{now:"2026-12-07T15:00:00Z"});
    savedGigs=[completed,routed];
    routes.writeRouteHistory(routeStorage,routes.setGigRouteMembership(
        routes.readRouteHistory(routeStorage),routed,true,new Set(["local-a"])));
    await runtime.captureRoute();await runtime.resumeOutbound();
    const beforeClear=f.writes().length;
    const original=copy(savedGigs);
    savedGigs=savedGigs.map(g=>({...g,routeIncluded:false,updatedAt:"2026-12-07T16:00:00.000Z"}));
    routes.writeRouteHistory(routeStorage,require("../route-work-clear.js").clearManualGigRouteWork(
        routes.readRouteHistory(routeStorage),new Set(["local-a"])).history,new Set(["local-a"]));
    // A simultaneous notes edit is not part of clear-selection authority.
    savedGigs[0].notes="unrelated edit";
    await assert.rejects(runtime.captureRoute({clearIndependentSelections:true}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.equal(f.writes().length,beforeClear);
    savedGigs[0].notes=original[0].notes;
    await runtime.captureRoute({clearIndependentSelections:true});
    await runtime.resumeOutbound();
    shared=(await call("activeRouteRead",null)).record.payload;
    assert.equal(f.writes().length,beforeClear+1);
    assert.equal(shared.work.gigs.length,0);
    assert.equal(shared.independentGigs.length,2);
    assert.ok(shared.independentGigs.every(row=>row.gig.routeIncluded===false));
    assert.equal(shared.independentGigs.find(row=>row.gig.id===completed.id).gig.notes,completed.notes);
    assert.deepEqual(shared.independentGigs.find(row=>row.gig.id===completed.id).planning,nextPlan);
    assert.deepEqual(savedPlanning,[nextPlan]);
    f.backupUnchanged();
});

test("signed routed deletion reaches an acknowledged receiving device without removing its address or planning",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});


    const runtime=create();
    const localGig=gigs.createGig({id:"delete-routed",stopId:"local-a",source:"Manual",
        routeIncluded:true,notes:"confirmed work"},{now:"2026-12-07T12:00:00Z"});
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:localGig.id,
        serviceMinutes:25},{now:"2026-12-07T12:00:00Z"});
    savedPlanning=[plan];savedGigs=[localGig];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(
        routes.setGigRouteMembership(routes.normalizeRouteHistory(null),localGig,true,new Set(["local-a"]))
    ));
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    const beforeHistory=copy(routes.readRouteHistory(routeStorage));
    const beforeValues=copy([...values]),beforeRecords=copy([...records]);
    routes.writeRouteHistory(routeStorage,routes.setGigRouteMembership(
        routes.readRouteHistory(routeStorage),localGig,false,new Set(["local-a"])));
    savedGigs=[];
    await assert.rejects(runtime.captureGigOwner({kind:"gig",action:"delete",
        before:{...localGig,notes:"stale edit"},after:null}),{code:"GIG_SYNC_DELETE_REVIEW"});
    await runtime.captureGigOwner({kind:"gig",action:"delete",before:localGig,after:null});
    await runtime.resumeOutbound();
    const deleted=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(deleted.independentGigs,[]);
    assert.deepEqual(deleted.work.gigs,[]);
    assert.equal(f.writes().length,2);
    assert.deepEqual(savedPlanning,[plan]);

    // Restore the pre-delete acknowledged local checkpoint ONLY in the
    // fixture to model an approved receiving device that was offline.
    values.clear();for(const [k,v] of beforeValues)values.set(k,v);
    records.clear();for(const [k,v] of beforeRecords)records.set(k,v);
    savedGigs=[{...localGig,notes:"local competing edit"}];savedPlanning=[plan];
    assert.deepEqual(await runtime.receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
    assert.equal(savedGigs[0].notes,"local competing edit");
    savedGigs=[localGig];
    assert.deepEqual(await runtime.receiveNewer(),{status:"synced",projected:true});
    assert.deepEqual(savedGigs,[]);
    assert.deepEqual(savedPlanning,[plan]);
    assert.deepEqual(routes.readRouteHistory(routeStorage).activePlan,deleted.history.activePlan);
    assert.equal(f.writes().length,2);
    assert.ok(beforeHistory.activePlan);
    assert.equal(f.addresses.stops[f.stopId].generation,1);
    f.backupUnchanged();
});

test("offline route-only coalescing persists newest unsent state and never replaces a signed request",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});



    const runtime=create();
    const ids=new Set(["local-a"]);
    const h=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1","WO-2"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(h));
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    online=false;
    // First route change: explicit optimization/order owner update.
    const first=routes.setRouteOptimizationStatus(routes.readRouteHistory(routeStorage),
        "google","manually_changed",ids);
    routes.writeRouteHistory(routeStorage,first,ids);
    assert.deepEqual(await runtime.captureRoute({coalesceUnsent:true}),{pending:true});
    const queued=()=>copy([...records.values()].find(v=>v?.pending).pending);
    const original=queued();
    assert.equal(original.proof,null);
    const second=routes.completeActivePlanStop(routes.readRouteHistory(routeStorage),"local-a",ids,
        "2026-12-07T12:00:00Z");
    routes.writeRouteHistory(routeStorage,second,ids);
    await create().captureRoute({coalesceUnsent:true});
    const latest=queued();
    assert.notEqual(latest.operation.operationId,original.operation.operationId);
    assert.equal(latest.proof,null);
    assert.equal(sent.length,1);
    // New unrelated local work cannot be folded into a route-only update.
    const unrelated=gigs.createGig({id:"new-local",stopId:"local-a",source:"Manual",
        routeIncluded:false},{now:"2026-12-07T12:00:00Z"});
    savedGigs=[unrelated];
    await assert.rejects(runtime.captureRoute({coalesceUnsent:true}),{code:"ROUTE_DEVICE_PENDING"});
    assert.deepEqual(queued(),latest);
    savedGigs=[];
    online=true;lose=true;
    await assert.rejects(runtime.resumeOutbound(),/lost receipt/);
    const signed=queued();
    assert.ok(signed.proof);
    online=false;
    await assert.rejects(runtime.captureRoute({coalesceUnsent:true}),{code:"ROUTE_DEVICE_PENDING"});
    assert.deepEqual(queued(),signed);
    online=true;lose=false;
    await create().resumeOutbound();
    assert.equal(sent.at(-1),sent.at(-2));
    assert.equal(f.writes().length,2);
    assert.equal((await runtime.status()).pending,false);
    f.backupUnchanged();
});

test("configured unified receive invokes canonical retirement only on definite reference conflict",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    let retiredEvidence=null;
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map,retiredEvidence);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});



    const runtime=create(),ids=new Set(["local-a"]);
    const h=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1","WO-2"]}).history,ids).history;
    const gig=gigs.createGig({id:"retired-route-gig",stopId:"local-a",routeIncluded:true},
        {now:"2026-12-07T12:00:00Z"});
    savedGigs=[gig];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(
        routes.setGigRouteMembership(h,gig,true,ids)),ids);
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});
    assert.deepEqual(f.writes(),[fileId]);

    // Canonical address deletion is committed independently first.
    const a=f.addresses;
    await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:a.epoch,baseRevision:a.revision,operationId:randomUUID(),
        changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:a.revision}]});
    // The existing address owner has removed the verified generation
    // locally. Never synthesize its replacement or undo the deletion.
    map.references=[];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(
        routes.normalizeRouteHistory(routes.readRouteHistory(routeStorage),new Set())),new Set());
    const local=copy(routes.readRouteHistory(routeStorage));
    assert.deepEqual(await runtime.receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
    assert.deepEqual(f.writes(),[fileId,sharedFileId,fileId]);
    const retired=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(retired.generations,{});
    assert.deepEqual(copy(routes.readRouteHistory(routeStorage)),local);
    // No missing-generation shortcut without actual tombstone evidence.
    await assert.rejects(runtime.inspectOperator(),{code:"GIG_SYNC_DELETE_REVIEW"});
    retiredEvidence={retired:[{serverId:f.stopId,generation:1}]};
    // Still-present gig means the permanent deletion owner has not settled.
    await assert.rejects(runtime.inspectOperator(),{code:"GIG_SYNC_DELETE_REVIEW"});
    savedGigs=[];
    await runtime.apply((await runtime.inspectOperator()).projection);
    assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});
    assert.deepEqual(f.writes(),[fileId,sharedFileId,fileId]);
    f.backupUnchanged();
});

test("durable mixed offline tail preserves signed head, exact local evidence and verified ordered replay",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});




    const runtime=create(),ids=new Set(["local-a"]);
    const h=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1","WO-2"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(h));
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    const gig=gigs.createGig({id:"queued-gig",stopId:"local-a",source:"Manual",
        routeIncluded:false,notes:"new"},{now:"2026-12-07T12:00:00Z"});
    savedGigs=[gig];
    await runtime.captureGigOwner({kind:"gig",action:"create",before:null,after:gig});
    lose=true;
    await assert.rejects(runtime.resumeOutbound(),/lost receipt/);
    online=false;
    const stateKey=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    const signed=copy(records.get(stateKey).pending);
    assert.ok(signed.proof);
    const edited={...gig,notes:"edited offline",updatedAt:"2026-12-07T13:00:00.000Z"};
    savedGigs=[edited];
    const unrelated=gigs.createGig({id:"untracked",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T13:00:00Z"});
    savedGigs.push(unrelated);
    await assert.rejects(create().captureGigOwner({kind:"gig",action:"edit",before:gig,after:edited}),
        {code:"ROUTE_DEVICE_PENDING"});
    assert.deepEqual(records.get(stateKey).pending,signed);
    assert.equal(records.get(stateKey).tail,undefined);
    savedGigs=[edited];
    await create().captureGigOwner({kind:"gig",action:"edit",before:gig,after:edited});
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:edited.id,serviceMinutes:22},
        {now:"2026-12-07T14:00:00Z"});
    savedPlanning=[plan];
    await create().capturePlanningOwner({kind:"planning",action:"save",workItemKind:"gig",
        workItemId:edited.id,before:null,after:plan});
    const second=gigs.createGig({id:"second-offline",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T15:00:00Z"});
    savedGigs=[edited,second];
    await create().captureGigOwner({kind:"gig",action:"create",before:null,after:second});
    routes.writeRouteHistory(routeStorage,routes.completeActivePlanStop(
        routes.readRouteHistory(routeStorage),"local-a",ids,"2026-12-07T16:00:00Z"),ids);
    await create().captureRoute({coalesceUnsent:true});
    const queued=copy(records.get(stateKey));
    assert.deepEqual(queued.pending,signed);
    assert.equal(queued.tail.length,4);
    assert.ok(queued.tail.every(p=>p.proof===null&&p.receipt===null));
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:true,localChanged:false,queuedCount:5});
    assert.equal(sent.length,2);
    // Durable record integrity: neither a modified tail nor a shuffled
    // sequence can be submitted after reopening.
    records.get(stateKey).tail[0].operation.gigIntent.after.gig.notes="tampered";
    await assert.rejects(create().status(),{code:"UNIFIED_WORK_STATE"});
    records.set(stateKey,copy(queued));
    online=true;lose=false;
    // Interrupt again immediately after head promotion. The second
    // operation's signature must be durable before any dispatch.
    afterReceipt=async()=>{lose=true;};
    await assert.rejects(create().resumeOutbound(),/lost receipt/);
    const mid=copy(records.get(stateKey));
    assert.equal(mid.pending.operation.operationId,queued.tail[0].operation.operationId);
    assert.ok(mid.pending.proof);
    assert.equal(mid.pending.receipt,null);
    assert.deepEqual(mid.tail,queued.tail.slice(1));
    assert.equal(mid.base.revision,2);
    assert.equal(sent[1],sent[2]);
    lose=false;
    await create().resumeOutbound();
    assert.equal(sent[3],sent[4]);
    assert.equal(sent.length,8);
    assert.equal(f.writes().length,6);
    const final=(await call("activeRouteRead",null)).record;
    assert.equal(final.revision,6);
    assert.deepEqual(final.payload.independentGigs.map(r=>r.gig.id),[edited.id,second.id]);
    assert.equal(final.payload.independentGigs[0].gig.notes,edited.notes);
    assert.deepEqual(final.payload.independentGigs[0].planning,plan);
    assert.equal(final.payload.history.activePlan.days[0].google.routeIds.length,0);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    assert.equal(records.get(stateKey).tail,undefined);

    // Bounded queue: a 64th tail entry never replaces earlier evidence.
    // All already captured actions remain durable; the excess local edit
    // is honestly reported as not acknowledged.
    online=false;
    let old=copy(savedGigs[0]);
    for(let n=0;n<64;n++){
        const next={...old,notes:"bounded "+n};
        savedGigs[0]=next;
        await create().captureGigOwner({kind:"gig",action:"edit",before:old,after:next});
        old=next;
    }
    const bounded=copy(records.get(stateKey));
    assert.equal(bounded.tail.length,63);
    const excess={...old,notes:"over the limit"};
    savedGigs[0]=excess;
    await assert.rejects(create().captureGigOwner({kind:"gig",action:"edit",before:old,after:excess}),
        {code:"ROUTE_DEVICE_QUEUE_LIMIT"});
    assert.deepEqual(records.get(stateKey),bounded);
    assert.equal((await create().localReviewStatus()).localChanged,true);
    online=true;
    for(const remaining of [48,32,16]){
        const batch=await create().resumeOutbound();
        assert.deepEqual(batch,{pending:true,remaining,localChanged:true});
        assert.equal((await create().localReviewStatus()).queuedCount,remaining);
        assert.equal(savedGigs[0].notes,"over the limit");
    }
    const drained=await create().resumeOutbound();
    assert.deepEqual(drained,{pending:false,localChanged:true});
    assert.equal(savedGigs[0].notes,"over the limit");
    assert.equal((await call("activeRouteRead",null)).record.payload.independentGigs[0].gig.notes,"bounded 63");
    assert.equal((await create().receiveNewer()).code,"ROUTE_DEVICE_LOCAL_CHANGED");
    f.backupUnchanged();
});

test("reviewed pristine historical migration and independent address move use actual signed storage and receiving projection",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});



    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const other=added.receipt.idRemap["local-b"];
    map.references.push({localId:"local-b",serverId:other,generation:1});
    const runtime=create();
    const first=gigs.createGig({id:"historical-a",stopId:"local-a",source:"Manual",
        routeIncluded:false,notes:"existing occurrence"},{now:"2026-12-01T12:00:00Z"});
    const second=gigs.createGig({id:"historical-b",stopId:"local-b",source:"Manual",
        routeIncluded:false,notes:"keep unrelated"},{now:"2026-12-02T12:00:00Z"});
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:first.id,serviceMinutes:35},
        {now:"2026-12-01T12:00:00Z"});
    savedGigs=[first,second];savedPlanning=[plan];

    const review=await runtime.inspectPristineMigration();
    assert.equal(review.eligible.length,2);
    assert.equal(review.excluded.length,0);
    assert.equal(sent.length,0);
    assert.equal(records.size,0);
    savedGigs=[{...first,notes:"changed during review"},second];
    await assert.rejects(runtime.joinPristineMigration(review),{code:"ROUTE_DEVICE_REVIEW_CHANGED"});
    assert.equal(records.size,0);
    savedGigs=[first,second];
    await runtime.joinPristineMigration(review);
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    assert.equal(records.get(key).tail.length,1);
    assert.equal(sent.length,0);
    await create().resumeOutbound();
    const seeded=(await call("activeRouteRead",null)).record;
    assert.equal(seeded.revision,2);
    assert.equal(seeded.payload.history.activePlan,null);
    assert.deepEqual(seeded.payload.independentGigs.map(r=>r.gig.id),[first.id,second.id]);
    assert.deepEqual(seeded.payload.independentGigs[0].planning,plan);
    await assert.rejects(runtime.inspectPristineMigration(),{code:"ROUTE_DEVICE_JOINED"});
    const beforeState=copy(records.get(key));

    const moved={...first,stopId:"local-b",notes:"corrected address",updatedAt:"2026-12-07T13:00:00.000Z"};
    savedGigs=[moved,second];
    online=false;
    await create().captureGigOwner({kind:"gig",action:"edit",before:first,after:moved});
    assert.equal(records.get(key).pending.operation.gigIntent.kind,"move");
    assert.equal(records.get(key).pending.operation.gigIntent.before.gig.stopId,f.stopId);
    assert.equal(records.get(key).pending.operation.gigIntent.after.gig.stopId,other);
    online=true;lose=true;
    await assert.rejects(create().resumeOutbound(),/lost receipt/);
    lose=false;
    await create().resumeOutbound();
    assert.equal(sent.at(-1),sent.at(-2));
    const shared=(await call("activeRouteRead",null)).record;
    assert.equal(shared.revision,3);
    assert.equal(shared.payload.independentGigs[0].gig.stopId,other);
    assert.equal(shared.payload.independentGigs[0].gig.createdAt,first.createdAt);
    assert.deepEqual(shared.payload.independentGigs[0].planning,plan);
    assert.deepEqual(shared.payload.independentGigs[1],seeded.payload.independentGigs[1]);

    // Model the acknowledged receiving device with the old local row.
    records.set(key,copy(beforeState));savedGigs=[first,second];
    assert.deepEqual(await create().receiveNewer(),{status:"synced",projected:true});
    assert.deepEqual(savedGigs,[moved,second]);
    assert.deepEqual(savedPlanning,[plan]);
    assert.deepEqual((await create().localReviewStatus()),{joined:true,pending:false,localChanged:false});
    // A routed gig may retain its selection after the entire plan clears.
    // It must remain independent through address edits, unselect and delete.
    const selected={...moved,routeIncluded:true,updatedAt:"2026-12-08T12:00:00.000Z"};
    savedGigs=[selected,second];
    routes.writeRouteHistory(routeStorage,routes.setGigRouteMembership(
        routes.readRouteHistory(routeStorage),selected,true,new Set(["local-a","local-b"])));
    await create().captureRoute();await create().resumeOutbound();
    routes.writeRouteHistory(routeStorage,require("../route-work-clear.js").clearEntireLocalPlan(
        routes.readRouteHistory(routeStorage),new Set(["local-a","local-b"])));
    await create().captureRoute({retainSelection:true});await create().resumeOutbound();
    const beforeMove=(await call("activeRouteRead",null)).record.payload;
    const retained=beforeMove.independentGigs.find(r=>r.gig.id===selected.id);
    assert.equal(retained.gig.routeIncluded,true);
    assert.deepEqual(retained.planning,plan);
    const retainedMove={...selected,stopId:"local-a",notes:"retained selection moved",updatedAt:"2026-12-08T13:00:00.000Z"};
    savedGigs=[retainedMove,second];
    online=false;
    await create().captureGigOwner({kind:"gig",action:"edit",before:selected,after:retainedMove});
    const immutable=copy(records.get(key).pending);
    const unselected={...retainedMove,routeIncluded:false,updatedAt:"2026-12-08T14:00:00.000Z"};
    savedGigs=[unselected,second];
    await create().captureGigOwner({kind:"gig",action:"edit",before:retainedMove,after:unselected});
    assert.deepEqual(records.get(key).pending,immutable);
    assert.equal(records.get(key).tail.length,1);
    online=true;await create().resumeOutbound();
    const afterMove=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(afterMove.history,beforeMove.history);
    const independent=afterMove.independentGigs.find(r=>r.gig.id===selected.id);
    assert.equal(independent.gig.stopId,f.stopId);
    assert.equal(independent.gig.routeIncluded,false);
    assert.deepEqual(independent.planning,plan);
    // Select and clear again, then delete that retained independent identity.
    const retainedAgain={...unselected,routeIncluded:true,updatedAt:"2026-12-08T15:00:00.000Z"};
    savedGigs=[retainedAgain,second];
    routes.writeRouteHistory(routeStorage,routes.setGigRouteMembership(
        routes.readRouteHistory(routeStorage),retainedAgain,true,new Set(["local-a","local-b"])));
    await create().captureRoute();await create().resumeOutbound();
    routes.writeRouteHistory(routeStorage,require("../route-work-clear.js").clearEntireLocalPlan(
        routes.readRouteHistory(routeStorage),new Set(["local-a","local-b"])));
    await create().captureRoute({retainSelection:true});await create().resumeOutbound();
    const beforeDelete=(await call("activeRouteRead",null)).record.payload;
    savedGigs=[second];
    await create().captureGigOwner({kind:"gig",action:"delete",before:retainedAgain,after:null});
    await create().resumeOutbound();
    const afterDelete=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(afterDelete.history,beforeDelete.history);
    assert.deepEqual(afterDelete.independentGigs,[beforeDelete.independentGigs.find(r=>r.gig.id===second.id)]);
    assert.deepEqual(savedPlanning,[plan]);
    // An unjoined device cannot treat the now-established collection as
    // pristine, even when it has a historical local occurrence.
    records.delete(key);
    await assert.rejects(create().inspectPristineMigration(),{code:"ROUTE_DEVICE_JOIN_REMOTE_WORK"});
    assert.equal(f.writes().length,11);
    f.backupUnchanged();
});

test("pristine migration keeps a deliberately cleared workbook export watermark",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});




    const runtime=create(),ids=new Set(["local-a"]);
    const original=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1"]}).history,ids).history;
    const cleared=require("../route-work-clear.js").clearEntireLocalPlan(original,ids);
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(cleared),ids);
    const local=copy(routes.readRouteHistory(routeStorage));
    assert.ok(local.activePlan);
    const gig=gigs.createGig({id:"retained-local",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-01T12:00:00Z"});
    savedGigs=[gig];
    const review=await runtime.inspectPristineMigration();
    assert.equal(review.publishRoute,true);
    await runtime.joinPristineMigration(review);
    await runtime.resumeOutbound();
    const record=(await call("activeRouteRead",null)).record;
    assert.deepEqual(record.payload.history,local);
    assert.equal(record.payload.independentGigs[0].gig.id,gig.id);
    assert.deepEqual(record.payload.generations,{});
    assert.equal(f.writes().length,2);
    f.backupUnchanged();
});

test("signed routed gig move retains workbook work, locked planning, Day and receiving identity",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});




    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const other=added.receipt.idRemap["local-b"];
    map.references.push({localId:"local-b",serverId:other,generation:1});
    const runtime=create(),ids=new Set(["local-a","local-b"]);
    const original=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",ids,
        {"local-a":["WO-1","WO-2"]}).history,ids).history;
    const gig=gigs.createGig({id:"move-routed",stopId:"local-a",routeIncluded:true,
        notes:"before move",expectedPay:20},{now:"2026-12-07T12:00:00Z"});
    savedGigs=[gig];
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:gig.id,serviceMinutes:25,
        assignedDate:"2026-12-07",lockedDay:true},{now:"2026-12-07T12:00:00Z"});
    savedPlanning=[plan];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(
        routes.setGigRouteMembership(original,gig,true,ids)),ids);
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    const previous=copy(records.get(key)),priorHistory=copy(routes.readRouteHistory(routeStorage));
    const moved={...gig,stopId:"local-b",notes:"corrected address",updatedAt:"2026-12-07T13:00:00.000Z"};
    const prepared=routes.prepareRoutedGigMove(priorHistory,gig,moved,{
        now:"2026-12-07T13:00:00.000Z",validIds:ids});
    savedGigs=[moved];
    routes.writeRouteHistory(routeStorage,prepared,ids);
    const movedHistory=copy(routes.readRouteHistory(routeStorage));
    await runtime.captureGigOwner({kind:"gig",action:"edit",before:gig,after:moved});
    const pending=copy(records.get(key).pending);
    assert.deepEqual(pending.operation.transfers,[{id:gig.id,direction:"move"}]);
    // The generic replacement must still reject a changed routed identity.
    const implicit=copy(pending.operation);delete implicit.transfers;
    const invalidProof=await call("activeRouteIntent",{operation:implicit,base:previous.base});
    await assert.rejects(call("activeRouteSave",{operation:implicit,proof:invalidProof}),
        {code:"GIG_SYNC_IDENTITY"});
    await runtime.resumeOutbound();
    const result=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(result.work.gigs,[{...moved,stopId:other}]);
    assert.deepEqual(result.work.planning,[plan]);
    assert.equal(result.history.activePlan.planId,priorHistory.activePlan.planId);
    assert.equal(result.history.activePlan.activeDayId,priorHistory.activePlan.activeDayId);
    for(const slot of ["google","basic"]){
        const route=result.history.activePlan.days[0][slot];
        assert.deepEqual(route.routeIds,[f.stopId,other]);
        assert.deepEqual(route.orderIdsByStopId[f.stopId],["WO-1","WO-2"]);
        assert.deepEqual(route.gigIdsByStopId,{[other]:[gig.id]});
    }
    records.set(key,previous);savedGigs=[gig];
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(priorHistory),ids);
    savedGigs=[{...gig,notes:"local competing edit"}];
    assert.equal((await create().receiveNewer()).code,"ROUTE_DEVICE_LOCAL_CHANGED");
    savedGigs=[gig];
    assert.deepEqual(await create().receiveNewer(),{status:"synced",projected:true});
    assert.deepEqual(savedGigs,[moved]);
    assert.deepEqual(savedPlanning,[plan]);
    assert.deepEqual(copy(routes.readRouteHistory(routeStorage)),movedHistory);
    assert.equal(f.writes().length,3);

    // Defer a routed address move behind another exact offline owner
    // event. The previous history is bound to the queued tip evidence.
    online=false;
    const independentGig=gigs.createGig({id:"offline-independent",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T14:00:00Z"});
    savedGigs=[moved,independentGig];
    await create().captureGigOwner({kind:"gig",action:"create",before:null,after:independentGig});
    const head=copy(records.get(key).pending);
    const movedBack={...moved,stopId:"local-a",updatedAt:"2026-12-07T15:00:00.000Z"};
    const historyBefore=copy(routes.readRouteHistory(routeStorage));
    const back=routes.prepareRoutedGigMove(historyBefore,moved,movedBack,{
        now:"2026-12-07T15:00:00.000Z",validIds:ids});
    savedGigs=[movedBack,independentGig];
    routes.writeRouteHistory(routeStorage,back,ids);
    const event={kind:"gig",action:"edit",before:moved,after:movedBack};
    await assert.rejects(create().captureGigOwner(event),{code:"ROUTE_DEVICE_PENDING"});
    const wrong=copy(historyBefore);wrong.activePlan.revision++;
    await assert.rejects(create().captureGigOwner({...event,beforeHistory:wrong}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.deepEqual(records.get(key).pending,head);
    await create().captureGigOwner({...event,beforeHistory:historyBefore});
    assert.deepEqual(records.get(key).pending,head);
    assert.deepEqual(records.get(key).tail[0].operation.transfers,[{id:gig.id,direction:"move"}]);
    online=true;
    await create().resumeOutbound();
    const final=(await call("activeRouteRead",null)).record.payload;
    assert.equal(final.work.gigs[0].stopId,f.stopId);
    assert.deepEqual(final.independentGigs.map(r=>r.gig.id),[independentGig.id]);
    assert.deepEqual(final.work.planning,[plan]);
    assert.equal(f.writes().length,5);
    f.backupUnchanged();
});

test("uncaptured route recovery requires exact review and every verified dependency",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});




    const runtime=create(),ids=new Set(["local-a"]);
    const h=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1","WO-2"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(h));
    await runtime.joinLocal(await runtime.inspectLocalJoin());
    await runtime.resumeOutbound();
    const prior=copy(routes.readRouteHistory(routeStorage));
    // Model an abrupt restart after a route commit but before queue capture.
    routes.writeRouteHistory(routeStorage,routes.completeActivePlanStop(prior,"local-a",ids,
        "2026-12-07T12:00:00Z"),ids);
    const local=copy(routes.readRouteHistory(routeStorage));
    assert.equal((await create().localReviewStatus()).localChanged,true);
    assert.deepEqual(await create().receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
    const review=await create().inspectUncapturedRoute();
    assert.equal(sent.length,1);
    assert.equal((await create().status()).pending,false);
    const extra=gigs.createGig({id:"uncaptured-gig",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T12:00:00Z"});
    savedGigs=[extra];
    await assert.rejects(create().stageUncapturedRoute(review),{code:"GIG_SYNC_ROUTE_REVIEW"});
    savedGigs=[];
    // Omitting a required identity from an isolated mapping cannot turn
    // a shared route into an empty route or authorize stale dependencies.
    const references=map.references;
    map.references=[];
    await assert.rejects(create().stageUncapturedRoute(review),{code:"ROUTE_DEVICE_GENERATION"});
    map.references=references;
    assert.equal((await create().status()).pending,false);
    assert.deepEqual(copy(routes.readRouteHistory(routeStorage)),local);
    await create().stageUncapturedRoute(review);
    assert.equal(sent.length,1);
    await create().resumeOutbound();
    assert.equal(sent.length,2);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    assert.equal(f.writes().length,2);
    f.backupUnchanged();
});

test("write-ahead route slot recovery and local-only fence survive restart without publishing unapproved work",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const boundaryKey="fixture-route-boundary";
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),
        removeItem:k=>values.delete(k)};
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const gate=()=>createWriterGate({storage:routeStorage,boundaryKey,
        ownsStorage:()=>true,readPending:async()=>false});
    let writerGate=gate();
    await writerGate.start();
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({writerGate,scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});





    const ids=new Set(["local-a"]);
    const original=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1","WO-2"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(original),ids);
    writerGate.markLocalOnly();
    const initialReview=await create().inspectLocalJoin();
    assert.equal(initialReview.boundary.kind,"local-only");
    await create().joinLocal(initialReview);
    assert.equal(writerGate.readBoundary(),null);
    await create().resumeOutbound();
    const old=copy(routes.readRouteHistory(routeStorage));
    const changed=routes.setRouteOptimizationStatus(old,"google","manually_changed",ids);
    // Derive the actual serialized owner result in a separate test
    // storage instance. Simulate interruption before its durable write.
    const scratch=new Map(values);
    const scratchStorage={getItem:k=>scratch.get(k)??null,setItem:(k,v)=>scratch.set(k,v)};
    routes.writeRouteHistory(scratchStorage,changed,ids);
    const nextRaw=scratch.get(routes.STORAGE_KEY);
    writerGate.prepareRouteWrite(routeStorage,routes.STORAGE_KEY,nextRaw);
    assert.equal(writerGate.boundaryState(writerGate.readBoundary()),"prepared");
    writerGate=gate();await writerGate.start();
    assert.deepEqual(await create().recoverRouteWrite(),{pending:false});
    assert.equal(writerGate.readBoundary(),null);
    assert.equal(sent.length,1);

    // Execute the actual route-history owner's pre-write hook.
    // Model process loss after the local write, before asynchronous capture.
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{
        routes.writeRouteHistory(routeStorage,changed,ids,{recordRouteSlot:true});
    }finally{delete globalThis.FMRLocalWorkWriterGate;}
    const b=copy(writerGate.readBoundary());
    assert.equal(b.kind,"route-slot");
    assert.equal(writerGate.boundaryState(b),"committed");
    writerGate=gate();await writerGate.start();
    assert.equal((await create().localReviewStatus()).boundary,"route-slot");
    await assert.rejects(create().captureRoute(),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.deepEqual(await create().recoverRouteWrite(),{pending:true});
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    const pending=copy(records.get(key).pending);
    assert.equal(writerGate.readBoundary(),null);
    assert.equal(sent.length,1);

    // Simulate loss immediately after the queue write, before marker
    // cleanup: exact local digest must identify the already staged save.
    routeStorage.setItem(boundaryKey,JSON.stringify(b));
    writerGate=gate();await writerGate.start();
    assert.deepEqual(await create().recoverRouteWrite(),{pending:true});
    assert.deepEqual(records.get(key).pending,pending);
    await create().resumeOutbound();
    assert.equal(sent.length,2);
    assert.equal(f.writes().length,2);

    // A local-only choice is durable BEFORE the local change, and
    // later ordinary publication cannot include that earlier divergence.
    writerGate.markLocalOnly();
    const prior=copy(routes.readRouteHistory(routeStorage));
    routes.writeRouteHistory(routeStorage,routes.completeActivePlanStop(prior,"local-a",ids,
        "2026-12-07T13:00:00Z"),ids);
    writerGate=gate();await writerGate.start();
    assert.equal((await create().localReviewStatus()).boundary,"local-only");
    assert.deepEqual(await create().receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    await assert.rejects(create().captureRoute({routeWrite:true,coalesceUnsent:true}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.equal(sent.length,2);
    assert.equal(writerGate.readBoundary().kind,"local-only");
    const review=await create().inspectUncapturedRoute();
    assert.equal(review.boundary.kind,"local-only");
    await create().stageUncapturedRoute(review);
    assert.equal(writerGate.readBoundary(),null);
    await create().resumeOutbound();
    assert.equal(sent.length,3);
    assert.equal(f.writes().length,3);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});

    // No pre-action proof for an earlier divergence: neither a no-op
    // notification nor a new exact slot journal can authorize it.
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(old),ids);
    await assert.rejects(create().captureRoute({routeWrite:true}),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    writerGate.prepareRouteWrite(routeStorage,routes.STORAGE_KEY,nextRaw);
    routeStorage.setItem(routes.STORAGE_KEY,nextRaw);
    await assert.rejects(create().recoverRouteWrite(),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.equal(writerGate.readBoundary().kind,"route-slot");
    assert.equal(sent.length,3);
    // The owner explicitly wants to discard the temporary route rather
    // than reconstruct and publish the obsolete slot journal.
    const interrupted=copy(routes.readRouteHistory(routeStorage));
    const clear=require("../route-work-clear.js");
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{
        assert.throws(()=>routes.writeRouteHistory(routeStorage,
            clear.clearEntireLocalPlan(interrupted,ids),ids,{ownerAction:"clear-plan"}),
            {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
        const review=await create().inspectConflict();
        assert.equal(review.pendingId,null);
        assert.deepEqual(review.projection.differences,[]);
        assert.equal(review.local.history.activePlan?.planId,review.projection.target.history.activePlan?.planId);
        assert.deepEqual(review.local.history.pending,review.projection.target.history.pending);
        // No stale confirmation, changed independent work or modified
        // raw journal may use the explicit discard shortcut.
        const savedBoundary=copy(writerGate.readBoundary());
        await assert.rejects(create().discardInterruptedRoute(old),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
        savedGigs=[gigs.createGig({id:"unacknowledged",stopId:"local-a",routeIncluded:false},
            {now:"2026-12-07T14:00:00Z"})];
        await assert.rejects(create().discardInterruptedRoute(interrupted),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
        // Even work present before the slot journal must have been
        // acknowledged; a zero-difference projection alone is not proof.
        const stale=copy(savedBoundary);
        stale.before.gigs=JSON.stringify(savedGigs);
        routeStorage.setItem("fmr_v1_gigs",stale.before.gigs);
        routeStorage.setItem(boundaryKey,JSON.stringify(stale));
        assert.equal(writerGate.boundaryState(writerGate.readBoundary()),"committed");
        await assert.rejects(create().discardInterruptedRoute(interrupted),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
        routeStorage.removeItem("fmr_v1_gigs");
        routeStorage.setItem(boundaryKey,JSON.stringify(savedBoundary));
        savedGigs=[];
        assert.deepEqual(writerGate.readBoundary(),savedBoundary);
        assert.deepEqual(copy(routes.readRouteHistory(routeStorage)),interrupted);
        assert.equal(sent.length,3);
        // Existing conflict review is able to retire the route-only
        // interruption, without uploading the old route.
        const recovered=await create().discardInterruptedRoute(interrupted);
        assert.deepEqual(recovered,copy(routes.readRouteHistory(routeStorage)));
        assert.equal(writerGate.readBoundary(),null);
        assert.equal(sent.length,3);
        routes.writeRouteHistory(routeStorage,clear.clearEntireLocalPlan(recovered,ids),ids,{ownerAction:"clear-plan"});
        await create().recoverRouteWrite();
        await create().resumeOutbound();
        assert.equal(sent.length,4);
        const cleared=routes.readRouteHistory(routeStorage);
        assert.equal(cleared.pending,null);
        assert.equal(cleared.activePlan?.workItems.length??0,0);
        assert.equal(cleared.activePlan?.standaloneStops.length??0,0);
        assert.deepEqual(cleared.google?.routeIds??[],[]);
        assert.deepEqual(cleared.basic?.routeIds??[],[]);
        assert.deepEqual(savedGigs,[]);
        assert.deepEqual(savedPlanning,[]);
    }finally{delete globalThis.FMRLocalWorkWriterGate;}
    f.backupUnchanged();
});

test("single gig and planning write-ahead records recover exact committed rows across restarts",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const boundaryKey="fixture-route-boundary";
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),
        removeItem:k=>values.delete(k)};
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const gate=()=>createWriterGate({storage:routeStorage,boundaryKey,
        ownsStorage:()=>true,readPending:async()=>false});
    let writerGate=gate();
    await writerGate.start();
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({writerGate,scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>gigs.readGigs(routeStorage),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>planning.readPlanningRecords(routeStorage),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});






    const ids=new Set(["local-a"]);
    const history=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",ids,
        {"local-a":["WO-1"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(history),ids);
    await create().joinLocal(await create().inspectLocalJoin());
    await create().resumeOutbound();

    const gig=gigs.createGig({id:"new-occurrence",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T12:00:00Z"});
    const event={kind:"gig",action:"create",before:null,after:gig};
    const raw=JSON.stringify([gig]);
    writerGate.prepareRowWrite(routeStorage,"fmr_v1_gigs",raw,event);
    assert.equal(writerGate.boundaryState(writerGate.readBoundary()),"prepared");
    writerGate=gate();await writerGate.start();
    assert.deepEqual(await create().recoverWorkWrite(),{pending:false});
    assert.equal(writerGate.readBoundary(),null);
    assert.equal(sent.length,1);

    // The actual gig writer records the exact operation before its write.
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{gigs.writeGigs(routeStorage,[gig],ids,{ownerEvent:event});}
    finally{delete globalThis.FMRLocalWorkWriterGate;}
    const boundary=copy(writerGate.readBoundary());
    assert.equal(boundary.kind,"work-row");
    assert.equal(writerGate.canWrite(),false);
    assert.throws(()=>writerGate.assertWrite(routeStorage,routes.STORAGE_KEY),
        {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    writerGate=gate();await writerGate.start();
    online=false;
    await assert.rejects(create().recoverWorkWrite({...event,action:"delete"}),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.deepEqual(await create().recoverWorkWrite(),{pending:true});
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    const head=copy(records.get(key).pending);
    assert.equal(writerGate.readBoundary(),null);

    // Interrupted marker cleanup is identified by the durable queue tip.
    routeStorage.setItem(boundaryKey,JSON.stringify(boundary));
    writerGate=gate();await writerGate.start();
    await create().recoverWorkWrite();
    assert.deepEqual(records.get(key).pending,head);

    // A second explicit owner write is staged behind the first one.
    const plan=planning.createPlanningRecord({kind:"gig",workItemId:gig.id,serviceMinutes:25},
        {now:"2026-12-07T13:00:00Z"});
    const planEvent={kind:"planning",action:"save",workItemKind:"gig",workItemId:gig.id,before:null,after:plan};
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{planning.writePlanningRecords(routeStorage,[plan],{ownerEvent:planEvent});}
    finally{delete globalThis.FMRLocalWorkWriterGate;}
    writerGate=gate();await writerGate.start();
    await create().recoverWorkWrite();
    assert.deepEqual(records.get(key).pending,head);
    assert.equal(records.get(key).tail.length,1);
    online=true;
    await create().resumeOutbound();
    assert.equal((await call("activeRouteRead",null)).record.payload.independentGigs[0].gig.id,gig.id);
    assert.deepEqual((await call("activeRouteRead",null)).record.payload.independentGigs[0].planning,plan);

    // Routed workbook planning has distinct ownership, but uses the same
    // write-ahead boundary and signed route bundle.
    const wbPlan=planning.createPlanningRecord({kind:"workbook",workItemId:"WO-1",serviceMinutes:30},
        {now:"2026-12-07T14:00:00Z"});
    const wbEvent={kind:"planning",action:"save",workItemKind:"workbook",workItemId:"WO-1",before:null,after:wbPlan};
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{planning.writePlanningRecords(routeStorage,[plan,wbPlan],{ownerEvent:wbEvent});}
    finally{delete globalThis.FMRLocalWorkWriterGate;}
    writerGate=gate();await writerGate.start();
    await create().recoverWorkWrite();
    await create().resumeOutbound();
    const shared=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(shared.work.planning,[wbPlan]);
    assert.deepEqual(shared.independentGigs[0].planning,plan);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    assert.equal(f.writes().length,4);
    f.backupUnchanged();
});

test("compound gig membership move and deletion recover exact partial owner writes without replacing pending head",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const boundaryKey="fixture-route-boundary";
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),
        removeItem:k=>values.delete(k)};
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const gate=()=>createWriterGate({storage:routeStorage,boundaryKey,
        ownsStorage:()=>true,readPending:async()=>false});
    let writerGate=gate();
    await writerGate.start();
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({writerGate,scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>gigs.readGigs(routeStorage),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{
                assert.deepEqual(before,gigs.readGigs(routeStorage));
                gigs.writeGigs(routeStorage,after);
            }},
        planningOwner:{readSyncPlanning:()=>planning.readPlanningRecords(routeStorage),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});







    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const other=added.receipt.idRemap["local-b"];
    map.references.push({localId:"local-b",serverId:other,generation:1});
    const ids=new Set(["local-a","local-b"]);
    const initial=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-1"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(initial),ids);
    await create().joinLocal(await create().inspectLocalJoin());
    await create().resumeOutbound();
    const g=gigs.createGig({id:"compound-gig",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T12:00:00Z"});
    const createEvent={kind:"gig",action:"create",before:null,after:g};
    function actual(fn){
        globalThis.FMRLocalWorkWriterGate=writerGate;
        try{return fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}
    }
    async function reopen(){writerGate=gate();await writerGate.start();}
    async function recover(){
        globalThis.FMRLocalWorkWriterGate=writerGate;
        try{return await create().recoverWorkWrite();}
        finally{delete globalThis.FMRLocalWorkWriterGate;}
    }
    function prepare(nextRows,nextHistory,event){
        const prepared=routes.prepareRouteHistoryWrite(routeStorage,nextHistory,ids);
        const rows=gigs.normalizeGigList(nextRows,{validStopIds:ids});
        const marker=writerGate.prepareCompound(JSON.stringify(rows),JSON.stringify(prepared),event);
        return {marker,writers:{
            gigs:()=>gigs.writeGigs(routeStorage,rows,ids),
            history:()=>routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(prepared),ids)
        }};
    }
    actual(()=>gigs.writeGigs(routeStorage,[g],ids,{ownerEvent:createEvent}));
    online=false;
    await recover();
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    const head=copy(records.get(key).pending);
    const selected={...g,routeIncluded:true,updatedAt:"2026-12-07T13:00:00.000Z"};
    const membershipEvent={kind:"gig",action:"membership",before:g,after:selected};
    const history=routes.setGigRouteMembership(routes.readRouteHistory(routeStorage),selected,true,ids);

    // Interruption before either write is not permission to publish.
    const untouched=prepare([selected],history,membershipEvent);
    assert.equal(writerGate.boundaryState(untouched.marker),"prepared");
    await reopen();await recover();
    assert.deepEqual(records.get(key).pending,head);
    assert.equal(writerGate.readBoundary(),null);
    assert.deepEqual(gigs.readGigs(routeStorage),[g]);

    // Interrupt after the first real owner write. Exact bytes for both
    // intended fields remain in the one existing boundary record.
    const staged=prepare([selected],history,membershipEvent);
    assert.throws(()=>actual(()=>writerGate.finishCompound(staged.marker,{
        ...staged.writers,history:()=>{throw Error("interrupted history");}
    })),/interrupted history/);
    assert.equal(writerGate.boundaryState(staged.marker),"partial");
    await reopen();
    assert.equal(writerGate.canWrite(),false);
    // Tamper with the unrelated planning owner: neither recovery nor
    // earlier queue authority may silently acknowledge it.
    const planKey="fmr_work_item_planning_v1";
    const previousPlan=routeStorage.getItem(planKey);
    routeStorage.setItem(planKey,"[]");
    if(previousPlan!=="[]"){
        await assert.rejects(recover(),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
        if(previousPlan===null)routeStorage.removeItem(planKey);else routeStorage.setItem(planKey,previousPlan);
    }
    await recover();
    assert.equal(writerGate.readBoundary(),null);
    assert.deepEqual(records.get(key).pending,head);
    assert.deepEqual(records.get(key).tail[0].operation.transfers,[{id:g.id,direction:"in"}]);

    // Move a routed gig while two earlier offline actions are pending.
    const prior=copy(routes.readRouteHistory(routeStorage));
    const moved={...selected,stopId:"local-b",updatedAt:"2026-12-07T14:00:00.000Z"};
    const move=prepare([moved],routes.prepareRoutedGigMove(prior,selected,moved,{
        now:moved.updatedAt,validIds:ids}),{kind:"gig",action:"edit",before:selected,after:moved,beforeHistory:prior});
    assert.throws(()=>actual(()=>writerGate.finishCompound(move.marker,{
        ...move.writers,history:()=>{throw Error("interrupted move");}
    })),/interrupted move/);
    await reopen();await recover();
    assert.equal(records.get(key).tail.length,2);
    assert.deepEqual(records.get(key).tail[1].operation.transfers,[{id:g.id,direction:"move"}]);
    assert.deepEqual(records.get(key).pending,head);
    // Exact deletion of the routed occurrence, retaining address/workbook.
    const deletion=prepare([],routes.setGigRouteMembership(routes.readRouteHistory(routeStorage),moved,false,ids),
        {kind:"gig",action:"delete",before:moved,after:null});
    assert.throws(()=>actual(()=>writerGate.finishCompound(deletion.marker,{
        ...deletion.writers,history:()=>{throw Error("interrupted deletion");}
    })),/interrupted deletion/);
    await reopen();await recover();
    assert.equal(records.get(key).tail.length,3);
    assert.deepEqual(records.get(key).tail[2].operation.transfers,[{id:g.id,direction:"delete"}]);
    assert.deepEqual(records.get(key).pending,head);
    online=true;await create().resumeOutbound();
    const payload=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(payload.independentGigs,[]);
    assert.deepEqual(payload.work.gigs,[]);
    assert.deepEqual(payload.history.activePlan.days[0].google.orderIdsByStopId[f.stopId],["WO-1"]);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    assert.equal(f.writes().length,6); // one address + seed + four exact saves

    // Bulk clear uses the same single marker and preserves the gig itself.
    const retained=gigs.createGig({id:"retained-gig",stopId:"local-a",routeIncluded:false},
        {now:"2026-12-07T16:00:00Z"});
    actual(()=>gigs.writeGigs(routeStorage,[retained],ids,{ownerEvent:{
        kind:"gig",action:"create",before:null,after:retained}}));
    await recover();await create().resumeOutbound();
    const attached={...retained,routeIncluded:true,updatedAt:"2026-12-07T17:00:00.000Z"};
    const attach=prepare([attached],routes.setGigRouteMembership(routes.readRouteHistory(routeStorage),attached,true,ids),
        {kind:"gig",action:"membership",before:retained,after:attached});
    actual(()=>writerGate.finishCompound(attach.marker,attach.writers));
    await recover();await create().resumeOutbound();
    const unselected={...attached,routeIncluded:false,updatedAt:"2026-12-07T18:00:00.000Z"};
    const clear=prepare([unselected],require("../route-work-clear.js").clearManualGigRouteWork(
        routes.readRouteHistory(routeStorage),ids).history,{kind:"route",action:"clear-manual-work"});
    assert.throws(()=>actual(()=>writerGate.finishCompound(clear.marker,{
        ...clear.writers,history:()=>{throw Error("interrupted bulk clear");}
    })),/interrupted bulk clear/);
    await reopen();await recover();await create().resumeOutbound();
    const final=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(final.work.gigs,[]);
    assert.equal(final.independentGigs[0].gig.id,retained.id);
    assert.equal(final.independentGigs[0].gig.routeIncluded,false);
    assert.deepEqual(final.history.activePlan.days[0].google.orderIdsByStopId[f.stopId],["WO-1"]);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    assert.equal(f.writes().length,9);

    // Keep an earlier authorized queue head immutable while a separate
    // local-only compound transition is recovered. It must never be staged.
    online=false;
    actual(()=>routes.writeVerifiedPendingWorkbookRoute(routeStorage,["local-a"],
        "2026-12-09T12:00:00Z",ids,{"local-a":["WO-NEW"]},null,"2026-12-09",
        {ownerAction:"workbook-pending"}));
    globalThis.FMRLocalWorkWriterGate=writerGate;
    try{await create().recoverRouteWrite();}finally{delete globalThis.FMRLocalWorkWriterGate;}
    const priorQueued=copy(records.get(key));
    writerGate.markLocalOnly();
    const priorRoute=routes.readRouteHistory(routeStorage);
    const localSelected={...unselected,routeIncluded:true,updatedAt:"2026-12-09T15:00:00.000Z"};
    const localEvent={kind:"gig",action:"membership",before:unselected,after:localSelected};
    const localChange=prepare([localSelected],routes.setGigRouteMembership(priorRoute,localSelected,true,ids),localEvent);
    assert.equal(localChange.marker.localOnly,true);
    assert.throws(()=>actual(()=>writerGate.finishCompound(localChange.marker,{
        ...localChange.writers,history:()=>{throw Error("interrupted local-only membership");}
    })),/interrupted local-only membership/);
    assert.equal(writerGate.boundaryState(localChange.marker),"partial");
    await reopen();
    await assert.rejects(create().recoverWorkWrite({kind:"route",action:"clear-manual-work"}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    await recover();
    assert.deepEqual(writerGate.readBoundary(),{version:1,kind:"local-only"});
    assert.deepEqual(records.get(key),priorQueued);
    assert.deepEqual(gigs.readGigs(routeStorage),[localSelected]);
    assert.deepEqual(routes.readRouteHistory(routeStorage).pending,priorRoute.pending);
    assert.equal(f.writes().length,9);
    online=true;
    assert.equal((await create().resumeOutbound()).localChanged,true);
    assert.equal(f.writes().length,10);
    const stillRemote=(await call("activeRouteRead",null)).record.payload;
    assert.deepEqual(stillRemote.work.gigs,[]);
    assert.equal(stillRemote.independentGigs[0].gig.routeIncluded,false);
    assert.deepEqual(await create().receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.deepEqual(writerGate.readBoundary(),{version:1,kind:"local-only"});
    f.backupUnchanged();
});

test("explicit route-owner history and compound Day assignment recover in order after restart",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js"),library=require("../manual-work-library.js");
    const f=fixture({routeGuard:true}),ws={authorizeActiveRoute:async(actor,credential)=>({...actor,role:"owner",deviceId:credential.deviceId,
        grantSubject:scope.subject,version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins})};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const service=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const ctx={actor:{environment:"candidate",...scope},credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const call=(kind,input)=>service.handle(kind,{...ctx,input});
    const map={workspaceEpoch:f.addresses.epoch,references:[{localId:"local-a",serverId:f.stopId,generation:1}]};
    const records=new Map(),values=new Map(),sent=[];
    const boundaryKey="fixture-route-boundary";
    const routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),
        removeItem:k=>values.delete(k)};
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const gate=()=>createWriterGate({storage:routeStorage,boundaryKey,
        ownsStorage:()=>true,readPending:async()=>false});
    let writerGate=gate();
    await writerGate.start();
    let savedGigs=[],savedPlanning=[],online=true,lose=false;
    let afterReceipt=null;
    const copy=v=>JSON.parse(JSON.stringify(v));
    const create=()=>createUnifiedWorkRuntime({writerGate,scope:{environment:"candidate",...scope,deviceId},
        addressController:{withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(map);}},
        transport:{read:()=>call("activeRouteRead",null),
            retireDeletedReferences:()=>call("activeRouteRetire",{}),
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:async(operation,proof)=>{sent.push(JSON.stringify({operation,proof}));
                const result=await call("activeRouteSave",{operation,proof});if(lose)throw Error("lost receipt");return result;}},
        store:{read:async k=>copy(records.get(k)??null),replace:async(k,v)=>{
            records.set(k,copy(v));
            if(v?.pending?.receipt&&afterReceipt){
                const next=afterReceipt;
                afterReceipt=null;
                await next();
            }
        },
        replacePair:async(k1,v1,k2,v2)=>{
            records.set(k1,copy(v1));
            records.set(k2,copy(v2));
        }},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage,
        gigOwner:{readSyncGigs:()=>gigs.readGigs(routeStorage),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{
                assert.deepEqual(before,gigs.readGigs(routeStorage));
                gigs.writeGigs(routeStorage,after);
            },
            verifyScheduledLocal:b=>{assert.ok(ids.has(JSON.parse(b.after.gigs).find(g=>g.id===b.event.gigId).stopId));return true;},
            applySyncScheduledLibrary:(before,after)=>{
                assert.equal(routeStorage.getItem(library.MANUAL_WORK_STORAGE_KEY),before);
                library.writeManualWork(routeStorage,library.parseManualWorkRecord(after));
            }},
        planningOwner:{readSyncPlanning:()=>planning.readPlanningRecords(routeStorage),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,planning.readPlanningRecords(routeStorage));
            planning.writePlanningRecords(routeStorage,after);}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>online});








    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const other=added.receipt.idRemap["local-b"];
    map.references.push({localId:"local-b",serverId:other,generation:1});
    const ids=new Set(["local-a","local-b"]);
    const day={routeDate:"2026-12-07",departureTime:"08:00",
        preferredFinishTime:"10:00",homeByTime:"12:00",timeZone:"America/Chicago"};
    const initial=routes.startPendingRoute(routes.stageWorkbookRoute(
        routes.normalizeRouteHistory(null),["local-a"],"2026-12-06T12:00:00Z",
        ids,{"local-a":["WO-OLD"]}).history,ids).history;
    routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(initial),ids);
    await create().joinLocal(await create().inspectLocalJoin());
    await create().resumeOutbound();
    const prior=copy(routes.readRouteHistory(routeStorage));
    const key=[...records.keys()].find(k=>k.startsWith("active-route-device:"));
    function actual(fn){
        globalThis.FMRLocalWorkWriterGate=writerGate;
        try{return fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}
    }
    async function reopen(){writerGate=gate();await writerGate.start();}
    async function recover(kind){
        globalThis.FMRLocalWorkWriterGate=writerGate;
        try{return await (kind==="plan"?create().recoverWorkWrite():create().recoverRouteWrite());}
        finally{delete globalThis.FMRLocalWorkWriterGate;}
    }
    online=false;
    // Actual verified workbook pending owner preserves the old active plan.
    actual(()=>routes.writeVerifiedPendingWorkbookRoute(routeStorage,["local-a","local-b"],
        "2026-12-07T12:00:00Z",ids,{"local-a":["WO-A"],"local-b":["WO-B"]},null,
        day.routeDate,{ownerAction:"workbook-pending"}));
    assert.equal(writerGate.readBoundary().action,"workbook-pending");
    assert.deepEqual(routes.readRouteHistory(routeStorage).activePlan,prior.activePlan);
    await reopen();
    await assert.rejects(async()=>create().recoverRouteWrite({kind:"route",action:"complete-stop"}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    await recover();
    const head=copy(records.get(key).pending);
    assert.equal(head.operation.payload.history.pending.routeIds.length,2);
    assert.deepEqual(head.operation.payload.history.activePlan.workItems.map(w=>w.workItemId),["WO-OLD"]);

    // Explicit start is a separate durable action, not implicit receipt.
    actual(()=>routes.writeRouteHistory(routeStorage,routes.startPendingRoute(
        routes.readRouteHistory(routeStorage),ids,day).history,ids,{ownerAction:"workbook-start"}));
    await reopen();await recover();
    assert.deepEqual(records.get(key).pending,head);
    assert.equal(records.get(key).tail[0].operation.payload.history.pending,null);
    assert.equal(records.get(key).tail[0].operation.payload.history.activePlan.workItems.length,2);

    // Actual Day assignment producer prepares planning + route before
    // either write. Interrupt between those two owner writes.
    const days=require("../route-plan-days.js"),current=routes.readRouteHistory(routeStorage);
    const contexts=days.buildDayContexts(day,2),assignment={"local-a":day.routeDate,"local-b":"2026-12-08"};
    const assigned=days.upsertPlanningAssignments([],current.activePlan,assignment,
        {now:"2026-12-07T13:00:00.000Z"});
    const plan=days.planFromAssignments({plan:current.activePlan,dayContexts:contexts,
        assignmentByStopId:assignment,activeRouteDate:day.routeDate,replaceIdentity:true,
        identitySeed:"compound-day-fixture",now:"2026-12-07T13:00:00.000Z"});
    const prepared=routes.prepareRouteHistoryWrite(routeStorage,
        {version:current.version,activePlan:plan,pending:current.pending},ids);
    const marker=writerGate.preparePlan(JSON.stringify(assigned),JSON.stringify(prepared));
    assert.throws(()=>actual(()=>writerGate.finishCompound(marker,{
        planning:()=>planning.writePlanningRecords(routeStorage,assigned),
        history:()=>{throw Error("interrupted Day assignment");}
    })),/interrupted Day assignment/);
    assert.equal(writerGate.boundaryState(marker),"partial");
    await reopen();await recover("plan");
    assert.deepEqual(records.get(key).pending,head);
    assert.equal(records.get(key).tail[1].operation.payload.history.activePlan.days.length,2);
    assert.deepEqual(planning.readPlanningRecords(routeStorage),assigned);

    actual(()=>routes.writeRouteHistory(routeStorage,routes.completeActivePlanStop(
        routes.readRouteHistory(routeStorage),"local-a",ids,"2026-12-07T14:00:00Z"),ids,
        {ownerAction:"complete-stop"}));
    await reopen();await recover();
    assert.deepEqual(records.get(key).pending,head);
    assert.equal(records.get(key).tail.length,3);
    online=true;await create().resumeOutbound();
    const payload=(await call("activeRouteRead",null)).record.payload;
    assert.equal(payload.history.pending,null);
    assert.equal(payload.history.activePlan.days.length,2);
    assert.equal(payload.history.activePlan.days[0].completedWorkItems[0].workItemId,"WO-A");
    assert.deepEqual(payload.history.activePlan.days[1].google.routeIds,[other]);
    assert.deepEqual(payload.work.planning,assigned);
    assert.equal(f.writes().length,6);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    // A background export behind an immutable offline head must stay local
    // across restart. Later explicit actions cannot borrow its authority.
    online=false;
    actual(()=>routes.writeVerifiedPendingWorkbookRoute(routeStorage,["local-a"],
        "2026-12-08T12:00:00Z",ids,{"local-a":["WO-NEXT"]},null,
        "2026-12-08",{ownerAction:"workbook-pending"}));
    await recover();
    const queued=copy(records.get(key).pending);
    const activeBefore=copy(routes.readRouteHistory(routeStorage).activePlan);
    const beforeCount=f.writes().length;
    actual(()=>routes.writeVerifiedPendingWorkbookRoute(routeStorage,["local-b"],
        "2026-12-09T12:00:00Z",ids,{"local-b":["WO-BACKGROUND"]},null,
        "2026-12-09",{localOnly:true}));
    assert.equal(writerGate.readBoundary().kind,"local-only");
    assert.deepEqual(routes.readRouteHistory(routeStorage).activePlan,activeBefore);
    await reopen();
    await assert.rejects(create().captureRoute({routeWrite:true,ownerAction:"workbook-pending"}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.deepEqual(records.get(key).pending,queued);
    assert.equal(f.writes().length,beforeCount);
    online=true;
    assert.equal((await create().resumeOutbound()).localChanged,true);
    assert.equal(f.writes().length,beforeCount+1);
    assert.equal(writerGate.readBoundary().kind,"local-only");
    assert.deepEqual(await create().receiveNewer(),{status:"review",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    const reviewed=await create().inspectUncapturedRoute();
    await create().stageUncapturedRoute(reviewed);
    assert.equal(writerGate.readBoundary(),null);
    await create().resumeOutbound();
    assert.equal(f.writes().length,beforeCount+2);
    assert.deepEqual(routes.readRouteHistory(routeStorage).activePlan,activeBefore);
    assert.deepEqual(routes.readRouteHistory(routeStorage).pending.orderIdsByStopId,{"local-b":["WO-BACKGROUND"]});
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    // Scheduled creation is a third local owner in the same compound
    // journal. Recovery must finish the exact due cycle before capture.
    const stamp="2026-12-09T15:00:00.000Z",date="2026-12-09";
    // Start the newer pending route first: scheduling a new occurrence
    // at an already completed workbook stop is a separate route boundary.
    actual(()=>routes.writeRouteHistory(routeStorage,routes.startPendingRoute(
        routes.readRouteHistory(routeStorage),ids,{...day,routeDate:date}).history,ids,{ownerAction:"workbook-start"}));
    await recover();await create().resumeOutbound();
    const initialLibrary=library.upsertRepeatTemplate(library.normalizeLibrary({properties:[{
        propertyId:"scheduled-property",address:"Fixture address",archived:false,updatedAt:stamp
    }],templates:[]}),"scheduled-property",{
        source:"HNP",expectedPay:18,notes:"repeat",recurrenceCount:30,recurrenceUnit:"days",nextDueDate:date
    },{now:stamp,idFactory:()=>"scheduled-template"});
    library.writeManualWork(routeStorage,initialLibrary);
    online=false;
    actual(()=>routes.writeVerifiedPendingWorkbookRoute(routeStorage,["local-a"],
        "2026-12-10T12:00:00Z",ids,{"local-a":["WO-QUEUED"]},null,
        "2026-12-10",{ownerAction:"workbook-pending"}));
    await recover();
    const immutable=copy(records.get(key).pending);
    const count=f.writes().length;
    const scheduledGig=gigs.createGig({stopId:"local-a",source:"HNP",expectedPay:18,notes:"repeat",
        workOrderId:"",routeIncluded:true,dueDate:date,completedDate:null},{now:stamp,idFactory:()=>"scheduled-occurrence"});
    const beforeHistory=routes.readRouteHistory(routeStorage);
    const nextHistory=routes.prepareRouteHistoryWrite(routeStorage,
        routes.setGigRouteMembership(beforeHistory,scheduledGig,true,ids),ids,{timestamp:stamp});
    const nextLibrary=library.advanceTemplateDue(initialLibrary,"scheduled-template",date,{now:stamp});
    const scheduled=writerGate.prepareScheduled(JSON.stringify([scheduledGig]),JSON.stringify(nextHistory),
        JSON.stringify(nextLibrary),{kind:"route",action:"scheduled-gig",templateId:"scheduled-template",
            gigId:scheduledGig.id,at:stamp,date});
    // Interruption after gig and route writes, before the template write.
    assert.throws(()=>actual(()=>writerGate.finishCompound(scheduled,{
        gigs:()=>gigs.writeGigs(routeStorage,[scheduledGig]),
        history:()=>routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(nextHistory),ids),
        library:()=>{throw Error("interrupted recurring template");}
    })),/interrupted recurring template/);
    assert.equal(writerGate.boundaryState(scheduled),"partial");
    assert.equal(library.readManualWork(routeStorage).templates[0].nextDueDate,date);
    await reopen();
    await assert.rejects(create().recoverWorkWrite({kind:"route",action:"complete-stop"}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    await assert.rejects(create().captureRoute({ownerAction:"complete-stop"}),
        {code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
    assert.deepEqual(records.get(key).pending,immutable);
    assert.equal(f.writes().length,count);
    await recover("plan");
    assert.equal(writerGate.readBoundary(),null);
    assert.deepEqual(records.get(key).pending,immutable);
    const staged=copy(records.get(key).tail[0]);
    assert.equal(staged.operation.payload.work.gigs[0].id,scheduledGig.id);
    assert.equal(library.readManualWork(routeStorage).templates[0].nextDueDate,"2027-01-08");
    assert.equal(gigs.readGigs(routeStorage).length,1);
    assert.deepEqual(routes.readRouteHistory(routeStorage).pending,beforeHistory.pending);
    // Simulate a restart after queue commit but before marker deletion.
    routeStorage.setItem(boundaryKey,JSON.stringify(scheduled));
    await reopen();await recover("plan");
    assert.deepEqual(records.get(key).pending,immutable);
    assert.deepEqual(records.get(key).tail,[staged]);
    assert.equal(gigs.readGigs(routeStorage).length,1);
    online=true;await create().resumeOutbound();
    assert.equal(f.writes().length,count+2);
    const published=(await call("activeRouteRead",null)).record.payload;
    assert.equal(published.work.gigs[0].id,scheduledGig.id);
    assert.equal(published.work.gigs[0].dueDate,date);
    assert.equal(Object.hasOwn(published,"library"),false);
    assert.deepEqual(await create().localReviewStatus(),{joined:true,pending:false,localChanged:false});
    f.backupUnchanged();
});

test("verified address retirement reconciles two devices without accepting unrelated local edits",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createWorkspaceBusiness}=require("../fmr-workspace-business.js");
    const {createConfiguredUnified}=require("../fmr-active-route-runtime.js");
    const gateApi=require("../fmr-local-work-writer-gate.js");
    const unified=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const clear=require("../route-work-clear.js");
    const f=fixture({routeGuard:true});
    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const second=added.receipt.idRemap["local-b"];
    const approved=new Set();
    const ws={authorizeBusiness:async()=>{throw Error("wrong authorization owner");},
        authorizeActiveRoute:async(actor,credential)=>{
            assert.ok(approved.has(credential.deviceId));
            return {...actor,role:"owner",deviceId:credential.deviceId,grantSubject:scope.subject,
                version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins};
        }};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const activeRoute=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const business=createWorkspaceBusiness({workspaceId:scope.workspaceId,workspaceStore:ws,operations:{},activeRoute,
        sharedSync:{handle:async(method)=>{assert.equal(method,"GET");return f.addressStorage.read(f.addressAuth);}}});
    const paths={activeRouteRead:["GET",""],activeRouteIntent:["POST","/intent"],
        activeRouteSave:["POST",""],activeRouteRetire:["POST","/retire"]};
    async function device(name){
        const ownScope={environment:"candidate",...scope,deviceId:randomUUID()};
        approved.add(ownScope.deviceId);
        const localIds=[name+"-a",name+"-b"],ids=new Set(localIds);
        const mapping={workspaceEpoch:f.addresses.epoch,references:[
            {localId:localIds[0],serverId:f.stopId,generation:1},
            {localId:localIds[1],serverId:second,generation:1}]};
        let evidence=null,online=true;
        const records=new Map(),values=new Map();
        const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
        const read=()=>routes.readRouteHistory(storage);
        const readGigs=()=>gigs.readGigs(storage),readPlans=()=>planning.readPlanningRecords(storage);
        const store={read:async k=>structuredClone(records.get(k)??null),
            replace:async(k,v)=>records.set(k,structuredClone(v)),
            replacePair:async(k1,v1,k2,v2)=>{records.set(k1,structuredClone(v1));records.set(k2,structuredClone(v2));}};
        const ctx={actor:{environment:"candidate",...scope},credential:{deviceId:ownScope.deviceId,secret:"fixture"},
            sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>online};
        const call=async(kind,input)=>{
            assert.equal(online,true);
            const [method,path]=paths[kind];
            return business.handle("/workspace-auth/business/active-route"+path,method,{...ctx,input});
        };
        const root={crypto:webcrypto,localStorage:storage,navigator:{locks:{request:(_n,_o,fn)=>fn()}},
            FMRStartup:{ownsStorage:()=>true},
            FMRRouteConnection:{sharedScope:()=>ownScope,canUseLocal:()=>true,isConnected:()=>online,request:call},
            FMRLocalWorkWriterGuard:gateApi,FMRUnifiedWorkRuntime:unified,FMRSharedSyncQueue:{createIndexedDBStore:()=>store},
            FMRRouteBridge:{canProjectActiveRoute:()=>true,isCurrentRoutePlanning:()=>true,
                refreshProjectedRoute:h=>JSON.stringify(h)===JSON.stringify(read()),timingContextForDay:()=>null},
            FMRManualGigs:{readSyncGigs:readGigs,canProjectSyncGigs:()=>true,
                applySyncGigs:(before,after)=>{assert.deepEqual(before,readGigs());gigs.writeGigs(storage,after,ids);}},
            FMRWorkItemPlanningRuntime:{readSyncPlanning:readPlans,
                applySyncPlanning:(before,after)=>{assert.deepEqual(before,readPlans());planning.writePlanningRecords(storage,after);}}};
        const addressController={withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(mapping,evidence);}};
        const mounted=await createConfiguredUnified({root,addressController,enabled:true});
        async function run(fn){
            globalThis.FMRLocalWorkWriterGate=mounted.writerGate;
            try{return await fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}
        }
        const write=h=>routes.writeRouteHistory(storage,h,ids);
        return {mounted,runtime:mounted.runtime,run,write,read,readGigs,readPlans,storage,localIds,ids,call,
            online:v=>{online=v;},
            checkpoint:()=>structuredClone({records:[...records],values:[...values]}),
            restoreFixtureCheckpoint:checkpoint=>{
                // Test-only rewind for the negative pending-edit branch;
                // never an application recovery operation.
                records.clear();values.clear();
                for(const [k,v] of structuredClone(checkpoint.records))records.set(k,v);
                for(const [k,v] of structuredClone(checkpoint.values))values.set(k,v);
            },
            hideEvidence:()=>{const old=evidence;evidence=null;return()=>{evidence=old;};},
            addFreshGeneration:(id,generation)=>{
                const localId=name+"-fresh-"+generation;
                assert.ok(!mapping.references.some(r=>r.serverId===id));
                ids.add(localId);mapping.references.push({localId,serverId:id,generation});
                return localId;
            },
            retireLocal:(record,id)=>{
                const ref=mapping.references.find(r=>r.serverId===id);
                assert.ok(ref);assert.equal(record.stops[id],undefined);
                const tomb=Object.values(record.tombstones).find(t=>t.id===id&&t.generation===ref.generation);
                assert.ok(tomb);
                // Actual existing local route/gig removal logic, with
                // the verified canonical tombstone and mapping outcome.
                write(clear.removeSelectedStops(read(),[ref.localId]));
                gigs.writeGigs(storage,readGigs().filter(g=>g.stopId!==ref.localId));
                ids.delete(ref.localId);mapping.references=mapping.references.filter(r=>r.serverId!==id);
                evidence={retired:[{serverId:id,generation:tomb.generation}]};
            }};
    }
    const a=await device("laptop"),b=await device("phone");
    try{
        const [aa,ab]=a.localIds;
        const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[aa,ab],
            "2026-12-07T12:00:00Z",a.ids,{[aa]:["WO-1"],[ab]:["WO-2"]}).history;
        const removed=gigs.createGig({id:"retired-fixture-gig",stopId:aa,routeIncluded:true},
            {now:"2026-12-07T12:00:00Z"});
        const retained=gigs.createGig({id:"retained-fixture-gig",stopId:ab,routeIncluded:true,notes:"unchanged"},
            {now:"2026-12-07T12:00:00Z"});
        const retainedPlan=planning.createPlanningRecord({kind:"gig",workItemId:retained.id,serviceMinutes:25},
            {now:"2026-12-07T12:00:00Z"});
        await a.run(async()=>{
            gigs.writeGigs(a.storage,[removed,retained],a.ids);
            planning.writePlanningRecords(a.storage,[retainedPlan]);
            let history=routes.startPendingRoute(pending,a.ids).history;
            for(const g of [removed,retained])history=routes.setGigRouteMembership(history,g,true,a.ids);
            a.write(history);
            await a.runtime.joinLocal(await a.runtime.inspectLocalJoin());
            await a.runtime.resumeOutbound();
        });
        await b.run(async()=>{const r=await b.runtime.inspectOperator();await b.runtime.apply(r.projection);});
        assert.equal(b.readGigs().length,2);
        const beforeDelete=b.checkpoint();
        // A separate, unacknowledged edit must not be absorbed by a deletion.
        b.online(false);
        await b.run(async()=>{
            const old=b.readGigs().find(g=>g.id===retained.id);
            const edited={...old,notes:"queued offline edit",updatedAt:"2026-12-07T13:00:00.000Z"};
            const e={kind:"gig",action:"edit",before:old,after:edited};
            gigs.writeGigs(b.storage,b.readGigs().map(g=>g.id===edited.id?edited:g),b.ids,{ownerEvent:e});
            const staged=await b.mounted.events.notify(e);
            assert.equal(staged.status,"offline",JSON.stringify(staged));
        });
        const pendingState=b.checkpoint().records;
        b.online(true);
        const base=(await f.addressStorage.read(f.addressAuth)).record;
        const id=f.stopId,revision=Math.max(...["identity","pin","label","source","notes"].map(k=>base.stops[id][k].revision));
        await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:base.epoch,baseRevision:base.revision,
            operationId:randomUUID(),changes:[{kind:"delete",id,generation:base.stops[id].generation,baseRecordRevision:revision}]});
        const deleted=(await f.addressStorage.read(f.addressAuth)).record;
        await a.run(()=>a.retireLocal(deleted,id));
        // Without tombstone evidence, even the exact local removal is review-only.
        const showEvidence=a.hideEvidence();
        assert.deepEqual(await a.run(()=>a.mounted.refresh()),{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
        showEvidence();
        const ra=await a.run(()=>a.mounted.refresh());
        assert.equal(ra.status,"synced",JSON.stringify(ra));
        const remote=(await a.call("activeRouteRead")).record.payload;
        assert.ok(!Object.hasOwn(remote.generations,id));assert.equal(remote.generations[second],1);
        assert.deepEqual(remote.work.gigs.map(g=>g.id),[retained.id]);
        // The pending device must retain both its edit and exact queue bytes.
        await b.run(()=>b.retireLocal(deleted,id));
        const blocked=await b.run(()=>b.mounted.refresh());
        assert.ok(["paused","review"].includes(blocked.status),JSON.stringify(blocked));
        assert.deepEqual(b.checkpoint().records,pendingState);
        assert.equal(b.readGigs()[0].notes,"queued offline edit");
        // Reset only fixture state to exercise the other clean receiver
        // starting from the same acknowledged checkpoint.
        b.restoreFixtureCheckpoint(beforeDelete);
        // Existing address owner had already removed the mapping; reproduce
        // its exact work removal from the saved pre-deletion fixture.
        await b.run(()=>{
            b.write(clear.removeSelectedStops(b.read(),[b.localIds[0]]));
            gigs.writeGigs(b.storage,b.readGigs().filter(g=>g.stopId!==b.localIds[0]));
        });
        const good=b.readGigs();
        await b.run(()=>gigs.writeGigs(b.storage,good.map(g=>({...g,notes:"unrelated local edit"}))));
        assert.deepEqual(await b.run(()=>b.mounted.refresh()),{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
        assert.equal(b.readGigs()[0].notes,"unrelated local edit");
        await b.run(()=>gigs.writeGigs(b.storage,good));
        const rb=await b.run(()=>b.mounted.refresh());
        assert.equal(rb.status,"synced",JSON.stringify(rb));
        for(const d of [a,b]){
            assert.deepEqual(d.read().google.routeIds,[d.localIds[1]]);
            assert.deepEqual(d.read().basic.routeIds,[d.localIds[1]]);
            assert.deepEqual(d.readGigs().map(g=>g.id),[retained.id]);
            assert.equal(d.readGigs()[0].notes,"unchanged");
            assert.deepEqual(d.readPlans(),[retainedPlan]);
            assert.deepEqual(await d.run(()=>d.mounted.refresh()),{status:"unchanged"});
        }
        assert.equal(f.writes().filter(id=>id===fileId).length,2);
        // Reuse the real canonical re-add owner. Each device's already
        // reconciled address mapping binds only the new generation.
        const tomb=deleted.tombstones[id+":1"];
        await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:deleted.epoch,
            baseRevision:deleted.revision,operationId:randomUUID(),changes:[{
                kind:"readd",id,generation:1,deletedRevision:tomb.deletedRevision,...addressFields,
                notes:"fresh assignment"}]});
        const readded=(await f.addressStorage.read(f.addressAuth)).record;
        assert.equal(readded.stops[id].generation,2);
        const anew=a.addFreshGeneration(id,2),bnew=b.addFreshGeneration(id,2);
        // Exact prior-generation route writes must still fail on the
        // trusted server even when the canonical address ID is reused.
        const latest=await a.call("activeRouteRead");
        const stale={schemaVersion:1,epoch:latest.record.epoch,baseRevision:latest.record.revision,
            operationId:latest.record.revision+":"+randomUUID(),payload:{
                ...latest.record.payload,generations:{...latest.record.payload.generations,[id]:1},
                history:routes.stageWorkbookRoute(latest.record.payload.history,[id],
                    "2026-12-09T12:00:00Z",new Set([id,second]),{[id]:["WO-1"]}).history}};
        const staleProof=await a.call("activeRouteIntent",{operation:stale,base:latest.base});
        await assert.rejects(a.call("activeRouteSave",{operation:stale,proof:staleProof}),
            {code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
        assert.equal(f.writes().filter(x=>x===fileId).length,2);
        await a.run(async()=>{
            routes.writeVerifiedPendingWorkbookRoute(a.storage,[anew],"2026-12-09T13:00:00Z",
                a.ids,{[anew]:["WO-FRESH"]},null,"2026-12-09",{ownerAction:"workbook-pending"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"workbook-pending"})).status,"synced");
        });
        const received=await b.run(()=>b.mounted.refresh());
        assert.equal(received.status,"synced",JSON.stringify(received));
        assert.deepEqual(b.read().pending.orderIdsByStopId,{[bnew]:["WO-FRESH"]});
        assert.deepEqual(b.read().google.routeIds,[b.localIds[1]]);
        assert.deepEqual(b.readGigs().map(g=>g.id),[retained.id]);
        assert.equal((await b.call("activeRouteRead")).record.payload.generations[id],2);
        assert.equal(f.writes().filter(x=>x===fileId).length,3);
        f.backupUnchanged();
        console.log("Verified exact retirement on both devices; missing evidence and unrelated changes rejected; pending queue preserved; unrelated work and backup unchanged.");
    }finally{a.mounted.dispose();b.mounted.dispose();}
});

// Exercise both immutable source variants; all readers and recovery
// owners are identical, and only the creation capability differs.
function deletionWriterVariant(originate){
    const fs=require("node:fs"),Module=require("node:module");
    const file=require.resolve("../fmr-local-work-writer-gate.js");
    const source=fs.readFileSync(file,"utf8");
    const pattern=/const ORIGINATE_ADDRESS_DELETION=(?:true|false);/g;
    assert.equal([...source.matchAll(pattern)].length,1);
    const variant=new Module(file,module);
    variant._compile(source.replace(pattern,"const ORIGINATE_ADDRESS_DELETION="+originate+";"),file);
    return variant.exports;
}
async function stage1AddressCorrectionFixture(mode){
    const deleting=mode.startsWith("delete"),replacing=mode==="mixed-replacement"||mode.startsWith("dec19-");
    const composed=mode!=="prior-work", scheduled=!mode.endsWith("unscheduled")&&mode!=="dec19-receiver", multiDay=mode==="multi-day"||mode==="delete-multi-day";
    const contract=require("../contract.js");
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createWorkspaceBusiness}=require("../fmr-workspace-business.js");
    const {createConfiguredUnified}=require("../fmr-active-route-runtime.js");
    const gateApi=deleting?deletionWriterVariant(true):require("../fmr-local-work-writer-gate.js");
    const unified=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const timing=require("../fmr-route-timing-sync.js"),google=require("../google-route-browser.js");
    const dayContext={routeDate:"2026-12-07",departureTime:"08:00",preferredFinishTime:"16:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const home={address:"Fixture Home",latitude:35,longitude:-99,pinStatus:"manual",placeId:""};
    const f=fixture({routeGuard:true});
    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const second=added.receipt.idRemap["local-b"];
    const proof=require("../fmr-shared-sync-proof.js").createSharedSyncProof({
        ...scope,fileId:sharedFileId,key:"a".repeat(64),allowRemoval:true});
    if(composed){
        const current=(await f.addressStorage.read(f.addressAuth)).record;
        await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:current.epoch,
            baseRevision:current.revision,operationId:randomUUID(),changes:
                [f.stopId,second].map((id,i)=>({kind:"edit",id,generation:1,fields:{pin:{
                    baseFieldRevision:current.stops[id].pin.revision,
                    value:{latitude:35.2+i/10,longitude:-99.2-i/10,pinStatus:"manual",placeId:""}}}}))});
        const next=(await f.addressStorage.read(f.addressAuth)).record;
        await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:next.epoch,
            baseRevision:next.revision,operationId:randomUUID(),changes:[{kind:"private",field:"home",
                baseFieldRevision:next.ownerPrivate.home.revision,value:{
                    identity:{address:home.address,addressAliases:[]},pin:{latitude:home.latitude,
                        longitude:home.longitude,pinStatus:"manual",placeId:""}}}]});
    }
    const approved=new Set();
    const ws={authorizeBusiness:async()=>{throw Error("wrong authorization owner");},
        authorizeActiveRoute:async(actor,credential)=>{
            assert.ok(approved.has(credential.deviceId));
            return {...actor,role:"owner",deviceId:credential.deviceId,grantSubject:scope.subject,
                version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins};
        }};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const activeRoute=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const business=createWorkspaceBusiness({workspaceId:scope.workspaceId,workspaceStore:ws,operations:{},activeRoute,
        sharedSync:{handle:async(method)=>{assert.equal(method,"GET");return f.addressStorage.read(f.addressAuth);}}});
    const paths={activeRouteRead:["GET",""],activeRouteIntent:["POST","/intent"],
        activeRouteSave:["POST",""],activeRouteRetire:["POST","/retire"]};
    async function device(name){
        const ownScope={environment:"candidate",...scope,deviceId:randomUUID()};
        approved.add(ownScope.deviceId);
        const localIds=[name+"-a",name+"-b"],ids=new Set(localIds);
        const mapping={workspaceEpoch:f.addresses.epoch,references:[
            {localId:localIds[0],serverId:f.stopId,generation:1},
            {localId:localIds[1],serverId:second,generation:1}]};
        let evidence=null,online=true,loseDelete=false,failHistory=false,failClear=false,failAddressBaseline=false,restartAddress=null;
        const deleteAttempts=[];
        let stops=localIds.map((id,i)=>contract.normalizeStop({id,address:(i+1)+" Example St",
            source:"GIS",latitude:35.2+i/10,longitude:-99.2-i/10,pinStatus:"manual",placeId:""}));
        let localHome=contract.normalizeHome(home),preference=true;
        const timingContextForDay=(day,work)=>({dayContext:day.dayContext,home:localHome,stops,
            homeByEnabled:preference,avoidTolls:true,planning:work.planning,isVerifiedInteriorWorkbookItem:()=>false});
        const records=new Map(),values=new Map();
        const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{
            if(failHistory&&k===routes.STORAGE_KEY){failHistory=false;throw Error("fixture history interruption");}
            values.set(k,v);
        },removeItem:k=>{
            if(failClear&&k===gateApi.scopedKeys(ownScope).boundary){
                failClear=false;throw Error("fixture interrupted boundary retirement");
            }
            values.delete(k);
        }};
        const read=()=>routes.readRouteHistory(storage);
        const readGigs=()=>gigs.readGigs(storage),readPlans=()=>planning.readPlanningRecords(storage);
        const store={read:async k=>structuredClone(records.get(k)??null),
            replace:async(k,v)=>{
                if(failAddressBaseline&&k.startsWith("address-baseline:")&&v?.journal===null){
                    failAddressBaseline=false;throw Error("fixture address baseline interruption");
                }
                records.set(k,structuredClone(v));
            },
            replacePair:async(k1,v1,k2,v2)=>{records.set(k1,structuredClone(v1));records.set(k2,structuredClone(v2));}};
        const ctx={actor:{environment:"candidate",...scope},credential:{deviceId:ownScope.deviceId,secret:"fixture"},
            sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>online};
        const call=async(kind,input)=>{
            assert.equal(online,true);
            if(kind==="activeRouteCombinedRead")throw Object.assign(Error("fixture uses separate authenticated reads"),{statusCode:404});
            const [method,path]=paths[kind];
            return business.handle("/workspace-auth/business/active-route"+path,method,{...ctx,input});
        };
        const tails=new Map(),locks={request(name,_o,fn){
            const task=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(fn);
            tails.set(name,task);return task;
        }};
        const root={crypto:webcrypto,localStorage:storage,navigator:{locks:composed?locks:{request:(_n,_o,fn)=>fn()}},
            FMRStartup:{ownsStorage:()=>true},
            FMRRouteConnection:{sharedScope:()=>ownScope,canUseLocal:()=>true,isConnected:()=>online,request:call},
            FMRLocalWorkWriterGuard:gateApi,FMRUnifiedWorkRuntime:unified,FMRSharedSyncQueue:{createIndexedDBStore:()=>store},
            FMRRouteBridge:{canProjectActiveRoute:()=>true,isCurrentRoutePlanning:()=>true,
                refreshProjectedRoute:h=>JSON.stringify(h)===JSON.stringify(read()),timingContextForDay:scheduled?timingContextForDay:()=>null},
            FMRManualGigs:{readSyncGigs:readGigs,canProjectSyncGigs:()=>true,
                applySyncGigs:(before,after)=>{assert.deepEqual(before,readGigs());gigs.writeGigs(storage,after,ids);}},
            FMRWorkItemPlanningRuntime:{readSyncPlanning:readPlans,
                applySyncPlanning:(before,after)=>{assert.deepEqual(before,readPlans());planning.writePlanningRecords(storage,after);}}};
        let addressController={withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(mapping,evidence);}};
        if(composed){
            const snapshot=async()=>{
                const {record}=await f.addressStorage.read(f.addressAuth);
                return {record,proofs:proof.issue(record,ownScope.deviceId)};
            };
            const request=async(kind,envelope)=>{
                assert.equal(kind,"sharedSync");assert.equal(online,true);
                if(!envelope)return snapshot();
                proof.verify(envelope.operation,envelope.proof,ownScope.deviceId);
                const deleting=envelope.operation.changes.every(c=>c.kind==="delete");
                if(deleting)deleteAttempts.push(envelope.operation.operationId);
                const result=await f.addressStorage.save(f.addressAuth,envelope.operation);
                if(deleting&&loseDelete)throw Error("fixture lost receipt");
                return {receipt:result.receipt,replay:result.replay};
            };
            const local={
                readStops:()=>structuredClone(stops),readHome:()=>localHome,readPreference:()=>preference,
                writeStops(next){
                    const changed=next.filter(row=>stops.some(old=>old.id===row.id&&
                        ["address","latitude","longitude","pinStatus","placeId"].some(k=>old[k]!==row[k])));
                    if(changed.length)routes.invalidateSharedTiming(storage,{stopIds:changed.map(s=>s.id)});
                    stops=structuredClone(next);
                    if(replacing)for(const row of stops)ids.add(row.id);
                    return true;
                },writeHome(next){
                    if(["address","latitude","longitude","pinStatus","placeId"].some(k=>localHome?.[k]!==next?.[k]))
                        routes.invalidateSharedTiming(storage,{homeChanged:true});
                    localHome=next;return true;
                },writePreference(next){
                    if(preference!==next)routes.invalidateSharedTiming(storage,{preferenceChanged:true});
                    preference=next;return true;
                },
                canProject:()=>true,canRemove:()=>true,
                addressDeletionGate:()=>mounted.writerGate
            };
            if(deleting||mode.startsWith("dec19-receiver-retirement"))Object.assign(local,{
                canRemove:row=>!readGigs().some(g=>g.stopId===row.id)&&
                    !read().activePlan?.workItems.some(w=>w.stopId===row.id),
                addressDeletionGate:()=>mounted.writerGate,
                applyConfirmedRemovals:(rows,b)=>{
                    // As in the app, retiring unused addresses has no local work to write.
                    if(!b&&mode.startsWith("dec19-receiver-retirement")){
                        assert.ok(rows.every(row=>local.canRemove(row)));
                        return true;
                    }
                    assert.deepEqual(rows.map(r=>r.id).sort(),b.event.references.map(r=>r.localId).sort());
                    mounted.writerGate.finishAddressDeletion(b,{
                        gigs:()=>gigs.writeGigs(storage,JSON.parse(b.after.gigs??"[]"),ids),
                        history:()=>routes.writeRouteHistory(storage,routes.markRestoreReplacement(JSON.parse(b.after.history)),ids)
                    });
                    return true;
                }});
            restartAddress=()=>require("../fmr-shared-address-sync.js").createController({
                scope:ownScope,store,locks,crypto:webcrypto,request,canUseLocal:()=>true,isConnected:()=>online,local});
            addressController=restartAddress();
            await addressController.initialize(await snapshot(),Object.fromEntries(mapping.references.map(r=>[r.localId,r.serverId])));
        }
        let mounted=await createConfiguredUnified({root,addressController,enabled:true});
        async function restartForRollback(){
            // Load the exact alternate revision of the existing gate.
            // Its only runtime difference is the absent creation capability.
            const rollback=deletionWriterVariant(false);
            mounted.dispose();
            delete root.FMRLocalWorkWriterGate;delete root.FMRActiveRouteOwnerEvents;
            root.FMRLocalWorkWriterGuard=rollback;
            addressController=restartAddress();
            mounted=await createConfiguredUnified({root,addressController,enabled:true});
            globalThis.FMRLocalWorkWriterGate=mounted.writerGate;
            assert.equal(mounted.writerGate.prepareAddressDeletion,undefined);
            return mounted.writerGate;
        }
        async function run(fn){
            globalThis.FMRLocalWorkWriterGate=mounted.writerGate;
            try{return await fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}
        }
        const write=h=>routes.writeRouteHistory(storage,h,ids);
        return {get mounted(){return mounted;},get runtime(){return mounted.runtime;},
            restartForRollback,run,write,read,readGigs,readPlans,storage,localIds,ids,call,timingContextForDay,
            correctPin:()=>{stops[0]={...stops[0],latitude:35.1,longitude:-99.1};},
            get addressController(){return addressController;},readHome:()=>structuredClone(localHome),readPreference:()=>preference,readStops:()=>structuredClone(stops),
            restartAddress,deleteAttempts,loseDelete:v=>{loseDelete=v;},failHistory:()=>{failHistory=true;},failClear:()=>{failClear=true;},
            failAddressBaseline:()=>{failAddressBaseline=true;},
            online:v=>{online=v;}};
    }
    const a=await device("laptop"),b=await device("phone"),c=replacing?await device("second-phone"):null;
    try{
        const [aa,ab]=a.localIds;
        const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[aa,ab],
            "2026-12-07T12:00:00Z",a.ids,{[aa]:["WO-1"],[ab]:["WO-2"]},null,scheduled?dayContext.routeDate:null).history;
        const removed=gigs.createGig({id:"retired-fixture-gig",stopId:aa,routeIncluded:true},
            {now:"2026-12-07T12:00:00Z"});
        const retained=gigs.createGig({id:"retained-fixture-gig",stopId:ab,routeIncluded:true,notes:"unchanged"},
            {now:"2026-12-07T12:00:00Z"});
        const retainedPlan=planning.createPlanningRecord({kind:"gig",workItemId:retained.id,serviceMinutes:25},
            {now:"2026-12-07T12:00:00Z"});
        await a.run(async()=>{
            gigs.writeGigs(a.storage,[removed,retained],a.ids);
            const allPlans=scheduled?[retainedPlan,...[
                ["workbook","WO-1"],["workbook","WO-2"],["gig",removed.id]
            ].map(([kind,workItemId])=>planning.createPlanningRecord({kind,workItemId,serviceMinutes:10},
                {now:"2026-12-07T12:00:00Z"}))]:[retainedPlan];
            planning.writePlanningRecords(a.storage,allPlans);
            let history=routes.startPendingRoute(pending,a.ids,scheduled?dayContext:undefined).history;
            for(const g of [removed,retained])history=routes.setGigRouteMembership(history,g,true,a.ids);
            history=routes.setRouteOptimizationStatus(history,"google","google_optimized",a.ids);
            if(scheduled){
                history=JSON.parse(JSON.stringify(history));
                if(multiDay){
                    const original=history.activePlan.days[0];
                    history.activePlan.days=[aa,ab].map((id,i)=>{
                        const day=structuredClone(original);
                        if(i){day.dayId="fixture-day-two";day.dayContext={...dayContext,routeDate:"2026-12-08"};}
                        for(const slot of ["google","basic"]){
                            const snap=day[slot];
                            snap.routeIds=[id];
                            for(const key of ["orderIdsByStopId","workbookPayByStopId","gigIdsByStopId"])
                                snap[key]=Object.fromEntries(Object.entries(snap[key]).filter(([k])=>k===id));
                            snap.gigManagedStopIds=snap.gigManagedStopIds.filter(k=>k===id);
                        }
                        return day;
                    });
                }
                for(const day of history.activePlan.days){
                const snapshot=day.google;
                const context=a.timingContextForDay(day,{planning:a.readPlans()});
                const projection=require("../route-work-planning.js").buildRoutePlanningProjection(snapshot,allPlans,
                    {isVerifiedInteriorWorkbookItem:()=>false});
                assert.equal(projection.complete,true);
                const serviceByStopId=Object.fromEntries(projection.stops.map(row=>[row.stopId,row.serviceMinutes*60]));
                const date=day.dayContext.routeDate;
                const times={departureTime:date+"T14:00:00Z",homeByTime:date+"T23:00:00Z"};
                const ids=snapshot.routeIds;
                snapshot.schedule={basisKey:google.buildScheduleBasisKey({routeIds:ids,home,serviceByStopId,timing:times,avoidTolls:true}),
                    vehicleStartTime:times.departureTime,vehicleEndTime:date+"T16:00:00Z",travelDurationSeconds:1800,
                    totalServiceDurationSeconds:Object.values(serviceByStopId).reduce((a,b)=>a+b,0),waitDurationSeconds:0,
                    visits:ids.map((stopId,i)=>({stopId,startTime:date+(i?"T15:00:00Z":"T14:10:00Z")})),
                    syncObservation:await timing.observeBasis(snapshot,context,k=>k,webcrypto)};
                }
            }
            a.write(history);
            await a.runtime.joinLocal(await a.runtime.inspectLocalJoin());
            await a.runtime.resumeOutbound();
        });
        for(const receiver of [b,c].filter(Boolean))
            await receiver.run(async()=>{const r=await receiver.runtime.inspectOperator();await receiver.runtime.apply(r.projection);});
        assert.equal(b.readGigs().length,2);
        if(scheduled){assert.ok(a.read().google.schedule);assert.ok(b.read().google.schedule);}
        else{assert.equal(a.read().google.schedule,null);assert.equal(b.read().google.schedule,null);}
        const offline=mode==="offline";
        const base=(await f.addressStorage.read(f.addressAuth)).record;
        const id=f.stopId, oldPin=base.stops[id].pin;
        const edit={schemaVersion:1,epoch:base.epoch,baseRevision:base.revision,operationId:randomUUID(),
            changes:[{kind:"edit",id,generation:base.stops[id].generation,fields:{
                pin:{baseFieldRevision:oldPin.revision,value:{latitude:35.1,longitude:-99.1,placeId:"",pinStatus:"manual"}}
            }}]};
        if(mode.startsWith("private-")){
            const homeChange=mode.startsWith("private-home");
            const privateChange=homeChange?{kind:"private",field:"home",
                baseFieldRevision:base.ownerPrivate.home.revision,value:{
                    identity:{address:"Updated Fixture Home",addressAliases:[]},pin:{latitude:35.01,longitude:-99,
                        pinStatus:"manual",placeId:""}}}:{kind:"private",field:"homeByEnabled",
                baseFieldRevision:base.ownerPrivate.preferences.homeByEnabled?.revision??0,value:false};
            await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:base.epoch,
                baseRevision:base.revision,operationId:randomUUID(),changes:[privateChange]});
            await b.run(async()=>{
                const before=b.read();
                const result=await b.addressController.resume({incomingOnly:true});
                assert.equal(result.paused,false,JSON.stringify(result));
                assert.equal(b.read().google.schedule,null);
                assert.deepEqual(b.read().google.routeIds,before.google.routeIds);
                assert.deepEqual(b.read().activePlan.workItems,before.activePlan.workItems);
                if(!homeChange)assert.deepEqual(b.read().basic,before.basic);
                if(scheduled||homeChange){
                    const revision=(await b.call("activeRouteRead")).record.revision;
                    const refreshed=await b.mounted.refresh();
                    assert.ok(["synced","unchanged"].includes(refreshed.status),JSON.stringify(refreshed));
                    assert.equal(b.mounted.writerGate.readBoundary(),null);
                    if(!scheduled)assert.equal((await b.call("activeRouteRead")).record.revision,revision);
                }
                routes.writeRouteHistory(b.storage,routes.completeActivePlanStop(b.read(),b.localIds[0],b.ids),b.ids,{ownerAction:"map-complete"});
                const published=await b.mounted.events.notify({kind:"route",action:"map-complete"});
                assert.equal(published.status,"synced",JSON.stringify(published));
                assert.deepEqual(b.read().google.routeIds,[b.localIds[1]]);
                assert.deepEqual(await b.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
            });
            await a.run(async()=>{
                const revision=(await a.call("activeRouteRead")).record.revision;
                assert.equal((await a.addressController.resume({incomingOnly:true})).paused,false);
                const refreshed=await a.mounted.refresh();
                assert.equal(refreshed.status,"synced",JSON.stringify(refreshed));
                assert.deepEqual(a.read().google.routeIds,[ab]);
                assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.equal((await a.call("activeRouteRead")).record.revision,revision,
                    "A received completion must not echo the prior route");
            });
            return;
        }
        if(mode.startsWith("dec19-receiver")){
            const retiring=mode.startsWith("dec19-receiver-retirement");
            const changedHome=mode==="dec19-receiver-home"||mode==="dec19-receiver-retirement-home";
            const deferredPin=mode.startsWith("dec19-receiver-pin");
            const staleTiming=mode==="dec19-receiver-pin-timing";
            const restartPin=mode==="dec19-receiver-pin-restart";
            let retiredId=null;
            if(retiring){
                await a.run(async()=>{
                    const before=a.readStops();
                    const unused=contract.normalizeStop({id:"unused-receiver-address",address:"800 Unused Receiver St",source:"GIS"});
                    await a.addressController.saveStops([...before,unused],before);
                    const settled=await a.addressController.resume({settleOnly:true});
                    assert.equal(settled.paused,false,JSON.stringify(settled));
                });
                await b.run(async()=>{
                    const received=await b.addressController.resume({incomingOnly:true});
                    assert.equal(received.paused,false,JSON.stringify(received));
                    assert.equal(b.readStops().length,3);
                });
                const record=(await f.addressStorage.read(f.addressAuth)).record;
                retiredId=Object.values(record.stops).find(row=>row.identity.value.address==="800 Unused Receiver St").id;
            }
            await a.run(async()=>{
                if(staleTiming){
                    routes.writeVerifiedPendingWorkbookRoute(a.storage,[aa],"2026-12-19T11:00:00Z",
                        a.ids,{[aa]:["WO-INTERMEDIATE"]},{}, "2026-12-19",{ownerAction:"workbook-pending"});
                    assert.equal((await a.mounted.events.notify({kind:"route",action:"workbook-pending"})).status,"synced");
                    assert.ok(a.read().google.schedule);
                }else{
                    routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),ab,a.ids),a.ids,{ownerAction:"map-complete"});
                    const published=await a.mounted.events.notify({kind:"route",action:"map-complete"});
                    assert.equal(published.status,"synced",JSON.stringify(published));
                }
            });
            await b.run(async()=>{
                b.failHistory();
                const interrupted=await b.mounted.refresh();
                assert.equal(interrupted.status,"paused",JSON.stringify(interrupted));
                assert.equal((await b.runtime.localReviewStatus()).recovery,true);
                assert.equal(b.mounted.writerGate.canWrite(),false);
                assert.deepEqual(await b.addressController.inspect(),[]);
            });
            await a.run(async()=>{
                if(deferredPin&&!staleTiming){
                    const prior=a.readStops()[0],corrected=contract.normalizeStop({...prior,latitude:35.12,longitude:-99.12});
                    await a.addressController.saveStop(corrected,prior);
                    const receipt=await a.addressController.resume({settleOnly:true});
                    assert.equal(receipt.paused,false,JSON.stringify(receipt));
                    const timing=await a.mounted.refresh();
                    assert.ok(["synced","unchanged"].includes(timing.status),JSON.stringify(timing));
                }
                const before=a.readStops();
                const newAddress=contract.normalizeStop({id:"new-receiver-address",address:"900 Receiver Example St",source:"GIS",latitude:35.11,longitude:-99.12,pinStatus:"manual"});
                await a.addressController.saveStops([...before,newAddress],before);
                const settled=await a.addressController.resume({settleOnly:true});
                assert.equal(settled.paused,false,JSON.stringify(settled));
                routes.writeVerifiedPendingWorkbookRoute(a.storage,[newAddress.id],"2026-12-19T12:00:00Z",
                    a.ids,{[newAddress.id]:["WO-RECEIVER"]},{},"2026-12-19",{ownerAction:"workbook-pending"});
                const published=await a.mounted.events.notify({kind:"route",action:"workbook-pending"});
                assert.equal(published.status,"synced",JSON.stringify(published));
            });
            if(staleTiming){
                // The address receipt is authoritative even if its sender's
                // separate route timing invalidation has not yet published.
                const record=(await f.addressStorage.read(f.addressAuth)).record;
                await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:record.epoch,
                    baseRevision:record.revision,operationId:randomUUID(),changes:[{kind:"edit",
                        id:f.stopId,generation:record.stops[f.stopId].generation,fields:{pin:{
                            baseFieldRevision:record.stops[f.stopId].pin.revision,
                            value:{latitude:35.12,longitude:-99.12,pinStatus:"manual",placeId:""}}}}]});
                assert.ok((await a.call("activeRouteRead")).record.payload.timing.length);
            }
            if(retiring){
                const record=(await f.addressStorage.read(f.addressAuth)).record;
                await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:record.epoch,
                    baseRevision:record.revision,operationId:randomUUID(),changes:[{kind:"delete",
                        id:retiredId,generation:record.stops[retiredId].generation,baseRecordRevision:record.stops[retiredId].identity.revision}]});
            }
            if(changedHome||mode==="dec19-receiver-preference"){
                const current=(await f.addressStorage.read(f.addressAuth)).record;
                const change=changedHome?{kind:"private",field:"home",
                    baseFieldRevision:current.ownerPrivate.home.revision,value:{
                        identity:{address:"Updated Receiver Home",addressAliases:[]},pin:{latitude:35.01,longitude:-99,
                            pinStatus:"manual",placeId:""}}}:{kind:"private",field:"homeByEnabled",
                    baseFieldRevision:current.ownerPrivate.preferences.homeByEnabled?.revision??0,value:false};
                await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:current.epoch,
                    baseRevision:current.revision,operationId:randomUUID(),changes:[change]});
            }
            await b.run(async()=>{
                const localBefore=b.readStops(),gigsBefore=b.readGigs(),plansBefore=b.readPlans();
                const historyBefore=b.read(),homeBefore=b.readHome(),preferenceBefore=b.readPreference();
                assert.equal(localBefore.length,retiring?3:2);
                assert.equal(Object.keys((await f.addressStorage.read(f.addressAuth)).record.stops).length,3);
                const blocked=await b.mounted.refresh();
                assert.deepEqual(blocked,{status:"paused",code:"ROUTE_DEVICE_GENERATION"});
                await assert.rejects(b.runtime.inspectSuperseded(),{code:"ROUTE_DEVICE_GENERATION"});
                assert.deepEqual(await b.addressController.inspect(),[]);
                assert.equal((await b.runtime.localReviewStatus()).recovery,true);
                assert.equal(b.mounted.writerGate.canWrite(),false);
                assert.deepEqual(b.readStops(),localBefore);
                const options={incomingOnly:true,recoveryPrerequisitesOnly:true};
                if(restartPin){
                    b.failAddressBaseline();
                    const interrupted=await b.addressController.resume(options);
                    assert.equal(interrupted.paused,true);
                    assert.equal(b.readStops().length,3);
                    assert.deepEqual(b.read(),historyBefore);
                    assert.deepEqual(b.readStops().find(s=>s.id===b.localIds[0]),localBefore[0]);
                    assert.equal(b.mounted.writerGate.canWrite(),false);
                }
                const pulled=await (restartPin?b.restartAddress():b.addressController).resume(options);
                assert.equal(pulled.paused,false,JSON.stringify(pulled));
                assert.equal(b.readStops().length,3);
                if(retiring)assert.ok(!b.readStops().some(row=>row.address==="800 Unused Receiver St"));
                assert.deepEqual(b.read(),historyBefore);
                if(deferredPin){
                    assert.deepEqual(b.readStops().find(s=>s.id===b.localIds[0]),localBefore[0]);
                    const ordinary=await b.addressController.withVerifiedRouteMapping({online:true,allowUnrelated:true},m=>m);
                    assert.ok(!ordinary.references.some(r=>r.localId===b.localIds[0]),"Ordinary route mapping must still exclude the deferred pin");
                }
                assert.deepEqual(b.readHome(),homeBefore);
                assert.equal(b.readPreference(),preferenceBefore);
                assert.equal(b.mounted.writerGate.canWrite(),false);
                const revision=(await b.call("activeRouteRead")).record.revision;
                const recovered=await b.mounted.refresh();
                if(staleTiming){
                    assert.deepEqual(recovered,{status:"paused",code:"ROUTE_TIMING_STALE"});
                    assert.equal(b.mounted.writerGate.canWrite(),false);
                    assert.deepEqual(b.read(),historyBefore);
                    assert.deepEqual(b.readGigs(),gigsBefore);
                    assert.deepEqual(b.readPlans(),plansBefore);
                    assert.equal((await b.call("activeRouteRead")).record.revision,revision);
                    return;
                }
                assert.equal(recovered.status,"synced",JSON.stringify(recovered));
                assert.equal(b.mounted.writerGate.canWrite(),true);
                assert.equal((await b.call("activeRouteRead")).record.revision,revision);
                assert.deepEqual(b.readGigs(),gigsBefore);
                assert.deepEqual(b.readPlans(),plansBefore);
                assert.deepEqual(await b.addressController.inspect(),[]);
                assert.equal((await b.runtime.localReviewStatus()).recovery,undefined);
                const imported=b.readStops().find(s=>s.address==="900 Receiver Example St");
                assert.equal(imported.pinStatus,"manual");
                assert.ok(b.read().pending.routeIds.includes(imported.id));
                assert.deepEqual(b.read().pending.orderIdsByStopId[imported.id],["WO-RECEIVER"]);
                const settled=await b.addressController.resume({incomingOnly:true});
                assert.equal(settled.paused,false,JSON.stringify(settled));
                if(changedHome)assert.equal(b.readHome().address,"Updated Receiver Home");
                if(deferredPin&&!staleTiming){
                    const corrected=b.readStops().find(s=>s.id===b.localIds[0]);
                    assert.equal(corrected.latitude,35.12);
                    assert.equal(corrected.longitude,-99.12);
                    assert.equal(corrected.pinStatus,"manual");
                    const beforeRevision=(await b.call("activeRouteRead")).record.revision;
                    routes.writeRouteHistory(b.storage,routes.completeActivePlanStop(b.read(),b.localIds[0],b.ids),b.ids,{ownerAction:"map-complete"});
                    const completed=await b.mounted.events.notify({kind:"route",action:"map-complete"});
                    assert.equal(completed.status,"synced",JSON.stringify(completed));
                    assert.equal((await b.call("activeRouteRead")).record.revision,beforeRevision+1);
                }
                if(mode==="dec19-receiver-preference")assert.equal(b.readPreference(),false);
                assert.deepEqual(b.read().pending.orderIdsByStopId[imported.id],["WO-RECEIVER"]);
            });
            if(deferredPin&&!staleTiming)for(const receiver of [a,c])await receiver.run(async()=>{
                const received=await receiver.addressController.resume({incomingOnly:true});
                assert.equal(received.paused,false,JSON.stringify(received));
                assert.equal((await receiver.mounted.refresh()).status,"synced");
                assert.ok(!receiver.read().google.routeIds.includes(receiver.localIds[0]));
                assert.equal(receiver.readStops().find(s=>s.id===receiver.localIds[0]).latitude,35.12);
                assert.equal(receiver.mounted.writerGate.canWrite(),true);
            });
            return;
        }
        if(mode.startsWith("dec19-")){
            await a.run(async()=>{
                const gate=a.mounted.writerGate;
                const initial=a.readStops();
                const existing=Array.from({length:10},(_,i)=>contract.normalizeStop({
                    id:"existing-"+i,address:(500+i)+" Example St",source:"GIS"}));
                await a.addressController.saveStops([...initial,...existing],initial);
                assert.equal((await a.addressController.resume({settleOnly:true})).pending,0);
                const clear=require("../route-work-clear.js");
                routes.writeRouteHistory(a.storage,clear.clearEntireLocalPlan(a.read(),a.ids),a.ids,{ownerAction:"clear-plan"});
                const cleared=await a.mounted.events.notify({kind:"route",action:"clear-plan"});
                assert.equal(cleared.status,"synced",JSON.stringify(cleared));
                const before=a.readStops(),oldGigs=structuredClone(a.readGigs());
                assert.equal(before.length,12);
                if(mode==="dec19-unified-clear"){
                    assert.ok(oldGigs.every(g=>g.routeIncluded));
                    const routed=routes.setGigRouteMembership(a.read(),oldGigs[0],true,a.ids);
                    routes.writeRouteHistory(a.storage,routed,a.ids,{recordRouteSlot:true});
                    assert.equal((await a.mounted.events.notify({kind:"route",action:"route-slot"})).status,"synced");
                    const remote=(await a.call("activeRouteRead")).record.payload;
                    assert.equal(remote.work.gigs.length,1);
                    assert.equal(remote.independentGigs.length,1);
                    assert.ok(remote.independentGigs[0].gig.routeIncluded);
                    const stamp="2026-12-19T05:25:00Z",id=before[2].id;
                    routes.writeVerifiedPendingWorkbookRoute(a.storage,[id],stamp,a.ids,{[id]:["WO-PREVIEW"]},
                        {}, "2026-12-19",{localOnly:true});
                    assert.equal(gate.readBoundary().kind,"local-only");
                    const source=require("node:fs").readFileSync(require("node:path").join(__dirname,"../app.js"),"utf8");
                    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
                    const prior=a.read(),plans=a.readPlans(),rows=a.readGigs();
                    let confirmed=false,confirmations=0,pausesCleared=0;
                    const ctx={els:{routeStatus:{textContent:""}},routeProjectionBusy:()=>false,
                        readRouteHistory:routes.readRouteHistory,savedJobIds:()=>a.ids,localStorage:a.storage,
                        confirm:()=>{confirmations++;return confirmed;},FMRRouteWorkClear:clear,
                        FMRLocalWorkWriterGate:gate,FMRActiveRouteOwnerEvents:a.mounted.events,
                        FMRGigContract:gigs,FMRManualGigs:{readSyncGigs:a.readGigs,
                            applySyncGigs:(prev,next)=>{assert.deepEqual(prev,a.readGigs());gigs.writeGigs(a.storage,next,a.ids);}},
                        writeRouteHistory:routes.writeRouteHistory,routeHistory:a.read(),routeIds:[],
                        activeRouteSlot:"google",sharedAddressController:null,
                        clearNavigationPauseState(){pausesCleared++;},renderAll(){},alert:m=>assert.fail(m)};
                    require("node:vm").runInNewContext(slice("function currentProtectedRouteIds(","function incomingDeletionGigEntries(")+
                        slice("function clearEntireLocalRoutePlan(","globalThis.FMRSharedAddressControls"),ctx);
                    assert.equal(await ctx.clearEntireLocalRoutePlan(true),false);
                    assert.deepEqual(a.read(),prior);
                    assert.deepEqual(a.readGigs(),rows);
                    assert.equal(gate.readBoundary().kind,"local-only");
                    confirmed=true;
                    assert.equal(await ctx.clearEntireLocalRoutePlan(true),true);
                    await a.mounted.events.flush();
                    await new Promise(resolve=>setImmediate(resolve));
                    assert.equal(confirmations,2);assert.equal(pausesCleared,1);
                    assert.match(ctx.els.routeStatus.textContent,/Shared route retired/);
                    assert.equal(a.read().pending,null);
                    assert.equal(a.read().google?.routeIds.length??0,0);
                    assert.equal(a.read().basic?.routeIds.length??0,0);
                    assert.ok(a.readGigs().every(g=>!g.routeIncluded));
                    assert.deepEqual(a.readGigs().map(g=>({...g,routeIncluded:false,updatedAt:"same"})),
                        rows.map(g=>({...g,routeIncluded:false,updatedAt:"same"})));
                    assert.deepEqual(a.readStops(),before);assert.deepEqual(a.readPlans(),plans);
                    assert.equal(gate.readBoundary(),null);
                    assert.equal(routes.workbookRouteRelation(a.read(),stamp),"same");
                    const retired=(await a.call("activeRouteRead")).record.payload;
                    assert.ok(retired.independentGigs.every(r=>!r.gig.routeIncluded));
                    assert.equal(retired.independentGigs.length,2);
                    console.log("UNIFIED CLEAR: pending preview, both variants, routed and independent gig selections removed; permanent rows retained.");
                    return;
                }
                const edited=before.map((r,i)=>i===0?contract.normalizeStop({...r,source:"DCFS"}):
                    i===1?contract.normalizeStop({...r,addressAliases:["200 Alias St"]}):r);
                const added=Array.from({length:6},(_,i)=>contract.normalizeStop({
                    id:"new-"+i,address:(700+i)+" Example St",source:"GIS"}));
                const intended=[...edited,...added];
                await a.addressController.saveStops(intended,before);
                const [entry]=await a.addressController.inspect();
                const changes=entry.envelope.operation.changes.map(c=>({kind:c.kind,fields:Object.keys(c.fields??{})}));
                assert.equal(changes.length,8);
                assert.equal(changes.filter(c=>c.kind==="create").length,6);
                assert.deepEqual(changes.filter(c=>c.kind==="edit").map(c=>c.fields[0]).sort(),["identity","source"]);
                assert.equal(entry.intentApplied,true);assert.equal(entry.receipt,null);
                assert.equal(gate.canWrite(),true);
                const ids=intended.map(s=>s.id);
                const orderIds=Object.fromEntries(ids.map((id,i)=>[id,["WO-NEW-"+i]]));
                if(mode==="dec19-address-first"){
                    const settled=await a.addressController.resume({settleOnly:true});
                    assert.equal(settled.pending,0,JSON.stringify(settled));
                    assert.equal(settled.paused,false,JSON.stringify(settled));
                    assert.equal(gate.canWrite(),true);
                    assert.deepEqual(await a.addressController.inspect(),[]);
                }
                routes.writeVerifiedPendingWorkbookRoute(a.storage,ids,"2026-12-19T05:25:00Z",
                    a.ids,orderIds,{},"2026-12-19",{ownerAction:"workbook-pending"});
                assert.equal(a.read().pending.routeIds.length,18);
                const recorded=gate.readBoundary();
                assert.equal(recorded.kind,"route-slot");
                assert.equal(recorded.action,"workbook-pending");
                assert.equal(gate.boundaryState(recorded),"committed");
                const published=await a.mounted.events.notify({kind:"route",action:"workbook-pending"});
                if(mode==="dec19-address-first"){
                    assert.equal(published.status,"synced",JSON.stringify(published));
                    assert.equal(gate.readBoundary(),null);
                    const started=routes.startPendingRoute(a.read(),a.ids,{...dayContext,routeDate:"2026-12-19"},oldGigs).history;
                    routes.writeRouteHistory(a.storage,started,a.ids,{ownerAction:"workbook-start"});
                    const start=await a.mounted.events.notify({kind:"route",action:"workbook-start"});
                    assert.equal(start.status,"synced",JSON.stringify(start));
                    assert.equal(gate.canWrite(),true);
                    assert.equal(a.read().google.routeIds.length,18);
                    assert.deepEqual(a.readGigs(),oldGigs);
                    assert.equal(a.read().pending,null);
                    const beforeResend = a.read();
                    const resendStamp = "2026-12-19T05:26:00.000Z";
                    const acknowledged = routes.stageWorkbookRoute(beforeResend, [], resendStamp, a.ids,
                        {}, {}, null, routes.activeWorkbookSource(beforeResend));
                    routes.writeRouteHistory(a.storage, acknowledged.history, a.ids, {ownerAction:"workbook-pending"});
                    assert.equal(gate.readBoundary().action,"workbook-pending");
                    const resendReceipt = await a.mounted.events.notify({kind:"route",action:"workbook-pending"});
                    assert.equal(resendReceipt.status,"synced",JSON.stringify(resendReceipt));
                    assert.equal(gate.readBoundary(),null);
                    assert.deepEqual(a.read().google.routeIds,beforeResend.google.routeIds);
                    assert.deepEqual(a.read().activePlan.workItems,beforeResend.activePlan.workItems);
                    assert.equal(routes.activeWorkbookSource(a.read()),resendStamp);
                    console.log("ADDRESS FIRST:",JSON.stringify({publication:published,start,writable:gate.canWrite(),stops:a.read().google.routeIds.length}));
                    return;
                }
                assert.equal(published.status,"paused",JSON.stringify(published));
                assert.equal(published.code,"SYNC_PENDING_REVIEW");
                assert.equal((await a.runtime.localReviewStatus()).pending,false);
                const reconcile=await a.addressController.reconcileConfirmedAddressReceipt();
                assert.equal(reconcile.applied,true,JSON.stringify(reconcile));
                assert.equal(reconcile.pending,0);
                const resumed=await a.mounted.refresh();
                assert.ok(["synced","unchanged"].includes(resumed.status),JSON.stringify(resumed));
                assert.equal(gate.canWrite(),true);
                assert.equal(gate.readBoundary(),null);
                assert.equal(a.read().pending.routeIds.length,18);
                assert.deepEqual(await a.addressController.inspect(),[]);
                const started=routes.startPendingRoute(a.read(),a.ids,{...dayContext,routeDate:"2026-12-19"},oldGigs).history;
                routes.writeRouteHistory(a.storage,started,a.ids,{ownerAction:"workbook-start"});
                assert.equal((await a.mounted.events.notify({kind:"route",action:"workbook-start"})).status,"synced");
                assert.equal(a.read().google.routeIds.length,18);
                assert.deepEqual(a.readGigs(),oldGigs);
                console.log("RECOVERED: exact mixed batch acknowledged and existing 18-stop preview started.");

            });
            {
                for(const receiver of [b,c]){
                    await receiver.run(async()=>{
                        const pulled=await receiver.addressController.resume({incomingOnly:true});
                        assert.equal(pulled.paused,false,JSON.stringify(pulled));
                        const result=await receiver.mounted.refresh();
                        assert.equal(result.status,"synced",JSON.stringify(result));
                        assert.equal(receiver.read().google?.routeIds.length??0,mode==="dec19-unified-clear"?0:18);
                        if(mode==="dec19-unified-clear"){
                            assert.equal(receiver.read().basic?.routeIds.length??0,0);
                            assert.ok(receiver.readGigs().every(g=>!g.routeIncluded));
                            assert.equal(receiver.readGigs().length,2);
                        }
                        assert.equal(receiver.read().activePlan.planId,a.read().activePlan.planId);
                        assert.equal(receiver.read().pending,null);
                        assert.equal(receiver.mounted.writerGate.canWrite(),true);
                        assert.deepEqual(await receiver.runtime.localReviewStatus(),
                            {joined:true,pending:false,localChanged:false});
                    });
                }
                console.log("CONVERGENCE: both receivers have matching route state and writable gates.");
            }
            return;
        }
        if(replacing){
            const editAndCreate=async d=>{
                const before=d.readStops();
                const changed=before.map((row,i)=>i===0?contract.normalizeStop({...row,addressAliases:["100 Alias St"]}):row);
                const created=contract.normalizeStop({id:d.localIds[0]+"-new",address:"300 New Example St",source:"GIS"});
                await d.addressController.saveStops([...changed,created],before);
                return created.id;
            };
            const beforeGigs=structuredClone(a.readGigs()),oldPlan=a.read().activePlan.planId;
            await a.run(async()=>{
                await editAndCreate(a);
                let completed=a.read();
                for(const id of a.localIds)completed=routes.completeActivePlanStop(completed,id,a.ids);
                routes.writeRouteHistory(a.storage,completed,a.ids,{ownerAction:"map-complete"});
                assert.equal(a.mounted.writerGate.readBoundary().kind,"route-slot");
                assert.equal((await a.runtime.localReviewStatus()).localChanged,true);
                assert.equal((await a.addressController.inspect()).length,1);
            });
            await b.run(async()=>{
                const newId=await editAndCreate(b);
                assert.equal((await b.addressController.resume({settleOnly:true})).pending,0);
                routes.writeVerifiedPendingWorkbookRoute(b.storage,[newId],"2026-12-10T12:00:00Z",b.ids,
                    {[newId]:["WO-NEW"]},{},"2026-12-10",{localOnly:true});
                const day={...dayContext,routeDate:"2026-12-10"};
                const next=routes.startPendingRoute(b.read(),b.ids,day,b.readGigs()).history;
                routes.writeRouteHistory(b.storage,next,b.ids,{ownerAction:"workbook-start"});
                const result=await b.mounted.events.notify({kind:"route",action:"workbook-start"});
                assert.equal(result.status,"synced",JSON.stringify(result));
                assert.notEqual(b.read().activePlan.planId,oldPlan);
            });
            // A different shared address arrived after the replacement.
            // Neither the exact mixed receipt nor the route depends on it.
            const shared=(await f.addressStorage.read(f.addressAuth)).record;
            await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:shared.epoch,
                baseRevision:shared.revision,operationId:randomUUID(),changes:[{kind:"create",
                    localId:"unrelated-fixture",identity:{address:"900 Other Example St",addressAliases:[]},
                    pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""}]});
            const replacementRevision=(await b.call("activeRouteRead")).record.revision;
            await a.run(async()=>{
                const recovered=await a.addressController.reconcileConfirmedAddressReceipt();
                assert.equal(recovered.applied,true,JSON.stringify(recovered));
                assert.equal(recovered.pending,0);
                const boundary=a.mounted.writerGate.readBoundary();
                a.failHistory();
                const interrupted=await a.mounted.refresh();
                assert.equal(interrupted.status,"paused",JSON.stringify(interrupted));
                assert.deepEqual(a.mounted.writerGate.readBoundary(),boundary,
                    "Superseded boundary remains until replacement acknowledgment");
                assert.equal((await a.runtime.localReviewStatus()).recovery,true);
                a.failClear();
                const acknowledged=await a.mounted.refresh();
                assert.equal(acknowledged.status,"paused",JSON.stringify(acknowledged));
                assert.deepEqual(a.mounted.writerGate.readBoundary(),boundary);
                assert.equal((await a.runtime.localReviewStatus()).localChanged,false);
                const result=await a.mounted.refresh();
                assert.equal(result.status,"synced",JSON.stringify(result));
                assert.equal(a.mounted.writerGate.readBoundary(),null);
                assert.equal(a.read().activePlan.planId,b.read().activePlan.planId);
                assert.deepEqual(a.readGigs(),beforeGigs);
                assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.equal((await a.call("activeRouteRead")).record.revision,replacementRevision,
                    "Receiver must not publish the obsolete plan");
                assert.equal((await a.addressController.resume()).paused,false);
                assert.ok(a.readStops().some(s=>s.address==="900 Other Example St"));
            });
            await c.run(async()=>{
                const pulled=await c.addressController.resume({incomingOnly:true});
                assert.equal(pulled.paused,false,JSON.stringify(pulled));
                const result=await c.mounted.refresh();
                assert.equal(result.status,"synced",JSON.stringify(result));
                assert.equal(c.read().activePlan.planId,b.read().activePlan.planId);
                assert.equal(c.readGigs().length,b.readGigs().length);
                assert.deepEqual(await c.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
            });
            return;
        }
        if(deleting){
            const selected=mode==="delete-batch"?a.readStops():[a.readStops()[0]];
            const keep=selected.length===1?[ab]:[];
            const unaffectedA=structuredClone(a.read().activePlan.days[1]??null);
            const unaffectedB=structuredClone(b.read().activePlan.days[1]??null);
            const initialTiming=(await a.call("activeRouteRead")).record.payload.timing;
            await a.run(async()=>{
                let gate=a.mounted.writerGate;
                const raw=gate.readAddressDeletionWork();
                assert.equal(await a.addressController.deleteStops(selected,raw),true);
                const record=gate.readBoundary();
                assert.equal(record.kind,"compound-address-delete");
                assert.deepEqual(gate.readAddressDeletionWork(),raw);
                if(mode==="delete-rollback"){
                    // Device returns offline after the newer code persisted
                    // its intent. The rollback build must read and retain it.
                    a.online(false);
                    gate=await a.restartForRollback();
                    assert.deepEqual(gate.readBoundary(),record);
                    assert.equal(gate.canWrite(),false);
                    assert.equal(gate.boundaryState(record),"prepared");
                    const offline=await a.addressController.resume({incomingOnly:true,settleOnly:true});
                    assert.equal(offline.pending,1);
                    assert.deepEqual(gate.readAddressDeletionWork(),raw);
                    assert.equal(a.deleteAttempts.length,0);
                    a.online(true);
                }
                a.loseDelete(true);
                const lost=await a.addressController.resume({settleOnly:true});
                assert.equal(lost.paused,true);
                assert.deepEqual(gate.readAddressDeletionWork(),raw);
                assert.equal(a.readStops().length,2);
                a.loseDelete(false);
                a.failHistory();
                const restarted=a.restartAddress();
                const interrupted=await restarted.resume({settleOnly:true});
                assert.equal(interrupted.paused,true,JSON.stringify(interrupted));
                assert.equal(gate.boundaryState(record),"partial");
                assert.equal(a.readStops().length,2);
                const resumed=await a.restartAddress().resume({settleOnly:true});
                assert.equal(resumed.pending,0,JSON.stringify(resumed));
                assert.equal(resumed.paused,false,JSON.stringify(resumed));
                assert.equal(gate.boundaryState(record),"committed");
                assert.equal(new Set(a.deleteAttempts).size,1);
                assert.equal(a.deleteAttempts.length,2);
                assert.deepEqual(a.readStops().map(s=>s.id),keep);
                if(mode==="delete"||mode==="delete-rollback"){
                    a.failClear();
                    const interruptedAck=await a.mounted.refresh();
                    assert.equal(interruptedAck.status,"paused",JSON.stringify(interruptedAck));
                    assert.equal(gate.readBoundary().kind,"compound-address-delete");
                    assert.equal((await a.runtime.localReviewStatus()).localChanged,false);
                }
                const result=await a.mounted.refresh();
                assert.equal(result.status,"synced",JSON.stringify(result));
                assert.equal(gate.readBoundary(),null);
                assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.deepEqual(a.readGigs().map(g=>g.id),keep.length?[retained.id]:[]);
                if(multiDay){
                    assert.deepEqual(a.read().activePlan.days[1],unaffectedA);
                    assert.deepEqual((await a.call("activeRouteRead")).record.payload.timing,[initialTiming[1]]);
                }else if(keep.length){
                    routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),ab,a.ids),a.ids,{ownerAction:"map-complete"});
                    assert.equal((await a.mounted.events.notify({kind:"route",action:"map-complete"})).status,"synced");
                }
            });
            await b.run(async()=>{
                let gate=b.mounted.writerGate;
                assert.ok(b.read().google.schedule);
                const projected=await b.addressController.resume({incomingOnly:true});
                assert.equal(projected.paused,false,JSON.stringify(projected));
                assert.equal(gate.readBoundary()?.kind,"compound-address-delete");
                if(mode==="delete-rollback"){
                    const before=gate.readBoundary();
                    gate=await b.restartForRollback();
                    assert.deepEqual(gate.readBoundary(),before);
                }
                const sharedBefore=(await b.call("activeRouteRead")).record.revision;
                const result=await b.mounted.refresh();
                assert.equal(result.status,"synced",JSON.stringify(result));
                assert.equal(gate.readBoundary(),null);
                assert.deepEqual(b.read().google?.routeIds??[],[]);
                assert.equal(b.read().google?.schedule??null,null);
                if(multiDay)assert.deepEqual(b.read().activePlan.days[1],unaffectedB);
                assert.deepEqual(b.readGigs().map(g=>g.id),keep.length?[retained.id]:[]);
                assert.deepEqual(await b.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.equal((await b.call("activeRouteRead")).record.revision,sharedBefore);
            });
            return;
        }
        if(composed){
            const remainingIds=h=>h.activePlan.days.flatMap(day=>day.google?.routeIds??[]);
            const initialSecondA=structuredClone(a.read().activePlan.days[1]??null);
            const initialSecondB=structuredClone(b.read().activePlan.days[1]??null);
            const initialTiming=(await a.call("activeRouteRead")).record.payload.timing??[];
            if(offline)a.online(false);
            await a.run(async()=>{
                const before=a.read(),priorRaw=a.storage.getItem(routes.STORAGE_KEY);
                const old=a.readStops()[0];
                const corrected=contract.normalizeStop({...old,address:"1 Corrected Example St",
                    addressAliases:[old.address],latitude:35.1,longitude:-99.1});
                assert.equal(await a.addressController.saveStop(corrected,old),true);
                const boundary=a.mounted.writerGate.readBoundary();
                assert.equal(routes.isTimingInvalidationBoundary(boundary),true);
                assert.equal(boundary.before.history,priorRaw);
                assert.deepEqual(a.read().activePlan.workItems,before.activePlan.workItems);
                assert.deepEqual(a.read().google.routeIds,before.google.routeIds);
                assert.equal(a.read().google.schedule,null);
                if(multiDay)assert.deepEqual(a.read().activePlan.days[1],initialSecondA);
                assert.equal((await a.addressController.resume({settleOnly:true})).pending,offline?1:0);
                const captured=offline?await a.mounted.events.notify({kind:"route",action:"route-slot"}):await a.mounted.refresh();
                assert.ok((offline?["offline"]:["synced","unchanged"]).includes(captured.status),JSON.stringify(captured));
                assert.equal(a.mounted.writerGate.readBoundary(),null);
                routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),aa,a.ids),a.ids,{ownerAction:"map-complete"});
                assert.equal((await a.mounted.events.notify({kind:"route",action:"map-complete"})).status,offline?"offline":"synced");
                if(offline){
                    assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:true,localChanged:false,queuedCount:2});
                    a.online(true);
                    assert.equal((await a.addressController.resume({settleOnly:true})).pending,0);
                    assert.ok(["synced","unchanged"].includes((await a.mounted.refresh()).status));
                }
                assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.deepEqual((await a.call("activeRouteRead")).record.payload.timing??[],multiDay?[initialTiming[1]]:[]);
                if(multiDay)assert.deepEqual(a.read().activePlan.days[1],initialSecondA);
            });
            await b.run(async()=>{
                const result=await b.addressController.resume({incomingOnly:true});
                assert.equal(result.paused,false,JSON.stringify(result));
                assert.equal(b.readStops()[0].address,"1 Corrected Example St");
                assert.ok(b.readStops()[0].addressAliases.includes("1 Example St"));
                assert.equal(routes.isTimingInvalidationBoundary(b.mounted.writerGate.readBoundary()),true);
                const sharedBefore=(await b.call("activeRouteRead")).record.revision;
                const updated=await b.mounted.refresh();
                assert.equal(updated.status,"synced",JSON.stringify(updated));
                assert.deepEqual(remainingIds(b.read()),[b.localIds[1]]);
                if(multiDay)assert.deepEqual(b.read().activePlan.days[1],initialSecondB);
                assert.equal((await b.call("activeRouteRead")).record.revision,sharedBefore);
                assert.deepEqual(await b.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
                assert.equal(b.readGigs().length,2);
            });
            return;
        }
        await a.run(async()=>{
            routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),aa,a.ids),a.ids,{ownerAction:"map-complete"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"map-complete"})).status,"synced");
        });
        await f.addressStorage.save(f.addressAuth,edit);
        await b.run(async()=>{
            const old=b.read();
            if(scheduled)assert.ok(old.google.schedule);
            b.correctPin();
            assert.deepEqual(await b.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
            const priorDay=old.activePlan.days[0];
            assert.notEqual(await timing.observeBasis(priorDay.google,b.timingContextForDay(priorDay,{planning:b.readPlans()}),k=>k,webcrypto),priorDay.google.schedule.syncObservation);
            const sharedBefore=(await b.call("activeRouteRead")).record.revision;
            const result=await b.mounted.refresh();
            assert.equal(result.status,"synced",JSON.stringify(result));
            assert.deepEqual(b.read().google.routeIds,[b.localIds[1]]);
            assert.equal(b.read().google.schedule,null);
            assert.equal(b.mounted.writerGate.readBoundary(),null);
            assert.deepEqual(await b.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
            assert.equal(b.readGigs().length,2);
            assert.equal((await b.call("activeRouteRead")).record.revision,sharedBefore,
                "Receiving derived invalidation must not echo as an operator write");
        });
    }finally{a.mounted.dispose();b.mounted.dispose();c?.mounted.dispose();}
}
test("received Home change allows the next completion to synchronize",()=>stage1AddressCorrectionFixture("private-home"));
test("received Home By change allows the next completion to synchronize",()=>stage1AddressCorrectionFixture("private-preference"));
test("received unscheduled Home change acknowledges derived timing without publishing",()=>stage1AddressCorrectionFixture("private-home-unscheduled"));
test("received unscheduled Home By change allows immediate completion without refresh",()=>stage1AddressCorrectionFixture("private-preference-unscheduled"));
test("PR354 prior-work verification does not reconstruct an obsolete schedule",()=>stage1AddressCorrectionFixture("prior-work"));
test("PR354 exact recorded pin correction and missed intermediate receiver",()=>stage1AddressCorrectionFixture("online"));
test("PR354 offline recorded pin correction and completion drain",()=>stage1AddressCorrectionFixture("offline"));

test("PR354 unscheduled correction and missed intermediate receiver",()=>stage1AddressCorrectionFixture("unscheduled"));
test("PR354 correction preserves other Day valid schedule",()=>stage1AddressCorrectionFixture("multi-day"));

test("PR354 receipt-linked scheduled deletion then completion after lost receipt and partial write",()=>stage1AddressCorrectionFixture("delete"));
test("PR354 receipt-linked scheduled batch deletion",()=>stage1AddressCorrectionFixture("delete-batch"));
test("PR354 receipt-linked deletion retains unaffected Day schedule",()=>stage1AddressCorrectionFixture("delete-multi-day"));

test("PR354 equivalent mixed address queue and completed scheduled route yield to newer workbook route",()=>stage1AddressCorrectionFixture("mixed-replacement"));

test("PR354 compatibility rollback settles pending deletion records across offline restart",()=>stage1AddressCorrectionFixture("delete-rollback"));

test("background route fence is not created for unchanged bytes and fails closed before history write",async()=>{
    const values=new Map(),key="fixture-background-fence",ids=new Set(["a"]);
    let refuseFence=false;
    const storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),
        setItem:(k,v)=>{if(k===key&&refuseFence)throw Error("fixture storage quota");values.set(k,v);}};
    const initial=routes.normalizeRouteHistory(null);
    const saved=routes.writeRouteHistory(storage,initial,ids);
    const raw=storage.getItem(routes.STORAGE_KEY);
    const gate=require("../fmr-local-work-writer-gate.js").createWriterGate({
        storage,boundaryKey:key,ownsStorage:()=>true,readPending:async()=>false});
    await gate.start();
    globalThis.FMRLocalWorkWriterGate=gate;
    try{
        routes.writeRouteHistory(storage,saved,ids,{localOnly:true});
        assert.equal(gate.readBoundary(),null);
        assert.equal(storage.getItem(routes.STORAGE_KEY),raw);
        const staged=routes.stageWorkbookRoute(saved,["a"],"2026-12-09T12:00:00Z",
            ids,{a:["WO-FENCE"]},null,"2026-12-09").history;
        assert.throws(()=>routes.writeRouteHistory(storage,staged,ids,
            {localOnly:true,ownerAction:"workbook-pending"}),/Conflicting route write authority/);
        refuseFence=true;
        assert.throws(()=>routes.writeRouteHistory(storage,staged,ids,{localOnly:true}),
            /fixture storage quota/);
        assert.equal(storage.getItem(routes.STORAGE_KEY),raw);
        assert.equal(gate.readBoundary(),null);
    }finally{delete globalThis.FMRLocalWorkWriterGate;}
});

test("PR354 deletion journal records exact reviewed work without applying unconfirmed removal",async()=>{
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    require("../route-work-clear.js");
    const {createWriterGate}=deletionWriterVariant(true);
    const ids=new Set(["local-a","local-b"]),stamp="2026-12-09T15:00:00.000Z";
    const values=new Map(),storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),
        setItem:(k,v)=>values.set(k,String(v))};
    const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[...ids],
        stamp,ids,{"local-a":["WO-A"],"local-b":["WO-B"]}).history;
    const active=routes.startPendingRoute(pending,ids).history;
    const rows=[...ids].map(stopId=>gigs.createGig({stopId,source:"HNP",routeIncluded:true},
        {now:stamp,idFactory:()=>stopId+"-gig"}));
    let withGigs=active;
    for(const row of rows)withGigs=routes.setGigRouteMembership(withGigs,row,true,ids);
    routes.writeRouteHistory(storage,withGigs,ids);
    gigs.writeGigs(storage,rows,ids);planning.writePlanningRecords(storage,[]);
    const before=Object.fromEntries(values),key="fixture-address-delete";
    const make=()=>createWriterGate({storage,boundaryKey:key,ownsStorage:()=>true,readPending:async()=>false});
    let gate=make();await gate.start();
    const event={kind:"route",action:"address-delete",addressEpoch:randomUUID(),operationId:randomUUID(),
        references:[{localId:"local-a",serverId:"server-a",generation:1}]};
    const record=gate.prepareAddressDeletion(event,stamp);
    assert.equal(record.kind,"compound-address-delete");
    assert.equal(gate.boundaryState(record),"prepared");
    assert.equal(gate.canWrite(),false);
    assert.deepEqual(JSON.parse(record.after.gigs),[rows[1]]);
    assert.deepEqual(JSON.parse(record.after.history).activePlan.days[0].google.routeIds,["local-b"]);
    assert.equal(record.after.planning,record.before.planning);
    for(const [k,v] of Object.entries(before))assert.equal(storage.getItem(k),v);
    gate=make();await gate.start();
    const helpers=["FMRRouteHistory","FMRRouteWorkClear","FMRGigContract"];
    const saved=helpers.map(k=>globalThis[k]);
    try{
        for(const k of helpers)delete globalThis[k];
        assert.deepEqual(gate.readBoundary(),record);
        assert.equal(gate.canWrite(),false);
    }finally{helpers.forEach((k,i)=>{globalThis[k]=saved[i];});}
    assert.equal(gate.verifyAddressDeletion(record),true);
    assert.throws(()=>gate.finishCompound(record,{}),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    assert.throws(()=>gate.clearBoundary(record),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    await assert.rejects(gate.runProjection(()=>assert.fail("unconfirmed deletion must not authorize projection")),
        {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    const invalid=structuredClone(record);
    invalid.after.gigs="[]";storage.setItem(key,JSON.stringify(invalid));
    assert.throws(()=>gate.verifyAddressDeletion(gate.readBoundary()),{code:"LOCAL_WRITER_BOUNDARY_INVALID"});
    storage.setItem(key,JSON.stringify(record));
    storage.setItem(gigs.GIGS_STORAGE_KEY,record.after.gigs);
    assert.equal(gate.boundaryState(record),"partial");
    storage.setItem(routes.STORAGE_KEY,record.after.history);
    assert.equal(gate.boundaryState(record),"committed");
    storage.setItem(planning.PLANNING_STORAGE_KEY,"changed");
    assert.equal(gate.boundaryState(record),"changed");
});

test("local-only compound owners recover exact interrupted work without dropping the original fence",async()=>{
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js"),
        days=require("../route-plan-days.js"),{createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const ids=new Set(["local-a","local-b"]),copy=v=>JSON.parse(JSON.stringify(v));
    const stamp="2026-12-09T15:00:00.000Z";
    const day={routeDate:"2026-12-09",departureTime:"08:00",
        preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const initial=routes.startPendingRoute(routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),
        ["local-a","local-b"],stamp,ids,{"local-a":["WO-A"],"local-b":["WO-B"]}).history,ids,day).history;
    const initialGig=gigs.createGig({stopId:"local-a",source:"HNP",expectedPay:18,routeIncluded:false},
        {now:stamp,idFactory:()=>"local-occurrence"});
    const selected={...initialGig,routeIncluded:true,updatedAt:"2026-12-09T15:01:00.000Z"};
    const active=routes.setGigRouteMembership(initial,selected,true,ids);
    const moved={...selected,stopId:"local-b",updatedAt:"2026-12-09T15:02:00.000Z"};
    const cleared={...selected,routeIncluded:false,updatedAt:"2026-12-09T15:03:00.000Z"};
    const assigned=days.upsertPlanningAssignments([],initial.activePlan,
        {"local-a":day.routeDate,"local-b":"2026-12-10"},{now:stamp});
    const nextPlan=days.planFromAssignments({plan:initial.activePlan,dayContexts:days.buildDayContexts(day,2),
        assignmentByStopId:{"local-a":day.routeDate,"local-b":"2026-12-10"},
        activeRouteDate:day.routeDate,replaceIdentity:true,identitySeed:"local-only-days",now:stamp});
    const cases=[
        {before:initial,rows:[initialGig],afterRows:[selected],after:active,
            event:{kind:"gig",action:"membership",before:initialGig,after:selected}},
        {before:active,rows:[selected],afterRows:[moved],
            after:routes.prepareRoutedGigMove(active,selected,moved,{now:moved.updatedAt,validIds:ids}),
            event:{kind:"gig",action:"edit",before:selected,after:moved,beforeHistory:copy(active)}},
        {before:active,rows:[selected],afterRows:[],after:routes.setGigRouteMembership(active,selected,false,ids),
            event:{kind:"gig",action:"delete",before:selected,after:null}},
        {before:active,rows:[selected],afterRows:[cleared],
            after:require("../route-work-clear.js").clearManualGigRouteWork(active,ids).history,
            event:{kind:"route",action:"clear-manual-work"}},
        {before:initial,rows:[],afterRows:[],after:{version:initial.version,activePlan:nextPlan,pending:initial.pending},
            assignments:assigned}
    ];
    for(const c of cases){
        for(const interruption of ["prepared","partial","committed","none"]){
            const values=new Map();let rejectKey=null;
            const storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),
                setItem:(k,v)=>{if(k===rejectKey){rejectKey=null;throw Error("fixture interruption");}values.set(k,String(v));}};
            routes.writeRouteHistory(storage,routes.markRestoreReplacement(c.before),ids);
            gigs.writeGigs(storage,c.rows,ids);planning.writePlanningRecords(storage,[]);
            const unrelated="fmr_v1_manual_work_library";
            storage.setItem(unrelated,"unchanged-library");
            const boundaryKey="local-compound-boundary";
            const make=()=>createWriterGate({storage,boundaryKey,ownsStorage:()=>true,readPending:async()=>false});
            let gate=make();await gate.start();gate.markLocalOnly();
            const history=routes.prepareRouteHistoryWrite(storage,c.after,ids);
            const marker=c.assignments?gate.preparePlan(JSON.stringify(c.assignments),JSON.stringify(history)):
                gate.prepareCompound(JSON.stringify(c.afterRows),JSON.stringify(history),c.event);
            assert.equal(marker.localOnly,true);
            assert.equal(gate.canWrite(),false);
            const writers={gigs:()=>gigs.writeGigs(storage,c.afterRows,ids),
                planning:()=>planning.writePlanningRecords(storage,c.assignments),
                history:()=>routes.writeRouteHistory(storage,routes.markRestoreReplacement(history),ids)};
            const actual=fn=>{globalThis.FMRLocalWorkWriterGate=gate;
                try{return fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}};
            if(interruption==="partial"){
                rejectKey=routes.STORAGE_KEY;
                assert.throws(()=>actual(()=>gate.finishCompound(marker,writers)),/fixture interruption/);
                assert.equal(gate.boundaryState(marker),"partial");
            }else if(interruption==="committed"){
                rejectKey=boundaryKey;
                assert.throws(()=>actual(()=>gate.finishCompound(marker,writers)),/fixture interruption/);
                assert.equal(gate.boundaryState(marker),"committed");
            }else if(interruption==="none"){
                actual(()=>gate.finishCompound(marker,writers));
                assert.equal(gate.readBoundary().kind,"local-only");
            }
            if(interruption!=="none"){
                assert.equal(gate.readBoundary().kind,marker.kind);
                if(interruption!=="committed")assert.throws(()=>gate.clearBoundary(marker),
                    {code:"LOCAL_WRITER_BOUNDARY_CHANGED"});
                await assert.rejects(gate.runProjection(()=>assert.fail("no projection over interrupted local work")),
                    {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
                gate=make();await gate.start();
                // A third value in an untouched owner must prevent recovery.
                const other=c.assignments?gigs.GIGS_STORAGE_KEY:planning.PLANNING_STORAGE_KEY;
                const old=storage.getItem(other);
                storage.setItem(other,"fixture-divergence");
                assert.throws(()=>actual(()=>gate.recoverLocalCompound(ids)),
                    {code:"LOCAL_WRITER_BOUNDARY_CHANGED"});
                storage.setItem(other,old);
                if(interruption==="prepared"){
                    const vm=require("node:vm"),fs=require("node:fs");
                    const src=fs.readFileSync(require.resolve("../manual-gigs.js"),"utf8");
                    const start=src.indexOf("    function initialize() {");
                    const end=src.indexOf("        installBackupRestoreHook();",start);
                    assert.ok(start>=0&&end>start);
                    const context={root:{FMRLocalWorkWriterGate:gate},localStorage:storage,
                        routeHistoryContract:routes,routeHistory:routes.readRouteHistory(storage),
                        activeRouteSlot:"google",routeIds:[],currentStopIds:()=>ids,
                        manualGigs:[],manualWorkLibrary:null,readSyncGigs:()=>gigs.readGigs(storage),
                        readGigs:gigs.readGigs,readManualWork:()=>({}),setManualWorkStatus:msg=>assert.fail(msg),
                        persistManualGigs:()=>assert.fail("no extra startup gig write"),
                        captureGigProperties:()=>assert.fail("no unrelated library write")};
                    vm.runInNewContext(src.slice(start,end)+"}\n",context);
                    actual(()=>context.initialize());
                    assert.deepEqual(JSON.parse(JSON.stringify(context.routeHistory)),JSON.parse(JSON.stringify(history)));
                    assert.deepEqual(context.routeIds,history.google?.routeIds??[]);
                }else assert.equal(actual(()=>gate.recoverLocalCompound(ids)),true);
            }
            assert.deepEqual(gate.readBoundary(),{version:1,kind:"local-only"});
            assert.equal(actual(()=>gate.recoverLocalCompound(ids)),false);
            assert.equal(gate.canWrite(),true);
            assert.deepEqual(gigs.readGigs(storage),c.afterRows);
            assert.deepEqual(planning.readPlanningRecords(storage),c.assignments??[]);
            assert.deepEqual(routes.readRouteHistory(storage),history);
            assert.equal(storage.getItem(unrelated),"unchanged-library");
            assert.deepEqual(routes.readRouteHistory(storage).pending,c.before.pending);
        }
    }
});

test("confirmed workbook start publishes from local-only preview to three joined devices, preserves unrelated work and respects stale review",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createWorkspaceBusiness}=require("../fmr-workspace-business.js");
    const {createConfiguredUnified}=require("../fmr-active-route-runtime.js");
    const gateApi=require("../fmr-local-work-writer-gate.js");
    const unified=require("../fmr-unified-work-runtime.js");
    const gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
    const clear=require("../route-work-clear.js");
    const f=fixture({routeGuard:true});
    const added=await f.addressStorage.save(f.addressAuth,f.addressOp());
    const second=added.receipt.idRemap["local-b"];
    const approved=new Set();
    const ws={authorizeBusiness:async()=>{throw Error("wrong authorization owner");},
        authorizeActiveRoute:async(actor,credential)=>{
            assert.ok(approved.has(credential.deviceId));
            return {...actor,role:"owner",deviceId:credential.deviceId,grantSubject:scope.subject,
                version:"v1",folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins};
        }};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-only"})};
    const activeRoute=createActiveRouteHttpService({...config,existingFileIds:pins,key:"a".repeat(64),
        workspaceStore:ws,grant,store:f.store,fetchImpl:f.fetchImpl});
    const business=createWorkspaceBusiness({workspaceId:scope.workspaceId,workspaceStore:ws,operations:{},activeRoute,
        sharedSync:{handle:async(method)=>{assert.equal(method,"GET");return f.addressStorage.read(f.addressAuth);}}});
    const paths={activeRouteRead:["GET",""],activeRouteIntent:["POST","/intent"],
        activeRouteSave:["POST",""],activeRouteRetire:["POST","/retire"]};
    async function device(name){
        const ownScope={environment:"candidate",...scope,deviceId:randomUUID()};
        approved.add(ownScope.deviceId);
        const localIds=[name+"-a",name+"-b"],ids=new Set(localIds);
        const mapping={workspaceEpoch:f.addresses.epoch,references:[
            {localId:localIds[0],serverId:f.stopId,generation:1},
            {localId:localIds[1],serverId:second,generation:1}]};
        let evidence=null,online=true,interruptCommit=false;
        const records=new Map(),values=new Map();
        const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
        const read=()=>routes.readRouteHistory(storage);
        const readGigs=()=>gigs.readGigs(storage),readPlans=()=>planning.readPlanningRecords(storage);
        const store={read:async k=>structuredClone(records.get(k)??null),
            replace:async(k,v)=>records.set(k,structuredClone(v)),
            replacePair:async(k1,v1,k2,v2)=>{
                if(interruptCommit)throw Error("fixture interrupted projection commit");
                records.set(k1,structuredClone(v1));records.set(k2,structuredClone(v2));}};
        const ctx={actor:{environment:"candidate",...scope},credential:{deviceId:ownScope.deviceId,secret:"fixture"},
            sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>online};
        const call=async(kind,input)=>{
            assert.equal(online,true);
            const [method,path]=paths[kind];
            return business.handle("/workspace-auth/business/active-route"+path,method,{...ctx,input});
        };
        const root={crypto:webcrypto,localStorage:storage,navigator:{locks:{request:(_n,_o,fn)=>fn()}},
            FMRStartup:{ownsStorage:()=>true},
            FMRRouteConnection:{sharedScope:()=>ownScope,canUseLocal:()=>true,isConnected:()=>online,request:call},
            FMRLocalWorkWriterGuard:gateApi,FMRUnifiedWorkRuntime:unified,FMRSharedSyncQueue:{createIndexedDBStore:()=>store},
            FMRRouteBridge:{canProjectActiveRoute:()=>true,isCurrentRoutePlanning:()=>true,
                refreshProjectedRoute:h=>JSON.stringify(h)===JSON.stringify(read()),timingContextForDay:()=>null},
            FMRManualGigs:{readSyncGigs:readGigs,canProjectSyncGigs:()=>true,
                applySyncGigs:(before,after)=>{assert.deepEqual(before,readGigs());gigs.writeGigs(storage,after,ids);}},
            FMRWorkItemPlanningRuntime:{readSyncPlanning:readPlans,
                applySyncPlanning:(before,after)=>{assert.deepEqual(before,readPlans());planning.writePlanningRecords(storage,after);}}};
        const addressController={withVerifiedRouteMapping:async(o,fn)=>{assert.ok(!o.online||online);return fn(mapping,evidence);}};
        const mounted=await createConfiguredUnified({root,addressController,enabled:true});
        async function run(fn){
            globalThis.FMRLocalWorkWriterGate=mounted.writerGate;
            try{return await fn();}finally{delete globalThis.FMRLocalWorkWriterGate;}
        }
        const write=h=>routes.writeRouteHistory(storage,h,ids);
        return {mounted,runtime:mounted.runtime,run,write,read,readGigs,readPlans,storage,localIds,ids,call,
            online:v=>{online=v;},interruptCommit:v=>{interruptCommit=v;},
            checkpoint:()=>structuredClone({records:[...records],values:[...values]}),
            restoreFixtureCheckpoint:checkpoint=>{
                // Test-only rewind for the negative pending-edit branch;
                // never an application recovery operation.
                records.clear();values.clear();
                for(const [k,v] of structuredClone(checkpoint.records))records.set(k,v);
                for(const [k,v] of structuredClone(checkpoint.values))values.set(k,v);
            },
            hideEvidence:()=>{const old=evidence;evidence=null;return()=>{evidence=old;};},
            addFreshGeneration:(id,generation)=>{
                const localId=name+"-fresh-"+generation;
                assert.ok(!mapping.references.some(r=>r.serverId===id));
                ids.add(localId);mapping.references.push({localId,serverId:id,generation});
                return localId;
            },
            retireLocal:(record,id)=>{
                const ref=mapping.references.find(r=>r.serverId===id);
                assert.ok(ref);assert.equal(record.stops[id],undefined);
                const tomb=Object.values(record.tombstones).find(t=>t.id===id&&t.generation===ref.generation);
                assert.ok(tomb);
                // Actual existing local route/gig removal logic, with
                // the verified canonical tombstone and mapping outcome.
                write(clear.removeSelectedStops(read(),[ref.localId]));
                gigs.writeGigs(storage,readGigs().filter(g=>g.stopId!==ref.localId));
                ids.delete(ref.localId);mapping.references=mapping.references.filter(r=>r.serverId!==id);
                evidence={retired:[{serverId:id,generation:tomb.generation}]};
            }};
    }

    const a=await device("laptop"),b=await device("phone"),c=await device("second-phone"),d=await device("queued-phone");
    const day={routeDate:"2026-12-10",departureTime:"08:00",preferredFinishTime:"15:00",
        homeByTime:"17:00",timeZone:"America/Chicago"};
    async function startThroughActualHandler(d,approved=true){
        const source=require("node:fs").readFileSync(require("node:path").join(__dirname,"../app.js"),"utf8");
        const from=source.indexOf("\nif (els.startNewRoute) {\n    els.startNewRoute.addEventListener(");
        const to=source.indexOf("function openGoogleInsertionCityPicker",from);
        assert.ok(from>=0&&to>from);
        let click;
        const routeStatus={textContent:""};
        const ctx={els:{routeStatus,startNewRoute:{addEventListener:(name,fn)=>{assert.equal(name,"click");click=fn;}}},
            routeHistory:d.read(),confirm:()=>approved,startPendingRoute:routes.startPendingRoute,
            savedJobIds:()=>d.ids,localStorage:d.storage,writeRouteHistory:routes.writeRouteHistory,
            FMRWorkdayContext:{defaultDayContext:()=>day},FMRRouteHistory:routes,
            FMRManualGigs:{readSyncGigs:d.readGigs},FMRLocalWorkWriterGate:d.mounted.writerGate,
            FMRActiveRouteOwnerEvents:d.mounted.events,renderAll(){},activeRouteSlot:"google",routeIds:[],
            clearNavigationPauseState(){}};
        require("node:vm").runInNewContext(source.slice(from,to),ctx);
        click();
        const immediate=routeStatus.textContent;
        await d.mounted.events.flush();
        await new Promise(resolve=>setImmediate(resolve));
        return {immediate,final:routeStatus.textContent};
    }
    try{
        const [aa,ab]=a.localIds;
        const gig=gigs.createGig({id:"kept-gig",stopId:ab,routeIncluded:true,notes:"keep"},
            {now:"2026-12-07T12:00:00Z"});
        const plan=planning.createPlanningRecord({kind:"gig",workItemId:gig.id,serviceMinutes:25},
            {now:"2026-12-07T12:00:00Z"});
        const oldPlan=planning.createPlanningRecord({kind:"workbook",workItemId:"WO-OLD",serviceMinutes:5},
            {now:"2026-12-07T12:00:00Z"});
        await a.run(async()=>{
            gigs.writeGigs(a.storage,[gig],a.ids);
            planning.writePlanningRecords(a.storage,[plan,oldPlan]);
            let history=routes.startPendingRoute(routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),
                [aa],"2026-12-07T12:00:00Z",a.ids,{[aa]:["WO-OLD"]}).history,a.ids).history;
            history=routes.setGigRouteMembership(history,gig,true,a.ids);
            history=routes.completeActivePlanStop(history,aa,a.ids,"2026-12-07T13:00:00Z");
            history=routes.setRouteOptimizationStatus(history,"google","google_optimized",a.ids);
            history=routes.setRouteOptimizationStatus(history,"basic","basic_optimized",a.ids);
            a.write(history);
            await a.runtime.joinLocal(await a.runtime.inspectLocalJoin());await a.runtime.resumeOutbound();
        });
        for(const receiver of [b,c,d])await receiver.run(async()=>receiver.runtime.apply((await receiver.runtime.inspectOperator()).projection));
        const oldWriteCount=f.writes().filter(x=>x===fileId).length;
        const oldPlanId=a.read().activePlan.planId;
        assert.equal(a.read().activePlan.days[0].completedWorkItems.length,1);
        // Actual owner writes on an offline receiver: three durable saves,
        // not an invented success response from resumeOutbound.
        d.online(false);
        for(let i=0;i<3;i++)await d.run(async()=>{
            const status=d.read().google.optimizationStatus==="google_optimized"?"not_optimized":"google_optimized";
            routes.writeRouteHistory(d.storage,
                routes.setRouteOptimizationStatus(d.read(),"google",status,d.ids),d.ids,{ownerAction:"google-optimize"});
            assert.equal((await d.mounted.events.notify({kind:"route",action:"google-optimize"})).status,"offline");
        });
        assert.equal((await d.runtime.localReviewStatus()).queuedCount,3);
        const routeOnlyQueue=d.checkpoint();
        // The same queue plus real independent work must not be discarded.
        const unsentGig=gigs.createGig({id:"unsent-independent",stopId:d.localIds[0],routeIncluded:false,notes:"unsent work"},
            {now:"2026-12-10T11:00:00Z"});
        await d.run(async()=>{
            const event={kind:"gig",action:"create",before:null,after:unsentGig};
            gigs.writeGigs(d.storage,[...d.readGigs(),unsentGig],d.ids,{ownerEvent:event});
            assert.equal((await d.mounted.events.notify(event)).status,"offline");
        });
        assert.equal((await d.runtime.localReviewStatus()).queuedCount,4);
        const mixedQueue=d.checkpoint();
        // Exercise the existing verified Home invalidation owner (no
        // schedule in this optimized fixture; no timing proof fabricated).
        for(const d of [a,b,c])await d.run(()=>{
            // One receiver has a verified selective preference invalidation,
            // not the former all-slot Home-only exception.
            routes.invalidateSharedTiming(d.storage,d===b?{preferenceChanged:true}:{homeChanged:true});
            assert.equal(d.read().google.optimizationStatus,"not_optimized");
            assert.equal(d.read().basic.optimizationStatus,d===b?"basic_optimized":"not_optimized");
            if(d!==b){
                if(d===c){
                    d.mounted.writerGate.markLocalOnly();
                    d.write(clear.clearEntireLocalPlan(d.read(),d.ids));
                    const orphan=planning.createPlanningRecord({kind:"gig",workItemId:"orphan-september",
                        serviceMinutes:5},{now:"2026-09-11T03:00:30Z"});
                    planning.writePlanningRecords(d.storage,[...d.readPlans(),orphan]);
                    assert.notEqual(d.read().activePlan?.planId,oldPlanId);
                }
                routes.writeVerifiedPendingWorkbookRoute(d.storage,[d.localIds[0]],
                    "2026-12-10T12:00:00Z",d.ids,{[d.localIds[0]]:["WO-FRESH"]},
                    {[d.localIds[0]]:19},"2026-12-10",{localOnly:true});
                assert.equal(d.mounted.writerGate.readBoundary().kind,"local-only");
            }else assert.equal(d.mounted.writerGate.readBoundary(),null);
        });
        const cancelled=a.checkpoint();
        await a.run(()=>startThroughActualHandler(a,false));
        assert.deepEqual(a.checkpoint(),cancelled);
        assert.equal(f.writes().filter(x=>x===fileId).length,oldWriteCount);
        // A different local edit cannot borrow the explicit fresh start
        // authorization, and the original local-only fence remains usable.
        const original=a.checkpoint();
        await a.run(()=>{
            gigs.writeGigs(a.storage,a.readGigs().map(g=>({...g,notes:"unrelated edit"})),a.ids);
        });
        const failedFeedback=await a.run(()=>startThroughActualHandler(a));
        assert.match(failedFeedback.immediate,/shared confirmation pending/);
        assert.match(failedFeedback.final,/Shared route not confirmed/);
        assert.equal(a.mounted.writerGate.readBoundary().kind,"local-only");
        assert.equal(a.readGigs()[0].notes,"unrelated edit");
        assert.equal(f.writes().filter(x=>x===fileId).length,oldWriteCount);
        a.restoreFixtureCheckpoint(original);
        // Divergent, acknowledged old-work planning is kept locally, not
        // carried into the fresh route or silently overwritten.
        const isolated=new Map();
        for(const d of [a]){
            const row={...oldPlan,serviceMinutes:d===a?10:15,revision:oldPlan.revision+1,
                updatedAt:"2026-12-10T13:00:00.000Z"};
            await d.run(()=>planning.writePlanningRecords(d.storage,d.readPlans().map(p=>
                p.workItemId===oldPlan.workItemId?row:p)));
            isolated.set(d,row);
        }
        await b.run(()=>{
            const interrupted=routes.setRouteOptimizationStatus(b.read(),"google","google_optimized",b.ids);
            globalThis.FMRLocalWorkWriterGate=b.mounted.writerGate;
            try{routes.writeRouteHistory(b.storage,interrupted,b.ids,{recordRouteSlot:true});}
            finally{delete globalThis.FMRLocalWorkWriterGate;}
            assert.equal(b.mounted.writerGate.readBoundary().kind,"route-slot");
        });
        // The third device has a different pending export and must not be
        // overwritten until the exact shared work is reviewed.
        // The third receiver has additional old-plan bookkeeping only.
        await c.run(()=>{
            const changed=JSON.parse(JSON.stringify(c.read()));
            const p=changed.activePlan;
            p.revision++;
            p.updatedAt=new Date(Date.parse(p.updatedAt)+1000).toISOString();
            for(const day of p.days){day.revision++;day.updatedAt=p.updatedAt;}
            routes.writeRouteHistory(c.storage,changed,c.ids);
        });
        const samePreview=c.checkpoint();
        await c.run(()=>routes.writeVerifiedPendingWorkbookRoute(c.storage,[c.localIds[0]],
            "2026-12-11T12:00:00Z",c.ids,{[c.localIds[0]]:["WO-DIFFERENT"]},null,
            "2026-12-11",{localOnly:true}));
        const feedback=await a.run(()=>startThroughActualHandler(a));
        assert.match(feedback.immediate,/shared confirmation pending/);
        assert.match(feedback.final,/Shared route confirmed/);
        assert.deepEqual(await a.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
        assert.equal(f.writes().filter(x=>x===fileId).length,oldWriteCount+1);
        const remote=(await a.call("activeRouteRead")).record.payload;
        assert.equal(remote.history.pending,null);
        assert.notEqual(remote.history.activePlan.planId,oldPlanId,"confirmed replacement must not rebase onto the old plan");
        assert.deepEqual(remote.history.activePlan.days[0].completedWorkItems??[],[],"retire old acknowledged progress");
        assert.equal(remote.history.activePlan.days[0].dayContext.routeDate,"2026-12-10");
        assert.deepEqual(remote.history.activePlan.workItems.filter(w=>w.kind==="workbook").map(w=>w.workItemId),["WO-FRESH"]);
        // The receiving phones miss the initial shared start. Complete
        // the workbook stop on the laptop before either phone refreshes.
        await a.run(async()=>{
            routes.writeRouteHistory(a.storage,
                routes.completeActivePlanStop(a.read(),aa,a.ids,"2026-12-10T14:00:00Z"),
                a.ids,{ownerAction:"complete-stop"});
            const result=await a.mounted.events.notify({kind:"route",action:"complete-stop"});
            assert.equal(result.status,"synced");
        });
        // A genuine mixed queue remains reviewable; no queued save may
        // overwrite the newer shared plan. Then exercise the route-only case
        // from the exact earlier fixture checkpoint.
        d.online(true);
        assert.equal((await d.run(()=>d.mounted.refresh())).code,"ROUTE_DEVICE_REMOTE_CHANGED");
        assert.deepEqual(d.checkpoint(),mixedQueue);
        assert.equal(d.readGigs().find(g=>g.id===unsentGig.id).notes,"unsent work");
        d.restoreFixtureCheckpoint(routeOnlyQueue);
        assert.deepEqual(await d.run(()=>d.mounted.refresh()),{status:"synced",projected:true});
        assert.deepEqual(await d.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
        assert.equal(d.read().activePlan.planId,remote.history.activePlan.planId);
        assert.equal(d.readGigs().find(g=>g.id===gig.id).notes,"keep");
        assert.deepEqual(d.readPlans().find(p=>p.workItemId===plan.workItemId),plan);
        assert.equal(f.writes().filter(x=>x===fileId).length,oldWriteCount+2,"receiver never republishes old queue");
        assert.deepEqual(await b.run(()=>b.mounted.refresh()),{status:"synced",projected:true});
        assert.equal((await c.run(()=>c.mounted.refresh())).status,"review");
        assert.equal(c.read().pending.orderIdsByStopId[c.localIds[0]][0],"WO-DIFFERENT");
        c.restoreFixtureCheckpoint(samePreview);
        await c.run(()=>gigs.writeGigs(c.storage,c.readGigs().map(g=>({...g,notes:"independent local edit"})),c.ids));
        const independentConflict=await c.run(()=>c.mounted.refresh());
        assert.equal(independentConflict.code,"ROUTE_DEVICE_LOCAL_ONLY_REVIEW");
        assert.equal(c.readGigs().find(g=>g.id===gig.id).notes,"independent local edit");
        c.restoreFixtureCheckpoint(samePreview);
        assert.equal((await c.run(()=>c.mounted.refresh())).status,"synced");
        assert.equal(c.readPlans().find(p=>p.workItemId==="orphan-september").serviceMinutes,5);
        // A fence with no changed local bytes cannot block future reception.
        await c.run(()=>c.mounted.writerGate.markLocalOnly());
        assert.deepEqual(await c.run(()=>c.mounted.refresh()),{status:"unchanged"});
        assert.equal(c.mounted.writerGate.readBoundary(),null);
        for(const d of [a,b,c]){
            assert.equal(d.mounted.writerGate.readBoundary(),null);
            assert.equal(d.read().pending,null);
            assert.equal(d.read().activePlan.planId,remote.history.activePlan.planId);
            const completed=d.read().activePlan.days[0].completedWorkItems;
            assert.deepEqual(completed.map(w=>[w.kind,w.workItemId,w.stopId]),
                [["workbook","WO-FRESH",d.localIds[0]]]);
            assert.deepEqual(d.read().google.routeIds,[d.localIds[1]]);
            assert.deepEqual(d.read().basic.routeIds,[d.localIds[1]]);
            assert.equal(d.read().google.orderIdsByStopId[d.localIds[0]],undefined);
            assert.equal(d.readGigs()[0].notes,"keep");
            assert.deepEqual(d.readPlans().find(p=>p.workItemId===plan.workItemId),plan);
            assert.deepEqual(d.readPlans().find(p=>p.workItemId===oldPlan.workItemId),isolated.get(d)??oldPlan);
            assert.deepEqual(await d.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
        }
        assert.equal(f.writes().filter(x=>x===fileId).length,oldWriteCount+2);
        // Reported field sequence: clear every device, including a phone
        // with three obsolete queued saves, then search the workbook once.
        d.online(false);
        for(let i=0;i<3;i++)await d.run(async()=>{
            const status=d.read().google.optimizationStatus==="google_optimized"?"not_optimized":"google_optimized";
            routes.writeRouteHistory(d.storage,routes.setRouteOptimizationStatus(d.read(),"google",status,d.ids),
                d.ids,{ownerAction:"google-optimize"});
            assert.equal((await d.mounted.events.notify({kind:"route",action:"google-optimize"})).status,"offline");
        });
        assert.equal((await d.runtime.localReviewStatus()).queuedCount,3);
        for(const receiver of [b,c,d])await receiver.run(()=>{
            receiver.mounted.writerGate.markLocalOnly();
            receiver.write(clear.clearEntireLocalPlan(receiver.read(),receiver.ids));
            assert.equal(receiver.read().pending,null);
            assert.equal(receiver.mounted.writerGate.readBoundary().kind,"local-only");
        });
        const beforeClearWrites=f.writes().filter(x=>x===fileId).length;
        await a.run(async()=>{
            // Local route drift followed by a committed slot journal,
            // as in the reproduced interrupted-route failure. All real
            // gig/planning rows are still exactly the acknowledged values.
            const changeStatus=(history,slot)=>routes.setRouteOptimizationStatus(history,slot,
                history[slot].optimizationStatus==="manually_changed"?"not_optimized":"manually_changed",a.ids);
            a.write(changeStatus(a.read(),"google"));
            routes.writeRouteHistory(a.storage,changeStatus(a.read(),"basic"),a.ids,{recordRouteSlot:true});
            assert.equal(a.mounted.writerGate.boundaryState(a.mounted.writerGate.readBoundary()),"committed");
            await assert.rejects(a.runtime.recoverRouteWrite(),{code:"ROUTE_DEVICE_LOCAL_BOUNDARY"});
            const source=require("node:fs").readFileSync(require("node:path").join(__dirname,"../app.js"),"utf8");
            const from=source.indexOf("function clearEntireLocalRoutePlan(");
            const to=source.indexOf("globalThis.FMRSharedAddressControls",from);
            const refsFrom=source.indexOf("function currentProtectedRouteIds(");
            const refsTo=source.indexOf("function incomingDeletionGigEntries(",refsFrom);
            let approved=false,confirmations=0;
            const ctx={els:{routeStatus:{textContent:""}},
                routeProjectionBusy:()=>false,readRouteHistory:routes.readRouteHistory,savedJobIds:()=>a.ids,
                localStorage:a.storage,confirm:message=>{assert.match(message,/all approved devices/);confirmations++;return approved;},
                FMRRouteWorkClear:clear,FMRLocalWorkWriterGate:a.mounted.writerGate,FMRActiveRouteOwnerEvents:a.mounted.events,
                FMRGigContract:gigs,FMRManualGigs:{readSyncGigs:a.readGigs,
                    applySyncGigs:(before,after)=>{assert.deepEqual(before,a.readGigs());gigs.writeGigs(a.storage,after,a.ids);}},
                writeRouteHistory:routes.writeRouteHistory,routeHistory:a.read(),routeIds:[],activeRouteSlot:"google",
                sharedAddressController:null,clearNavigationPauseState(){},renderAll(){},alert:message=>assert.fail(message)};
            require("node:vm").runInNewContext(source.slice(refsFrom,refsTo)+source.slice(from,to),ctx);
            const click=()=>ctx.clearEntireLocalRoutePlan(true);
            const cancelled=a.checkpoint(),keptGigs=a.readGigs(),keptPlanning=a.readPlans();
            await click();
            assert.deepEqual(a.checkpoint(),cancelled);
            approved=true;
            await click();
            assert.equal(confirmations,2);
            await a.mounted.events.flush();
            assert.deepEqual(a.readGigs().map(g=>({...g,routeIncluded:false,updatedAt:"timestamp"})),
                keptGigs.map(g=>({...g,routeIncluded:false,updatedAt:"timestamp"})));
            assert.ok(a.readGigs().every(g=>!g.routeIncluded));
            assert.deepEqual(a.readPlans(),keptPlanning);
            assert.equal(a.mounted.writerGate.readBoundary(),null);
            await new Promise(resolve=>setImmediate(resolve));
            assert.match(ctx.els.routeStatus.textContent,/Shared route retired/);
        });
        const cleared=(await a.call("activeRouteRead")).record.payload;
        assert.equal(cleared.history.pending,null);
        assert.equal(Object.keys(cleared.generations).length,0);
        assert.equal(cleared.independentGigs.find(row=>row.gig.id===gig.id).gig.notes,"keep");
        assert.ok(cleared.independentGigs.every(row=>!row.gig.routeIncluded));
        assert.equal(f.writes().filter(x=>x===fileId).length,beforeClearWrites+1);
        for(const receiver of [b,c])assert.equal((await receiver.run(()=>receiver.mounted.refresh())).status,"synced");
        await a.run(async()=>{
            const stamp="2026-12-12T16:00:00Z",id=a.localIds[0];
            routes.writeVerifiedPendingWorkbookRoute(a.storage,[id],stamp,a.ids,{[id]:["WO-NEXT"]},null,"2026-12-12",{localOnly:true});
            routes.writeRouteHistory(a.storage,a.read(),a.ids,{ownerAction:"workbook-pending"});
            const sent=await a.mounted.events.notify({kind:"route",action:"workbook-pending"});
            assert.equal(sent.status,"synced");
        });
        d.online(true); // this receiver missed the shared clear
        for(const receiver of [b,c,d]){
            assert.equal((await receiver.run(()=>receiver.mounted.refresh())).status,"synced");
            assert.deepEqual(receiver.read().pending.orderIdsByStopId[receiver.localIds[0]],["WO-NEXT"]);
            assert.equal(receiver.read().google?.routeIds.length??0,0);
            assert.equal(receiver.read().basic?.routeIds.length??0,0);
            assert.deepEqual(await receiver.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
            assert.equal(receiver.readGigs().find(g=>g.id===gig.id).notes,"keep");
            assert.deepEqual(receiver.readPlans().find(p=>p.workItemId===plan.workItemId),plan);
        }
        assert.equal(f.writes().filter(x=>x===fileId).length,beforeClearWrites+2,"obsolete queue was not uploaded");
        // Actual incoming projection interruption: local history is written
        // but atomic journal/acknowledgment commit fails. The laptop moves
        // on before the phone recovers, as in the field revision-39 review.
        const startFeedback=await a.run(()=>startThroughActualHandler(a));
        assert.match(startFeedback.final,/Shared route confirmed/);
        c.interruptCommit(true);
        assert.equal((await c.run(()=>c.mounted.refresh())).status,"paused");
        assert.deepEqual(await c.runtime.localReviewStatus(),{recovery:true});
        c.interruptCommit(false);
        const independentBefore={gigs:c.readGigs(),planning:c.readPlans()};
        await a.run(async()=>{
            routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),a.localIds[0],a.ids,
                "2026-12-12T17:00:00Z"),a.ids,{ownerAction:"complete-stop"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"complete-stop"})).status,"synced");
        });
        const beforeReceive=f.writes().filter(x=>x===fileId).length;
        assert.deepEqual(await c.run(()=>c.mounted.refresh()),{status:"synced",projected:true});
        assert.deepEqual(await c.runtime.localReviewStatus(),{joined:true,pending:false,localChanged:false});
        assert.equal(c.read().activePlan.planId,a.read().activePlan.planId);
        assert.equal(c.read().pending,null);
        assert.deepEqual(c.read().activePlan.days[0].completedWorkItems.map(w=>w.workItemId),["WO-NEXT"]);
        assert.deepEqual(c.readGigs(),independentBefore.gigs);
        assert.deepEqual(c.readPlans(),independentBefore.planning);
        assert.equal(f.writes().filter(x=>x===fileId).length,beforeReceive,"receiver did not publish retired journal");
        // Both phones can miss the publication of an additive preview and
        // first see the same plan after the laptop has consumed the preview.
        const additionBase="2026-12-13T12:00:00.000Z",additionStamp="2026-12-13T13:00:00.000Z";
        await a.run(async()=>{
            routes.writeVerifiedPendingWorkbookRoute(a.storage,[aa],additionBase,a.ids,
                {[aa]:["WO-BASE"]},null,null,{localOnly:true});
            routes.writeRouteHistory(a.storage,a.read(),a.ids,{ownerAction:"workbook-pending"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"workbook-pending"})).status,"synced");
            assert.match((await startThroughActualHandler(a)).final,/Shared route confirmed/);
        });
        for(const receiver of [b,c,d])
            assert.equal((await receiver.run(()=>receiver.mounted.refresh())).status,"synced");
        const additionPlan=a.read().activePlan.planId;
        for(const receiver of [a,b,c,d])await receiver.run(()=>{
            const [existing,id]=receiver.localIds;
            assert.equal(routes.activeWorkbookSource(receiver.read()),additionBase,receiver.localIds[0]);
            routes.writeVerifiedPendingWorkbookRoute(receiver.storage,[id,existing],additionStamp,receiver.ids,
                {[id]:[receiver===d?"WO-DIFFERENT":"WO-ADD"],[existing]:["WO-ADD-A"]},null,null,{localOnly:true},additionBase);
            assert.equal(receiver.mounted.writerGate.readBoundary().kind,"local-only");
        });
        const cleanPreview=b.checkpoint();
        await b.run(()=>b.write(routes.setRouteOptimizationStatus(b.read(),"google","manually_changed",b.ids)));
        const changedPreview=b.checkpoint();
        await a.run(async()=>{
            routes.writeRouteHistory(a.storage,a.read(),a.ids,{ownerAction:"workbook-pending"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"workbook-pending"})).status,"synced");
            const h=a.read();
            routes.commitGoogleInsertion(a.storage,{planId:h.activePlan.planId,planRevision:h.activePlan.revision,
                dayId:h.activePlan.activeDayId,originalIds:h.google.routeIds,newStopId:[ab,aa],orderedIds:[aa,ab]},
                a.ids,{ownerAction:"google-insert"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"google-insert"})).status,"synced");
        });
        const addedPayload=(await a.call("activeRouteRead")).record.payload;
        assert.equal(addedPayload.history.activePlan.planId,additionPlan);
        assert.equal(addedPayload.history.pending,null);
        const additionWrites=f.writes().length;
        assert.equal((await b.run(()=>b.mounted.refresh())).code,"ROUTE_DEVICE_LOCAL_BOUNDARY");
        assert.deepEqual(b.checkpoint(),changedPreview,"real local route edit remains protected");
        const differentPreview=d.checkpoint();
        assert.equal((await d.run(()=>d.mounted.refresh())).code,"ROUTE_DEVICE_LOCAL_BOUNDARY");
        assert.deepEqual(d.checkpoint(),differentPreview,"different workbook identity remains protected");
        b.restoreFixtureCheckpoint(cleanPreview);
        assert.deepEqual(await b.run(()=>b.mounted.refresh()),{status:"synced",projected:true});
        assert.deepEqual(b.read().google.routeIds,b.localIds);
        assert.equal(b.read().pending,null);
        assert.equal(b.mounted.writerGate.readBoundary(),null);
        assert.equal(b.read().activePlan.workItems.filter(w=>w.workItemId==="WO-ADD").length,1);
        assert.deepEqual(b.read().google.orderIdsByStopId[b.localIds[0]],["WO-BASE","WO-ADD-A"]);
        assert.equal(f.writes().length,additionWrites,"receipt is read-only");
        await a.run(async()=>{
            routes.writeRouteHistory(a.storage,routes.completeActivePlanStop(a.read(),ab,a.ids,
                "2026-12-13T14:00:00Z"),a.ids,{ownerAction:"complete-stop"});
            assert.equal((await a.mounted.events.notify({kind:"route",action:"complete-stop"})).status,"synced");
        });
        assert.deepEqual(await c.run(()=>c.mounted.refresh()),{status:"synced",projected:true});
        assert.equal(c.read().pending,null);
        assert.equal(c.mounted.writerGate.readBoundary(),null);
        assert.deepEqual(c.read().google.routeIds,[c.localIds[0]]);
        assert.deepEqual(c.read().google.orderIdsByStopId[c.localIds[0]],["WO-BASE","WO-ADD-A"]);
        assert.deepEqual(c.read().activePlan.days[0].completedWorkItems.map(w=>w.workItemId),["WO-ADD"]);
        assert.equal(f.writes().length,additionWrites+1,"completed added job was not resurrected or republished");
        f.backupUnchanged();
    }finally{a.mounted.dispose();b.mounted.dispose();c.mounted.dispose();d.mounted.dispose();}
});

test("paired route read searches once and independently confirms both exact files",async()=>{
    for(const mode of ["","paginated"]){
        const f=fixture();f.list(mode);
        const result=await f.storage().read(f.auth);
        assert.equal(result.record.epoch,f.record.epoch);
        assert.equal(result.addressRevision,f.addresses.revision);
        const requests=f.reads().map(v=>new URL(v));
        assert.equal(requests.length,mode==="paginated"?8:7);
        assert.equal(requests[0].pathname.split("/").at(-1),folderId);
        assert.equal(requests.at(-1).pathname.split("/").at(-1),folderId);
        const lists=requests.filter(u=>u.pathname==="/drive/v3/files");
        assert.equal(lists.length,mode==="paginated"?2:1);
        for(const id of [fileId,sharedFileId]){
            const gets=requests.filter(u=>u.pathname.endsWith("/"+id));
            assert.equal(gets.length,2);
            assert.equal(gets[0].searchParams.get("alt"),"media");
            assert.ok(gets[1].searchParams.has("fields"));
        }
        assert.deepEqual(f.writes(),[]);
    }
});
test("paired route read refuses ambiguity or wrong pins before downloading either file",async()=>{
    for(const [mode,code] of [
        ["duplicate","DRIVE_RECORD_DUPLICATE"],["duplicate-shared","DRIVE_RECORD_DUPLICATE"],
        ["late-duplicate","DRIVE_RECORD_DUPLICATE"],["missing-shared","DRIVE_ACCESS_REQUIRED"],
        ["wrong-pin","DRIVE_RECORD_INVALID"],["wrong-parent","DRIVE_RECORD_INVALID"],
        ["incomplete","DRIVE_SEARCH_INCOMPLETE"]
    ]){
        const f=fixture();f.list(mode);
        await assert.rejects(f.storage().read(f.auth),{code});
        assert.equal(f.reads().some(v=>new URL(v).searchParams.get("alt")==="media"),false);
        assert.deepEqual(f.writes(),[]);
    }
});
test("paired route read fails closed on changed file version or folder scope",async()=>{
    for(const [mode,code] of [["shared-version-drift","DRIVE_RECORD_CHANGED"],["folder-changed","DRIVE_ACCESS_REQUIRED"]]){
        const f=fixture();f.list(mode);
        await assert.rejects(f.storage().read(f.auth),{code});
        assert.deepEqual(f.writes(),[]);
    }
});

test("ordinary automatic receiver consumes a single authorized paired snapshot; changed targets and fallback stay fresh",async()=>{
    const {webcrypto}=require("node:crypto");
    const {createActiveRouteHttpService}=require("../fmr-active-route-http.js");
    const {createSharedSyncService}=require("../fmr-shared-sync-http.js");
    const {createController}=require("../fmr-shared-address-sync.js");
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const contract=require("../contract.js");
    const f=fixture(),actor={environment:"candidate",...scope},ctx={actor,credential:{deviceId,secret:"fixture"},
        sessionExpiresAt:Date.now()+100000,revalidateSession:async()=>true};
    const authorize=async(a,c)=>({...a,role:"owner",deviceId:c.deviceId,grantSubject:scope.subject,version:"v1",
        folderId,activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,fileIds:pins});
    const ws={authorizeActiveRoute:authorize,authorizeSharedSync:authorize};
    const grant={currentBinding:async()=>({subject:scope.subject,generation:"g1"}),access:async b=>({...b,accessToken:"fixture-only"})};
    const options={...config,existingFileIds:pins,key:"a".repeat(64),workspaceStore:ws,grant,fetchImpl:f.fetchImpl};
    const sharedService=createSharedSyncService({...options,fileId:sharedFileId,
        store:{read:()=>f.store.read("manualWork"),compareAndSet:(k,v,p)=>f.store.compareAndSet("manualWork",v,p)}});
    const service=createActiveRouteHttpService({...options,store:f.store,sharedSync:sharedService});
    const call=(kind,input,context=ctx)=>service.handle(kind,{...context,input});
    const copy=v=>structuredClone(v),records=new Map(),values=new Map();
    const store={read:async k=>copy(records.get(k)??null),replace:async(k,v)=>records.set(k,copy(v)),
        replacePair:async(k1,v1,k2,v2)=>{records.set(k1,copy(v1));records.set(k2,copy(v2));}};
    const locks={request:(_n,_o,fn)=>fn()},routeStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
    let localStops=[contract.normalizeStop({id:"local-a",...addressFields.identity,...addressFields.pin,
        label:addressFields.label,source:addressFields.source,notes:addressFields.notes})];
    let localHome=null,preference=true,savedGigs=[],savedPlanning=[],mode="",combined=0,standaloneShared=0,standaloneRoute=0;
    const address=createController({scope:{...actor,deviceId},store,locks,crypto:webcrypto,
        request:async(kind,input)=>{assert.equal(kind,"sharedSync");assert.equal(input,undefined);
            standaloneShared++;return sharedService.handle("GET",ctx);},
        canUseLocal:()=>true,isConnected:()=>true,local:{readStops:()=>copy(localStops),readHome:()=>copy(localHome),
            writeStops:v=>{localStops=copy(v);return true;},writeHome:v=>{localHome=copy(v);return true;},
            readPreference:()=>preference,writePreference:v=>{preference=v;return true;},canProject:()=>true,canRemove:()=>true}});
    await address.initialize(await sharedService.handle("GET",ctx),{"local-a":f.stopId});
    const runtime=createUnifiedWorkRuntime({scope:{...actor,deviceId},addressController:address,store,locks,crypto:webcrypto,
        routeStorage,transport:{
            read:()=>{standaloneRoute++;return call("activeRouteRead",null);},
            readCombined:async()=>{combined++;
                if(mode==="old")throw Object.assign(Error("old server"),{statusCode:404});
                if(mode==="conflict")throw Object.assign(Error("retirement needed"),{statusCode:409,code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
                if(mode==="denied")throw Object.assign(Error("denied"),{statusCode:403});
                const pair=await call("activeRouteCombinedRead",null);
                if(mode==="mismatch")pair.route.addressRevision++;
                return pair;},
            prepareIntent:(operation,base)=>call("activeRouteIntent",{operation,base}),
            save:(operation,proof)=>call("activeRouteSave",{operation,proof})},
        gigOwner:{readSyncGigs:()=>copy(savedGigs),canProjectSyncGigs:()=>true,
            applySyncGigs:(before,after)=>{assert.deepEqual(before,savedGigs);savedGigs=after;}},
        planningOwner:{readSyncPlanning:()=>copy(savedPlanning),applySyncPlanning:(before,after)=>{
            assert.deepEqual(before,savedPlanning);savedPlanning=after;}},
        canProject:()=>true,canUseLocal:()=>true,isConnected:()=>true});
    // Establish acknowledged state through the ordinary reviewed route owner.
    await runtime.apply(await runtime.inspect());
    assert.equal((await runtime.status()).joined,true);
    const count=()=>({combined,standaloneShared,standaloneRoute,drive:f.reads().length});
    let before=count();
    assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});
    assert.deepEqual(count(),{...before,combined:before.combined+1,drive:before.drive+7});
    // A newer route is received from the same paired observation, with the
    // original fresh verification/commit reads retained for actual projection.
    const replacement=f.op();
    replacement.payload.work=require("../fmr-route-work-sync.js").capture(replacement.payload.history,[],[]);
    await f.storage().save(f.auth,replacement);
    before=count();
    assert.deepEqual(await runtime.receiveNewer(),{status:"synced",projected:true});
    assert.equal(combined,before.combined+1);
    assert.equal(standaloneShared,before.standaloneShared);
    assert.ok(standaloneRoute>before.standaloneRoute);
    assert.ok(routes.readRouteHistory(routeStorage).activePlan);
    // Older server: original two independently authorized reads still work.
    for(const fallback of ["old","conflict"]){
        mode=fallback;before=count();
        assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});
        assert.deepEqual(count(),{combined:before.combined+1,standaloneShared:before.standaloneShared+1,
            standaloneRoute:before.standaloneRoute+1,drive:before.drive+11});
    }
    // Denial and contradictory observations are not treated as fallback.
    for(const bad of ["denied","mismatch"]){
        mode=bad;before=count();
        await assert.rejects(runtime.receiveNewer());
        assert.equal(standaloneShared,before.standaloneShared);
        assert.equal(standaloneRoute,before.standaloneRoute);
    }
    assert.equal(f.writes().length,1);
    f.backupUnchanged();
});

test("paired disclosure refuses changed shared authority and preserves reservation validation",async()=>{
    const sharedAuth=async()=>({...decision,fileId:sharedFileId});
    for(const mode of ["wrong-policy","wrong-grant","wrong-file","revoked-after","malformed-fence","changed-reservation"]){
        const f=fixture();
        let calls=0,reads=0;
        const storage=f.storage({store:{read:async kind=>{
            reads++;assert.equal(kind,"manualWork");
            if(mode==="malformed-fence")return {version:"1",pending:null,workbookFence:{}};
            if(mode==="changed-reservation")return {version:String(reads),pending:null};
            return null;
        },compareAndSet:async()=>assert.fail("read attempted a write")}});
        const authorizeShared=async input=>{
            calls++;
            const g=await sharedAuth();
            if(mode==="wrong-policy")g.policyVersion="v2";
            if(mode==="wrong-grant")g.grantGeneration="g2";
            if(mode==="wrong-file")g.fileId="wrong";
            if(mode==="revoked-after"&&input.confirmOnly)throw Error("revoked");
            return g;
        };
        await assert.rejects(storage.readCombined(f.auth,authorizeShared));
        const after=["revoked-after","changed-reservation"].includes(mode);
        assert.equal(f.reads().length,after?7:0);
        assert.equal(calls,mode==="revoked-after"?2:1);
        assert.deepEqual(f.writes(),[]);
    }
});

test("December 19 recovery: settle stranded workbook batch and start existing preview",()=>stage1AddressCorrectionFixture("dec19-pending"));

test("December 19 comparison: settle addresses before publishing workbook pending",()=>stage1AddressCorrectionFixture("dec19-address-first"));

test("December 19 unified clear: retire full plan and both routed and independent checked gigs",()=>stage1AddressCorrectionFixture("dec19-unified-clear"));


test("December 19 receiving-side interrupted recovery with missing address",()=>stage1AddressCorrectionFixture("dec19-receiver"));
test("interrupted incoming recovery with missing address and changed Home",()=>stage1AddressCorrectionFixture("dec19-receiver-home"));
test("interrupted incoming recovery with missing address and changed Home By",()=>stage1AddressCorrectionFixture("dec19-receiver-preference"));
test("interrupted incoming recovery with unrelated confirmed retirement",()=>stage1AddressCorrectionFixture("dec19-receiver-retirement"));
test("interrupted incoming recovery with unrelated confirmed retirement and changed Home",()=>stage1AddressCorrectionFixture("dec19-receiver-retirement-home"));
test("interrupted incoming recovery with concurrent verified pin change",()=>stage1AddressCorrectionFixture("dec19-receiver-pin"));
test("interrupted incoming recovery cannot validate timing against a deferred corrected pin",()=>stage1AddressCorrectionFixture("dec19-receiver-pin-timing"));
test("interrupted incoming recovery resumes exact partial address projection with a deferred pin",()=>stage1AddressCorrectionFixture("dec19-receiver-pin-restart"));
