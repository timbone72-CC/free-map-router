"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createTransport,createLifecycle}=require("../fmr-active-route-runtime.js");
const scope={environment:"candidate",workspaceId:"fixture",subject:"owner",deviceId:"device"};
function fixture(){
    let online=true,authorized=true,currentScope=scope,ready=true,joined=true,pending=false,projecting=false;
    let listener=null;
    const calls=[],states=[],document=new EventTarget(),window=new EventTarget();
    document.visibilityState="visible";
    const connection={isConnected:()=>online,canUseLocal:()=>authorized,sharedScope:()=>currentScope,
        request:async(k,input)=>{calls.push([k,input]);return {ok:true};},
        subscribe:fn=>{listener=fn;fn(online);return()=>{listener=null;};}};
    const controller={inspect:async()=>({joined,pending,projecting}),
        captureLocal:async()=>{calls.push("capture");pending=true;return {pending:true};},
        resume:async()=>{calls.push("resume");pending=false;return {pending:false};}};
    const mount=()=>createLifecycle({controller,connection,scope,document,window,canRun:()=>ready,onState:s=>states.push(s)});
    return {connection,controller,mount,document,window,calls,states,
        online:v=>{online=v;listener?.(v);},authorized:v=>{authorized=v;},scope:v=>{currentScope=v;},
        ready:v=>{ready=v;},joined:v=>{joined=v;},projecting:v=>{projecting=v;}};
}
test("runtime transport pins existing scope and forwards only fixed operations",async()=>{
    const f=fixture(),t=createTransport(f.connection,scope);
    await t.read();await t.readCombined();await t.prepareIntent({id:"a"},{revision:0});await t.save({id:"a"},{token:"p"});await t.retireDeletedReferences();
    assert.deepEqual(f.calls,[["activeRouteRead",undefined],["activeRouteCombinedRead",undefined],["activeRouteIntent",{operation:{id:"a"},base:{revision:0}}],
        ["activeRouteSave",{operation:{id:"a"},proof:{token:"p"}}],["activeRouteRetire",{}]]);
    f.online(false);await assert.rejects(t.save({},{}),{code:"ROUTE_RUNTIME_OFFLINE"});
    f.online(true);f.scope({...scope,deviceId:"other"});await assert.rejects(t.read(),{code:"ROUTE_RUNTIME_OFFLINE"});
    assert.equal(f.calls.length,5);
});
test("lifecycle never auto-joins or captures on focus; offline owner commit is retained and reconnect drains once",async()=>{
    const f=fixture();f.joined(false);
    const l=f.mount();
    assert.equal((await l.refresh()).code,"ROUTE_DEVICE_JOIN");
    assert.deepEqual(f.calls,[]);
    f.joined(true);f.online(false);
    assert.deepEqual(await l.localCommitted(),{status:"offline",pending:true});
    assert.deepEqual(f.calls,["capture"]);
    assert.equal((await l.localCommitted()).code,"ROUTE_DEVICE_PENDING");
    f.online(true);
    f.window.dispatchEvent(new Event("focus"));
    f.document.dispatchEvent(new Event("visibilitychange"));
    await l.refresh();
    assert.deepEqual(f.calls,["capture","resume"]);
    f.ready(false);assert.equal((await l.localCommitted()).code,"ROUTE_RUNTIME_NOT_READY");
    f.ready(true);f.window.dispatchEvent(new Event("pagehide"));await l.localCommitted();
    assert.deepEqual(f.calls,["capture","resume"]);
});

test("explicit owner notifications stage only supported route actions and routed planning, never implicit writes",async()=>{
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    let online=false,ready=true;
    const calls=[],states=[];
    const owner=createOwnerEvents({runtime:{captureRoute:async()=>{calls.push("capture");return {pending:true};},
        resumeOutbound:async()=>{calls.push("resume");return {pending:false};}},canRun:()=>ready,isConnected:()=>online,
        isRoutePlanning:(kind,id)=>kind==="workbook"&&id==="WO-1",onState:s=>states.push(s)});
    owner.notify({kind:"route",action:"google-optimize"});
    await owner.flush();
    assert.deepEqual(calls,["capture"]);
    assert.deepEqual(states.at(-1),{status:"offline",pending:true});
    online=true;
    owner.notify({kind:"planning",action:"save",workItemKind:"gig",workItemId:"unrelated"});
    owner.notify({kind:"route",action:"restore"});
    await owner.flush();
    assert.deepEqual(calls,["capture"]);
    assert.equal(states.at(-2).code,"ROUTE_PLANNING_SCOPE_REVIEW");
    assert.equal(states.at(-1).code,"ROUTE_OWNER_REVIEW");
    owner.notify({kind:"planning",action:"save",workItemKind:"workbook",workItemId:"WO-1"});
    await owner.flush();
    assert.deepEqual(calls,["capture","capture","resume"]);
    ready=false;
    owner.notify({kind:"route",action:"complete-stop"});await owner.flush();
    assert.equal(states.at(-1).code,"ROUTE_RUNTIME_NOT_READY");
    owner.dispose();ready=true;
    owner.notify({kind:"route",action:"clear-plan"});await owner.flush();
    assert.deepEqual(calls,["capture","capture","resume"]);
});

