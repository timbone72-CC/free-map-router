"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createHash,generateKeyPairSync,webcrypto}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const {FILE_KINDS}=require("../fmr-workspace-access.js");
const {createOfflineLeaseSigner}=require("../fmr-workspace-offline-signing.js");
const {createLeaseStore}=require("../fmr-workspace-offline.js");
const {createBridge}=require("../fmr-workspace-routing.js");
const {createWorkspaceApplication}=require("../fmr-workspace-application.js");
const {ORIGINS}=require("../fmr-google-authorization.js");
const shared=require("../fmr-shared-sync.js"),route=require("../fmr-active-route-sync.js");
const WORKSPACE="frn-284-isolated-acceptance",subject="synthetic-owner",folderId="synthetic-folder",
    fileId="synthetic-active",sharedFileId="synthetic-shared";
const fileIds=Object.fromEntries(FILE_KINDS.map(k=>[k,"synthetic-"+k]));
const source=fs.readFileSync(require.resolve("../fmr-active-route-test-scope.js"),"utf8");
const limit=Number(/const LICENSE_LIMIT=(\d+);/.exec(source)[1]);
const start=limit-3600000,until=start+180000;
const hash=v=>createHash("sha256").update(v).digest("hex");
const fixtureDigest=hash(JSON.stringify([WORKSPACE,subject,folderId,...FILE_KINDS.slice().sort().map(k=>fileIds[k]),sharedFileId,fileId]));
const env={FMR_WORKSPACE_ACTIVE_ROUTE_MODE:"isolated-test",FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL:String(until),
    FMR_AUTH_MODE:"candidate",FMR_WORKSPACE_AUTH_MODE:"candidate",FMR_WORKSPACE_ID:WORKSPACE,
    FMR_WORKSPACE_BUSINESS_MODE:"owner-migration",FMR_WORKSPACE_ROUTING_UI:"owner-offline",
    FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED:"confirmed",FMR_WORKSPACE_SHARED_SYNC_MODE:"owner-sync",
    FMR_AUTH_PERMANENT_READS:"read-only",FMR_AUTH_PERMANENT_WRITES:"exclusive-writer",
    FMR_AUTH_LEGACY_WRITERS_QUIESCED:"confirmed",FMR_WORKSPACE_LEGACY_RESOURCE_ISOLATION:"confirmed",
    FMR_WORKSPACE_SHARED_SYNC_ISOLATION:"confirmed",FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT:subject,
    FMR_WORKSPACE_DRIVE_FOLDER_ID:folderId,FMR_WORKSPACE_SHARED_SYNC_FILE_ID:sharedFileId,
    FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID:fileId,FMR_WORKSPACE_SHARED_SYNC_KEY:"a".repeat(64),
    FMR_ALLOWED_EMAIL:"owner@example.test"};
for(const [k,name] of Object.entries({corrections:"CORRECTIONS",manualWork:"MANUAL_WORK",workbookInbox:"WORKBOOK_INBOX",routeOrder:"ROUTE_ORDER",gigHandoff:"GIG_HANDOFF",backup:"BACKUP"}))
    env["FMR_AUTH_"+name+"_FILE_ID"]=fileIds[k];
