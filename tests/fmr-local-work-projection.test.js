"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const {webcrypto,randomUUID}=require("node:crypto");
const routes=require("../route-history.js"),gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
const work=require("../fmr-route-work-sync.js"),library=require("../manual-work-library.js");
const {createProjection}=require("../fmr-local-work-projection.js");
const copy=v=>JSON.parse(JSON.stringify(v)),now="2026-12-07T12:00:00Z";
function fixture(){
    const values=new Map(),records=new Map(),ids=new Set(["a","b"]);
    let failPlanning=false,ready=true,targetValid=true;
    const writes=[];
    const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{
        if(failPlanning&&k===planning.PLANNING_STORAGE_KEY)throw Error("interrupted planning");
        writes.push(k);values.set(k,String(v));}};
    const gig=gigs.createGig({id:"g1",stopId:"a",source:"Manual",routeIncluded:true,notes:"old"},{now});
    const independent=gigs.createGig({id:"g2",stopId:"b",source:"Manual",routeIncluded:false,notes:"keep"},{now});
    gigs.writeGigs(storage,[gig,independent]);
    const p=planning.createPlanningRecord({kind:"gig",workItemId:"g1",serviceMinutes:5},{now});
    const p2=planning.createPlanningRecord({kind:"gig",workItemId:"g2",serviceMinutes:12},{now});
    planning.writePlanningRecords(storage,[p,p2]);
    const old=copy(routes.setGigRouteMembership(routes.normalizeRouteHistory(null),gig,true,ids));
    routes.writeRouteHistory(storage,routes.markRestoreReplacement(old),ids);
    storage.setItem("backup-fixture","do not touch");
    storage.setItem(library.MANUAL_WORK_STORAGE_KEY,JSON.stringify(library.emptyLibrary()));
    const originalLibrary=storage.getItem(library.MANUAL_WORK_STORAGE_KEY);
    // Load the actual existing browser owners, with rendering suppressed
    // by absent elements. No startup or remote library sync is invoked.
    const context={FMRGigContract:gigs,FMRRouteHistory:routes,FMRContract:{},FMRBackup:{},
        FMRManualWorkLibrary:library,FMRManualWorkDrive:{},FMRGoogleDrive:{},FMRWorkItemPlanning:planning,
        FMRStartup:{onReady(){}},document:{getElementById:()=>null},localStorage:storage,jobs:[{id:"a"},{id:"b"}]};
    context.globalThis=context;
    for(const file of ["manual-gigs.js","work-item-planning-runtime.js"])vm.runInNewContext(fs.readFileSync(require.resolve("../"+file),"utf8"),context,{filename:file});
    const targetHistory=copy(routes.completeActivePlanStop(old,"a",ids,now));
    const target={history:targetHistory,work:work.capture(targetHistory,[{...gig,notes:"remote",completedDate:"2026-12-07"},independent],
        [{...p,serviceMinutes:20,revision:2},p2]),base:{epoch:randomUUID(),revision:2,digest:"b".repeat(64)}};
    const scope={environment:"candidate",workspaceId:"fixture",subject:"owner",deviceId:randomUUID()};
    const store={read:async k=>copy(records.get(k)??null),replace:async(k,v)=>records.set(k,copy(v))};
    const create=()=>createProjection({scope,store,locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,
        routeStorage:storage,gigOwner:context.FMRManualGigs,planningOwner:context.FMRWorkItemPlanningRuntime,
        canProject:()=>ready,validIds:()=>ids,verifyTarget:async v=>targetValid&&JSON.stringify(v)===JSON.stringify(target)});
    return {create,target,storage,records,writes,gig,independent,p,p2,old,context,
        fail:v=>{failPlanning=v;},ready:v=>{ready=v;},valid:v=>{targetValid=v;},
        unchanged:()=>{assert.equal(storage.getItem("backup-fixture"),"do not touch");assert.equal(storage.getItem(library.MANUAL_WORK_STORAGE_KEY),originalLibrary);}};
}
test("actual gig/planning owners apply exact reviewed route work and preserve unrelated records",async()=>{
    const f=fixture(),c=f.create(),review=await c.inspect(f.target);
    assert.equal(review.differences.length,2);
    assert.deepEqual(await c.apply(review),{pending:false,applied:true});
    assert.deepEqual(gigs.readGigs(f.storage),[...f.target.work.gigs,f.independent]);
    assert.deepEqual(planning.readPlanningRecords(f.storage),[...f.target.work.planning,f.p2]);
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.deepEqual(copy(f.context.FMRManualGigs.list()),gigs.readGigs(f.storage));
    f.unchanged();
});
test("partial local write recovery checks exact target and every owner, never overwrites newer edits",async()=>{
    const f=fixture(),review=await f.create().inspect(f.target);
    f.fail(true);await assert.rejects(f.create().apply(review),/interrupted planning/);
    assert.equal(gigs.readGigs(f.storage)[0].notes,"remote");
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.old);
    assert.ok([...f.records.values()].some(Boolean));
    f.fail(false);f.valid(false);
    await assert.rejects(f.create().recover(),{code:"LOCAL_WORK_TARGET_CHANGED"});
    f.valid(true);
    const current=gigs.readGigs(f.storage);
    gigs.writeGigs(f.storage,[{...current[0],notes:"new local edit"},current[1]]);
    await assert.rejects(f.create().recover(),{code:"LOCAL_WORK_CHANGED"});
    assert.equal(gigs.readGigs(f.storage)[0].notes,"new local edit");
    assert.equal(planning.readPlanningRecords(f.storage)[0].serviceMinutes,5);
    gigs.writeGigs(f.storage,current);
    await f.create().recover();
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.equal(planning.readPlanningRecords(f.storage)[0].serviceMinutes,20);
    assert.ok([...f.records.values()].every(v=>v===null));
    f.unchanged();
});
test("stale review, busy owner, and corrupt local records refuse projection",async()=>{
    const f=fixture(),c=f.create(),review=await c.inspect(f.target);
    f.ready(false);await assert.rejects(c.apply(review),{code:"LOCAL_WORK_BUSY"});f.ready(true);
    gigs.writeGigs(f.storage,[{...f.gig,notes:"newer"},f.independent]);
    await assert.rejects(c.apply(review),{code:"LOCAL_WORK_REVIEW_CHANGED"});
    f.storage.setItem(gigs.GIGS_STORAGE_KEY,"corrupt");
    await assert.rejects(c.inspect(f.target));
    assert.equal(f.storage.getItem(gigs.GIGS_STORAGE_KEY),"corrupt");
    f.unchanged();
});

