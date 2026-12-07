(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./google-route-browser.js"):root.FMRGoogleRouteBrowser,
        node?require("./route-work-planning.js"):root.FMRRouteWorkPlanning,
        node?require("./route-history.js"):root.FMRRouteHistory,
        node?require("./work-item-planning.js"):root.FMRWorkItemPlanning);
    if(node)module.exports=api;else root.FMRRouteTimingSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(google,planning,routes,records){
    "use strict";
    // Isolated timing transfer. Never copies Home, GPS, pin coordinates or
    // opaque local basis text into the portable result. A trusted owning
    // runtime must supply current verified inputs on both devices.
    const clone=v=>JSON.parse(JSON.stringify(v));
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(ok,code="ROUTE_TIMING_REVIEW")=>{if(!ok)throw Object.assign(Error(code),{code});};
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const iso=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().replace(".000Z","Z")===v;
    const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
    const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
    const finite=v=>typeof v==="number"&&Number.isFinite(v);
    function location(row){
        check(row&&typeof row.address==="string"&&row.address&&finite(row.latitude)&&finite(row.longitude)&&
            Math.abs(row.latitude)<=90&&Math.abs(row.longitude)<=180&&typeof row.pinStatus==="string"&&typeof row.placeId==="string");
        return [row.address,row.latitude,row.longitude,row.pinStatus,row.placeId];
    }
    async function digestFacts(facts,crypto){
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(facts))))).map(b=>b.toString(16).padStart(2,"0")).join("");
    }
    function factsFor(ids,home,stops,services,timing,avoidTolls,day){
        return ["fnr-route-timing-v1",ids,location(home),stops.map(location),services,timing,avoidTolls,day.timeZone,day.preferredFinishTime];
    }
    async function basis(snapshot,context,lookup,crypto){
        check(snapshot&&!snapshot.fieldStart&&snapshot.routeIds.length>0&&context?.homeByEnabled===true&&
            typeof context.avoidTolls==="boolean"&&typeof context.isVerifiedInteriorWorkbookItem==="function"&&
            typeof lookup==="function"&&typeof crypto?.subtle?.digest==="function");
        const day=routes.validateDayContext(context.dayContext);
        check(day.ok);
        const d=day.dayContext;
        const timing={departureTime:google.resolveLocalRouteInstant(d.routeDate,d.departureTime,d.timeZone),
            homeByTime:google.resolveLocalRouteInstant(d.routeDate,d.homeByTime,d.timeZone)};
        check(iso(timing.departureTime)&&iso(timing.homeByTime)&&Date.parse(timing.departureTime)<Date.parse(timing.homeByTime));
        check(Array.isArray(context.planning)&&equal(records.normalizePlanningList(context.planning),context.planning),"ROUTE_TIMING_PLANNING");
        const projection=planning.buildRoutePlanningProjection(snapshot,context.planning,{isVerifiedInteriorWorkbookItem:context.isVerifiedInteriorWorkbookItem});
        check(projection.complete);
        const ids=snapshot.routeIds.map(lookup);
        check(ids.every(id)&&new Set(ids).size===ids.length);
        const serviceByStopId=Object.fromEntries(projection.stops.map(s=>[s.stopId,Math.round(s.serviceMinutes*60)]));
        check(projection.stops.every(s=>finite(s.serviceMinutes)&&s.serviceMinutes>=0&&
            Math.abs(s.serviceMinutes*60-serviceByStopId[s.stopId])<1e-9));
        const localBasis=google.buildScheduleBasisKey({routeIds:snapshot.routeIds,home:context.home,serviceByStopId,timing,avoidTolls:context.avoidTolls});
        const byId=new Map(context.stops.map(s=>[s.id,s]));
        check(byId.size===context.stops.length);
        const facts=factsFor(ids,context.home,snapshot.routeIds.map(k=>byId.get(k)),
            snapshot.routeIds.map(k=>serviceByStopId[k]),timing,context.avoidTolls,d);
        const digest=await digestFacts(facts,crypto);
        return {localBasis,digest,ids,timing,services:snapshot.routeIds.map(k=>serviceByStopId[k])};
    }
    function metrics(s,b){
        check(exact(s,["vehicleStartTime","vehicleEndTime","travelDurationSeconds","totalServiceDurationSeconds","waitDurationSeconds","visits"])&&
            iso(s.vehicleStartTime)&&iso(s.vehicleEndTime)&&s.vehicleStartTime===b.timing.departureTime&&
            Date.parse(s.vehicleEndTime)<=Date.parse(b.timing.homeByTime)&&Date.parse(s.vehicleEndTime)>=Date.parse(s.vehicleStartTime)&&
            [s.travelDurationSeconds,s.totalServiceDurationSeconds,s.waitDurationSeconds].every(v=>finite(v)&&v>=0)&&
            s.totalServiceDurationSeconds===b.services.reduce((a,v)=>a+v,0)&&Array.isArray(s.visits)&&s.visits.length===b.ids.length);
        let previous=Date.parse(s.vehicleStartTime);
        for(let i=0;i<s.visits.length;i++){
            const v=s.visits[i],start=Date.parse(v.startTime);
            check(exact(v,["stopId","startTime"])&&v.stopId===b.ids[i]&&iso(v.startTime)&&
                start>=previous&&start+b.services[i]*1000<=Date.parse(s.vehicleEndTime));
            previous=start+b.services[i]*1000;
        }
        return s;
    }
    // The optimization owner must retain this digest at the time it accepts
    // the schedule, after its existing prepared-context recheck. A digest
    // reconstructed only at upload time is not proof of original inputs.
    async function observeBasis(snapshot,context,lookup,crypto){
        return (await basis(snapshot,context,lookup,crypto)).digest;
    }
    async function capture(snapshot,context,lookup,crypto,observedDigest){
        const b=await basis(snapshot,context,lookup,crypto);
        check(hash(observedDigest)&&observedDigest===b.digest,"ROUTE_TIMING_STALE");
        const {basisKey,syncObservation:_observation,...s}=clone(snapshot.schedule??{});
        check(basisKey===b.localBasis,"ROUTE_TIMING_STALE");
        check(Array.isArray(s.visits)&&equal(s.visits.map(v=>v.stopId),snapshot.routeIds));
        s.visits=s.visits.map((v,i)=>({...v,stopId:b.ids[i]}));
        return {basisDigest:b.digest,schedule:metrics(s,b)};
    }
    async function project(portable,snapshot,context,lookup,crypto){
        check(exact(portable,["basisDigest","schedule"])&&hash(portable.basisDigest));
        const b=await basis(snapshot,context,lookup,crypto);
        check(portable.basisDigest===b.digest,"ROUTE_TIMING_STALE");
        const s=clone(metrics(portable.schedule,b));
        s.visits=s.visits.map((v,i)=>({...v,stopId:snapshot.routeIds[i]}));
        return {basisKey:b.localBasis,...s};
    }
    // Optimization-time observation uses only the already accepted prepared
    // request, before the local writer commits the schedule. It is local-ID
    // scoped, so no address mapping/network lookup is needed at optimization.
    async function observePrepared(prepared,routeIds,crypto){
        const s=prepared?.snapshot,c=prepared?.context;
        check(s&&!s.origin&&c?.enforceHomeBy===true&&typeof s.avoidTolls==="boolean"&&
            Array.isArray(routeIds)&&routeIds.length>0&&new Set(routeIds).size===routeIds.length&&
            Array.isArray(s.stops)&&s.stops.length===routeIds.length);
        const d=routes.validateDayContext(c.dayContext);
        check(d.ok&&s.timing&&iso(s.timing.departureTime)&&iso(s.timing.homeByTime));
        const byId=new Map(s.stops.map(stop=>[stop.id,stop]));
        check(byId.size===s.stops.length&&routeIds.every(k=>byId.has(k)&&
            Number.isSafeInteger(c.serviceByStopId[k])&&c.serviceByStopId[k]>=0&&
            byId.get(k).serviceDurationSeconds===c.serviceByStopId[k]));
        return digestFacts(factsFor(routeIds,s.home,routeIds.map(k=>byId.get(k)),
            routeIds.map(k=>c.serviceByStopId[k]),s.timing,s.avoidTolls,d.dayContext),crypto);
    }
    // Exact local observation must match before translating to portable IDs.
    async function captureObserved(snapshot,context,lookup,crypto){
        const observation=await observeBasis(snapshot,context,k=>k,crypto);
        check(snapshot.schedule?.syncObservation===observation,"ROUTE_TIMING_STALE");
        return capture(snapshot,context,lookup,crypto,await observeBasis(snapshot,context,lookup,crypto));
    }
    async function projectObserved(portable,snapshot,context,lookup,crypto){
        const schedule=await project(portable,snapshot,context,lookup,crypto);
        return {...schedule,syncObservation:await observeBasis(snapshot,context,k=>k,crypto)};
    }
    // Portable validation on the server checks exact schedule shape,
    // route order and chronology. Compatibility remains a device check,
    // not authentication or a claim of Google provider provenance.
    function validatePortable(portable,ids){
        check(exact(portable,["basisDigest","schedule"])&&hash(portable.basisDigest)&&Array.isArray(ids)&&ids.length>0);
        const s=portable.schedule;
        check(exact(s,["vehicleStartTime","vehicleEndTime","travelDurationSeconds","totalServiceDurationSeconds","waitDurationSeconds","visits"])&&
            iso(s.vehicleStartTime)&&iso(s.vehicleEndTime)&&Date.parse(s.vehicleEndTime)>=Date.parse(s.vehicleStartTime)&&
            [s.travelDurationSeconds,s.totalServiceDurationSeconds,s.waitDurationSeconds].every(v=>finite(v)&&v>=0)&&
            Array.isArray(s.visits)&&s.visits.length===ids.length);
        let previous=Date.parse(s.vehicleStartTime);
        for(let i=0;i<ids.length;i++){
            const v=s.visits[i],start=Date.parse(v?.startTime);
            check(exact(v,["stopId","startTime"])&&v.stopId===ids[i]&&iso(v.startTime)&&
                start>=previous&&start<=Date.parse(s.vehicleEndTime));
            previous=start;
        }
        return portable;
    }
    return Object.freeze({observeBasis,capture,project,observePrepared,captureObserved,projectObserved,validatePortable});
});
