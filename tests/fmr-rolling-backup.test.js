"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createRollingBackupCoordinator,createFirestoreRollingBackupStore,parseWritable}=require("../fmr-rolling-backup.js");
const {createBackup,routeReferenceIds}=require("../backup.js");
const {normalizeStopList,normalizeHome}=require("../contract.js");
const history=require("../route-history.js");
const days=require("../route-plan-days.js");
const {WORKBOOK_FOLDER_ID,DRIVE_BACKUP_NAME}=require("../google-drive.js");
const now="2026-11-29T12:00:00.000Z";
const op=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
function backup() {
    const stops=normalizeStopList([{id:"a",address:"100 Main St, Elk City, OK"},{id:"b",address:"200 Main St, Elk City, OK"},{id:"c",address:"300 Main St, Elk City, OK"}]);
    const ctx={routeDate:"2026-11-29",departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const h=history.normalizeRouteHistory({version:6,dayContext:ctx,
        google:{routeIds:["a","b"],sourceUpdatedAt:now,orderIdsByStopId:{a:["ORDER-A"],b:["ORDER-B"]}},
        basic:{routeIds:["a","b"],sourceUpdatedAt:now,orderIdsByStopId:{a:["ORDER-A"],b:["ORDER-B"]}},
        pending:{routeIds:["c"],sourceUpdatedAt:now,orderIdsByStopId:{c:["ORDER-C"]}}});
    const plan=days.planFromAssignments({plan:h.activePlan,dayContexts:days.buildDayContexts(ctx,2),
        assignmentByStopId:{a:"2026-11-29",b:"2026-11-30"},activeRouteDate:"2026-11-29",
        replaceIdentity:true,identitySeed:"rolling-backup-fixture",now});
    const routes=history.normalizeRouteHistory({version:7,activePlan:plan,pending:h.pending},new Set(stops.map(s=>s.id)));
    return JSON.parse(JSON.stringify({...createBackup({home:normalizeHome({address:"Home, Cordell, OK"}),stops,gigs:[],planning:[],routes}),createdAt:now}));
}
function target(record,slot="google") {
    const p=record.routes.activePlan,d=p.days.find(x=>x.dayId===p.activeDayId);
    return {planId:p.planId,planRevision:p.revision,dayId:d.dayId,dayRevision:d.revision,slot};
}
function fixture(initial=backup(), {allowIdenticalVersionAdvance=false}={}) {
    const folderId=allowIdenticalVersionAdvance?"isolated-folder":WORKBOOK_FOLDER_ID;
    let row=null, rev=0, content=JSON.stringify(initial), fileVersion=1, writes=0, fail="", pause=null, afterReserve=null;
    const store={async read(){return structuredClone(row);},async compareAndSet(expected,state){
        if((row?.version??null)!==expected)return false;
        row={version:String(++rev),state:structuredClone(state)};
        if(state.pending&&afterReserve)afterReserve();
        return true;
    }};
    const meta=()=>({id:"backup-file",name:DRIVE_BACKUP_NAME,mimeType:"application/json",parents:[folderId],trashed:false,
        version:String(fileVersion),size:String(Buffer.byteLength(content))});
    const fetchImpl=async (url,options)=>{
        const u=new URL(url);
        assert.equal(u.origin,"https://www.googleapis.com");
        assert.equal(options.headers.authorization,"Bearer server-token");
        if(u.pathname==="/drive/v3/files/"+folderId)return Response.json({id:folderId,name:"Free Map Router",mimeType:"application/vnd.google-apps.folder",trashed:false});
        if(u.pathname==="/drive/v3/files")return Response.json({files:[meta()]});
        assert.ok(u.pathname.endsWith("/backup-file"));
        if(options.method==="PATCH"){
            writes++;assert.ok(row.state.pending);
            if(pause)await pause();
            if(fail==="before")throw Error("transport failed");
            content=options.body;fileVersion++;
            if(fail==="after")throw Error("response lost");
            return Response.json(meta());
        }
        return u.searchParams.get("alt")==="media"?new Response(content):Response.json(meta());
    };
    const create=()=>createRollingBackupCoordinator({fileId:"backup-file",folderId,allowIdenticalVersionAdvance,store,fetchImpl,clock:()=>Date.parse(now)+60000});
    return {create,store,contents:()=>JSON.parse(content),writes:()=>writes,fail:x=>{fail=x;},pause:x=>{pause=x;},
        external:(delta=1)=>{fileVersion+=delta;},
        alter:()=>{content+=" ";fileVersion++;},
        afterReserve:fn=>{afterReserve=fn;},row:()=>structuredClone(row)};
}
const token="server-token";
const save=(n,expectedRevision,record)=>({operationId:op(n),expectedRevision,deviceLabel:"Laptop",backup:record});
const clear=(n,expectedRevision,record)=>({operationId:op(n),expectedRevision,deviceLabel:"Phone",target:target(record)});
test("rolling backup adopts existing file only under confirmed quiescence, then verifies revision and idempotency",async()=>{
    const f=fixture(),a=f.create(),b=f.create();
    await assert.rejects(a.read(token),{code:"BACKUP_NOT_INITIALIZED"});
    await assert.rejects(a.initialize(token),{code:"BACKUP_NOT_INITIALIZED"});
    assert.equal((await a.initialize(token,{confirmedQuiescent:true})).revision,1);
    const original=JSON.parse((await a.read(token)).contents);
    const input=save(1,1,original);
    const receipt=await a.save(token,input);
    assert.equal(receipt.revision,2);
    assert.deepEqual(await b.save(token,input),receipt);
    assert.equal(f.writes(),1);
    await assert.rejects(b.save(token,{...input,deviceLabel:"Other"}),{code:"BACKUP_INVALID"});
    await assert.rejects(b.save(token,save(2,1,original)),{code:"BACKUP_STALE"});
    assert.equal((await b.read(token)).deviceLabel,"Laptop");
    assert.equal(f.writes(),1);
});
test("clearing a rolling backup keeps only identity references for remaining current work",async()=>{
    const original=backup();
    const ids=routeReferenceIds(original.routes,original.gigs);
    original.routeIdentity={workspaceEpoch:op(123),references:[...ids].sort().map(localId=>({localId,serverId:"server-"+localId,generation:2}))};
    const f=fixture(original),a=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    await a.clear(token,clear(1,1,original));
    const current=f.contents();
    const remaining=routeReferenceIds(current.routes,current.gigs);
    assert.deepEqual(current.routeIdentity.references.map(ref=>ref.localId),[...remaining].sort());
    assert.equal(f.writes(),1);
    assert.equal(f.row().state.revision,2);
});

test("matching clear modifies only the selected route, keeps other days, pending work and permanent records",async()=>{
    const f=fixture(),a=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    const old=f.contents(), t=target(old);
    assert.ok(old.routes.activePlan.days[0].google.routeIds.length);
    const receipt=await a.clear(token,clear(1,1,old));
    assert.equal(receipt.revision,2);
    const actual=f.contents();
    const d=actual.routes.activePlan.days.find(x=>x.dayId===t.dayId);
    assert.ok(!d.google||d.google.routeIds.length===0);
    assert.deepEqual(d.basic,old.routes.activePlan.days[0].basic);
    assert.deepEqual(actual.routes.activePlan.days[1],old.routes.activePlan.days[1]);
    for(const key of ["home","stops","gigs","planning"])assert.deepEqual(actual[key],old[key]);
    assert.deepEqual(actual.routes.pending,old.routes.pending);
    assert.deepEqual(await a.clear(token,clear(1,1,old)),receipt);
    await assert.rejects(a.save(token,save(2,1,old)),{code:"BACKUP_STALE"});
    await assert.rejects(a.clear(token,clear(3,2,old)),{code:"BACKUP_ROUTE_MISMATCH"});
    assert.equal(f.writes(),1);
});
test("competing instance and restore cannot pass an active reservation",async()=>{
    const f=fixture(),a=f.create(),b=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    const original=f.contents();
    let entered,resume;
    const wait=new Promise(r=>{entered=r;});
    f.pause(()=>{entered();return new Promise(r=>{resume=r;});});
    const pending=a.save(token,save(1,1,original));
    await wait;
    await assert.rejects(b.read(token),{code:"BACKUP_RECOVERY_REQUIRED"});
    await assert.rejects(b.clear(token,clear(2,1,original)),{code:"BACKUP_RECOVERY_REQUIRED"});
    resume();await pending;
    assert.equal(f.writes(),1);
});
test("uncertain write blocks other operations until trusted reconciliation proves outcome",async()=>{
    for(const phase of ["before","after"]){
        const f=fixture(),a=f.create(),b=f.create();
        await a.initialize(token,{confirmedQuiescent:true});
        const input=save(1,1,f.contents());
        f.fail(phase);
        await assert.rejects(a.save(token,input),{code:"BACKUP_RECOVERY_REQUIRED"});
        assert.doesNotMatch(JSON.stringify(f.row().state),/Main St|server-token/);
        await assert.rejects(b.save(token,save(2,1,f.contents())),{code:"BACKUP_RECOVERY_REQUIRED"});
        await assert.rejects(b.reconcile(token,{operationId:op(1)}),{code:"BACKUP_RECOVERY_REQUIRED"});
        const result=await b.reconcile(token,{operationId:op(1),confirmedQuiescent:true});
        assert.equal(result.saved,phase==="after");
        assert.equal(result.revision,phase==="after"?2:1);
        assert.equal(f.writes(),1);
        if(result.saved)assert.equal((await b.save(token,input)).revision,2);
    }
});
test("external file version change and noncanonical records fail before write",async()=>{
    const f=fixture(),a=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    const invalid=f.contents();invalid.stops[0].extra="unknown";
    await assert.rejects(a.save(token,save(1,1,invalid)),{code:"BACKUP_INVALID"});
    f.external();
    await assert.rejects(a.read(token),{code:"BACKUP_EXTERNAL_CHANGE"});
    await assert.rejects(a.clear(token,clear(2,1,f.contents())),{code:"BACKUP_EXTERNAL_CHANGE"});
    assert.equal(f.writes(),0);
});
test("candidate accepts only an identical newer pinned version, reads without writes, and binds the new version before save or clear",async()=>{
    const f=fixture(backup(),{allowIdenticalVersionAdvance:true}),a=f.create(),b=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    const original=f.contents(), initialRow=f.row();
    f.external();
    assert.deepEqual(JSON.parse((await a.read(token)).contents),original);
    assert.deepEqual(f.row(),initialRow);
    assert.equal(f.writes(),0);
    const input=save(1,1,original);
    const receipt=await a.save(token,input);
    assert.equal(receipt.revision,2);
    f.external();
    assert.deepEqual(await b.save(token,input),receipt);
    assert.equal(f.writes(),1);
    const cleared=await a.clear(token,clear(2,2,original));
    assert.equal(cleared.revision,3);
    assert.equal(f.writes(),2);
    assert.equal(f.row().state.fileVersion,"5");
    assert.deepEqual(f.contents().stops,original.stops);
    assert.deepEqual(f.contents().routes.activePlan.days[0].basic,original.routes.activePlan.days[0].basic);
});
test("candidate rejects changed bytes, a lower provider version, and a version advance inside the reservation",async()=>{
    for(const kind of ["bytes","lower","reservation"]){
        const f=fixture(backup(),{allowIdenticalVersionAdvance:true}),a=f.create();
        f.external();await a.initialize(token,{confirmedQuiescent:true});
        const original=f.contents();
        if(kind==="bytes")f.alter();
        if(kind==="lower")f.external(-1);
        if(kind==="reservation")f.afterReserve(()=>f.external());
        if(kind!=="reservation")await assert.rejects(a.read(token),{code:"BACKUP_EXTERNAL_CHANGE"});
        await assert.rejects(a.clear(token,clear(1,1,original)),{code:"BACKUP_EXTERNAL_CHANGE"});
        assert.equal(f.writes(),0);
        assert.equal(f.row().state.pending,null);
        assert.equal(f.row().state.revision,1);
    }
});
test("existing v1 backup can be adopted and read unchanged; mutation requires canonical v5",async()=>{
    const legacy={app:"free-map-router",backupVersion:1,home:{address:"Home"},stops:[{id:"a",address:"A"}],routeIds:["a"]};
    const f=fixture(legacy),a=f.create();
    await a.initialize(token,{confirmedQuiescent:true});
    assert.deepEqual(JSON.parse((await a.read(token)).contents),legacy);
    await assert.rejects(a.save(token,save(1,1,legacy)),{code:"BACKUP_INVALID"});
    assert.equal(f.writes(),0);
});
test("Firestore store writes only current revision metadata with conditional update",async()=>{
    const f=fixture(),a=f.create();await a.initialize(token,{confirmedQuiescent:true});
    const state=f.row().state;
    let doc=null;
    const store=createFirestoreRollingBackupStore({environment:"candidate",request:async options=>{
        assert.match(options.url,/\/fmr_rolling_backup\/candidate/);
        if(options.method==="GET"){
            if(!doc)throw {response:{data:{error:{status:"NOT_FOUND"}}}};
            return doc;
        }
        assert.match(options.url,doc?/currentDocument.updateTime=/:/currentDocument.exists=false/);
        assert.doesNotMatch(JSON.stringify(options.data),/Main St|server-token/);
        doc={...options.data,updateTime:"2026-11-29T12:00:00.000Z"};return doc;
    }});
    assert.equal(await store.read(),null);
    assert.equal(await store.compareAndSet(null,state),true);
    const row=await store.read();
    assert.deepEqual(row.state,state);
    assert.equal(await store.compareAndSet(row.version,state),true);
});
