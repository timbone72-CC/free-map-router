"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const work=require("../fmr-route-work-sync.js"),routes=require("../route-history.js"),gigs=require("../gig-contract.js");
const planning=require("../work-item-planning.js"),engine=require("../fmr-active-route-sync.js"),shared=require("../fmr-shared-sync.js");
const {planRetirement}=require("../fmr-active-route-retirement.js");
const clone=v=>JSON.parse(JSON.stringify(v));
const now="2026-12-06T12:00:00.000Z";
const scope={workspaceId:"fixture",subject:"owner"},ctx={...scope,environment:"candidate",role:"owner",deviceId:randomUUID(),authorize:()=>true,canDelete:()=>true};
function fixture(){
    const initial=shared.createRecord(scope);
    const added=shared.applyOperation(initial,{schemaVersion:1,epoch:initial.epoch,baseRevision:0,operationId:randomUUID(),
        changes:["a","b"].map((localId,i)=>({kind:"create",localId,identity:{address:(i+1)+" Example St",addressAliases:[]},
            pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""}))},ctx);
    const address=added.record,a=added.receipt.idRemap.a,b=added.receipt.idRemap.b,valid=new Set([a,b]);
    const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[a],now,valid,{[a]:["WO-1"]}).history;
    let history=routes.startPendingRoute(pending,valid).history;
    const gig=gigs.createGig({id:"gig-1",stopId:b,source:"Manual",workOrderId:"manual-1",expectedPay:45,notes:"keep notes",routeIncluded:true,dueDate:"2026-12-07"},{now});
    const unrelated=gigs.createGig({id:"unrelated",stopId:a,source:"Manual",notes:"independent",routeIncluded:false},{now});
    history=clone(routes.setGigRouteMembership(history,gig,true,valid));
    const records=[planning.createPlanningRecord({kind:"workbook",workItemId:"WO-1",serviceMinutes:15,assignedDate:"2026-12-07",lockedDay:true},{now}),
        planning.createPlanningRecord({kind:"gig",workItemId:"gig-1",serviceMinutes:30},{now}),
        planning.createPlanningRecord({kind:"gig",workItemId:"unrelated",serviceMinutes:5},{now})];
    const bundle=work.capture(history,[gig,unrelated],records);
    return {a,b,address,history,gig,unrelated,records,bundle};
}
test("current plan work retains exact gig and workbook planning, excludes unrelated saved work",()=>{
    const f=fixture();
    assert.deepEqual(f.bundle.gigs,[f.gig]);
    assert.deepEqual(f.bundle.planning,f.records.slice(0,2));
    assert.throws(()=>work.capture(f.history,[f.unrelated],f.records),{code:"ROUTE_WORK_GIG_REQUIRED"});
    assert.throws(()=>work.validate(f.history,{...f.bundle,gigs:[f.gig,f.unrelated]}),{code:"ROUTE_WORK_GIG_REQUIRED"});
    assert.throws(()=>work.validate(f.history,{...f.bundle,planning:f.records}),{code:"ROUTE_WORK_SCOPE"});
    assert.throws(()=>work.capture(f.history,[f.gig,f.gig],f.records),{code:"ROUTE_WORK_INVALID"});
});
test("exact reviewed work adoption preserves independent records and rejects changed review",()=>{
    const f=fixture(),localGig={...f.gig,notes:"local edit"},localPlanning=[...f.records];
    localPlanning[1]={...localPlanning[1],serviceMinutes:90};
    const review=work.review(f.history,f.bundle,[localGig,f.unrelated],localPlanning);
    assert.equal(review.length,2);
    assert.throws(()=>work.adopt(f.history,f.bundle,[{...localGig,notes:"newer"},f.unrelated],localPlanning,review),{code:"ROUTE_WORK_REVIEW_CHANGED"});
    const next=work.adopt(f.history,f.bundle,[localGig,f.unrelated],localPlanning,review);
    assert.deepEqual(next.gigs,[f.gig,f.unrelated]);
    assert.deepEqual(next.planning,f.records);
    assert.throws(()=>work.review(f.history,f.bundle,[{...localGig,createdAt:"2026-12-07T12:00:00.000Z"}],localPlanning),{code:"ROUTE_WORK_IDENTITY"});
});
test("work identity remap preserves exact gig data, completion and planning",()=>{
    const f=fixture(),map={ [f.a]:"local-a",[f.b]:"local-b" };
    const local=clone(routes.remapRouteStopIds(f.history,map,new Set(Object.values(map))));
    const mapped=work.remap(f.history,local,f.bundle,k=>map[k]);
    assert.deepEqual(mapped.gigs,[{...f.gig,stopId:"local-b"}]);
    assert.deepEqual(mapped.planning,f.bundle.planning);
    const done=clone(routes.completeActivePlanStop(local,"local-b",new Set(Object.values(map)),now));
    assert.deepEqual(work.capture(done,mapped.gigs,mapped.planning),mapped);
});
test("engine binds work to revision and retirement removes only obsolete route dependencies",()=>{
    const f=fixture(),base=engine.createRecord({...scope,addressEpoch:f.address.epoch});
    const payload={history:f.history,generations:{[f.a]:1,[f.b]:1},work:f.bundle};
    const op={schemaVersion:1,epoch:base.epoch,baseRevision:0,operationId:"0:"+randomUUID(),payload};
    const result=engine.prepareRouteUpdate(base,op,{...ctx,sharedRecord:f.address}).record;
    assert.deepEqual(result.payload,payload);
    const {work:_work,...oldShape}=payload;
    assert.throws(()=>engine.prepareRouteUpdate(result,{...op,baseRevision:1,operationId:"1:"+randomUUID(),payload:oldShape},
        {...ctx,sharedRecord:f.address}),{code:"ROUTE_SYNC_WORK_REVIEW"});
    const removed=shared.applyOperation(f.address,{schemaVersion:1,epoch:f.address.epoch,baseRevision:f.address.revision,
        operationId:randomUUID(),changes:[{kind:"delete",id:f.b,generation:1,baseRecordRevision:f.address.revision}]},ctx).record;
    const next=planRetirement(result,removed,Date.parse(now));
    assert.deepEqual(next.payload.work,{gigs:[],planning:[f.records[0]]});
    assert.deepEqual(next.payload.generations,{[f.a]:1});
    assert.deepEqual(result.payload.work,f.bundle);
});

