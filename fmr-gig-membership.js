(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync,
        node?require("./route-history.js"):root.FMRRouteHistory);
    if(node)module.exports=api;else root.FMRGigMembership=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(work,independent,routes){
    "use strict";
    const copy=v=>JSON.parse(JSON.stringify(v));
    const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==="object"?
        Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
    const equal=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(ok,code="GIG_SYNC_ROUTE_REVIEW")=>{if(!ok)throw Object.assign(Error(code),{code});};
    function routed(payload){
        const refs=[...work.refs(payload.history).values()].filter(r=>r.kind==="gig");
        if(!refs.length)return new Map();
        check(payload.work,"ROUTE_SYNC_WORK_REVIEW");
        work.validate(payload.history,payload.work);
        return new Map(refs.map(r=>{
            const gig=payload.work.gigs.find(g=>g.id===r.workItemId);
            const planning=payload.work.planning.find(p=>p.kind==="gig"&&p.workItemId===gig.id)??null;
            return [gig.id,{gig,generation:payload.generations[gig.stopId],planning}];
        }));
    }
    function independentRows(payload){
        const rows=payload.independentGigs??[];
        independent.validateCollection(rows);
        return new Map(rows.map(r=>[r.gig.id,r]));
    }
    function expectedTransfers(previous,next){
        const before=routed(previous),after=routed(next),saved=independentRows(previous),result=[];
        for(const id of before.keys())if(!after.has(id))result.push({id,direction:"out"});
        for(const id of after.keys())if(saved.has(id))result.push({id,direction:"in"});
        return result.sort((a,b)=>a.id.localeCompare(b.id));
    }
    function validateTransfers(transfers){
        check(Array.isArray(transfers)&&transfers.length<=10000,"GIG_SYNC_INVALID");
        const ids=new Set();
        for(const t of transfers){
            check(exact(t,["id","direction",...(Object.hasOwn(t??{},"updatedAt")?["updatedAt"]:[]),
                    ...(Object.hasOwn(t??{},"retainSelection")?["retainSelection"]:[])])&&
                (!Object.hasOwn(t,"retainSelection")||
                    t.direction==="out"&&t.retainSelection===true&&
                    !Object.hasOwn(t,"updatedAt"))&&
                (t.direction!=="unselect"||Object.hasOwn(t,"updatedAt"))&&
                (!Object.hasOwn(t,"updatedAt")||["out","unselect"].includes(t.direction)&&typeof t.updatedAt==="string"&&
                    Number.isFinite(Date.parse(t.updatedAt))&&new Date(t.updatedAt).toISOString()===t.updatedAt)&&typeof t.id==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(t.id)&&
                !ids.has(t.id)&&["in","out","unselect","delete","move"].includes(t.direction),"GIG_SYNC_INVALID");
            ids.add(t.id);
        }
        return transfers;
    }
    function sameOccurrence(a,b){
        // Route inclusion is the only logical field a membership-only
        // operation may change. The existing toggle can update its timestamp.
        const strip=g=>{const {routeIncluded,updatedAt,...rest}=g;return rest;};
        return a.generation===b.generation&&equal(strip(a.gig),strip(b.gig))&&
            equal(a.planning??null,b.planning??null);
    }
    function isClearedPlan(payload){
        const h=payload.history,p=h.activePlan;
        if(h.pending!==null||Object.keys(payload.generations).length!==0)return false;
        return p===null||(
            p.days.length===1&&p.workItems.length===0&&p.standaloneStops.length===0&&
            p.days.every(d=>!d.completedWorkItems?.length&&!d.completedStandaloneStops?.length&&
                [d.google,d.basic].every(s=>s===null||
                    s.routeIds.length===0&&!s.schedule&&s.optimizationStatus==="not_optimized"))
        );
    }
    function apply(previous,next,transfers){
        validateTransfers(transfers);
        const before=routed(previous),after=routed(next),saved=independentRows(previous);
        const expected=expectedTransfers(previous,next);
        check(equal(transfers.filter(t=>!["unselect","move"].includes(t.direction))
            .map(({id,direction})=>({id,direction:direction==="delete"?"out":direction})).sort((a,b)=>a.id.localeCompare(b.id)),expected));
        for(const t of transfers){
            if(t.direction==="move"){
                const old=before.get(t.id),dest=after.get(t.id);
                check(transfers.length===1&&old&&dest&&old.gig.stopId!==dest.gig.stopId&&
                    equal(old.planning,dest.planning),"GIG_SYNC_IDENTITY");
                const expectedHistory=routes.prepareRoutedGigMove(previous.history,old.gig,dest.gig,
                    {now:next.history.activePlan?.updatedAt});
                check(equal(expectedHistory,next.history)&&
                    Object.entries(next.generations).every(([id,generation])=>
                        !Object.hasOwn(previous.generations,id)||previous.generations[id]===generation),
                    "GIG_SYNC_ROUTE_REVIEW");
                const sortRows=(rows,key)=>[...rows].sort((a,b)=>key(a).localeCompare(key(b)));
                check(equal(sortRows(next.work.gigs,g=>g.id),
                    sortRows(previous.work.gigs.map(g=>g.id===t.id?dest.gig:g),g=>g.id))&&
                    equal(sortRows(next.work.planning,p=>p.kind+":"+p.workItemId),
                        sortRows(previous.work.planning,p=>p.kind+":"+p.workItemId)),
                    "GIG_SYNC_ROUTE_REVIEW");
                const day=previous.history.activePlan.days.find(d=>
                    [d.google,d.basic].some(s=>s?.gigIdsByStopId?.[old.gig.stopId]?.includes(t.id)));
                if(Object.hasOwn(previous,"timing"))check(
                    equal(next.timing,previous.timing.filter(row=>row.dayId!==day.dayId)),"GIG_SYNC_ROUTE_REVIEW");
                else check(!next.timing?.length,"GIG_SYNC_ROUTE_REVIEW");
            }else if(t.direction==="unselect"){
                const source=saved.get(t.id);
                check(source?.gig.routeIncluded===true&&!before.has(t.id)&&!after.has(t.id));
                saved.set(t.id,{...source,gig:{...source.gig,routeIncluded:false,updatedAt:t.updatedAt}});
            }else if(t.direction==="delete"){
                check(before.has(t.id)&&!saved.has(t.id)&&!after.has(t.id),
                    "GIG_SYNC_DELETE_REVIEW");
            }else if(t.direction==="out"){
                const source=before.get(t.id);
                check(source&&!saved.has(t.id)&&!after.has(t.id));
                if(t.retainSelection===true){
                    check(source.gig.routeIncluded===true&&isClearedPlan(next));
                }
                const row={gig:{...source.gig,
                    routeIncluded:t.retainSelection===true,
                    ...(t.updatedAt?{updatedAt:t.updatedAt}:{})},
                    generation:source.generation,
                    ...(source.planning?{planning:copy(source.planning)}:{})};
                saved.set(t.id,row);
            }else{
                const source=saved.get(t.id),dest=after.get(t.id);
                check(source&&dest&&dest.gig.routeIncluded===true&&sameOccurrence(source,dest));
                saved.delete(t.id);
            }
        }
        // Existing routed gigs keep creation, stop and generation identity,
        // even where another route action edits their mutable details.
        for(const [id,old] of before){
            const current=after.get(id);
            if(current&&!transfers.some(t=>t.id===id&&t.direction==="move"))
                check(current.gig.createdAt===old.gig.createdAt&&current.gig.stopId===old.gig.stopId&&
                    current.generation===old.generation,"GIG_SYNC_IDENTITY");
        }
        const result=[...saved.values()].map(copy);
        independent.validateCollection(result);
        return result;
    }
    return Object.freeze({expectedTransfers,validateTransfers,isClearedPlan,apply});
});
