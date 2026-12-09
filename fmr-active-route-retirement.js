"use strict";

// Derive exact reference retirement from the authoritative shared record,
// never from an arbitrary client list. This is not address recreation.
const { isDeepStrictEqual }=require("node:util");
const engine=require("./fmr-active-route-sync.js");
const shared=require("./fmr-shared-sync.js");
const routes=require("./route-history.js");
const work=require("./fmr-route-work-sync.js");
const portable=require("./fmr-portable-route-state.js");
function planRetirement(record,address,now=Date.now()){
    engine.validateRecord(record);shared.validateRecord(address);
    const fail=()=>{throw new engine.RouteSyncError("ROUTE_SYNC_REFERENCE_CONFLICT");};
    if(record.workspaceId!==address.workspaceId||record.subject!==address.ownerPrivate.subject||
        record.addressEpoch!==address.epoch)fail();
    const generations={...record.payload.generations},retired=[];
    for(const [id,generation] of Object.entries(generations)){
        const live=address.stops[id];
        if(live?.generation===generation)continue;
        const tomb=address.tombstones[id+":"+generation];
        if(!tomb||tomb.id!==id||tomb.generation!==generation||
            (live&&live.generation<=generation))fail();
        // validateRecord has already checked the contiguous generations.
        delete generations[id];retired.push(id);
    }
    const remainingGigs=engine.retainedIndependentGigs(record.payload,address);
    const retiredGigs=(record.payload.independentGigs??[]).filter(r=>!remainingGigs.some(g=>g.gig.id===r.gig.id));
    for(const r of retiredGigs)if(!retired.includes(r.gig.stopId))retired.push(r.gig.stopId);
    if(!retired.length)return null;
    if(!Number.isSafeInteger(now)||now<0)fail();
    const timestamp=new Date(now).toISOString();
    const old=record.payload.history;
    const history=JSON.parse(JSON.stringify(routes.normalizeRouteHistory(old,new Set(Object.keys(generations)))));
    if(old.activePlan){
        if(!history.activePlan||history.activePlan.planId!==old.activePlan.planId)fail();
        const plan=history.activePlan;
        plan.days=plan.days.map(day=>{
            const previous=old.activePlan.days.find(d=>d.dayId===day.dayId);
            if(!previous)fail();
            if(isDeepStrictEqual(previous,day))return previous;
            return {...day,revision:previous.revision+1,updatedAt:timestamp};
        });
        if(!isDeepStrictEqual(plan,old.activePlan)){
            plan.revision=old.activePlan.revision+1;
            plan.updatedAt=timestamp;
        }
    }
    const payload={history,generations,...(Object.hasOwn(record.payload,"work")?{work:work.retain(history,record.payload.work)}:{})};
    portable.retain(record.payload,payload);
    engine.validatePayload(payload);
    return {payload,retired};
}
module.exports={planRetirement};
