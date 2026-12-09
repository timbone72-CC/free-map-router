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
test("runtime transport pins existing scope and forwards only four fixed operations",async()=>{
    const f=fixture(),t=createTransport(f.connection,scope);
    await t.read();await t.prepareIntent({id:"a"},{revision:0});await t.save({id:"a"},{token:"p"});await t.retireDeletedReferences();
    assert.deepEqual(f.calls,[["activeRouteRead",undefined],["activeRouteIntent",{operation:{id:"a"},base:{revision:0}}],
        ["activeRouteSave",{operation:{id:"a"},proof:{token:"p"}}],["activeRouteRetire",{}]]);
    f.online(false);await assert.rejects(t.save({},{}),{code:"ROUTE_RUNTIME_OFFLINE"});
    f.online(true);f.scope({...scope,deviceId:"other"});await assert.rejects(t.read(),{code:"ROUTE_RUNTIME_OFFLINE"});
    assert.equal(f.calls.length,4);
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
        localStorage:{},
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
    const f=fixture(),records=new Map(),storage={};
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
        localStorage:storage,indexedDB:{}
    };
    const prepared=await guard.prepareLocalWriter(root);
    assert.equal(prepared.gate.canWrite(),false);
    assert.throws(()=>prepared.gate.assertWrite(storage,"fmr_v1_gigs"),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    await assert.rejects(guard.verifyRestoreBoundary(prepared),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    records.delete(keys.journal);
    records.set(keys.device,{version:2,pending:{operation:{}}});
    await assert.rejects(guard.verifyRestoreBoundary(prepared),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
    records.set(keys.device,{version:2,pending:null});
    assert.equal(await guard.verifyRestoreBoundary(prepared),true);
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
