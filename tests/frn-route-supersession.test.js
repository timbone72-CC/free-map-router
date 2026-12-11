"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),{webcrypto,createHash}=require("node:crypto");
const routes=require("../route-history.js"),device=require("../fmr-device-route-sync.js");
const portable=require("../fmr-portable-route-state.js"),guard=require("../fmr-local-work-writer-gate.js");
const browser=require("../google-route-browser.js");
const copy=v=>JSON.parse(JSON.stringify(v));
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const semantic=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const digest=async v=>createHash("sha256").update(JSON.stringify(stable(v))).digest("hex");
const rev=v=>Number.isSafeInteger(v)&&v>=0;
function memory(history){
    const values=new Map([[routes.STORAGE_KEY,JSON.stringify(copy(history))]]);
    return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
}
function fixture(){
    const list=Array.from({length:17},(_,i)=>"fixture-stop-"+(i+1)),ids=new Set(list),oldIds=list.slice(0,5);
    const orders=Object.fromEntries(list.map((id,i)=>[id,["new-order-"+i]]));
    const pay=Object.fromEntries(list.map(id=>[id,{expectedPay:20,expectedPayComplete:true}]));
    const oldOrders=Object.fromEntries(oldIds.map((id,i)=>[id,["old-order-"+i]]));
    const oldPay=Object.fromEntries(oldIds.map(id=>[id,pay[id]]));
    const day={routeDate:"2026-12-10",departureTime:"13:49",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const newDay={...day,routeDate:"2026-12-11",departureTime:"21:05",homeByTime:"23:59"};
    let prior=routes.startPendingRoute(routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),oldIds,
        "2026-12-10T19:42:19.355Z",ids,oldOrders,oldPay,day.routeDate).history,ids,day).history;
    for(const id of oldIds.slice(0,3))
        prior=routes.completeActivePlanStop(prior,id,ids,"2026-12-10T20:15:42.055Z");
    prior=routes.setRouteOptimizationStatus(prior,"google","google_optimized",ids);
    prior=routes.setRouteOptimizationStatus(prior,"basic","basic_optimized",ids);
    const stage=h=>routes.stageWorkbookRoute(h,list,"2026-12-11T03:04:46.572Z",ids,orders,pay,newDay.routeDate).history;
    const preview=stage(prior),started=routes.startPendingRoute(preview,ids,newDay).history;
    const optimized=routes.setRouteOptimizationStatus(routes.replaceRoute(started,"google",[...list].reverse(),ids,{fromHome:true}),"google","google_optimized",ids);
    const mapping={workspaceEpoch:"f8f35da4-dfe5-4750-8791-de21d60230fb",
        references:list.map(id=>({localId:id,serverId:id,generation:1}))};
    return {list,ids,oldIds,prior,preview,started,optimized,stage,mapping};
}
function predicate(){
    // Exercise the actual private predicate without adding a browser API.
    // The storage suite separately exercises the configured runtime and HTTP owners.
    const source=fs.readFileSync(require.resolve("../fmr-unified-work-runtime.js"),"utf8");
    const from=source.indexOf("async function verifiedSupersededDerivedHistory(");
    const to=source.indexOf("function receiveNewer()",from);
    assert.ok(from>=0&&to>from);
    return new Function("device","portable","timingContextForDay","crypto","digest","copy","semantic","rev",
        source.slice(from,to)+"\nreturn verifiedReceivedPreview;")(device,portable,null,webcrypto,digest,copy,semantic,rev);
}
test("17-job supersession accepts only verified harmless changes to the five-job prior plan",async()=>{
    const f=fixture(),verify=predicate(),current=h=>({history:copy(h),gigs:[],planning:[]});
    const s={payload:await portable.capture(f.prior,{gigs:[],planning:[]},f.mapping,null,webcrypto),
        localDigest:await digest(current(f.prior))};
    const check=(h,target=f.optimized)=>verify(s,{target:{history:copy(target)}},f.mapping,current(h));
    assert.equal(f.prior.activePlan.days[0].completedWorkItems.length,3);
    assert.equal(f.started.activePlan.workItems.length,17);
    assert.equal(f.started.pending,null);
    assert.notEqual(f.started.activePlan.planId,f.prior.activePlan.planId);
    assert.equal(await check(f.preview,f.started),true,"exact fresh start");
    assert.equal(await check(f.preview),true,"missed start, received optimized plan");
    const invalidate=options=>f.stage(routes.invalidateSharedTiming(memory(f.prior),options));
    assert.equal(await check(invalidate({homeChanged:true})),true,"all-slot invalidation");
    const selective=invalidate({preferenceChanged:true});
    assert.equal(selective.activePlan.days[0].basic.optimizationStatus,"basic_optimized");
    assert.equal(await check(selective),true,"selective Home By invalidation");
    assert.equal(await check(invalidate({stopIds:[f.oldIds[3]]})),true,"verified stop-location invalidation shape");
    const timestamp=copy(selective),p=timestamp.activePlan;
    p.revision++;p.updatedAt=new Date(Date.parse(p.updatedAt)+1000).toISOString();
    for(const day of p.days){day.revision++;day.updatedAt=p.updatedAt;}
    assert.equal(await check(timestamp),true,"multiple harmless changes");
    const revisionOnly=copy(f.preview);
    revisionOnly.activePlan.revision++;
    assert.equal(await check(revisionOnly),true,"revision-only divergence");
    const timeOnly=copy(f.preview);
    timeOnly.activePlan.updatedAt=new Date(Date.parse(timeOnly.activePlan.updatedAt)+1000).toISOString();
    assert.equal(await check(timeOnly),true,"timestamp-only divergence");
    const newCompletion=f.stage(routes.completeActivePlanStop(f.prior,f.oldIds[3],f.ids,"2026-12-10T21:15:42.055Z"));
    assert.equal(await check(newCompletion),false,"unacknowledged completion protected");
    const changedOrder=copy(timestamp);changedOrder.activePlan.days[0].basic.routeIds.reverse();
    assert.equal(await check(changedOrder),false,"old route order protected");
    const changedMetadata=copy(timestamp);changedMetadata.pending.orderIdsByStopId[f.list[0]]=["different-order"];
    assert.equal(await check(changedMetadata),false,"different workbook preview protected");
    const changedPlanning=current(timestamp);changedPlanning.planning=[{kind:"workbook",workItemId:"old-order-0",serviceMinutes:10}];
    assert.equal(await verify(s,{target:{history:copy(f.optimized)}},f.mapping,changedPlanning),false,"local planning protected");
    const changedGig=current(timestamp);changedGig.gigs=[{id:"unacknowledged-gig"}];
    assert.equal(await verify(s,{target:{history:copy(f.optimized)}},f.mapping,changedGig),false,"local gigs protected");
    const stale=copy(timestamp);stale.activePlan.revision=0;
    assert.equal(await check(stale),false,"regressed old revision refused");
    const samePlan=copy(f.optimized);samePlan.activePlan.planId=f.prior.activePlan.planId;
    assert.equal(await check(timestamp,samePlan),false,"not a distinct replacement");
    assert.equal(await check(timestamp,f.preview),false,"derived exception cannot publish or consume an unstarted preview");
});
test("Google Optimize refuses a blocked writer before preparation and rechecks immediately before the paid request",async()=>{
    for(const duringPreparation of [false,true]){
        const f=fixture(),storage=memory(f.started);
        const gate=guard.createWriterGate({storage,ownsStorage:()=>true,readPending:async()=>false,boundaryKey:"fixture-boundary"});
        await gate.start();
        function block(){
            gate.prepareRouteWrite(storage,routes.STORAGE_KEY,JSON.stringify(copy(f.optimized)),"google-optimize");
            assert.equal(gate.canWrite(),false);
        }
        if(!duringPreparation)block();
        let click,requests=0,preparations=0,feedback="";
        const elements={googleRouteSignIn:{hidden:false},googleOptimizeRoute:{disabled:true,addEventListener:(event,fn)=>{if(event==="click")click=fn;}},googleRouteAuthStatus:{}};
        const root={document:{readyState:"complete",visibilityState:"visible",getElementById:id=>elements[id]??null},
            FMRStartup:{onReady(){}},FMRRouteConnection:{isConnected:()=>true,request:async()=>{requests++;throw Error("unexpected request");}},
            FMRLocalWorkWriterGate:gate,localStorage:storage,FMRRouteHistory:routes,
            FMRWorkItemPlanningRuntime:{projectRoute:()=>({complete:true,stops:[]})},
            FMRWorkdayContext:{homeByRestrictionEnabled:()=>false},
            FMRRouteBridge:{setRouteStatus:value=>{feedback=value;},
                prepareSelectedRouteSnapshot:async()=>{
                    preparations++;
                    if(duringPreparation)block();
                    return {home:{address:"fixture Home",latitude:35,longitude:-98},stops:f.list.map((id,i)=>({id,address:"fixture "+i,latitude:35+i/100,longitude:-98}))};
                }}};
        assert.equal(browser.initializeBrowserUi(root),true);
        await click();
        assert.equal(requests,0,"no paid dispatch");
        assert.equal(preparations,duringPreparation?1:0);
        assert.ok(feedback.includes("No Google calculation was requested"),feedback);
        assert.equal(storage.getItem(routes.STORAGE_KEY),JSON.stringify(copy(f.started)),"saved route untouched");
    }
});
