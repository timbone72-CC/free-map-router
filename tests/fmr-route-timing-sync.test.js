"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto");
const timing=require("../fmr-route-timing-sync.js"),google=require("../google-route-browser.js");
const planning=require("../work-item-planning.js");
const clone=v=>JSON.parse(JSON.stringify(v));
function fixture(){
    const dayContext={routeDate:"2026-12-07",departureTime:"08:00",preferredFinishTime:"16:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const home={address:"Fixture Home",latitude:35,longitude:-99,pinStatus:"manual",placeId:""};
    const stop={id:"local-a",address:"1 Example St",latitude:35.1,longitude:-99.1,pinStatus:"manual",placeId:""};
    const context={dayContext,home,stops:[stop],homeByEnabled:true,avoidTolls:true,isVerifiedInteriorWorkbookItem:()=>false,
        planning:[planning.createPlanningRecord({kind:"workbook",workItemId:"WO-1",serviceMinutes:10},{now:"2026-12-06T12:00:00Z"})]};
    const times={departureTime:google.resolveLocalRouteInstant(dayContext.routeDate,dayContext.departureTime,dayContext.timeZone),
        homeByTime:google.resolveLocalRouteInstant(dayContext.routeDate,dayContext.homeByTime,dayContext.timeZone)};
    const routeIds=[stop.id],basisKey=google.buildScheduleBasisKey({routeIds,home,serviceByStopId:{[stop.id]:600},timing:times,avoidTolls:true});
    const snapshot={routeIds,orderIdsByStopId:{[stop.id]:["WO-1"]},gigIdsByStopId:{},schedule:{basisKey,
        vehicleStartTime:times.departureTime,vehicleEndTime:"2026-12-07T14:40:00Z",travelDurationSeconds:1800,
        totalServiceDurationSeconds:600,waitDurationSeconds:0,visits:[{stopId:stop.id,startTime:"2026-12-07T14:10:00Z"}]}};
    return {context,snapshot,lookup:k=>k==="local-a"?"canonical-a":undefined};
}
test("timing transfer keeps exact schedule and canonical visits without raw location or local basis",async()=>{
    const f=fixture(),observed=await timing.observeBasis(f.snapshot,f.context,f.lookup,webcrypto);
    const portable=await timing.capture(f.snapshot,f.context,f.lookup,webcrypto,observed);
    assert.equal(portable.basisDigest,observed);
    assert.equal(portable.schedule.visits[0].stopId,"canonical-a");
    const raw=JSON.stringify(portable);
    for(const text of ["Fixture Home","Example St","latitude","longitude","basisKey","local-a"])assert.ok(!raw.includes(text));
    const target={...f.snapshot,routeIds:["phone-a"],orderIdsByStopId:{"phone-a":["WO-1"]},schedule:null};
    const context={...f.context,stops:[{...f.context.stops[0],id:"phone-a"}]};
    const projected=await timing.project(portable,target,context,k=>k==="phone-a"?"canonical-a":undefined,webcrypto);
    assert.equal(projected.visits[0].stopId,"phone-a");
    assert.equal(projected.totalServiceDurationSeconds,600);
    assert.equal(projected.basisKey,google.buildScheduleBasisKey({routeIds:["phone-a"],home:context.home,
        serviceByStopId:{"phone-a":600},timing:{departureTime:f.snapshot.schedule.vehicleStartTime,homeByTime:"2026-12-07T23:00:00Z"},avoidTolls:true}));
});
test("changed pins, duration, timing or tolls refuse reuse; no implicit clearing or optimization",async()=>{
    const f=fixture(),observed=await timing.observeBasis(f.snapshot,f.context,f.lookup,webcrypto);
    const portable=await timing.capture(f.snapshot,f.context,f.lookup,webcrypto,observed),before=clone(f.snapshot);
    for(const change of [{stops:[{...f.context.stops[0],latitude:35.2}]},{avoidTolls:false},
        {planning:[{...f.context.planning[0],serviceMinutes:20}]},{dayContext:{...f.context.dayContext,preferredFinishTime:"15:00"}}]){
        const changed={...f.context,...change};
        await assert.rejects(timing.capture(f.snapshot,changed,f.lookup,webcrypto,observed),{code:"ROUTE_TIMING_STALE"});
        await assert.rejects(timing.project(portable,f.snapshot,changed,f.lookup,webcrypto),{code:"ROUTE_TIMING_STALE"});
    }
    await assert.rejects(timing.capture(f.snapshot,f.context,f.lookup,webcrypto),{code:"ROUTE_TIMING_STALE"});
    await assert.rejects(timing.project(portable,{...f.snapshot,fieldStart:true},f.context,f.lookup,webcrypto),{code:"ROUTE_TIMING_REVIEW"});
    await assert.rejects(timing.project({...portable,schedule:{...portable.schedule,totalServiceDurationSeconds:601}},f.snapshot,f.context,f.lookup,webcrypto));
    assert.deepEqual(f.snapshot,before);
});

test("accepted prepared inputs bind local observation and portable record without storing local coordinates",async()=>{
    const {randomUUID}=require("node:crypto"),routes=require("../route-history.js"),engine=require("../fmr-active-route-sync.js");
    const portable=require("../fmr-portable-route-state.js"),work=require("../fmr-route-work-sync.js");
    const f=fixture(),ctx=f.context,id="local-a",valid=new Set([id]),now="2026-12-07T12:00:00Z";
    const staged=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[id],now,valid,{[id]:["WO-1"]}).history;
    const started=routes.startPendingRoute(staged,valid,ctx.dayContext).history;
    const history=clone(started),day=history.activePlan.days[0];
    const prepared={snapshot:{home:ctx.home,stops:[{...ctx.stops[0],serviceDurationSeconds:600}],
        timing:{departureTime:f.snapshot.schedule.vehicleStartTime,homeByTime:"2026-12-07T23:00:00Z"},avoidTolls:true},
        context:{dayContext:ctx.dayContext,enforceHomeBy:true,serviceByStopId:{[id]:600}}};
    const observation=await timing.observePrepared(prepared,[id],webcrypto);
    day.google.schedule={...f.snapshot.schedule,syncObservation:observation};
    const normalized=clone(routes.normalizeRouteHistory(history));
    assert.equal(normalized.activePlan.days[0].google.schedule.syncObservation,observation);
    const mapping={workspaceEpoch:randomUUID(),references:[{localId:id,serverId:"canonical-a",generation:1}]};
    const bundle=work.capture(normalized,[],ctx.planning);
    const payload=await portable.capture(normalized,bundle,mapping,async()=>ctx,webcrypto);
    engine.validatePayload(payload);
    assert.equal(payload.history.activePlan.days[0].google.schedule,null);
    assert.equal(payload.timing.length,1);
    const raw=JSON.stringify(payload);
    for(const str of ["Fixture Home","Example St","latitude","longitude","basisKey","syncObservation","local-a"])assert.ok(!raw.includes(str));
    const phoneMap={...mapping,references:[{...mapping.references[0],localId:"phone-a"}]};
    const phoneCtx={...ctx,stops:[{...ctx.stops[0],id:"phone-a"}]};
    const projected=await portable.project(payload,phoneMap,async()=>phoneCtx,webcrypto);
    assert.equal(projected.history.activePlan.days[0].google.schedule.visits[0].stopId,"phone-a");
    assert.notEqual(projected.history.activePlan.days[0].google.schedule.syncObservation,observation);
    assert.deepEqual(await portable.capture(projected.history,projected.work,phoneMap,async()=>phoneCtx,webcrypto),payload);
    const changed={...phoneCtx,stops:[{...phoneCtx.stops[0],latitude:36}]};
    await assert.rejects(portable.project(payload,phoneMap,async()=>changed,webcrypto),{code:"ROUTE_TIMING_STALE"});
    const missing=clone(normalized);delete missing.activePlan.days[0].google.schedule.syncObservation;
    await assert.rejects(portable.capture(missing,bundle,mapping,async()=>ctx,webcrypto),{code:"ROUTE_TIMING_STALE"});
    const malformed=clone(payload);malformed.timing[0].portable.schedule.visits[0].stopId="wrong";
    assert.throws(()=>engine.validatePayload(malformed));
    const clear={history:clone(routes.normalizeRouteHistory(null)),generations:{},work:{gigs:[],planning:[]}};
    assert.deepEqual(portable.retain(payload,clone(clear)).timing,[]);
    const shared=require("../fmr-shared-sync.js");
    const scope={workspaceId:"fixture",subject:"owner"},actor={...scope,environment:"candidate",role:"owner",
        deviceId:randomUUID(),authorize:()=>true,canDelete:()=>true};
    const address=shared.createRecord(scope);
    const added=shared.applyOperation(address,{schemaVersion:1,epoch:address.epoch,baseRevision:0,operationId:randomUUID(),
        changes:[{kind:"create",localId:id,identity:{address:"Example St",addressAliases:[]},
            pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""}]},actor);
    const actualMap={workspaceEpoch:address.epoch,references:[{localId:id,serverId:added.receipt.idRemap[id],generation:1}]};
    const actual=await portable.capture(normalized,bundle,actualMap,async()=>ctx,webcrypto);
    const base=engine.createRecord({...scope,addressEpoch:address.epoch});
    const op={schemaVersion:1,epoch:base.epoch,baseRevision:0,operationId:"0:"+randomUUID(),payload:actual};
    const accepted=engine.prepareRouteUpdate(base,op,{...actor,sharedRecord:added.record}).record;
    const legacy={...clear};
    assert.throws(()=>engine.prepareRouteUpdate(accepted,{...op,baseRevision:1,operationId:"1:"+randomUUID(),payload:legacy},
        {...actor,sharedRecord:added.record}),{code:"ROUTE_SYNC_TIMING_REVIEW"});
    const confirmed=engine.prepareRouteUpdate(accepted,{...op,baseRevision:1,operationId:"1:"+randomUUID(),
        payload:{...clear,timing:[]}},{...actor,sharedRecord:added.record}).record;
    assert.deepEqual(confirmed.payload.timing,[]);
});