test("configured unified runtime stays disabled and reuses existing owners",async()=>{
    const {createConfiguredUnified}=require(
        "../fmr-active-route-runtime.js"
    );

    assert.equal(await createConfiguredUnified(),null);

    const f=fixture();
    let owns=true,options;
    const records=new Map();

    const root={
        FMRRouteConnection:f.connection,
        FMRStartup:{ownsStorage:()=>owns},
        FMRRouteBridge:{
            canProjectActiveRoute:()=>true,
            isCurrentRoutePlanning:()=>true
        },
        FMRSharedSyncQueue:{
            createIndexedDBStore:()=>({
                read:async k=>records.get(k)??null
            })
        },
        FMRLocalWorkWriterGuard:require(
            "../fmr-local-work-writer-gate.js"
        ),
        FMRUnifiedWorkRuntime:{
            createUnifiedWorkRuntime:o=>{
                options=o;
                return {
                    captureRoute:async()=>({pending:false}),
                    resumeOutbound:async()=>({pending:false})
                };
            }
        },
        localStorage:{getItem:()=>null},
        navigator:{locks:{}},
        FMRManualGigs:{},
        FMRWorkItemPlanningRuntime:{}
    };

    const addressController={
        withVerifiedRouteMapping(){}
    };

    assert.equal(await createConfiguredUnified({
        root,addressController
    }),null);

    assert.equal(root.FMRLocalWorkWriterGate,undefined);

    const mounted=await createConfiguredUnified({
        root,addressController,enabled:true
    });

    assert.equal(options.addressController,addressController);
    assert.equal(options.gigOwner,root.FMRManualGigs);
    assert.equal(
        options.planningOwner,root.FMRWorkItemPlanningRuntime
    );
    assert.equal(options.canUseLocal(),true);
    assert.equal(mounted.writerGate.canWrite(),true);
    assert.deepEqual(f.calls,[]);

    owns=false;

    assert.equal(options.canUseLocal(),false);
    assert.equal(mounted.writerGate.canWrite(),false);

    mounted.dispose();
});
test("additional explicit route owners use the existing capture queue",async()=>{
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    const calls=[];
    const owner=createOwnerEvents({
        runtime:{captureRoute:async options=>{calls.push(options);return {pending:false};},
            resumeOutbound:async()=>assert.fail("unchanged route sent")},
        canRun:()=>true,isConnected:()=>true,isRoutePlanning:()=>true
    });
    for(const action of ["route-slot","map-complete","remaining-replan","day-assignment",
        "day-context","scheduled-gig","workbook-pending","clear-workbook"]){
        owner.notify({kind:"route",action});
    }
    await owner.flush();
    assert.equal(calls.length,8);
    assert.ok(calls.every(x=>x.retainSelection===false));
});
test("startup gate checks the exact scoped journal before any owner write; restore cannot bypass pending work",async()=>{
    const guard=require("../fmr-local-work-writer-gate.js");
    const f=fixture(),records=new Map(),values=new Map();
    const storage={getItem:k=>values.get(k)??null};
    const reversed=Object.fromEntries(Object.entries(scope).reverse());
    const keys=guard.scopedKeys(reversed);
    assert.deepEqual(keys,guard.scopedKeys(scope));
    records.set(keys.journal,{interrupted:true});
    let owns=true;
    const root={
        FMRRouteConnection:f.connection,FMRStartup:{ownsStorage:()=>owns},
        FMRSharedSyncQueue:{createIndexedDBStore:()=>({
            read:async k=>records.get(k)??null
        })},
        localStorage:storage,indexedDB:{},crypto:require("node:crypto").webcrypto
    };
    const prepared=await guard.prepareLocalWriter(root);
    assert.equal(prepared.gate.canWrite(),false);
    assert.throws(()=>prepared.gate.assertWrite(storage,"fmr_v1_gigs"),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    await assert.rejects(guard.verifyRestoreBoundary(prepared),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    records.delete(keys.journal);
    records.set(keys.device,{version:2,pending:{operation:{}}});
    await assert.rejects(guard.verifyRestoreBoundary(prepared),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    const digest=require("node:crypto").createHash("sha256").update(JSON.stringify({
        gigs:[],history:{activePlan:null,pending:null,version:7},planning:[]
    })).digest("hex");
    records.set(keys.device,{version:2,pending:null,localDigest:digest});
    assert.equal(await guard.verifyRestoreBoundary(prepared),true);
    values.set("fmr_v1_gigs",JSON.stringify([{id:"uncaptured-local"}]));
    await assert.rejects(guard.verifyRestoreBoundary(prepared),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    values.clear();
    await prepared.gate.runProjection(async()=>{});
    assert.equal(prepared.gate.canWrite(),true);
    f.scope({...scope,deviceId:"other"});
    assert.equal(prepared.gate.canWrite(),false);
});
test("existing refresh owner retries exact pending work and never auto-joins or adopts changed local work",async()=>{
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    const calls=[];
    let connected=true,state={joined:false};
    const events=createOwnerEvents({
        runtime:{
            captureRoute:async()=>({pending:false}),
            resumeOutbound:async()=>{calls.push("retry");state={joined:true};return {pending:false};},
            localReviewStatus:async()=>state,
            receiveNewer:async()=>{
                if(state.localChanged)return {status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"};
                calls.push("receive");return {status:"synced",projected:true};
            },
            recover:async()=>{calls.push("recover");return {applied:true};}
        },
        canRun:()=>true,isConnected:()=>connected,isRoutePlanning:()=>true
    });
    assert.equal((await events.refresh()).code,"ROUTE_DEVICE_JOIN");
    state={joined:true,localChanged:true};
    assert.equal((await events.refresh()).code,"ROUTE_DEVICE_LOCAL_CHANGED");
    assert.deepEqual(calls,[]);
    state={joined:true,pending:true};
    connected=false;
    assert.equal((await events.refresh()).status,"offline");
    connected=true;
    const a=events.refresh(),b=events.refresh();
    assert.equal(a,b);
    assert.deepEqual(await a,{status:"synced",projected:true});
    assert.deepEqual(calls,["retry","receive"]);
    state={recovery:true};
    assert.deepEqual(await events.refresh(),{status:"synced",projected:true});
    assert.deepEqual(calls,["retry","receive","recover"]);
    events.dispose();
    await events.refresh();
    assert.equal(calls.length,3);
});


test("refresh recovers a route-slot write and drains pending work before receiving",async()=>{
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    const calls=[];
    let state={joined:true,pending:true,boundary:"route-slot"},capturing=false;
    const events=createOwnerEvents({
        runtime:{
            captureRoute:async()=>assert.fail("unexpected capture"),
            localReviewStatus:async()=>state,
            recoverRouteWrite:async()=>{
                assert.equal(capturing,true);
                assert.equal(state.boundary,"route-slot");
                calls.push("recover");
                state={joined:true,pending:true};
            },
            resumeOutbound:async()=>{
                assert.equal(capturing,false);
                assert.equal(state.boundary,undefined);
                assert.equal(state.pending,true);
                calls.push("drain");
                state={joined:true,pending:false};
                return {pending:false};
            },
            receiveNewer:async()=>{
                if(state.pending)throw Object.assign(Error("pending outbound work"),{code:"ROUTE_DEVICE_PENDING"});
                calls.push("receive");
                return {status:"synced",projected:true};
            }
        },
        writerGate:{beginCapture(){
            assert.equal(capturing,false);
            capturing=true;
            return()=>{capturing=false;};
        }},
        canRun:()=>true,isConnected:()=>true,isRoutePlanning:()=>true
    });
    try{
        assert.deepEqual(await events.refresh(),{status:"synced",projected:true});
        assert.deepEqual(calls,["recover","drain","receive"]);
        assert.equal(capturing,false);
    }finally{events.dispose();}
});

test("actual route bridge refreshes the durable route before rendering and rejects a stale target",()=>{
    const vm=require("node:vm"),fs=require("node:fs");
    const source=fs.readFileSync(require.resolve("../app.js"),"utf8");
    const start=source.indexOf("    refreshProjectedRoute(expected) {");
    const end=source.indexOf("    isCurrentRoutePlanning",start);
    assert.ok(start>=0&&end>start);
    const stored={google:{routeIds:["next"]},basic:null};
    const renders=[];
    const context={
        localStorage:{},savedJobIds:()=>new Set(["next"]),
        readRouteHistory:()=>stored,
        activeRouteSlot:"google",routeHistory:{google:{routeIds:["old"]}},routeIds:["old"],
        renderJobsList:()=>renders.push("jobs"),
        renderNewRouteAvailable:()=>renders.push("pending"),
        renderRouteList:()=>{assert.deepEqual(Array.from(context.routeIds),["next"]);renders.push("route");},
        FMRManualGigs:{render:()=>renders.push("gigs")}
    };
    const bridge=vm.runInNewContext("({"+source.slice(start,end)+"})",context);
    assert.throws(()=>bridge.refreshProjectedRoute({google:{routeIds:["wrong"]},basic:null}),/could not be verified/);
    assert.deepEqual(context.routeIds,["old"]);
    assert.equal(bridge.refreshProjectedRoute(stored),true);
    assert.deepEqual(renders,["jobs","pending","route","gigs"]);
});


test("capture barrier immediately protects local writes, releases after durable stage and reports partial drain",async()=>{
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    const storage={},gate=createWriterGate({storage,ownsStorage:()=>true,readPending:async()=>false});
    await gate.start();
    let finishCapture,finishSend,finishStarted;
    const started=new Promise(resolve=>{finishStarted=resolve;});
    const states=[];
    const runtime={
        captureRoute:()=>new Promise(resolve=>{finishCapture=resolve;}),
        resumeOutbound:()=>new Promise(resolve=>{finishSend=resolve;finishStarted();}),
        localReviewStatus:async()=>({joined:true,pending:true}),
        receiveNewer:async()=>assert.fail("partial drain is not complete")
    };
    const events=createOwnerEvents({runtime,writerGate:gate,canRun:()=>true,
        isConnected:()=>true,isRoutePlanning:()=>true,onState:s=>states.push(s)});
    const first=events.notify({kind:"route",action:"complete-stop"});
    assert.equal(gate.canWrite(),false);
    assert.throws(()=>gate.assertWrite(storage,"fmr_route_history_v1"),{code:"LOCAL_WRITER_CAPTURE_PENDING"});
    await assert.rejects(gate.runProjection(async()=>{}),{code:"LOCAL_WRITER_NOT_OWNER"});
    assert.equal((await events.notify({kind:"route",action:"map-complete"})).code,"LOCAL_WRITER_CAPTURE_PENDING");
    while(!finishCapture)await Promise.resolve();
    finishCapture({pending:true});
    await started;
    assert.equal(gate.canWrite(),true);
    finishSend({pending:true,remaining:32,localChanged:false});
    assert.equal((await first).status,"queued");
    assert.equal(states.at(-1).remaining,32);
    const refresh=events.refresh();
    const previous=finishSend;
    while(finishSend===previous)await Promise.resolve();
    finishSend({pending:true,remaining:16,localChanged:false});
    assert.equal((await refresh).status,"queued");
    assert.equal(gate.canWrite(),true);
    events.dispose();
});

test("actual route slot owner does not publish rolling-backup local-only clear or system writes",()=>{
    const vm=require("node:vm"),fs=require("node:fs");
    const source=fs.readFileSync(require.resolve("../app.js"),"utf8");
    const part=source.slice(source.indexOf("function persistRouteSlot("),
        source.indexOf("function markRouteManuallyChanged("));
    const clear=source.slice(source.indexOf("function clearLocalRouteSelection("),
        source.indexOf("function deleteAllAddresses("));
    const calls=[],writes=[],boundaries=[],context={
        FMRLocalWorkWriterGate:{markLocalOnly:()=>boundaries.push("local-only")},
        activeRouteSlot:"google",routeIds:["a"],routeHistory:{google:{routeIds:["a"]}},
        savedJobIds:()=>new Set(["a"]),localStorage:{},els:{routeStatus:{}},
        replaceRoute:(h,slot,ids)=>({...h,[slot]:{routeIds:Array.from(ids)}}),
        setRouteOptimizationStatus:h=>h,
        writeRouteHistory:(_storage,h,_ids,options)=>{writes.push({h,options});return h;},
        renderJobsList(){},renderRouteList(){},
        FMRActiveRouteOwnerEvents:{notify:e=>calls.push(e.action)}
    };
    vm.runInNewContext(part+clear,context);
    context.clearLocalRouteSelection();
    assert.equal(writes.length,1);
    assert.deepEqual(boundaries,["local-only"]);
    assert.equal(writes[0].options.recordRouteSlot,false);
    assert.equal(context.routeHistory.google.routeIds.length,0);
    assert.deepEqual(calls,[]);
    context.persistRouteSlot("google",["a"],"not_optimized");
    assert.deepEqual(calls,[]);
    context.persistRouteSlot("google",["a"],"manually_changed",{publish:true});
    assert.deepEqual(calls,["route-slot"]);
    assert.equal(writes.at(-1).options.recordRouteSlot,true);
});

test("configured Google order and schedule commit one exact route-owner write",()=>{
    const vm=require("node:vm"),fs=require("node:fs");
    const routes=require("../route-history.js");
    const source=fs.readFileSync(require.resolve("../app.js"),"utf8");
    const start=source.indexOf("    applyGoogleRouteResult(request, response,");
    const end=source.indexOf("    googleInsertionContext(",start);
    assert.ok(start>=0&&end>start);
    const raw=new Map(),writes=[],markers=[],ids=new Set(["a","b"]);
    const storage={getItem:k=>raw.get(k)??null,setItem:(k,v)=>{raw.set(k,v);writes.push(k);}};
    const history=routes.normalizeRouteHistory({version:6,
        google:{routeIds:["a","b"],orderIdsByStopId:{a:["A"],b:["B"]}},
        basic:{routeIds:["a","b"],orderIdsByStopId:{a:["A"],b:["B"]}},
        pending:{routeIds:["b"],sourceUpdatedAt:"2026-12-07T12:00:00Z",orderIdsByStopId:{b:["NEXT"]}}});
    routes.writeRouteHistory(storage,history,ids);
    writes.length=0;
    const gate={assertWrite(){},prepareRouteWrite:(_s,_k,v,action)=>markers.push({v,action})};
    const context={localStorage:storage,routeHistory:routes.readRouteHistory(storage),jobs:[{id:"a"},{id:"b"}],
        savedJobIds:()=>ids,replaceRoute:routes.replaceRoute,setRouteOptimizationStatus:routes.setRouteOptimizationStatus,
        writeRouteHistory:routes.writeRouteHistory,FMRRouteHistory:routes,FMRLocalWorkWriterGate:gate,
        FMRGoogleRouteContract:{validateBackendResponse:(_r,v)=>v,applyOrderedStopIds:(stops,order)=>order.map(id=>stops.find(s=>s.id===id))},
        activeRouteSlot:"basic",routeIds:["a","b"],renderRouteList(){},renderJobsList(){},renderRouteChoice(){}};
    const bridge=vm.runInNewContext("({"+source.slice(start,end)+"})",context);
    const schedule={basisKey:"fixture",vehicleStartTime:"2026-12-07T13:00:00Z",
        vehicleEndTime:"2026-12-07T15:00:00Z",travelDurationSeconds:6000,
        totalServiceDurationSeconds:600,waitDurationSeconds:0,
        visits:[{stopId:"b",startTime:"2026-12-07T13:30:00Z"},{stopId:"a",startTime:"2026-12-07T14:20:00Z"}]};
    const response={orderedStopIds:["b","a"],totalDistanceMeters:1000,totalDurationSeconds:6000};
    globalThis.FMRLocalWorkWriterGate=gate;
    try{
        assert.throws(()=>bridge.applyGoogleRouteResult({},response,{atomicSchedule:true,
            schedule:{...schedule,visits:[]}}),/invalid workday schedule/);
        assert.equal(writes.length,0);
        assert.equal(markers.length,0);
        bridge.applyGoogleRouteResult({},response,{atomicSchedule:true,schedule});
    }finally{delete globalThis.FMRLocalWorkWriterGate;}
    assert.equal(writes.length,1);
    assert.equal(markers.length,1);
    assert.equal(markers[0].action,"google-optimize");
    const saved=routes.readRouteHistory(storage);
    assert.deepEqual(saved.google.routeIds,["b","a"]);
    assert.equal(saved.google.schedule.basisKey,schedule.basisKey);
    assert.deepEqual(saved.basic.routeIds,["a","b"]);
    assert.deepEqual(saved.pending,history.pending);
    assert.equal(markers[0].v,storage.getItem(routes.STORAGE_KEY));
});

test("manual recovery selects exact recorded evidence without draining earlier queue",async()=>{
    const {createOwnerEvents}=require("../fmr-active-route-runtime.js");
    let state={joined:true},online=true,ready=true,capturing=false;
    const calls=[];
    const events=createOwnerEvents({
        runtime:{captureRoute:async()=>assert.fail("unrecorded capture"),
            resumeOutbound:async()=>assert.fail("unrelated queue drain"),
            receiveNewer:async()=>assert.fail("unrelated read"),
            localReviewStatus:async()=>state,
            recover:async()=>{calls.push("incoming");state={joined:true,pending:true};return {applied:true};},
            recoverRouteWrite:async()=>{assert.ok(capturing);calls.push("route");state={joined:true,pending:true};},
            recoverWorkWrite:async()=>{assert.ok(capturing);calls.push("work");state={joined:true,boundary:"local-only",pending:true};}},
        canRun:()=>ready,isConnected:()=>online,isRoutePlanning:()=>true,
        writerGate:{beginCapture(){assert.equal(capturing,false);capturing=true;return()=>{capturing=false;};}}
    });
    assert.equal((await events.recoverInterrupted()).kind,"none");
    state={joined:true,boundary:"local-only",pending:true};
    assert.equal((await events.recoverInterrupted()).state.boundary,"local-only");
    state={joined:true,boundary:"route-slot",pending:true};online=false;
    assert.deepEqual(await events.recoverInterrupted(),{kind:"local",applied:false,state:{joined:true,pending:true}});
    state={joined:true,boundary:"compound-scheduled"};
    assert.equal((await events.recoverInterrupted()).state.boundary,"local-only");
    assert.equal(capturing,false);
    state={recovery:true};
    await assert.rejects(events.recoverInterrupted(),{code:"ROUTE_DEVICE_OFFLINE"});
    online=true;ready=false;
    await assert.rejects(events.recoverInterrupted(),{code:"LOCAL_WORK_BUSY"});
    ready=true;assert.equal((await events.recoverInterrupted()).applied,true);
    assert.deepEqual(calls,["route","work","incoming"]);
    events.dispose();await assert.rejects(events.recoverInterrupted(),{code:"LOCAL_WORK_BUSY"});
});
test("quota before local marker preserves data; after marker preserves exact evidence",async()=>{
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const values=new Map([["fmr_route_history_v1","before"]]);let full=true,errorName="QuotaExceededError";
    const storage={getItem:k=>values.get(k)??null,setItem(k,v){
        if(full)throw Object.assign(Error("fixture failure"),{name:errorName});
        values.set(k,v);},removeItem:k=>values.delete(k)};
    const make=()=>createWriterGate({storage,ownsStorage:()=>true,readPending:async()=>false,boundaryKey:"marker"});
    const gate=make();await gate.start();
    assert.throws(()=>gate.prepareRouteWrite(storage,"fmr_route_history_v1","after"),{code:"SYNC_STORAGE_QUOTA"});
    assert.equal(values.get("fmr_route_history_v1"),"before");assert.equal(gate.readBoundary(),null);
    for(errorName of ["SecurityError","InvalidStateError"]){
        assert.throws(()=>gate.prepareRouteWrite(storage,"fmr_route_history_v1","after"),{code:"SYNC_STORAGE_UNAVAILABLE"});
        assert.equal(values.get("fmr_route_history_v1"),"before");assert.equal(gate.readBoundary(),null);
    }
    errorName="Error";
    assert.throws(()=>gate.prepareRouteWrite(storage,"fmr_route_history_v1","after"),/fixture failure/);
    assert.equal(values.get("fmr_route_history_v1"),"before");assert.equal(gate.readBoundary(),null);
    errorName="QuotaExceededError";
    full=false;gate.prepareRouteWrite(storage,"fmr_route_history_v1","after");
    const boundary=gate.readBoundary();full=true;
    assert.throws(()=>storage.setItem("fmr_route_history_v1","after"),{name:"QuotaExceededError"});
    const reopened=make();await reopened.start();
    assert.deepEqual(reopened.readBoundary(),boundary);
    assert.equal(reopened.boundaryState(boundary),"prepared");assert.equal(reopened.canWrite(),false);
});
