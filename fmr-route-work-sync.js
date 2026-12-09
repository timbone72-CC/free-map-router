(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./gig-contract.js"):root.FMRGigContract,
        node?require("./work-item-planning.js"):root.FMRWorkItemPlanning);
    if(node)module.exports=api;else root.FMRRouteWorkSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(gigs,planning){
    "use strict";
    // Current-plan dependencies only. This is not a manual work library,
    // recurrence generator, history store, or automatic conflict resolver.
    const clone=v=>JSON.parse(JSON.stringify(v));
    const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==="object"?
        Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
    const equal=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(ok,code="ROUTE_WORK_REVIEW")=>{if(!ok)throw Object.assign(Error(code),{code});};
    const key=(kind,id)=>planning.workItemKey(kind,id);
    function refs(history){
        const found=new Map();
        function add(kind,workItemId,stopId){
            const k=key(kind,workItemId),prior=found.get(k);
            check(typeof stopId==="string"&&stopId&&(!prior||prior.stopId===stopId),"ROUTE_WORK_IDENTITY");
            found.set(k,{kind,workItemId,stopId});
        }
        function snapshot(s){
            if(!s)return;
            for(const stopId of s.routeIds){
                for(const id of s.orderIdsByStopId[stopId]||[])add("workbook",id,stopId);
                for(const id of s.gigIdsByStopId[stopId]||[])add("gig",id,stopId);
            }
        }
        snapshot(history.pending);
        for(const item of history.activePlan?.workItems||[])add(item.kind,item.workItemId,item.stopId);
        for(const day of history.activePlan?.days||[]){
            snapshot(day.google);snapshot(day.basic);
            for(const item of day.completedWorkItems||[])add(item.kind,item.workItemId,item.stopId);
        }
        return found;
    }
    function checkedList(list,normalize,id){
        check(Array.isArray(list)&&list.length<=10000,"ROUTE_WORK_LIMIT");
        const result=new Map();
        for(const row of list){
            const next=normalize(row);
            check(next&&equal(next,row)&&!result.has(id(next)),"ROUTE_WORK_INVALID");
            result.set(id(next),clone(next));
        }
        return result;
    }
    const gigList=list=>checkedList(list,gigs.normalizeGig,x=>x.id);
    const planList=list=>checkedList(list,planning.normalizePlanningRecord,x=>key(x.kind,x.workItemId));
    function validate(history,bundle){
        check(exact(bundle,["gigs","planning"]),"ROUTE_WORK_INVALID");
        const r=refs(history),g=gigList(bundle.gigs),p=planList(bundle.planning);
        const wanted=[...r.values()].filter(x=>x.kind==="gig");
        check(g.size===wanted.length&&wanted.every(x=>g.get(x.workItemId)?.stopId===x.stopId),"ROUTE_WORK_GIG_REQUIRED");
        check([...p.keys()].every(k=>r.has(k)),"ROUTE_WORK_SCOPE");
        return bundle;
    }
    function capture(history,allGigs,allPlanning){
        const r=refs(history),g=gigList(allGigs),p=planList(allPlanning);
        const bundle={gigs:[],planning:[]};
        for(const [k,ref] of r){
            if(ref.kind==="gig"){
                const gig=g.get(ref.workItemId);
                check(gig&&gig.stopId===ref.stopId,"ROUTE_WORK_GIG_REQUIRED");
                bundle.gigs.push(gig);
            }
            if(p.has(k))bundle.planning.push(p.get(k));
        }
        return validate(history,bundle);
    }
    function remap(sourceHistory,destHistory,bundle,lookup){
        validate(sourceHistory,bundle);
        check(typeof lookup==="function","ROUTE_WORK_MAPPING");
        const source=refs(sourceHistory),dest=refs(destHistory);
        check(source.size===dest.size&&[...source].every(([k,r])=>dest.get(k)?.stopId===lookup(r.stopId)),"ROUTE_WORK_MAPPING");
        return validate(destHistory,{gigs:bundle.gigs.map(g=>({...g,stopId:lookup(g.stopId)})),planning:clone(bundle.planning)});
    }
    function retain(history,bundle){
        const r=refs(history);
        return validate(history,{gigs:bundle.gigs.filter(g=>r.has(key("gig",g.id))),
            planning:bundle.planning.filter(p=>r.has(key(p.kind,p.workItemId)))});
    }
    // Preview exact differences without writing. Missing incoming planning
    // is a meaningful absence, not permission to delete an existing record.
    // Newer timestamps/revisions never decide a competing device edit.
    function review(history,bundle,localGigs,localPlanning){
        validate(history,bundle);
        const r=refs(history),g=gigList(localGigs),p=planList(localPlanning);
        const incomingG=gigList(bundle.gigs),incomingP=planList(bundle.planning),differences=[];
        for(const [k,ref] of r){
            if(ref.kind==="gig"){
                const local=g.get(ref.workItemId)??null,incoming=incomingG.get(ref.workItemId);
                check(!local||local.createdAt===incoming.createdAt,"ROUTE_WORK_IDENTITY");
                if(!equal(local,incoming))differences.push({kind:"gig",key:ref.workItemId,local,incoming});
            }
            const local=p.get(k)??null,incoming=incomingP.get(k)??null;
            if(!equal(local,incoming))differences.push({kind:"planning",key:k,local,incoming});
        }
        return clone(differences);
    }
    // Exact reviewed adoption: only current-plan dependencies may change.
    // Independent gig records and their planning survive route replacement.
    function adopt(history,bundle,localGigs,localPlanning,approved){
        const differences=review(history,bundle,localGigs,localPlanning);
        check(equal(differences,approved),"ROUTE_WORK_REVIEW_CHANGED");
        const g=gigList(localGigs),p=planList(localPlanning);
        for(const d of differences){
            const target=d.kind==="gig"?g:p;
            if(d.incoming===null)target.delete(d.key);
            else target.set(d.key,clone(d.incoming));
        }
        return {gigs:[...g.values()],planning:[...p.values()]};
    }
    return Object.freeze({refs,validate,capture,remap,retain,review,adopt});
});
