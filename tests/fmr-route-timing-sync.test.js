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