test("device mapping handles current-plan gig details without changing gig or planning identities",()=>{
    const {toLocalWork,toCanonicalWork,toLocal}=require("../fmr-device-route-sync.js");
    const f=fixture(),payload={history:f.history,generations:{[f.a]:1,[f.b]:1},work:f.bundle};
    const map={workspaceEpoch:f.address.epoch,references:[
        {localId:"phone-a",serverId:f.a,generation:1},{localId:"phone-b",serverId:f.b,generation:1}]};
    const local=toLocalWork(payload,map);
    assert.equal(local.work.gigs[0].stopId,"phone-b");
    assert.equal(local.work.gigs[0].id,f.gig.id);
    assert.deepEqual(local.work.planning,payload.work.planning);
    assert.deepEqual(toCanonicalWork(local.history,local.work,map),payload);
    assert.throws(()=>toLocal(payload,map),{code:"ROUTE_DEVICE_MAPPING"});
    assert.throws(()=>toLocalWork(payload,{...map,references:[map.references[0],{...map.references[1],generation:2}]}),
        {code:"ROUTE_DEVICE_GENERATION"});
});

test("unified projection maps independent and routed gig identities without mixing their ownership",()=>{
    const {toLocalState,toCanonicalGigIntent}=require("../fmr-device-route-sync.js");
    const f=fixture(),independent={gig:f.unrelated,generation:1};
    const map={workspaceEpoch:f.address.epoch,references:[
        {localId:"phone-a",serverId:f.a,generation:1},{localId:"phone-b",serverId:f.b,generation:1}]};
    const payload={history:f.history,generations:{[f.a]:1,[f.b]:1},work:f.bundle,independentGigs:[independent]};
    const local=toLocalState(payload,map);
    assert.equal(local.independentGigs[0].gig.stopId,"phone-a");
    assert.equal(local.work.gigs[0].stopId,"phone-b");
    assert.deepEqual(toCanonicalGigIntent({kind:"edit",id:independent.gig.id,before:local.independentGigs[0],
        after:{...local.independentGigs[0],gig:{...local.independentGigs[0].gig,notes:"new"}},observedRevision:3},map).before,independent);
    assert.throws(()=>toLocalState({...payload,independentGigs:[{...independent,generation:2}]},map),
        {code:"ROUTE_DEVICE_GENERATION"});
});

