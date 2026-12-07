(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-route-timing-sync.js"):root.FMRRouteTimingSync,
        node?require("./fmr-device-route-sync.js"):root.FMRDeviceRouteSync);
    if(node)module.exports=api;else root.FMRPortableRouteState=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(timing,device){
    "use strict";
    const copy=v=>JSON.parse(JSON.stringify(v));
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(v,c="ROUTE_SYNC_TIMING_REVIEW")=>{if(!v)throw Object.assign(Error(c),{code:c});};
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    function days(history){return history.activePlan?.days??[];}
    function validate(payload){
        const rows=payload.timing;
        check(Array.isArray(rows)&&rows.length<=days(payload.history).length);
        const used=new Set();
        for(const row of rows){
            check(exact(row,["dayId","portable"])&&typeof row.dayId==="string"&&!used.has(row.dayId));
            const d=days(payload.history).find(x=>x.dayId===row.dayId);
            check(d?.google&&d.google.schedule===null&&!d.google.fieldStart);
            timing.validatePortable(row.portable,d.google.routeIds);
            used.add(row.dayId);
        }
        return payload;
    }
    // Only remove local schedule bytes after capturing their exact
    // portable equivalent. The source history is never mutated.
    async function capture(history,work,mapping,contextForDay,crypto){
        const h=copy(history),rows=[];
        const lookup=k=>mapping.references.find(r=>r.localId===k)?.serverId;
        for(const day of days(h)){
            if(!day.google?.schedule)continue;
            check(typeof contextForDay==="function");
            const original=days(history).find(d=>d.dayId===day.dayId);
            const context=await contextForDay(original,work);
            rows.push({dayId:day.dayId,portable:await timing.captureObserved(original.google,context,lookup,crypto)});
            day.google.schedule=null;
        }
        const payload=device.toCanonicalWork(h,work,mapping);
        if(rows.length)payload.timing=rows;
        if(rows.length)validate(payload);
        return payload;
    }
    async function project(payload,mapping,contextForDay,crypto){
        const {timing:rows,...rest}=payload;
        const state=device.toLocalState(rest,mapping);
        if(rows===undefined)return state;
        validate(payload);
        const lookup=k=>mapping.references.find(r=>r.localId===k)?.serverId;
        for(const row of rows){
            check(typeof contextForDay==="function");
            const day=days(state.history).find(d=>d.dayId===row.dayId);
            const context=await contextForDay(day,state.work);
            day.google.schedule=await timing.projectObserved(row.portable,day.google,context,lookup,crypto);
        }
        return state;
    }
    // Canonical deletion invalidates only a timing row whose exact Day
    // route or timing context changed. Other Days remain untouched.
    function retain(previous,next){
        if(!Object.hasOwn(previous,"timing"))return next;
        validate(previous);
        const kept=previous.timing.filter(r=>{
            const a=days(previous.history).find(d=>d.dayId===r.dayId),b=days(next.history).find(d=>d.dayId===r.dayId);
            return b?.google&&equal(a.google,b.google)&&equal(a.dayContext,b.dayContext);
        });
        next.timing=copy(kept);
        return next;
    }
    return Object.freeze({validate,capture,project,retain});
});
