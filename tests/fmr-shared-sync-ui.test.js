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
    const doc={visibilityState:"visible",getElementById(k){if(!nodes.has(k))nodes.set(k,element());return nodes.get(k);},createElement:element};
    const review={initialized:initial,conflicts,differences:[],localCount:2,sharedCount:3};
    let connected=true,currentScope=scope,paused=routeBlocked,appReady=true,libraryReady=true,block={reason:"Protected route assignments",addresses:["100 Test St"],canClearPlan:true};
    const controller={onboarding:async()=>review,joinReviewed:async r=>{assert.equal(r,review);calls.push("join");},resume:async()=>paused?({pending:0,paused:true,code:"SYNC_ROUTE_REVIEW"}):({pending:0,paused:false}),
        reviewPending:async()=>({entries:[],resolvable:false}),dispose(){calls.push("dispose");}};
    const root={localStorage:storage,document:doc,navigator:{locks:{}},crypto:{},indexedDB:{},confirm:()=>true,
        FMRRouteConnection:{isConnected:()=>connected,canUseLocal:()=>true,sharedScope:()=>currentScope,request(){}},
        FMRSharedAddressControls:{local:{},canAutoRefresh:()=>appReady,getProjectionBlock:()=>block,openSyncReview(){calls.push("review");},clearEntireLocalPlan(){if(cancelClear)return false;paused=false;calls.push("clear");return true;},bind(bound){root.boundController=bound;calls.push("bind");},refreshCorrections:async opts=>{if(opts?.quiet)calls.push("quiet-corrections");return true;}},
        FMRSharedAddressSync:{createController:()=>controller},FMRDeviceRecovery:recovery,
        FMRConnectionUI:{createCorrectionQueue:()=>({})},FMRAddressCorrections:{parseCorrectionRecord(){}},FMRPermanentRecords:{},
        FMRSharedSyncQueue:{createIndexedDBStore:()=>({}),attachLifecycle({queue,window,pageMenu,periodic}){root.periodic=periodic;assert.equal(window,root);assert.equal(pageMenu,doc.getElementById("pageMenu"));calls.push("lifecycle");if(routeBlocked)void queue.resume();return()=>calls.push("stop");}},
        FMRManualGigs:{reviewSharedLibrary:async()=>({local:{properties:[]},remote:{record:{properties:[]}},conflicts:[],differences:[]}),
            adoptReviewedLibrary:async()=>calls.push("library"),canAutoRefresh:()=>libraryReady,syncManualWork:async opts=>{if(opts?.quiet)calls.push("quiet-library");return {saved:true};}},
        addEventListener(k,f){events.push([k,f]);}};
    return {root,storage,nodes,calls,controller,online:v=>{connected=v;},scope:v=>{currentScope=v;},
        appReady:v=>{appReady=v;},libraryReady:v=>{libraryReady=v;},block:v=>{block=v;},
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
test("initial route membership follows address onboarding and uses only the existing nonconflicting projection",async()=>{
    for(const mode of ["new device","initialized device","matching route","local route conflict","local work conflict",
        "local-only boundary","interrupted projection","joined device","offline reconnect","changed projection"]){
        const f=fixture({initial:mode!=="new device"}),calls=[];
        const empty={activePlan:null,pending:null};
        const history={activePlan:{planId:"shared"},pending:null};
        const current=mode==="matching route"?history:mode==="local route conflict"?
            {activePlan:{planId:"local"},pending:null}:empty;
        const projection={target:{history},differences:[{kind:"gig",local:mode==="local work conflict"?{id:"g"}:null,incoming:{id:"g"}}]};
        let joined=mode==="joined device";
        f.controller.resume=async()=>{calls.push("addresses");return {paused:false,pending:0};};
        f.root.FMRStartup={prepareActiveRoute:async(_controller,onState)=>({
            runtime:{
                localReviewStatus:async()=>mode==="interrupted projection"?{recovery:true}:
                    {joined,...(mode==="local-only boundary"?{boundary:"local-only"}:{})},
                inspectOperator:async()=>{
                    calls.push("inspect");
                    assert.equal(calls[0],"addresses");
                    if(mode==="new device")assert.ok(f.calls.includes("join"));
                    return {current:{history:current},projection};
                },
                apply:async r=>{
                    calls.push("apply");
                    assert.equal(r,projection);
                    if(mode==="changed projection")throw Object.assign(Error("changed"),{code:"LOCAL_WORK_REVIEW_CHANGED"});
                    joined=true;
                }
            },
            writerGate:{canWrite:()=>true,readBoundary:()=>null},
            refresh:async()=>{
                calls.push("refresh");
                const result=joined?{status:"synced"}:mode==="interrupted projection"?
                    {status:"paused",code:"LOCAL_WORK_PENDING"}:{status:"review",code:"ROUTE_DEVICE_JOIN"};
                onState(result);return result;
            },dispose(){}
        })};
        assert.equal(await ui.mount(f.root,f),mode!=="new device");
        if(mode==="new device")await f.nodes.get("fmrSharedJoinApprove").events.click();
        if(mode==="offline reconnect"){
            f.online(false);
            await f.root.boundController.resume();
            assert.deepEqual(calls.filter(c=>c!=="addresses"),[]);
            calls.length=0;f.online(true);
        }
        await f.root.boundController.resume();
        const expected=mode==="local route conflict"||mode==="local work conflict"?
            ["addresses","refresh","inspect"]:
            ["local-only boundary","interrupted projection","joined device"].includes(mode)?
            ["addresses","refresh"]:mode==="changed projection"?
            ["addresses","refresh","inspect","apply"]:["addresses","refresh","inspect","apply","refresh"];
        assert.deepEqual(calls,expected,mode);
        if(joined){
            // Ordinary later refreshes must not repeat onboarding.
            calls.length=0;await f.root.boundController.resume();
            assert.deepEqual(calls,["addresses","refresh"],mode);
        }
        if(mode==="changed projection")assert.match(f.nodes.get("fmrSharedSyncHeader").textContent,/route.*paused/i);
    }
});
test("initial route membership resolves a recorded route-slot before the writer fence stops sync",async()=>{
    for(const mode of ["prepared","committed","matching","timing","local route conflict","local work conflict",
        "committed clear","local-only","changed","changed projection"]){
        const f=fixture({initial:true}),calls=[];
        const empty={activePlan:null,pending:null},shared={activePlan:{planId:"shared"},pending:null};
        const local={activePlan:{planId:"local"},pending:null};
        const history=mode==="matching"||mode==="timing"?shared:mode==="local route conflict"?local:empty;
        const boundary={kind:"route-slot",before:{history:JSON.stringify(mode==="committed clear"?local:history)},
            ...(mode==="local-only"?{localOnlyBefore:true}:{})};
        const phase=mode==="prepared"?"prepared":mode==="changed"?"changed":"committed";
        const projection={target:{history:shared},differences:[
            {kind:"gig",local:mode==="local work conflict"?{id:"g"}:null,incoming:{id:"g"}}
        ]};
        let joined=false,record=boundary;
        const accepted=["prepared","committed","matching","timing"].includes(mode);
        f.controller.reconcileConfirmedAddressReceipt=async()=>{
            assert.equal(record,boundary);calls.push("receipt");
            return {paused:false,pending:0};
        };
        f.controller.resume=async options=>{
            if(options.settleOnly){
                assert.equal(mode,"timing");calls.push("settle");return {paused:false,pending:0};
            }
            assert.equal(record,null,"normal address sync follows the membership commit");
            calls.push("addresses");return {paused:false,pending:0};
        };
        if(mode==="timing")f.root.FMRRouteHistory={isTimingInvalidationBoundary:b=>b===boundary};
        f.root.FMRStartup={prepareActiveRoute:async(_controller,onState)=>({
            runtime:{
                localReviewStatus:async()=>({joined,...(record?{boundary:record.kind}:{})}),
                inspectOperator:async()=>{
                    assert.equal(calls[0],mode==="timing"?"settle":"receipt");
                    calls.push("inspect");return {current:{history},projection};
                },
                apply:async review=>{
                    assert.equal(review,projection);calls.push("apply");
                    if(mode==="changed projection")throw Object.assign(Error("changed"),{code:"LOCAL_WORK_REVIEW_CHANGED"});
                    assert.ok(accepted,mode);
                    // Existing commitProjection acknowledges and clears the record together.
                    joined=true;record=null;
                }
            },
            writerGate:{canWrite:()=>record===null,readBoundary:()=>record,
                boundaryState:b=>{assert.equal(b,record);return phase;}},
            refresh:async()=>{
                calls.push("refresh");
                const event=joined?{status:"synced"}:{status:"review",code:"ROUTE_DEVICE_JOIN"};
                onState(event);return event;
            },dispose(){}
        })};
        await ui.mount(f.root,f);
        const result=await f.root.boundController.resume();
        const prefix=[mode==="timing"?"settle":"receipt","refresh"];
        const expected=accepted?[...prefix,"inspect","apply","refresh","addresses","refresh"]:
            ["local-only","changed"].includes(mode)?prefix:mode==="changed projection"?
                [...prefix,"inspect","apply"]:[...prefix,"inspect"];
        assert.deepEqual(calls,expected,mode);
        assert.equal(joined,accepted,mode);
        assert.equal(record,accepted?null:boundary,mode);
        assert.equal(result.paused,!accepted,mode);
    }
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
    const digestRef=file=>file+"?v="+require("node:crypto").createHash("sha256")
        .update(require("node:fs").readFileSync(require("node:path").join(__dirname,"..",file))).digest("hex");
    for(const file of ["fmr-shared-sync-queue.js","fmr-shared-address-sync.js","fmr-shared-sync-ui.js"]){
        const ref=digestRef(file);
        assert.ok(html.includes('data-fmr-src="'+ref+'"'));
        assert.ok(worker.includes("/"+ref));
        assert.ok((await get("/"+ref)).length>100);
    }
    for(const file of ["app.js","route-history.js","google-route-browser.js","manual-gigs.js","manual-work-library.js"]){
        const ref=digestRef(file);
        assert.ok(html.includes('data-fmr-src="'+ref+'"'));assert.ok(worker.includes("/"+ref));
    }
    const modules=[
        "fmr-route-work-sync.js",
        "fmr-independent-gig-sync.js",
        "fmr-gig-membership.js",
        "fmr-device-route-sync.js",
        "fmr-route-timing-sync.js",
        "fmr-portable-route-state.js",
        "fmr-local-work-writer-gate.js",
        "fmr-local-work-projection.js",
        "fmr-unified-work-runtime.js",
        "fmr-active-route-runtime.js"
    ];

    const manifest=JSON.parse(
        /^const FMR_OFFLINE_MANIFEST = (.+);$/m.exec(worker)[1]
    );

    let previous=-1;
    for(const file of modules){
        const ref=digestRef(file);
        const tag='data-fmr-src="'+ref+
            '" data-fmr-active-route="true"';
        const position=html.indexOf(tag);

        assert.ok(position>previous,file);
        previous=position;

        const source=await get("/"+ref);
        const entry=manifest.entries.find(e=>e.path==="/"+ref);

        assert.ok(entry,file);
        assert.equal(entry.digest,
            require("node:crypto").createHash("sha256")
                .update(source).digest("hex"));
    }

    assert.ok(previous<html.indexOf(
        '<script src="'+digestRef("fmr-startup.js")+'">'
    ));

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

test("protected Home pin review identifies the exact head and requires confirmation",async()=>{
    const f=fixture({initial:true}),accepted=[];
    f.controller.reviewPending=async()=>({resolvable:true,homePinResolution:true,entries:[
        {operationId:"home",changes:[{kind:"private",fields:[{field:"home",local:"old",shared:"protected"}]}]},
        {operationId:"address",changes:[{kind:"create",address:"2 Example St"}]}]});
    f.controller.acceptSharedReview=async id=>accepted.push(id);
    await ui.mount(f.root,f);
    await f.nodes.get("fmrSharedSyncReview").events.click();
    const button=f.nodes.get("fmrSharedSyncDetails").children.find(e=>e.textContent==="Use shared Home pin");
    assert.ok(button);
    f.root.confirm=()=>false;await button.events.click();assert.deepEqual(accepted,[]);
    f.root.confirm=msg=>{assert.match(msg,/Other pending address saves are kept and retried/);return true;};
    await button.events.click();assert.deepEqual(accepted,["home"]);
});
test("pending identity review shows exact addresses and aliases in readable form",async()=>{
    const f=fixture({initial:true}),accepted=[];
    const local={address:"100 Example Ave",addressAliases:["100 EXAMPLE AVE","100 Example Avenue"]};
    const shared={address:"100 Example Ave",addressAliases:[]};
    f.controller.resume=async()=>({pending:1,paused:true,code:"IDENTITY_CONFLICT"});
    f.controller.reviewPending=async()=>({resolvable:true,entries:[{operationId:"identity-op",changes:[
        {kind:"edit",address:shared.address,fields:[{field:"identity",local,shared}]}]}]});
    f.controller.acceptSharedReview=async id=>accepted.push(id);
    await ui.mount(f.root,f);
    await f.root.boundController.resume();
    await f.nodes.get("fmrSharedSyncReview").events.click();
    const details=f.nodes.get("fmrSharedSyncDetails");
    const lines=details.children.map(e=>e.textContent);
    assert.ok(lines.includes("Address identity needs review (IDENTITY_CONFLICT)"));
    assert.ok(lines.includes("Saved address: matches (100 Example Ave)"));
    assert.ok(lines.includes("This device — alternate spellings: 100 EXAMPLE AVE; 100 Example Avenue"));
    assert.ok(lines.includes("Shared — alternate spellings: None"));
    const diagnostic=details.children.find(e=>e.children.some(c=>c.textContent==="Technical identity details"));
    assert.ok(diagnostic);
    assert.ok(diagnostic.children.some(c=>c.textContent.includes(JSON.stringify(local))&&c.textContent.includes(JSON.stringify(shared))));
    const button=details.children.find(e=>e.textContent==="Use shared values");
    assert.ok(button);
    f.root.confirm=()=>false;await button.events.click();assert.deepEqual(accepted,[]);
    f.root.confirm=()=>true;await button.events.click();assert.deepEqual(accepted,["identity-op"]);
});
test("pending identity review distinguishes changed addresses and preserves unknown evidence",async()=>{
    const f=fixture({initial:true});
    f.controller.reviewPending=async()=>({resolvable:false,entries:[{operationId:"other-op",changes:[
        {kind:"edit",address:"200 Example St",fields:[
            {field:"identity",local:{address:"100 Example Ave",addressAliases:[]},shared:{address:"200 Example St",addressAliases:["200 Example Street"]}},
            {field:"identity",local:{unrecognized:"value"},shared:null},
            {field:"notes",local:"local note",shared:"shared note"}]},
        {kind:"create",address:"300 Example St"}]}]});
    await ui.mount(f.root,f);
    await f.nodes.get("fmrSharedSyncReview").events.click();
    const lines=f.nodes.get("fmrSharedSyncDetails").children.map(e=>e.textContent);
    assert.ok(lines.includes("This device — saved address: 100 Example Ave"));
    assert.ok(lines.includes("Shared — saved address: 200 Example St"));
    assert.ok(lines.includes('identity: This device: {"unrecognized":"value"} | Shared: Not set'));
    assert.ok(lines.includes("notes: This device: local note | Shared: shared note"));
    assert.ok(lines.includes("300 Example St"));
    assert.ok(!lines.includes("Use shared values"));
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

test("shared header never claims success while route synchronization is unconfirmed",async()=>{
    const f=fixture({initial:true});
    let routeOutcome={status:"paused",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"},routeEvent,addressEvent,refreshes=0;
    f.root.FMRSharedAddressSync.createController=({onState})=>{addressEvent=onState;return f.controller;};
    f.root.FMRStartup={prepareActiveRoute:async(_controller,onState)=>{
        routeEvent=onState;
        return {runtime:{},writerGate:{canWrite:()=>true,readBoundary:()=>null},
            refresh:async()=>{refreshes++;routeEvent(routeOutcome);return routeOutcome;},dispose(){}};
    }};
    await ui.mount(f.root,f);
    const header=f.nodes.get("fmrSharedSyncHeader"),status=f.nodes.get("fmrSharedSyncStatus");
    addressEvent({pending:0,paused:false});
    assert.match(header.textContent,/checking route/i);
    const result=await f.root.boundController.resume();
    assert.equal(result.paused,false); // address outcome stays independent of presentation
    assert.equal(refreshes,1);
    assert.match(header.textContent,/addresses synced.*route.*paused/i);
    assert.equal(header.textContent,status.textContent);
    addressEvent({pending:0,paused:false});
    assert.doesNotMatch(header.textContent,/Shared data synced/);
    routeEvent({status:"queued",pending:true});
    assert.match(header.textContent,/route.*queued/i);
    routeEvent({status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"});
    assert.match(header.textContent,/route.*review/i);
    routeOutcome={status:"synced"};
    await f.root.boundController.resume();
    assert.equal(header.textContent,"Shared data synced");
    assert.equal(refreshes,2);
    routeEvent({status:"offline",pending:true});
    assert.match(header.textContent,/saved on this device/i);
    routeEvent({status:"unchanged"});
    assert.equal(header.textContent,"Shared data synced");
});
test("address conflict status directs the operator to the existing pending review",async()=>{
    const f=fixture({initial:true});
    let result={pending:1,paused:true,code:"IDENTITY_CONFLICT"},reviews=0;
    f.controller.resume=async()=>result;
    f.controller.reviewPending=async()=>{reviews++;return {entries:[],resolvable:false};};
    await ui.mount(f.root,f);
    const header=f.nodes.get("fmrSharedSyncHeader"),status=f.nodes.get("fmrSharedSyncStatus");
    assert.equal(await f.root.boundController.resume(),result);
    assert.equal(header.textContent,"Address conflict — Settings > Review pending changes. Saved work kept.");
    assert.equal(status.textContent,header.textContent);
    assert.equal(reviews,0);
    await f.nodes.get("fmrSharedSyncReview").events.click();
    assert.equal(reviews,1);
    result={pending:1,paused:true,code:"FIELD_CONFLICT"};
    assert.equal(await f.root.boundController.resume(),result);
    assert.equal(header.textContent,"Shared data conflict — Settings > Review pending changes. Saved work kept.");
    result={pending:0,paused:false};
    await f.root.boundController.resume();
    assert.equal(header.textContent,"Shared data synced");
});
test("periodic sync skips busy, offline, hidden and unresolved reviews; resumes safe transient pauses",async()=>{
    const f=fixture({initial:true});
    let passes=0,result={pending:0,paused:false};
    f.controller.resume=async(opts)=>{passes++;f.lastOptions=opts;return result;};
    await ui.mount(f.root,f);
    await f.root.periodic();assert.equal(passes,1);assert.deepEqual(f.lastOptions,{incomingOnly:true});
    assert.deepEqual(f.calls.slice(-2),["quiet-corrections","quiet-library"]);
    f.appReady(false);await f.root.periodic();f.appReady(true);
    f.libraryReady(false);await f.root.periodic();f.libraryReady(true);
    f.online(false);await f.root.periodic();f.online(true);
    f.root.document.visibilityState="hidden";await f.root.periodic();f.root.document.visibilityState="visible";
    assert.equal(passes,1);
    result={pending:1,paused:true,code:"FIELD_CONFLICT"};await f.root.boundController.resume();
    await f.root.periodic();assert.equal(passes,2);
    result={pending:0,paused:true,code:"SYNC_ROUTE_REVIEW"};await f.root.boundController.resume();
    await f.root.periodic();assert.equal(passes,3);
    f.block({canClearPlan:false});result={pending:0,paused:false};await f.root.periodic();assert.equal(passes,4);
    result={pending:0,paused:true,code:"SHARED_RECORD_CHANGED"};await f.root.boundController.resume();
    result={pending:0,paused:false};await f.root.periodic();assert.equal(passes,6);
    result={pending:0,paused:true,code:"SHARED_RECOVERY_REQUIRED"};await f.root.boundController.resume();
    result={pending:0,paused:false};await f.root.periodic();assert.equal(passes,8);
    result={pending:0,paused:true,code:"SYNC_LOCAL_CONFLICT"};await f.root.boundController.resume();
    await f.root.periodic();assert.equal(passes,9);
});

test("a full sync requested during a periodic read gets one full follow-up",async()=>{
    const f=fixture({initial:true});
    const modes=[];let release;
    f.controller.resume=async opts=>{
        modes.push(opts.incomingOnly);
        if(opts.incomingOnly)await new Promise(resolve=>{release=resolve;});
        return {pending:0,paused:false};
    };
    await ui.mount(f.root,f);
    const read=f.root.periodic();
    await new Promise(resolve=>setImmediate(resolve));
    const save=f.root.boundController.resume();
    const second=f.root.boundController.resume();
    assert.deepEqual(modes,[true]);
    release();await Promise.all([read,save,second]);
    assert.deepEqual(modes,[true,false]);
});

test("restore verifier preserves actionable failure codes without exposing record contents",async()=>{
    const f=fixture({initial:true});
    await ui.mount(f.root,f);
    f.root.FMRContract=require("../contract.js");
    f.controller.verifyRouteRestore=async()=>{throw Object.assign(Error("private detail"),{code:"SYNC_RESTORE_PENDING_ADDRESS"});};
    const verify=ui.restoreVerifier(f.root);
    await assert.rejects(verify([],null,[]),{code:"SYNC_RESTORE_PENDING_ADDRESS",message:"A pending shared operation overlaps a route address. Local work is kept. (SYNC_RESTORE_PENDING_ADDRESS)"});
});

test("confirmed plan clear does not reuse the pre-clear running full sync",async()=>{
    const f=fixture({initial:true,routeBlocked:true});
    await ui.mount(f.root,f);
    await new Promise(resolve=>setImmediate(resolve));
    let release,passes=0;
    f.controller.resume=async()=>{
        passes++;
        if(passes===1)return new Promise(resolve=>{release=resolve;});
        return {pending:0,paused:false};
    };
    const first=f.root.boundController.resume();
    f.nodes.get("fmrSharedSyncResolve").events.click();
    const clear=f.nodes.get("fmrSharedSyncDetails").children.find(e=>e.textContent==="Clear entire local plan and sync");
    assert.ok(clear);
    const clearing=clear.events.click();
    assert.ok(f.calls.includes("clear"));
    release({pending:0,paused:true,code:"SYNC_ROUTE_REVIEW"});
    await Promise.all([first,clearing]);
    assert.equal(passes,2);
    assert.equal(f.nodes.get("fmrSharedSyncHeader").textContent,"Shared data synced");
});

test("opt-in route recovery requires exact review and explicit confirmation",async()=>{
    const f=fixture({initial:true});
    const container=f.root.document.createElement("div");
    const calls=[];
    let confirm=false;
    f.root.confirm=()=>confirm;
    const history={activePlan:null,pending:null};
    const projection={target:{history,base:{revision:7}},differences:[]};
    const reviewed={current:{history,gigs:[],planning:[]},projection};
    const runtime={
        inspectOperator:async()=>{calls.push("inspect");return reviewed;},
        apply:async r=>{assert.equal(r,projection);calls.push("apply");},
        inspectConflict:async()=>({local:reviewed.current,projection}),
        acceptRemote:async()=>calls.push("conflict"),
        inspectSuperseded:async()=>({current:reviewed.current,target:projection.target,proposed:reviewed.current}),
        acceptSuperseded:async()=>calls.push("superseded"),
        recover:async()=>calls.push("recover"),
        resumeOutbound:async()=>calls.push("retry")
    };
    const controls=ui.mountRouteRecovery(f.root,container,runtime,async()=>{
        calls.push("recover");return {kind:"incoming",applied:true,state:{joined:true}};
    });
    const section=container.children[0];
    const find=(parent,label)=>parent.children.find(e=>e.textContent===label);
    const tools=section.children.at(-1), buttons=tools.children[1];
    const review=find(buttons,"Review shared route");
    const details=tools.children.at(-1);
    assert.deepEqual(calls,[]);
    await review.events.click();
    assert.ok(find(details,"Current route: no active plan; no pending workbook preview."));
    assert.ok(find(details,"Shared route: no active plan; no pending workbook preview."));
    const approve=find(details,"Apply reviewed shared work");
    await approve.events.click();
    assert.deepEqual(calls,["inspect"]);
    confirm=true;
    await approve.events.click();
    assert.deepEqual(calls,["inspect","apply"]);
    await approve.events.click();
    assert.deepEqual(calls,["inspect","apply"]);
    await find(buttons,"Review conflict").events.click();
    await find(details,"Apply reviewed shared work").events.click();
    await find(buttons,"Review newer recovery target").events.click();
    await find(details,"Apply reviewed shared work").events.click();
    await find(buttons,"Resume interrupted recovery").events.click();
    await find(buttons,"Retry pending save").events.click();
    assert.deepEqual(calls,["inspect","apply","conflict","superseded","recover","retry"]);
    controls.dispose();
    await review.events.click();
    assert.equal(calls.length,6);
});

test("route recovery shows current and shared active Day and pending preview before exact records",async()=>{
    const f=fixture({initial:true}),container=f.root.document.createElement("div");
    const local={activePlan:{activeDayId:"day2",days:[
        {dayId:"day1",dayContext:{routeDate:"2026-12-21"},google:{routeIds:["a"]},basic:{routeIds:["a"]}},
        {dayId:"day2",dayContext:{routeDate:"2026-12-22"},google:{routeIds:["b","c"]},basic:null}
    ]},pending:{routeIds:["d","e","f"]}};
    const shared={activePlan:{activeDayId:"day3",days:[
        {dayId:"day3",dayContext:{routeDate:"2026-12-23"},google:{routeIds:["d"]},basic:{routeIds:["d","e"]}}
    ]},pending:null};
    const reviewed={current:{history:local},projection:{target:{history:shared,base:{revision:7}},differences:[]}};
    const runtime={inspectOperator:async()=>reviewed,apply:async()=>assert.fail("review must not apply")};
    ui.mountRouteRecovery(f.root,container,runtime);
    const tools=container.children[0].children.at(-1),buttons=tools.children[1],details=tools.children.at(-1);
    await buttons.children.find(e=>e.textContent==="Review shared route").events.click();
    const lines=details.children.map(e=>e.textContent);
    assert.ok(lines.includes("Current route: 2 planned days; active Day 2 (2026-12-22); Google: 2 stops; Basic: not set; pending workbook preview: 3 stops."));
    assert.ok(lines.includes("Shared route: 1 planned day; active Day 1 (2026-12-23); Google: 1 stop; Basic: 2 stops; no pending workbook preview."));
    const current=details.children.find(e=>e.children[0]?.textContent==="Current route");
    const remote=details.children.find(e=>e.children[0]?.textContent==="Shared route");
    assert.deepEqual(JSON.parse(current.children[1].textContent).activePlan,local.activePlan);
    assert.deepEqual(JSON.parse(remote.children[1].textContent).activePlan,shared.activePlan);
    assert.deepEqual(JSON.parse(current.children[1].textContent).pending,local.pending);
    assert.ok(details.children.some(e=>e.textContent==="Apply reviewed shared work"));
});
test("manual recovery reports local outcome and protects review controls while busy",async()=>{
    const f=fixture({initial:true}),container=f.root.document.createElement("div");
    let state={joined:true,boundary:"compound-gig"},finish,started=0;
    const history={activePlan:null,pending:null};
    const runtime={localReviewStatus:async()=>state,
        inspectOperator:async()=>({current:{history},projection:{target:{history,base:{revision:1}},differences:[]}}),
        apply:async()=>{},resumeOutbound:async()=>assert.fail("must not drain")};
    const controls=ui.mountRouteRecovery(f.root,container,runtime,async()=>{
        started++;await new Promise(resolve=>{finish=resolve;});
        state={joined:true,boundary:"local-only",pending:true};return {kind:"local",applied:false,state};
    });
    const section=container.children[0],find=(parent,label)=>parent.children.find(e=>e.textContent===label);
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(section.children[2].textContent,/interrupted local/i);
    const tools=section.children.at(-1), buttons=tools.children[1];
    await find(buttons,"Review shared route").events.click();
    const detailButton=find(tools.children.at(-1),"Apply reviewed shared work");
    assert.equal(detailButton.disabled,false);
    const recover=find(buttons,"Resume interrupted recovery"),first=recover.events.click();
    assert.equal(recover.disabled,true);assert.equal(detailButton.disabled,true);
    await recover.events.click();assert.equal(started,1);
    controls.stateMessage({status:"paused",code:"SYNC_STORAGE_QUOTA"});
    finish();await first;await new Promise(resolve=>setImmediate(resolve));
    assert.match(section.children[1].textContent,/No shared save submitted/);
    assert.match(section.children[2].textContent,/remains on this device only/);
    assert.equal(recover.disabled,false);
    assert.match(section.children[3].textContent,/capacity is exhausted/);
    assert.match(section.children[3].textContent,/Do not clear site data/);
    controls.stateMessage({status:"paused",code:"LOCAL_WORK_BUSY"});
    assert.match(section.children[3].textContent,/Finish or cancel/);
    controls.dispose();assert.equal(recover.disabled,true);
});

test("rate-limited lifecycle stops the remaining read fanout and retries one full pass after cooldown",async()=>{
    const f=fixture({initial:true});
    let delay=0,limited=true;
    const passes=[],requests=[];
    f.root.FMRRouteConnection.syncRetryDelay=()=>delay;
    f.controller.resume=async o=>{passes.push(o.incomingOnly);return {pending:0,paused:false};};
    f.root.FMRSharedAddressControls.refreshCorrections=async()=>{
        requests.push("corrections");
        if(limited){limited=false;delay=37000;return false;}
        return true;
    };
    f.root.FMRManualGigs.syncManualWork=async()=>{requests.push("library");return {saved:true};};
    await ui.mount(f.root,f);
    await f.root.boundController.resume();
    assert.deepEqual(requests,["corrections"]);
    await f.root.periodic();
    const blocked=await f.root.boundController.resume();
    assert.equal(blocked.paused,true);
    assert.equal(blocked.code,"AUTH_RATE_LIMITED");
    assert.deepEqual(passes,[false]);
    delay=0;await f.root.periodic();
    assert.deepEqual(passes,[false,false]);
    assert.deepEqual(requests,["corrections","corrections","library"]);
    assert.match(f.nodes.get("fmrSharedSyncStatus").textContent,/synced/i);
});

test("foreground sync reconciles a confirmed address receipt before recovering an interrupted route-slot write",async()=>{
    const f=fixture({initial:true}),order=[];
    let gateClosed=true,receiptPending=true;
    f.controller.reconcileConfirmedAddressReceipt=async()=>{
        order.push("receipt");assert.equal(gateClosed,true);
        receiptPending=false;return {pending:0,paused:false,applied:true};
    };
    f.controller.resume=async()=>{assert.equal(gateClosed,false);order.push("normal");return {pending:0,paused:false};};
    f.root.FMRStartup={prepareActiveRoute:async()=>({
        runtime:{},writerGate:{canWrite:()=>!gateClosed,readBoundary:()=>gateClosed?{kind:"route-slot"}:null},
        refresh:async()=>{assert.equal(receiptPending,false);order.push("route");gateClosed=false;return {status:"synced"};},
        dispose(){}
    })};
    await ui.mount(f.root,f);
    const result=await f.root.boundController.resume();
    assert.equal(result.paused,false);
    assert.deepEqual(order,["receipt","route","normal","route"]);
    assert.equal(f.nodes.get("fmrSharedSyncHeader").textContent,"Shared data synced");
});

test("failed receipt reconciliation never crosses the route writer fence or starts full synchronization",async()=>{
    const f=fixture({initial:true}),order=[];
    f.controller.reconcileConfirmedAddressReceipt=async()=>({pending:1,paused:true,applied:false,code:"SHARED_RECORD_CHANGED"});
    f.controller.resume=async()=>assert.fail("full sync must remain fenced");
    f.root.FMRStartup={prepareActiveRoute:async()=>({
        runtime:{},writerGate:{canWrite:()=>false,readBoundary:()=>({kind:"route-slot"})},
        refresh:async()=>{order.push("route");},dispose(){}
    })};
    await ui.mount(f.root,f);
    const result=await f.root.boundController.resume();
    assert.equal(result.code,"SHARED_RECORD_CHANGED");assert.equal(result.pending,1);
    assert.deepEqual(order,[]);
});

test("foreground sync reconciles a confirmed address receipt for any local writer boundary",async()=>{
    const f=fixture({initial:true}),order=[];
    let gateClosed=true;
    f.controller.reconcileConfirmedAddressReceipt=async()=>{
        order.push("receipt");gateClosed=false;return {pending:0,paused:false,applied:true};
    };
    f.controller.resume=async()=>{order.push("normal");return {pending:0,paused:false};};
    f.root.FMRStartup={prepareActiveRoute:async()=>({
        runtime:{},writerGate:{canWrite:()=>!gateClosed,readBoundary:()=>gateClosed?{kind:"compound-plan"}:null},
        refresh:async()=>{order.push("route");},dispose(){}
    })};
    await ui.mount(f.root,f);
    const result=await f.root.boundController.resume();
    assert.equal(result.paused,false);
    assert.deepEqual(order,["receipt","route","normal","route"]);
});


test("PR354 timing boundary settles recorded address work before route capture",async()=>{
    for(const online of [true,false]){
        const f=fixture({initial:true}),order=[];
        let gateClosed=true;
        const boundary={kind:"route-slot",before:{history:"fixture"},afterHistory:"fixture-after"};
        f.root.FMRRouteHistory={isTimingInvalidationBoundary:b=>b===boundary};
        f.controller.resume=async options=>{
            if(gateClosed){assert.equal(options.settleOnly,true);order.push("settle");}
            else {assert.notEqual(options.settleOnly,true);order.push("normal");}
            return {pending:online?0:1,paused:false};
        };
        const finish=async()=>{
            assert.equal(order[0],"settle");
            order.push("route");gateClosed=false;
            return {status:online?"synced":"offline"};
        };
        f.root.FMRStartup={prepareActiveRoute:async()=>({
            runtime:{},writerGate:{canWrite:()=>!gateClosed,readBoundary:()=>gateClosed?boundary:null},
            refresh:finish,events:{notify:async e=>{assert.deepEqual(e,{kind:"route",action:"route-slot"});return finish();}},
            dispose(){}
        })};
        await ui.mount(f.root,f);
        f.online(online);
        const result=await f.root.boundController.resume();
        assert.equal(result.paused,false);
        assert.deepEqual(order,online?["settle","route","normal","route"]:["settle","route"]);
        assert.equal(gateClosed,false);
    }
});


test("incoming generation recovery pulls verified addresses before retrying the recorded route",async()=>{
    for(const periodic of [false,true]){
        const f=fixture({initial:true}),order=[];
        let gateClosed=true,prerequisites=false;
        f.controller.resume=async options=>{
            if(gateClosed){
                assert.deepEqual(options,{incomingOnly:true,recoveryPrerequisitesOnly:true});
                order.push("address prerequisites");prerequisites=true;
                return {pending:0,paused:false,projected:true};
            }
            assert.equal(options.recoveryPrerequisitesOnly,undefined);
            assert.equal(options.incomingOnly,periodic);
            order.push("normal");return {pending:0,paused:false};
        };
        f.controller.reconcileConfirmedAddressReceipt=async()=>assert.fail("No outgoing receipt exists");
        f.root.FMRStartup={prepareActiveRoute:async()=>({
            runtime:{localReviewStatus:async()=>({recovery:gateClosed})},
            writerGate:{canWrite:()=>!gateClosed,readBoundary:()=>null},
            refresh:async()=>{
                order.push("route");
                if(!prerequisites)return {status:"paused",code:"ROUTE_DEVICE_GENERATION"};
                gateClosed=false;return {status:"synced"};
            },dispose(){}
        })};
        await ui.mount(f.root,f);
        const result=periodic?await f.root.periodic():await f.root.boundController.resume();
        assert.equal(result.paused,false);
        assert.deepEqual(order,["route","address prerequisites","route","normal","route"]);
        assert.equal(gateClosed,false);
    }
});

test("incoming recovery stays fenced for unrelated failures, a local boundary or a pending address queue",async()=>{
    for(const mode of ["unrelated","boundary","pending","unresolved"]){
        const f=fixture({initial:true}),order=[];
        const boundary=mode==="boundary"?{kind:"route-slot"}:null;
        f.controller.reconcileConfirmedAddressReceipt=async()=>{
            assert.equal(mode,"boundary");order.push("receipt");return {pending:0,paused:false};
        };
        f.controller.resume=async options=>{
            assert.ok(["pending","unresolved"].includes(mode));
            assert.deepEqual(options,{incomingOnly:true,recoveryPrerequisitesOnly:true});
            order.push("address prerequisites");
            return {pending:mode==="pending"?1:0,paused:false};
        };
        f.root.FMRStartup={prepareActiveRoute:async()=>({
            runtime:{localReviewStatus:async()=>({recovery:true})},
            writerGate:{canWrite:()=>false,readBoundary:()=>boundary},
            refresh:async()=>{
                order.push("route");
                return {status:"paused",code:mode==="unrelated"?"LOCAL_WORK_TARGET_CHANGED":"ROUTE_DEVICE_GENERATION"};
            },dispose(){}
        })};
        await ui.mount(f.root,f);
        const result=await f.root.boundController.resume();
        if(mode==="pending"){
            assert.equal(result.pending,1);
            assert.deepEqual(order,["route","address prerequisites"]);
        }else{
            assert.equal(result.code,"LOCAL_WORK_PENDING");
            assert.deepEqual(order,mode==="boundary"?["receipt","route"]:
                mode==="unresolved"?["route","address prerequisites","route"]:["route"]);
        }
    }
});