const actor={environment:"candidate",workspaceId:WORKSPACE,subject};
const credential={deviceId:"00000000-0000-4000-8000-000000000001",secret:"a".repeat(43)};
const scope={...actor,deviceId:credential.deviceId};
const {privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1",privateKeyEncoding:{format:"pem",type:"pkcs8"},publicKeyEncoding:{format:"pem",type:"spki"}});
function decision(extra={}){return {...scope,role:"owner",grantSubject:subject,folderId,fileIds,
    activeRouteFileId:fileId,sharedSyncFileId:sharedFileId,entitlementExpiresAt:limit,
    version:"2026-12-09T12:00:00Z",...extra};}
const ctx={actor,credential,sessionExpiresAt:until+60000,revalidateSession:async()=>true};
const entry="/workspace-auth/business/app-entry";
const routePath="/workspace-auth/business/active-route";
// Use only a synthetic digest in the fixture compilation; production pins
// remain immutable and the actual production module must reject these IDs.
function loadModule(file,contents,overrides={}){
    const filename=require.resolve(file),m=new Module(filename,module);
    m.filename=filename;m.paths=module.paths;
    const realRequire=Module.createRequire(filename);
    m.require=name=>Object.hasOwn(overrides,name)?overrides[name]:realRequire(name);
    m._compile(contents,filename);return m.exports;
}
function configuredFixture(ownerMode=false){
    const workspaceId=ownerMode?"working":WORKSPACE;
    const actorScope={...scope,workspaceId};
    const config={...env,FMR_WORKSPACE_ID:workspaceId};
    if(ownerMode){config.FMR_WORKSPACE_ACTIVE_ROUTE_MODE="owner-sync";delete config.FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL;}
    let time=start,wrong={},denied=false,routeChecks=0,driveReads=0,grantCalls=0,sharedChecks=0,denySharedAt=Infinity;
    const approvals=loadModule("../fmr-active-route-test-scope.js",source.replace(/const SCOPE_DIGEST="[a-f0-9]{64}";/,'const SCOPE_DIGEST="'+fixtureDigest+'";'));
    const grants={async currentBinding(){grantCalls++;return {subject,generation:"g"};},
        async access(){grantCalls++;return {subject,generation:"g",accessToken:"fixture-only"};}};
    const businessFile=require.resolve("../fmr-workspace-business.js");
    const realDrive=require("../fmr-drive-records.js");
    const reservations={async read(kind){assert.equal(kind,"manualWork");return null;},
        async compareAndSet(){assert.fail("read fixture must not write");}};
    const business=loadModule("../fmr-workspace-business.js",fs.readFileSync(businessFile,"utf8"),{
        "./fmr-active-route-test-scope.js":approvals,
        "./fmr-grant-coordinator.js":{createGrantCoordinator:()=>grants,createFirestoreGrantStore:()=>({})},
        "./fmr-drive-records.js":{...realDrive,createFirestoreDriveSaveStore:()=>reservations}
    });
    const addresses=shared.createRecord({workspaceId,subject});
    const record=route.createRecord({workspaceId,subject,addressEpoch:addresses.epoch});
    const files={
        [fileId]:{name:"Field Route Navigator Active Route.json",raw:JSON.stringify(record)},
        [sharedFileId]:{name:"Field Route Navigator Shared Data.json",raw:JSON.stringify(addresses)}
    };
    function meta(id){return {id,name:files[id].name,mimeType:"application/json",parents:[folderId],trashed:false,size:String(Buffer.byteLength(files[id].raw)),version:"1"};}
    const fetchImpl=async(url,opts)=>{
        driveReads++;const u=new URL(url),id=u.pathname.split("/").at(-1);
        assert.equal(opts.method,"GET");assert.equal(opts.headers.authorization,"Bearer fixture-only");
        if(id===folderId)return Response.json({id:folderId,name:"Free Map Router",mimeType:"application/vnd.google-apps.folder",trashed:false});
        if(u.pathname==="/drive/v3/files"){
            const q=u.searchParams.get("q"),tail=" and '"+folderId+"' in parents and trashed = false";
            const pair="(name = '"+files[fileId].name+"' or name = '"+files[sharedFileId].name+"')"+tail;
            if(q===pair)return Response.json({files:[meta(fileId),meta(sharedFileId)]});
            const key=Object.keys(files).find(k=>q==="name = '"+files[k].name+"'"+tail);
            assert.ok(key);return Response.json({files:[meta(key)]});
        }
        assert.ok(files[id]);return u.searchParams.get("alt")==="media"?new Response(files[id].raw):Response.json(meta(id));
    };
    const offlineSigner=createOfflineLeaseSigner({privateKey,durationMs:86400000,clock:()=>time});
    const deps={workspaceId,clock:()=>time,offlineSigner,vault:{},fetchImpl,request:async()=>assert.fail("unexpected provider request"),
        workspaceStore:{async authorizeBusiness(){return decision(actorScope);},
            async authorizeActiveRoute(){routeChecks++;if(denied)throw Error("claim not verified");return decision({...actorScope,...wrong});},
            async authorizeSharedSync(){sharedChecks++;if(sharedChecks>=denySharedAt)throw Object.assign(Error("shared denied"),{code:"SHARED_ACCESS_DENIED"});return decision(actorScope);}}};
    const service=business.createConfiguredWorkspaceBusiness(config,deps);
    return {service,approvals,business,deps,offlineSigner,record,config,actorScope,
        time:v=>{time=v;},wrong:v=>{wrong=v;},denied:()=>{denied=true;},denySharedAt:v=>{denySharedAt=v;},counts:()=>({routeChecks,driveReads,grantCalls,sharedChecks})};
}
test("production pins reject synthetic scope; ordinary activation holds and private API absence remain",async()=>{
    const actual=require("../fmr-active-route-test-scope.js");
    assert.equal(actual.settings({},"working"),null);
    assert.throws(()=>actual.settings(env,WORKSPACE,()=>start),/scope mismatch/);
    for(const v of ["enabled","owner-sync","unknown"])assert.throws(()=>actual.settings({...env,FMR_WORKSPACE_ACTIVE_ROUTE_MODE:v},WORKSPACE,()=>start));
    assert.throws(()=>actual.settings({...env,FMR_WORKSPACE_ACTIVE_ROUTE_MODE:"disabled"},WORKSPACE,()=>start));
    const normal=require("../fmr-workspace-business.js").createWorkspaceBusiness({
        workspaceId:"working",workspaceStore:{authorizeBusiness(){}},operations:{}});
    await assert.rejects(normal.handle(entry+"/isolated-route-test","GET",ctx),{code:"CANDIDATE_DATA_DISABLED"});
    await assert.rejects(normal.handle(routePath,"GET",ctx),{code:"CANDIDATE_DATA_DISABLED"});
});
test("configured test mode requires exact scope, candidate, quiescence, owner-offline and finite window",()=>{
    const f=configuredFixture();
    assert.equal(f.service.routeTest,true);
    for(const changed of [{FMR_AUTH_MODE:"production"},{FMR_WORKSPACE_ID:"working"},
        {FMR_WORKSPACE_ROUTING_UI:"owner-online"},{FMR_WORKSPACE_SHARED_SYNC_MODE:"disabled"},
        {FMR_AUTH_LEGACY_WRITERS_QUIESCED:"no"},{FMR_AUTH_PERMANENT_WRITES:"disabled"},
        {FMR_AUTH_BACKUP_FILE_ID:"other"},{FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT:"other"},
        {FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID:sharedFileId},{FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL:String(start)},
        {FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL:String(limit+1)}]){
        assert.throws(()=>f.business.createConfiguredWorkspaceBusiness({...env,...changed},f.deps),undefined,JSON.stringify(changed));
    }
    assert.throws(()=>f.business.createConfiguredWorkspaceBusiness(env,{...f.deps,offlineSigner:null}));
});
test("actual configured business entry verifies claims and serves guarded route read; denies old entry, foreign scope and expiry",async()=>{
    const f=configuredFixture(),s=f.service;
    await assert.rejects(s.handle(entry,"GET",ctx),{code:"CANDIDATE_DATA_DISABLED"});
    await assert.rejects(s.handle(entry+"/isolated-route-test","GET",{...ctx,actor:{...actor,workspaceId:"working"}}),{code:"BUSINESS_DENIED"});
    const result=await s.handle(entry+"/isolated-route-test","GET",ctx);
    assert.equal(result.activeRouteTestUntil,until);
    assert.deepEqual(result.sharedSyncScope,scope);
    assert.ok(result.offlineLease.signature);
    assert.equal(f.counts().routeChecks,1);
    const r=await s.handle(routePath,"GET",ctx);
    assert.equal(r.record.revision,0);assert.equal(r.record.epoch,f.record.epoch);
    assert.equal(r.record.workspaceId,WORKSPACE);assert.equal(typeof r.base.proof==="string"||typeof r.base==="object",true);
    assert.equal(f.counts().driveReads,7);assert.ok(f.counts().grantCalls>0);
    f.wrong({activeRouteFileId:"foreign"});
    await assert.rejects(s.handle(entry+"/isolated-route-test","GET",ctx),{code:"BUSINESS_DENIED"});
    await assert.rejects(s.handle(routePath,"GET",ctx),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    f.time(until);await assert.rejects(s.handle(routePath,"GET",ctx),{code:"CANDIDATE_DATA_DISABLED"});
});
test("signed test-only lease and bridge bind exact test shell; offline reopen, normal shell and restoration mismatch fail closed",async()=>{
    const f=configuredFixture();
    const rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
    let time=start,online=true,restored=false,calls=[];
    const store=()=>createLeaseStore({storage,vault:{read:async()=>credential},crypto:webcrypto,origin:ORIGINS.candidate,
        publicKey:f.offlineSigner.publicKey,clock:()=>time});
    const entryResult=await f.service.handle(entry+"/isolated-route-test","GET",ctx);
    const controller={async status(){return {connected:true,expiresAt:until+60000};},
        async businessOperation(name){calls.push(name);if(restored)throw Object.assign(Error("disabled"),{code:"CANDIDATE_DATA_DISABLED",statusCode:403});return entryResult;},dispose(){}};
    const opts={controller,online:()=>online,clock:()=>time,managed:true};
    const first=createBridge({...opts,leaseStore:store(),routeTest:true});
    assert.equal(await first.verify(),true);assert.equal(first.activeRouteTestEnabled(),true);
    assert.deepEqual(calls,["isolatedRouteTestEntry"]);
    online=false;assert.equal(await first.offline(),true);
    assert.equal(first.activeRouteTestEnabled(),true);assert.equal(first.isConnected(),false);
    const second=createBridge({...opts,leaseStore:store(),routeTest:true});
    assert.equal(await second.verify(),true);assert.equal(second.activeRouteTestEnabled(),true);
    assert.equal(await createBridge({...opts,leaseStore:store(),routeTest:true,managed:false}).verify(),false);
    // Restore the signed lease after deliberately denied unjoined profile test.
    await store().save(entryResult.offlineLease);
    assert.equal(await createBridge({...opts,leaseStore:store(),routeTest:false}).verify(),false);
    await store().save(entryResult.offlineLease);
    assert.equal(await createBridge({...opts,leaseStore:store(),routeTest:true}).verify(),true);
    online=true;restored=true;
    assert.equal(await second.verify(),false);assert.equal(second.canUseLocal(),false);
    assert.equal(second.activeRouteTestEnabled(),false);
    const ordinary=f.offlineSigner.issue({actor:{...actor,workspaceId:"working"},credential,
        decision:{...decision(),workspaceId:"working"},sessionExpiresAt:until});
    await store().save(ordinary);online=false;
    assert.equal(await createBridge({...opts,leaseStore:store(),routeTest:true}).verify(),false);
    assert.throws(()=>f.offlineSigner.issue({actor:{...actor,workspaceId:"working"},credential,
        decision:{...decision(),workspaceId:"working"},sessionExpiresAt:until,activeRouteTestUntil:until}));
    await store().save(entryResult.offlineLease);time=until-60000;
    assert.equal(await createBridge({...opts,leaseStore:store(),routeTest:true}).verify(),false);
});
test("rendered test app and offline manifest share exact isolated marker; ordinary shell has none",async()=>{
    const f=configuredFixture(),host=new URL(ORIGINS.candidate).host;
    const send=async(app,url)=>{
        const out={};await app({url,method:"GET",headers:{host}},
            {writeHead(status){out.status=status;},end(body){out.body=body.toString();}});return out;};
    const make=routeTest=>createWorkspaceApplication({auth:async()=>{},routing:true,offlinePublicKey:f.offlineSigner.publicKey,routeTest});
    const ordinary=await send(make(false),"/app"),isolated=await send(make(true),"/app");
    assert.equal(ordinary.status,200);assert.equal(isolated.status,200);
    assert.doesNotMatch(ordinary.body,/fmr-isolated-route-test/);
    assert.match(isolated.body,/name="fmr-isolated-route-test" content="frn-284-isolated-acceptance"/);
    const worker=await send(make(true),"/fmr-workspace-offline-worker.js");
    assert.equal(worker.status,200);
    const manifest=JSON.parse(/const FMR_OFFLINE_MANIFEST = (.*);/.exec(worker.body)[1]);
    assert.equal(manifest.entries.find(e=>e.path==="/app").digest,hash(isolated.body));
    assert.notEqual(manifest.entries.find(e=>e.path==="/app").digest,hash(ordinary.body));
    assert.ok(manifest.entries.some(e=>e.path==="/fmr-startup.js?v="+e.digest));
});

test("owner mode uses normal entry, exact registered resource authority and the existing active-route service",async()=>{
    const f=configuredFixture(true),s=f.service;
    const actual=require("../fmr-active-route-test-scope.js");
    const ownerCtx={...ctx,actor:{...actor,workspaceId:"working"}};
    assert.equal(actual.settings(f.config,"working").ownerMode,true);
    assert.equal(s.routeOwner,true);assert.equal(s.routeTest,false);
    for(const change of [{FMR_WORKSPACE_ID:"other"},{FMR_AUTH_MODE:"production"},
        {FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID:sharedFileId},{FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL:String(until)},
        {FMR_AUTH_PERMANENT_WRITES:"disabled"},{FMR_WORKSPACE_ROUTING_UI:"owner-online"}]){
        assert.throws(()=>actual.settings({...f.config,...change},"working"));
    }
    await assert.rejects(s.handle(entry+"/isolated-route-test","GET",ownerCtx),{code:"CANDIDATE_DATA_DISABLED"});
    await assert.rejects(s.handle(entry,"GET",ctx),{code:"BUSINESS_DENIED"});
    const result=await s.handle(entry,"GET",ownerCtx);
    assert.equal(result.activeRouteEnabled,true);assert.equal(result.activeRouteTestUntil,undefined);
    assert.deepEqual(result.sharedSyncScope,f.actorScope);
    const read=await s.handle(routePath,"GET",ownerCtx);
    assert.equal(read.record.workspaceId,"working");assert.equal(read.record.epoch,f.record.epoch);
    f.wrong({activeRouteFileId:"other"});
    await assert.rejects(s.handle(entry,"GET",ownerCtx),{code:"BUSINESS_DENIED"});
    await assert.rejects(s.handle(routePath,"GET",ownerCtx),{code:"ROUTE_SYNC_ACCESS_DENIED"});
});
test("owner route capability is signed, device bound, usable offline and denied by an ordinary shell",async()=>{
    const f=configuredFixture(true);
    const ownerCtx={...ctx,actor:{...actor,workspaceId:"working"}};
    const result=await f.service.handle(entry,"GET",ownerCtx);
    const rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
    let online=true,now=start,enabled=true;
    const store=()=>createLeaseStore({storage,vault:{read:async()=>credential},crypto:webcrypto,origin:ORIGINS.candidate,
        publicKey:f.offlineSigner.publicKey,clock:()=>now});
    const controller={async status(){return {connected:true,expiresAt:until+60000};},
        async businessOperation(name){assert.equal(name,"appEntry");return enabled?result:{...result,activeRouteEnabled:undefined};},dispose(){}};
    const opts={controller,online:()=>online,clock:()=>now,managed:true,routeOwner:true};
    const first=createBridge({...opts,leaseStore:store()});
    assert.equal(await first.verify(),true);assert.equal(first.activeRouteEnabled(),true);
    online=false;assert.equal(await first.offline(),true);
    const second=createBridge({...opts,leaseStore:store()});
    assert.equal(await second.verify(),true);assert.equal(second.activeRouteEnabled(),true);
    assert.equal(await createBridge({...opts,routeOwner:false,leaseStore:store()}).verify(),false);
    await store().save(result.offlineLease);online=true;enabled=false;
    assert.equal(await second.verify(),false);assert.equal(second.activeRouteEnabled(),false);
    assert.throws(()=>f.offlineSigner.issue({actor,credential,decision:decision(),sessionExpiresAt:until,activeRouteEnabled:true}));
    await store().save(result.offlineLease);online=false;now=until;
    assert.equal(await createBridge({...opts,leaseStore:store()}).verify(),false);
});
test("owner shell and offline worker use same active-route capability without exposing a test marker",async()=>{
    const f=configuredFixture(true),host=new URL(ORIGINS.candidate).host;
    const app=createWorkspaceApplication({auth:async()=>{},routing:true,offlinePublicKey:f.offlineSigner.publicKey,routeTest:"owner"});
    const send=async url=>{const out={};await app({url,method:"GET",headers:{host}},
        {writeHead(status){out.status=status;},end(body){out.body=body.toString();}});return out;};
    const html=await send("/app"),worker=await send("/fmr-workspace-offline-worker.js");
    assert.equal(html.status,200);assert.equal(worker.status,200);
    assert.match(html.body,/name="fmr-owner-active-route" content="enabled"/);
    assert.doesNotMatch(html.body,/fmr-isolated-route-test/);
    const manifest=JSON.parse(/const FMR_OFFLINE_MANIFEST = (.*);/.exec(worker.body)[1]);
    assert.equal(manifest.entries.find(e=>e.path==="/app").digest,hash(html.body));
});

test("configured combined read requires both owner decisions before and after the same Drive snapshot",async()=>{
    for(const ownerMode of [false,true]){
        const f=configuredFixture(ownerMode),s=f.service;
        const context={...ctx,actor:{...actor,workspaceId:f.actorScope.workspaceId}};
        const result=await s.handle(routePath+"/combined","GET",context);
        assert.deepEqual(Object.keys(result).sort(),["route","shared"]);
        assert.deepEqual(Object.keys(result.route).sort(),["addressRevision","base","digest","record"]);
        assert.deepEqual(Object.keys(result.shared).sort(),["proofs","record"]);
        assert.equal(result.route.record.addressEpoch,result.shared.record.epoch);
        assert.equal(result.route.addressRevision,result.shared.record.revision);
        assert.equal(Object.hasOwn(result.shared.record,"receipts"),false);
        assert.equal(Object.hasOwn(result.route.record,"lastOperation"),false);
        assert.equal(f.counts().driveReads,7);
        assert.equal(f.counts().routeChecks,3);
        assert.equal(f.counts().sharedChecks,3);
        // Old clients retain exact response shapes and independent access.
        const routeOnly=await s.handle(routePath,"GET",context);
        assert.deepEqual(routeOnly,result.route);
        const sharedOnly=await s.handle("/workspace-auth/business/shared-sync","GET",context);
        assert.deepEqual(sharedOnly,result.shared);
        assert.equal(f.counts().driveReads,18);
    }
});
test("combined read never returns either record when one permission boundary fails",async()=>{
    for(const denyAt of [1,3]){
        const f=configuredFixture(true),context={...ctx,actor:{...actor,workspaceId:"working"}};
        f.denySharedAt(denyAt);
        await assert.rejects(f.service.handle(routePath+"/combined","GET",context));
        assert.equal(f.counts().driveReads,denyAt===1?0:7);
        const ordinary=await f.service.handle(routePath,"GET",context);
        assert.equal(ordinary.record.workspaceId,"working");
        assert.equal(Object.hasOwn(ordinary,"shared"),false);
    }
    const f=configuredFixture(true),context={...ctx,actor:{...actor,workspaceId:"working"}};
    f.wrong({activeRouteFileId:"wrong"});
    await assert.rejects(f.service.handle(routePath+"/combined","GET",context),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.equal(f.counts().driveReads,0);
});