test("unified reviewed runtime revalidates authenticated target and preserves independent local gigs absent from remote",async()=>{
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const {toCanonicalWork}=require("../fmr-device-route-sync.js");
    const f=fixture(),scope={environment:"candidate",workspaceId:"fixture",subject:"owner",deviceId:randomUUID()};
    const mapping={workspaceEpoch:randomUUID(),references:[
        {localId:"a",serverId:"canonical-a",generation:1},{localId:"b",serverId:"canonical-b",generation:1}]};
    const canonical=toCanonicalWork(f.target.history,f.target.work,mapping);
    const incoming=gigs.createGig({id:"g3",stopId:"canonical-b",routeIncluded:false,notes:"new remote gig"},{now});
    const record={schemaVersion:1,workspaceId:scope.workspaceId,subject:scope.subject,epoch:randomUUID(),
        addressEpoch:mapping.workspaceEpoch,revision:2,payload:{...canonical,independentGigs:[{gig:incoming,generation:1}]}};
    let remote=record,reads=0;
    const transport={read:async()=>{
        reads++;
        const digest=remote.revision===2?"a".repeat(64):"b".repeat(64);
        return {record:copy(remote),digest,addressRevision:1,base:{epoch:remote.epoch,revision:remote.revision,digest,token:"c".repeat(64)}};
    }};
    const runtime=createUnifiedWorkRuntime({scope,transport,addressController:{withVerifiedRouteMapping:async(options,fn)=>{
        assert.deepEqual(options,{online:true});return fn(mapping);}},
        store:{read:async k=>copy(f.records.get(k)??null),replace:async(k,v)=>f.records.set(k,copy(v))},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage:f.storage,
        gigOwner:f.context.FMRManualGigs,planningOwner:f.context.FMRWorkItemPlanningRuntime,canProject:()=>true});
    const review=await runtime.inspect();
    assert.ok(review.differences.some(d=>d.kind==="independentGig"&&d.key==="g3"));
    remote={...record,revision:3};
    await assert.rejects(runtime.apply(review),{code:"LOCAL_WORK_TARGET_CHANGED"});
    assert.deepEqual(gigs.readGigs(f.storage),[f.gig,f.independent]);
    remote=record;
    const confirmed=await runtime.inspect();
    await runtime.apply(confirmed);
    assert.deepEqual(gigs.readGigs(f.storage),[...f.target.work.gigs,f.independent,{...incoming,stopId:"b"}]);
    assert.deepEqual(planning.readPlanningRecords(f.storage),[...f.target.work.planning,f.p2]);
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.ok(reads>=6);
    f.unchanged();
});