test("ordinary route clear cannot silently lose a routed gig; entering route cannot duplicate an independent occurrence",()=>{
    const f=fixture(),base=engine.createRecord({...scope,addressEpoch:f.address.epoch});
    const payload={history:f.history,generations:{[f.a]:1,[f.b]:1},work:f.bundle};
    const op={schemaVersion:1,epoch:base.epoch,baseRevision:0,operationId:"0:"+randomUUID(),payload};
    const active=engine.prepareRouteUpdate(base,op,{...ctx,sharedRecord:f.address}).record;
    const clear={...op,baseRevision:1,operationId:"1:"+randomUUID(),payload:{
        history:clone(routes.normalizeRouteHistory(null)),generations:{},work:{gigs:[],planning:[]}}};
    assert.throws(()=>engine.prepareRouteUpdate(active,clear,{...ctx,sharedRecord:f.address}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    const independent={gig:{...f.gig,routeIncluded:false},generation:1};
    const seeded=engine.prepareRouteUpdate(base,{schemaVersion:1,epoch:base.epoch,baseRevision:0,operationId:"0:"+randomUUID(),
        gigIntent:{kind:"create",id:f.gig.id,before:null,after:independent,observedRevision:0}},
        {...ctx,sharedRecord:f.address}).record;
    assert.throws(()=>engine.prepareRouteUpdate(seeded,{...op,baseRevision:1,operationId:"1:"+randomUUID()},
        {...ctx,sharedRecord:f.address}),{code:"GIG_SYNC_ROUTE_REVIEW"});
});

test("exact membership transfer atomically moves gig and planning out and back without affecting other work",()=>{
    const f=fixture(),base=engine.createRecord({...scope,addressEpoch:f.address.epoch});
    const payload={history:f.history,generations:{[f.a]:1,[f.b]:1},work:f.bundle};
    const op={schemaVersion:1,epoch:base.epoch,baseRevision:0,operationId:"0:"+randomUUID(),payload};
    const active=engine.prepareRouteUpdate(base,op,{...ctx,sharedRecord:f.address}).record;
    const clear={...op,baseRevision:1,operationId:"1:"+randomUUID(),payload:{
        history:clone(routes.normalizeRouteHistory(null)),generations:{},work:{gigs:[],planning:[]}},
        transfers:[{id:f.gig.id,direction:"out"}]};
    const saved=engine.prepareRouteUpdate(active,clear,{...ctx,sharedRecord:f.address}).record;
    assert.deepEqual(saved.payload.independentGigs,[{gig:{...f.gig,routeIncluded:false},generation:1,planning:f.records[1]}]);
    assert.equal(saved.payload.history.activePlan,null);
    assert.equal(engine.prepareRouteUpdate(saved,clear,{...ctx,sharedRecord:f.address}).receipt.outcome,"replay");
    const enter={...op,baseRevision:2,operationId:"2:"+randomUUID(),transfers:[{id:f.gig.id,direction:"in"}]};
    const reentered=engine.prepareRouteUpdate(saved,enter,{...ctx,sharedRecord:f.address}).record;
    assert.deepEqual(reentered.payload.independentGigs,[]);
    assert.deepEqual(reentered.payload.work,f.bundle);
    assert.throws(()=>engine.prepareRouteUpdate(saved,{...enter,payload:{...payload,work:{...f.bundle,
        planning:[f.records[0],{...f.records[1],serviceMinutes:99}]}}},{...ctx,sharedRecord:f.address}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.throws(()=>engine.prepareRouteUpdate(active,{...clear,transfers:[...clear.transfers,{id:"other",direction:"out"}]},
        {...ctx,sharedRecord:f.address}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.throws(()=>engine.prepareRouteUpdate(active,{...clear,transfers:[...clear.transfers,...clear.transfers]},
        {...ctx,sharedRecord:f.address}),{code:"GIG_SYNC_INVALID"});
});

test("entire plan clear preserves selected gig and planning",()=>{
    const f=fixture();
    const base=engine.createRecord({
        ...scope,addressEpoch:f.address.epoch
    });
    const payload={
        history:f.history,
        generations:{[f.a]:1,[f.b]:1},
        work:f.bundle
    };
    const op={
        schemaVersion:1,epoch:base.epoch,
        baseRevision:0,operationId:"0:"+randomUUID(),payload
    };
    const context={...ctx,sharedRecord:f.address};
    const active=engine.prepareRouteUpdate(base,op,context).record;
    const clear={
        ...op,baseRevision:1,operationId:"1:"+randomUUID(),
        payload:{
            history:clone(routes.normalizeRouteHistory(null)),
            generations:{},work:{gigs:[],planning:[]}
        },
        transfers:[{
            id:f.gig.id,direction:"out",retainSelection:true
        }]
    };
    const actualClear=clone(require("../route-work-clear.js").clearEntireLocalPlan(
        f.history,new Set([f.a,f.b])
    ));
    const actual=engine.prepareRouteUpdate(active,{
        ...clear,payload:{...clear.payload,history:actualClear}
    },context).record;
    assert.deepEqual(actual.payload.independentGigs,[{
        gig:f.gig,generation:1,planning:f.records[1]
    }]);
    assert.deepEqual(actual.payload.history,actualClear);
    const saved=engine.prepareRouteUpdate(active,clear,context).record;
    assert.deepEqual(saved.payload.independentGigs,[{
        gig:f.gig,generation:1,planning:f.records[1]
    }]);
    assert.equal(saved.payload.history.activePlan,null);
    assert.equal(
        engine.prepareRouteUpdate(saved,clear,context).receipt.outcome,
        "replay"
    );
    const restored=engine.prepareRouteUpdate(saved,{
        ...op,baseRevision:2,operationId:"2:"+randomUUID(),
        transfers:[{id:f.gig.id,direction:"in"}]
    },context).record;
    assert.deepEqual(restored.payload.independentGigs,[]);
    assert.deepEqual(restored.payload.work,f.bundle);

    const remaining=clone(routes.setGigRouteMembership(
        f.history,f.gig,false,new Set([f.a,f.b])
    ));
    assert.throws(()=>engine.prepareRouteUpdate(active,{
        ...clear,
        payload:{
            history:remaining,
            generations:{[f.a]:1},
            work:work.capture(remaining,[f.gig],f.records)
        }
    },context),{code:"GIG_SYNC_ROUTE_REVIEW"});
});

test("routed move keeps the original non-active Day, both slot memberships and unrelated completions",()=>{
    const f=fixture(),h=clone(f.history);
    const original=h.activePlan.days[0];
    const otherRoute={...clone(original.google),routeIds:["other-stop"],
        orderIdsByStopId:{"other-stop":["WO-OTHER"]},workbookPayByStopId:{},
        gigIdsByStopId:{},gigManagedStopIds:[],schedule:null};
    const other={...clone(original),dayId:"other-day",google:otherRoute,basic:otherRoute};
    h.activePlan.workItems.push({kind:"workbook",workItemId:"WO-OTHER",stopId:"other-stop"});
    h.activePlan.days.push(other);
    h.activePlan.activeDayId=other.dayId;
    const ids=new Set([f.a,f.b,"destination","other-stop"]);
    const clock=new Date(now).toISOString();
    const multi=clone(routes.normalizeRouteHistory(h));
    assert.throws(()=>routes.prepareRoutedGigMove(multi,f.gig,
        {...f.gig,stopId:"other-stop"},{validIds:ids,now:clock}),
        {code:"GIG_SYNC_ROUTE_REVIEW"});
    // Complete a different Day's work before moving this occurrence.
    const normalized=clone(routes.completeActivePlanStop(multi,"other-stop",ids,clock));
    assert.equal(normalized.activePlan.days[1].completedWorkItems[0].workItemId,"WO-OTHER");
    const moved={...f.gig,stopId:"destination"};
    const next=clone(routes.prepareRoutedGigMove(normalized,f.gig,moved,{validIds:ids,now:new Date(now).toISOString()}));
    assert.equal(next.activePlan.activeDayId,other.dayId);
    assert.deepEqual(next.activePlan.days[1],normalized.activePlan.days[1]);
    for(const slot of ["google","basic"]){
        const old=normalized.activePlan.days[0][slot],n=next.activePlan.days[0][slot];
        assert.deepEqual(n.routeIds,old.routeIds.map(id=>id===f.b?"destination":id));
        assert.deepEqual(n.orderIdsByStopId,old.orderIdsByStopId);
        assert.deepEqual(n.gigIdsByStopId,{"destination":[f.gig.id]});
    }
    assert.deepEqual(next.pending,normalized.pending);
    assert.throws(()=>routes.prepareRoutedGigMove(normalized,
        {...f.gig,completedDate:"2026-12-07"},{...moved,completedDate:"2026-12-07"},{validIds:ids,now:new Date(now).toISOString()}),
        {code:"GIG_SYNC_ROUTE_REVIEW"});
    const completed=clone(routes.completeActivePlanStop(f.history,f.b,new Set([f.a,f.b]),now));
    assert.throws(()=>routes.prepareRoutedGigMove(completed,f.gig,moved,{validIds:ids,now:new Date(now).toISOString()}),
        {code:"GIG_SYNC_ROUTE_REVIEW"});
});
