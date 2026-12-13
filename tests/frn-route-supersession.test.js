"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),{webcrypto,createHash}=require("node:crypto");
const routes=require("../route-history.js"),device=require("../fmr-device-route-sync.js");
const portable=require("../fmr-portable-route-state.js"),guard=require("../fmr-local-work-writer-gate.js");
const browser=require("../google-route-browser.js");
const work=require("../fmr-route-work-sync.js"),planning=require("../work-item-planning.js");
const membership=require("../fmr-gig-membership.js"),clear=require("../route-work-clear.js");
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
    const from=source.indexOf("async function matchesReplacementBasis(");
    const to=source.indexOf("function receiveNewer()",from);
    assert.ok(from>=0&&to>from);
    const retirementFrom=source.indexOf("const emptyActive=");
    const retirementTo=source.indexOf("function locallyCleared",retirementFrom);
    assert.ok(retirementFrom>=0&&retirementTo>retirementFrom);
    return new Function("device","portable","timingContextForDay","crypto","digest","copy","semantic","rev","work","routes","membership",
        source.slice(retirementFrom,retirementTo)+source.slice(from,to)+"\nreturn verifiedReceivedPreview;")(
        device,portable,null,webcrypto,digest,copy,semantic,rev,work,routes,membership);
}
test("17-job supersession accepts only verified harmless changes to the five-job prior plan",async()=>{
    const f=fixture(),verify=predicate(),current=h=>({history:copy(h),gigs:[],planning:[]});
    const s={base:{revision:39},payload:await portable.capture(f.prior,{gigs:[],planning:[]},f.mapping,null,webcrypto),
        localDigest:await digest(current(f.prior))};
    const check=(h,target=f.optimized)=>verify(s,{base:{revision:40},target:{history:copy(target)}},f.mapping,current(h));
    assert.equal(f.prior.activePlan.days[0].completedWorkItems.length,3);
    assert.equal(f.started.activePlan.workItems.length,17);
    assert.equal(f.started.pending,null);
    assert.notEqual(f.started.activePlan.planId,f.prior.activePlan.planId);
    assert.equal(await check(f.preview,f.started),true,"exact fresh start");
    assert.equal(await check(f.preview),true,"missed start, received optimized plan");
    const progressed=routes.completeActivePlanStop(f.optimized,f.list[0],f.ids,"2026-12-11T22:00:00Z");
    assert.equal(await check(f.preview,progressed),true,"missed start and exact completed work");
    const wrongCompleted=copy(progressed);
    wrongCompleted.activePlan.days[0].completedWorkItems[0].workItemId="different-order";
    assert.equal(await check(f.preview,wrongCompleted),false,"wrong completion identity");
    const missingCompletion=copy(progressed);
    delete missingCompletion.activePlan.days[0].completedWorkItems;
    assert.equal(await check(f.preview,missingCompletion),false,"missing completion is not proof");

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
    assert.equal(await verify(s,{base:{revision:40},target:{history:copy(f.optimized)}},f.mapping,changedPlanning),false,"local planning protected");
    const changedGig=current(timestamp);changedGig.gigs=[{id:"unacknowledged-gig"}];
    assert.equal(await verify(s,{base:{revision:40},target:{history:copy(f.optimized)}},f.mapping,changedGig),false,"local gigs protected");
    const stale=copy(timestamp);stale.activePlan.revision=0;
    assert.equal(await check(stale),false,"regressed old revision refused");
    const samePlan=copy(f.optimized);samePlan.activePlan.planId=f.prior.activePlan.planId;
    assert.equal(await check(timestamp,samePlan),false,"not a distinct replacement");
    assert.equal(await check(timestamp,f.preview),false,"derived exception cannot publish or consume an unstarted preview");
});
test("superseded workbook planning is isolated only with an exact acknowledged basis",async()=>{
    const f=fixture(),verify=predicate();
    const old=planning.createPlanningRecord({kind:"workbook",workItemId:"old-order-0",serviceMinutes:5},
        {now:"2026-12-10T19:00:00Z"});
    const current=(h,rows)=>({history:copy(h),gigs:[],planning:rows});
    const s={base:{revision:39},payload:await portable.capture(f.prior,{gigs:[],planning:[old]},f.mapping,null,webcrypto),
        localDigest:await digest(current(f.prior,[old]))};
    const changed={...old,serviceMinutes:15,revision:old.revision+1,updatedAt:"2026-12-11T00:00:00.000Z"};
    const local=current(f.stage(routes.invalidateSharedTiming(memory(f.prior),{homeChanged:true})),[changed]);
    const target={base:{revision:40},target:{history:copy(f.optimized)}};
    assert.equal(await verify(s,target,f.mapping,local),true,"old row can remain local");
    assert.deepEqual(local.planning,[changed],"local edit preserved");
    const conflicting={...target,target:{history:copy(target.target.history)}};
    conflicting.target.history.activePlan.workItems.push({kind:"workbook",workItemId:old.workItemId,stopId:f.list[0]});
    assert.equal(await verify(s,conflicting,f.mapping,local),false,"incoming planning conflict stays protected");
    assert.equal(await verify(s,target,f.mapping,{...local,planning:[changed,{...changed,workItemId:"unproven"}]}),false,
        "unproven additional work is not acknowledged");
});

test("recorded local retirement consumes the exact replacement without old-plan or orphan-work digest equality",async()=>{
    const f=fixture(),verify=predicate();
    const current=h=>({history:copy(h),gigs:[],planning:[]});
    const s={base:{revision:39},payload:await portable.capture(f.prior,{gigs:[],planning:[]},f.mapping,null,webcrypto),
        localDigest:await digest(current(f.prior))};
    const target={base:{revision:40},target:{history:copy(f.started)}};
    const cleared=f.stage(clear.clearEntireLocalPlan(f.prior,f.ids));
    const local=current(cleared);
    local.planning=[planning.createPlanningRecord({kind:"gig",workItemId:"orphan-september",serviceMinutes:5},
        {now:"2026-09-11T03:00:30Z"})];
    assert.equal(await verify(s,target,f.mapping,local),false,"unmarked divergent work still requires review");
    assert.equal(await verify(s,target,f.mapping,local,true),true,"recorded retirement with matching preview");
    const older=copy(local);older.history.pending.sourceUpdatedAt="2026-12-10T23:00:00.000Z";
    assert.equal(await verify(s,target,f.mapping,older,true),true,"older export retires");
    const newer=copy(local);newer.history.pending.sourceUpdatedAt="2026-12-12T03:04:46.572Z";
    assert.equal(await verify(s,target,f.mapping,newer,true),false,"newer export remains protected");
    const different=copy(local);different.history.pending.orderIdsByStopId[f.list[0]]=["different-order"];
    assert.equal(await verify(s,target,f.mapping,different,true),false,"same export, different assignment");
    assert.equal(await verify(s,{...target,base:{revision:39}},f.mapping,local,true),false,"no newer shared revision");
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
