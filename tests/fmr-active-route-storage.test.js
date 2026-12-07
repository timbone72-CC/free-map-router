"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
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
    accessToken:"fixture-only",observedBaseVerified:true,replacementIntentVerified:true,recoveryAuthorized:true};
const auth = async () => ({...decision});
const addressFields = {identity:{address:"1 Example St",addressAliases:[]},
    pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""};
function fixture() {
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
    let row=null, version=0, writes=[], afterReserve=null, duringPatch=null, failure="", listMode="";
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
        if(failure==="unconfirmed"&&writes.length)throw Error("simulated unavailable read");
        if(id===folderId)return Response.json({id:folderId,name:"Free Map Router",
            mimeType:"application/vnd.google-apps.folder",trashed:false});
        if(url.pathname==="/drive/v3/files"){
            const found=Object.keys(files).find(key=>url.searchParams.get("q")===
                "name = '"+files[key].name+"' and '"+folderId+"' in parents and trashed = false");
            assert.ok(found);
            return Response.json({files:found===fileId&&listMode==="duplicate"?
                [meta(found),{...meta(found),id:"duplicate"}]:[meta(found)]});
        }
        assert.ok(files[id]);
        return url.searchParams.get("alt")==="media"?new Response(files[id].raw):Response.json(meta(id));
    };
    const storage = (extra={})=>createActiveRouteStorage({...config,store,fetchImpl,...extra});
    const guard=createSharedLibraryGuard({...scope,folderId,fileId:sharedFileId,existingFileIds:pins,fetchImpl,reservations:store});
    const addressStorage=createSharedSyncStorage({...scope,environment:"candidate",folderId,fileId:sharedFileId,
        existingFileIds:Object.values(pins),exclusiveWriter:true,fetchImpl,store:guard.store,protectedCheck:guard.protectedCheck});
    const addressAuth=async()=>({...decision,fileId:sharedFileId,observedBasesVerified:true,protectedReferencesClear:true});
    const addressOp=()=>sharedOp(addresses,[{kind:"create",localId:"local-b",...addressFields,
        identity:{address:"2 Example St",addressAliases:[]}}]);
    return {record,addresses,stopId,valid,active,op,storage,addressStorage,addressAuth,addressOp,
        row:()=>structuredClone(row),writes:()=>[...writes],
        backupUnchanged:()=>assert.deepEqual(files[pins.backup],backup),
        drift:id=>{files[id].version++;},
        reserve:fn=>{afterReserve=fn;},pause:fn=>{duringPatch=fn;},
        fail:value=>{failure=value;},list:value=>{listMode=value;}};
}

