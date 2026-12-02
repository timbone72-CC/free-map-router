"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const ui=require("../fmr-shared-sync-ui.js");
const recovery=require("../fmr-device-recovery.js");
const {serveWorkspaceRoutingAsset}=require("../fmr-public-assets.js");
const {ORIGINS}=require("../fmr-google-authorization.js");
const scope={environment:"candidate",workspaceId:"w",subject:"owner",deviceId:"device-a"};
function fixture({initial=false,conflicts=[],routeBlocked=false,cancelClear=false}={}){
    const values=new Map(),nodes=new Map(),events=[],calls=[];
    const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const element=()=>({hidden:true,disabled:false,children:[],events:{},textContent:"",
        addEventListener(k,f){this.events[k]=f;},appendChild(e){this.children.push(e);},replaceChildren(){this.children=[];}});
    const doc={getElementById(k){if(!nodes.has(k))nodes.set(k,element());return nodes.get(k);},createElement:element};
    const review={initialized:initial,conflicts,differences:[],localCount:2,sharedCount:3};
    let connected=true,currentScope=scope,paused=routeBlocked;
    const controller={onboarding:async()=>review,joinReviewed:async r=>{assert.equal(r,review);calls.push("join");},resume:async()=>paused?({pending:0,paused:true,code:"SYNC_ROUTE_REVIEW"}):({pending:0,paused:false}),
        reviewPending:async()=>({entries:[],resolvable:false}),dispose(){calls.push("dispose");}};
    const root={localStorage:storage,document:doc,navigator:{locks:{}},crypto:{},indexedDB:{},confirm:()=>true,
        FMRRouteConnection:{isConnected:()=>connected,canUseLocal:()=>true,sharedScope:()=>currentScope,request(){}},
        FMRSharedAddressControls:{local:{},getProjectionBlock:()=>({reason:"Protected route assignments",addresses:["100 Test St"],canClearPlan:true}),openSyncReview(){calls.push("review");},clearEntireLocalPlan(){if(cancelClear)return false;paused=false;calls.push("clear");return true;},bind(bound){root.boundController=bound;calls.push("bind");},refreshCorrections:async()=>true},
        FMRSharedAddressSync:{createController:()=>controller},FMRDeviceRecovery:recovery,
        FMRConnectionUI:{createCorrectionQueue:()=>({})},FMRAddressCorrections:{parseCorrectionRecord(){}},FMRPermanentRecords:{},
        FMRSharedSyncQueue:{createIndexedDBStore:()=>({}),attachLifecycle({queue,window,pageMenu}){assert.equal(window,root);assert.equal(pageMenu,doc.getElementById("pageMenu"));calls.push("lifecycle");if(routeBlocked)void queue.resume();return()=>calls.push("stop");}},
        FMRManualGigs:{reviewSharedLibrary:async()=>({local:{properties:[]},remote:{record:{properties:[]}},conflicts:[],differences:[]}),
            adoptReviewedLibrary:async()=>calls.push("library"),syncManualWork:async()=>({saved:true})},
        addEventListener(k,f){events.push([k,f]);}};
    return {root,storage,nodes,calls,controller,online:v=>{connected=v;},scope:v=>{currentScope=v;},
        blocked:msg=>calls.push("blocked:"+msg),opened:()=>calls.push("opened")};
}
test("workspace startup binds existing shared controller and never silently reverts a managed device",async()=>{
    const f=fixture({initial:true});
    assert.equal(await ui.mount(f.root,f),true);
    assert.deepEqual(f.calls,["bind","lifecycle"]);
    assert.equal(recovery.sharedManaged(f.storage),true);
    f.online(false);assert.deepEqual(ui.scopeFor(f.root),scope);
    f.scope(null);assert.throws(()=>ui.scopeFor(f.root),/different or unverified/);
});
test("first-use review requires an explicit join before mounting or modifying managed marker",async()=>{
    const f=fixture();
    assert.equal(await ui.mount(f.root,f),false);
    assert.equal(recovery.sharedManaged(f.storage),false);
    assert.equal(f.calls.some(c=>c==="bind"),false);
    await f.nodes.get("fmrSharedJoinApprove").events.click();
    assert.deepEqual(f.calls.slice(1),["library","join","bind","lifecycle","opened"]);
    assert.equal(recovery.sharedManaged(f.storage),true);
    const blocked=fixture({conflicts:[{reason:"Missing address"}]});
    await ui.mount(blocked.root,blocked);
    assert.equal(blocked.nodes.get("fmrSharedJoinApprove").disabled,true);
});
test("new synchronization modules are served and included in the actual offline workspace shell",async()=>{
    const key="a".repeat(120);
    async function get(url){
        let response={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=String(body);}};
        assert.equal(await serveWorkspaceRoutingAsset({url,method:"GET",headers:{host:new URL(ORIGINS.candidate).host}},response,ORIGINS.candidate,key),true);
        assert.equal(response.status,200);return response.body;
    }
    const html=await get("/app");
    assert.match(html,/id="fmrSharedSyncHeader"/);assert.match(html,/id="fmrSharedJoinApprove"/);
    const worker=await get("/fmr-workspace-offline-worker.js");
    for(const file of ["fmr-shared-sync-queue.js","fmr-shared-address-sync.js","fmr-shared-sync-ui.js"]){
        const ref=file+(file==="fmr-shared-sync-ui.js"?"?v=1.0.3":file==="fmr-shared-sync-queue.js"?"?v=1.0.1":"?v=1.0.0");
        assert.ok(html.includes('data-fmr-src="'+ref+'"'));
        assert.ok(worker.includes("/"+ref));
        assert.ok((await get("/"+ref)).length>100);
    }
    const forbidden={writeHead(){assert.fail("private tool served");},end(){}};
    assert.equal(await serveWorkspaceRoutingAsset({url:"/fmr-shared-consolidation.js",method:"GET",headers:{host:new URL(ORIGINS.candidate).host}},forbidden,ORIGINS.candidate,key),false);
});

test("route pause identifies affected addresses and offers confirmed local clear followed by sync",async()=>{
    for(const cancelClear of [true,false]){
        const f=fixture({initial:true,routeBlocked:true,cancelClear});
        await ui.mount(f.root,f);
        await new Promise(resolve=>setImmediate(resolve));
        const resolve=f.nodes.get("fmrSharedSyncResolve");
        assert.equal(resolve.hidden,false);
        resolve.events.click();
        const details=f.nodes.get("fmrSharedSyncDetails");
        assert.ok(details.children.some(e=>e.textContent==="100 Test St"));
        const clear=details.children.find(e=>e.textContent==="Clear entire local plan and sync");
        assert.ok(clear);
        await clear.events.click();
        assert.equal(f.calls.includes("clear"),!cancelClear);
        assert.equal(resolve.hidden,!cancelClear);
    }
});

test("workbook preflight returns actual synchronization status and post-import retry waits for a fresh pass",async()=>{
    const f=fixture({initial:true});
    let release,passes=0;
    f.controller.resume=async()=>{
        passes++;
        if(passes===1)return new Promise(resolve=>{release=resolve;});
        return {pending:0,paused:false};
    };
    await ui.mount(f.root,f);
    const first=f.root.boundController.resume();
    const after=f.root.boundController.resumeAfterImport();
    assert.equal(passes,1);
    release({pending:0,paused:true,code:"SYNC_ROUTE_REVIEW"});
    assert.equal((await first).paused,true);
    assert.equal((await after).paused,false);
    assert.equal(passes,2);
    assert.equal(f.nodes.get("fmrSharedSyncHeader").textContent,"Shared data synced");
});
