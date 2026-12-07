(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync);
    if(node)module.exports=api;else root.FMRGigMembership=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(work,independent){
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
            check(exact(t,["id","direction",...(Object.hasOwn(t??{},"updatedAt")?["updatedAt"]:[])])&&
                (!Object.hasOwn(t,"updatedAt")||t.direction==="out"&&typeof t.updatedAt==="string"&&
                    Number.isFinite(Date.parse(t.updatedAt))&&new Date(t.updatedAt).toISOString()===t.updatedAt)&&typeof t.id==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(t.id)&&
                !ids.has(t.id)&&["in","out"].includes(t.direction),"GIG_SYNC_INVALID");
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
    function apply(previous,next,transfers){
        validateTransfers(transfers);
        const before=routed(previous),after=routed(next),saved=independentRows(previous);
        const expected=expectedTransfers(previous,next);
        check(equal(transfers.map(({id,direction})=>({id,direction})).sort((a,b)=>a.id.localeCompare(b.id)),expected));
        for(const t of transfers){
            if(t.direction==="out"){
                const source=before.get(t.id);
                check(source&&!saved.has(t.id)&&!after.has(t.id));
                const row={gig:{...source.gig,routeIncluded:false,...(t.updatedAt?{updatedAt:t.updatedAt}:{})},generation:source.generation,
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
            if(current)check(current.gig.createdAt===old.gig.createdAt&&current.gig.stopId===old.gig.stopId&&
                current.generation===old.generation,"GIG_SYNC_IDENTITY");
        }
        const result=[...saved.values()].map(copy);
        independent.validateCollection(result);
        return result;
    }
    return Object.freeze({expectedTransfers,validateTransfers,apply});
});