test("verified save/read, exact retry and no-op preserve independent backup",async()=>{
    const f=fixture(),s=f.storage(),op=f.op();
    const saved=await s.save(auth,op);
    assert.equal(saved.receipt.outcome,"committed");
    assert.equal(saved.receipt.revision,1);
    const read=await s.read(auth);
    assert.equal(read.digest,saved.digest);
    assert.deepEqual(read.record.payload,op.payload);
    assert.equal(read.addressRevision,1);
    assert.equal(Object.hasOwn(read.record,"lastOperation"),false);
    assert.equal((await f.storage().save(auth,op)).receipt.outcome,"replay");
    assert.equal((await s.save(auth,f.op(1))).receipt.outcome,"unchanged");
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
        const routeWrite=()=>f.storage().save(auth,f.op());
        const addressWrite=()=>f.addressStorage.save(f.addressAuth,f.addressOp());
        const first=firstKind==="route"?routeWrite():addressWrite();
        await started;
        try {
            await assert.rejects(f.storage().read(auth),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            await assert.rejects(routeWrite(),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            if(firstKind==="route")await assert.rejects(addressWrite(),{code:"SHARED_RECOVERY_REQUIRED"});
            else await assert.rejects(f.storage().reconcile(auth,{operationId:f.row().pending.id,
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
        await assert.rejects(f.storage().save(auth,f.op()),{code:"ROUTE_SYNC_STORAGE_CHANGED"});
        assert.deepEqual(f.writes(),[]);
        assert.equal(f.row().pending,null);
    }
});
test("unapproved resource and changed authorization are rejected",async()=>{
    const f=fixture();
    for(const override of [{subject:"other"},{role:"admin"},{fileId:pins.backup},
        {sharedFileId:"other"},{observedBaseVerified:false},{replacementIntentVerified:false}]){
        await assert.rejects(f.storage().save(async()=>({...decision,...override}),f.op()),
            {code:"ROUTE_SYNC_ACCESS_DENIED"});
    }
    for(const override of [{fileId:pins.backup},{fileId:sharedFileId},{environment:"production"},{exclusiveWriter:false}]){
        assert.throws(()=>f.storage(override));
    }
    let calls=0;
    await assert.rejects(f.storage().save(async()=>({...decision,policyVersion:++calls===1?"v1":"v2"}),f.op()),
        {code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.deepEqual(f.writes(),[]);
    assert.equal(f.row().pending,null);
});
test("lost response verified once; ambiguous write holds lock until reviewed recovery",async()=>{
    for(const failure of ["lost","unconfirmed","before"]){
        const f=fixture(),s=f.storage(),op=f.op();f.fail(failure);
        if(failure==="lost"){
            assert.equal((await s.save(auth,op)).receipt.outcome,"committed");
        }else{
            await assert.rejects(s.save(auth,op),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            const lock=f.row().pending;
            await assert.rejects(s.reconcile(auth,{operationId:lock.id}),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
            await assert.rejects(s.reconcile(async()=>({...decision,recoveryAuthorized:false}),
                {operationId:lock.id,confirmedQuiescent:true}),{code:"ROUTE_SYNC_ACCESS_DENIED"});
            await assert.rejects(f.addressStorage.save(f.addressAuth,f.addressOp()),{code:"SHARED_RECOVERY_REQUIRED"});
            f.fail("");
            assert.deepEqual(await s.reconcile(auth,{operationId:lock.id,confirmedQuiescent:true}),
                {saved:failure!=="before"});
        }
        assert.deepEqual(f.writes(),[fileId]);
        assert.equal(f.row().pending,null);
        f.backupUnchanged();
    }
});
test("address drift after dispatch retains reservation",async()=>{
    const f=fixture();f.pause(()=>f.drift(sharedFileId));
    await assert.rejects(f.storage().save(auth,f.op()),{code:"ROUTE_SYNC_RECOVERY_REQUIRED"});
    assert.equal(f.row().pending.fileId,fileId);
    assert.deepEqual(f.writes(),[fileId]);
});
test("stale route and clear rejected, duplicate file never selected",async()=>{
    const f=fixture(),s=f.storage();
    await s.save(auth,f.op());
    const completed=routes.completeActivePlanStop(f.active,f.stopId,f.valid,"2026-12-06T13:00:00Z");
    await s.save(auth,f.op(1,completed));
    await assert.rejects(s.save(auth,f.op(1)),{code:"ROUTE_SYNC_STALE"});
    await assert.rejects(s.save(auth,f.op(1,routes.normalizeRouteHistory(null),{})),{code:"ROUTE_SYNC_STALE"});
    f.list("duplicate");
    await assert.rejects(s.read(auth),{code:"DRIVE_RECORD_DUPLICATE"});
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
    const f=fixture(),s=f.storage();await s.save(auth,f.op());
    const a=f.addresses;
    await f.addressStorage.save(f.addressAuth,{schemaVersion:1,epoch:a.epoch,baseRevision:a.revision,
        operationId:randomUUID(),changes:[{kind:"delete",id:f.stopId,generation:1,baseRecordRevision:a.revision}]});
    await assert.rejects(s.read(auth),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    await assert.rejects(s.save(auth,f.op(1)),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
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
    await s.save(auth,f.op());
    const after=await store.read("manualWork");
    assert.equal(after.pending,null);
    assert.deepEqual(after.workbookFence,fence);
    assert.equal(writes.length,2);
    f.backupUnchanged();
});
