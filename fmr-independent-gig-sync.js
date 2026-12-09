(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./gig-contract.js"):root.FMRGigContract,
        node?require("./work-item-planning.js"):root.FMRWorkItemPlanning);
    if(typeof module==="object"&&module.exports)module.exports=api;else root.FMRIndependentGigSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(contract,planning){
    "use strict";
    // Pure per-occurrence CAS preparation. The future trusted owner must
    // supply the authoritative current gig/address/route snapshots and
    // commit under its existing reservation. No persistence or authorization.
    const clone=v=>JSON.parse(JSON.stringify(v));
    const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?
        Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
    const equal=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(ok,code="GIG_SYNC_INVALID")=>{if(!ok)throw Object.assign(Error(code),{code});};
    const id=v=>typeof v==="string"&&v.length>0&&v.length<=128&&/^[A-Za-z0-9_-]+$/.test(v)&&!Object.hasOwn(Object.prototype,v)&&v!=="prototype";
    const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
    function row(v){
        check(exact(v,["gig","generation",...(Object.hasOwn(v??{},"planning")?["planning"]:[])])&&Number.isSafeInteger(v.generation)&&v.generation>0&&
            id(v.gig?.id)&&id(v.gig?.stopId)&&equal(contract.normalizeGig(v.gig),v.gig));
        if(Object.hasOwn(v,"planning"))check(v.planning===null||
            (v.planning.kind==="gig"&&v.planning.workItemId===v.gig.id&&
                equal(planning.normalizePlanningRecord(v.planning),v.planning)),"GIG_SYNC_INVALID");
        return clone(v);
    }
    function list(v){
        check(Array.isArray(v)&&v.length<=10000,"GIG_SYNC_LIMIT");
        const m=new Map();
        for(const input of v){
            const r=row(input);check(!m.has(r.gig.id));m.set(r.gig.id,r);
        }
        return m;
    }
    // Caller provides one already-reviewed exact intent, never an entire
    // replacement library. Missing local rows do not imply deletion.
    function prepare({addressEpoch,revision,gigs},intent,{addressEpoch:epoch,generations,protectedGigIds,approvedDeletion=false}={}){
        check(uuid(addressEpoch)&&addressEpoch===epoch&&Number.isSafeInteger(revision)&&revision>=0&&
            exact(intent,["kind","id","before","after","observedRevision"])&&
            Number.isSafeInteger(intent.observedRevision)&&intent.observedRevision>=0&&intent.observedRevision<=revision&&
            ["create","edit","delete","move"].includes(intent.kind)&&id(intent.id)&&protectedGigIds instanceof Set&&
            generations&&typeof generations==="object"&&!Array.isArray(generations),"GIG_SYNC_SCOPE");
        // New identity creation must bind the exact current collection
        // revision, unlike an exact edit to a still-existing independent
        // occurrence. An old create cannot reappear after deletion.
        if(["create","move"].includes(intent.kind))check(intent.observedRevision===revision,"GIG_SYNC_CONFLICT");
        const current=list(gigs),before=intent.before===null?null:row(intent.before),
            after=intent.after===null?null:row(intent.after);
        check((before===null||before.gig.id===intent.id)&&(after===null||after.gig.id===intent.id)&&
            (intent.kind==="create"?before===null&&after!==null:["edit","move"].includes(intent.kind)?before!==null&&after!==null:before!==null&&after===null));
        check(!protectedGigIds.has(intent.id)&&
            (!after?.gig.routeIncluded||before?.gig.routeIncluded===true),
            "GIG_SYNC_ROUTE_REVIEW");
        if(intent.kind==="delete")check(approvedDeletion===true,"GIG_SYNC_DELETE_REVIEW");
        if(before&&after){
            check(before.gig.createdAt===after.gig.createdAt,"GIG_SYNC_IDENTITY");
            if(intent.kind==="move"){
                // A retained selection after plan clear is still independent.
                // Actual protected references above determine route ownership.
                // An address move cannot change the selection preference.
                check(before.gig.stopId!==after.gig.stopId&&
                    before.gig.routeIncluded===after.gig.routeIncluded&&
                    equal(before.planning??null,after.planning??null),"GIG_SYNC_IDENTITY");
            }else check(before.gig.stopId===after.gig.stopId&&
                before.generation===after.generation,"GIG_SYNC_IDENTITY");
        }
        for(const v of [before,after])if(v)check(Object.hasOwn(generations,v.gig.stopId)&&
            generations[v.gig.stopId]===v.generation,"GIG_SYNC_GENERATION");
        // Equality with after is NOT a receipt for an uncertain dispatch.
        // The trusted writer must resolve exact retry independently.
        check(equal(current.get(intent.id)??null,before),"GIG_SYNC_CONFLICT");
        if(equal(before,after))return {gigs:clone(gigs),changed:false,revision};
        if(after)current.set(intent.id,after);else current.delete(intent.id);
        const result=[...current.values()];
        check(result.length<=10000&&new TextEncoder().encode(JSON.stringify(result)).length<=1024*1024,"GIG_SYNC_LIMIT");
        check(Number.isSafeInteger(revision+1),"GIG_SYNC_LIMIT");
        return {gigs:result,changed:true,revision:revision+1};
    }
    function validateCollection(rows){
        const m=list(rows);
        // A confirmed entire-plan clear can retain a saved selection.
        // Actual route references, not that preference, determine membership.
        check(new TextEncoder().encode(JSON.stringify(rows)).length<=1024*1024,"GIG_SYNC_LIMIT");
        return rows;
    }
    return Object.freeze({prepare,validateCollection});
});
