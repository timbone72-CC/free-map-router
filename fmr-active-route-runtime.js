(function attach(root,factory){
    "use strict";
    const api=factory(typeof module==="object"&&module.exports?require("./fmr-device-route-sync.js"):root.FMRDeviceRouteSync);
    if(typeof module==="object"&&module.exports)module.exports=api;else root.FMRActiveRouteRuntime=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(deviceRoutes){
    "use strict";
    const clone=v=>JSON.parse(JSON.stringify(v));
    const fail=code=>Object.assign(Error(code),{code});
    const errorCode=e=>e?.name==="QuotaExceededError"?"SYNC_STORAGE_QUOTA":
        e?.name==="SecurityError"?"SYNC_STORAGE_UNAVAILABLE":
        typeof e?.code==="string"?e.code:"ROUTE_RUNTIME_UNCONFIRMED";
    const localBoundary=kind=>["route-slot","work-row","compound-gig","compound-plan","compound-scheduled"].includes(kind);
    const same=(a,b)=>a&&b&&["environment","workspaceId","subject","deviceId"].every(k=>a[k]===b[k]);
    function createTransport(connection,scope){
        if(typeof connection?.request!=="function"||typeof connection?.sharedScope!=="function"||
            typeof connection?.isConnected!=="function"||typeof connection?.canUseLocal!=="function"||scope?.environment!=="candidate")
            throw fail("ROUTE_RUNTIME_CONFIG");
        scope=Object.freeze({...scope});
        async function request(kind,input){
            if(!connection.canUseLocal()||!connection.isConnected()||!same(connection.sharedScope(),scope))throw fail("ROUTE_RUNTIME_OFFLINE");
            const result=await connection.request(kind,input);
            if(!connection.canUseLocal()||!connection.isConnected()||!same(connection.sharedScope(),scope))throw fail("ROUTE_RUNTIME_UNCONFIRMED");
            return result;
        }
        return Object.freeze({
            read:()=>request("activeRouteRead"),
            readCombined:()=>request("activeRouteCombinedRead"),
            prepareIntent:(operation,base)=>request("activeRouteIntent",clone({operation,base})),
            save:(operation,proof)=>request("activeRouteSave",clone({operation,proof})),
            retireDeletedReferences:()=>request("activeRouteRetire",{})
        });
    }
    // Opt-in lifecycle; not mounted by this batch. Only the actual local
    // write owner calls localCommitted after its explicit route action.
    // Reconnect/visibility never adopt a new device or resolve conflicts.
    // No polling interval, new scheduler or background worker.
    function createLifecycle({controller,connection,scope,document,window,canRun,onState=()=>{}}={}){
        if(!["inspect","captureLocal","resume"].every(k=>typeof controller?.[k]==="function")||
            typeof connection?.subscribe!=="function"||typeof connection?.sharedScope!=="function"||
            typeof connection?.canUseLocal!=="function"||typeof connection?.isConnected!=="function"||
            typeof document?.addEventListener!=="function"||typeof document?.removeEventListener!=="function"||
            typeof window?.addEventListener!=="function"||typeof window?.removeEventListener!=="function"||
            typeof canRun!=="function"||typeof onState!=="function"||scope?.environment!=="candidate")throw fail("ROUTE_RUNTIME_CONFIG");
        scope=Object.freeze({...scope});
        let disposed=false,tail=Promise.resolve(),incoming=null;
        const allowed=()=>!disposed&&connection.canUseLocal()===true&&same(connection.sharedScope(),scope)&&canRun()===true;
        const emit=result=>{if(!disposed)try{onState(result);}catch{}return result;};
        const enqueue=fn=>{
            const next=tail.catch(()=>{}).then(async()=>{
                if(!allowed())return emit({status:"paused",code:"ROUTE_RUNTIME_NOT_READY"});
                try{return emit(await fn());}
                catch(e){return emit({status:"paused",code:errorCode(e)});}
            });
            tail=next;return next;
        };
        async function drain(){
            const s=await controller.inspect();
            if(!s.joined)return {status:"review",code:"ROUTE_DEVICE_JOIN"};
            if(!allowed())return {status:"paused",code:"ROUTE_RUNTIME_NOT_READY"};
            if(!connection.isConnected())return {status:"offline",pending:s.pending};
            const result=await controller.resume();
            return result.localChanged?{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"}:{status:"synced",...result};
        }
        function refresh(){
            if(disposed||!connection.isConnected())return Promise.resolve({status:"offline"});
            if(!incoming)incoming=enqueue(drain).finally(()=>{incoming=null;});
            return incoming;
        }
        function localCommitted(){
            return enqueue(async()=>{
                const s=await controller.inspect();
                if(!s.joined)return {status:"review",code:"ROUTE_DEVICE_JOIN"};
                if(s.pending||s.projecting)return {status:"review",code:"ROUTE_DEVICE_PENDING"};
                if(!allowed())return {status:"paused",code:"ROUTE_RUNTIME_NOT_READY"};
                const result=await controller.captureLocal();
                if(!connection.isConnected())return {status:"offline",...result};
                return drain();
            });
        }
        const visible=()=>{if(document.visibilityState==="visible")void refresh();};
        const unsubscribe=connection.subscribe(connected=>{if(connected)visible();});
        document.addEventListener("visibilitychange",visible);
        window.addEventListener("focus",visible);
        const dispose=()=>{
            if(disposed)return;disposed=true;
            unsubscribe();document.removeEventListener("visibilitychange",visible);
            window.removeEventListener("focus",visible);window.removeEventListener("pagehide",dispose);
        };
        window.addEventListener("pagehide",dispose,{once:true});
        return Object.freeze({localCommitted,refresh,dispose});
    }
    // Compose with the existing IndexedDB, Web Locks, address controller
    // and route-history owner supplied by the eventual workspace mount.
    // This factory is deliberately not called by live startup.
    function createRuntime({scope,connection,store,locks,crypto,addressController,routeStorage,
        document,window,canProject,canRun,onState}={}){
        if(typeof deviceRoutes?.createDeviceRouteController!=="function"||
            typeof canProject!=="function"||typeof canRun!=="function")throw fail("ROUTE_RUNTIME_CONFIG");
        let disposed=false;
        scope=Object.freeze({...scope});
        const transport=createTransport(connection,scope);
        const controller=deviceRoutes.createDeviceRouteController({scope,store,locks,crypto,addressController,routeStorage,
            transport,canUseLocal:()=>!disposed&&connection.canUseLocal()===true&&same(connection.sharedScope(),scope),
            isConnected:()=>!disposed&&connection.isConnected()===true,
            canProject:()=>!disposed&&canRun()===true&&canProject()===true});
        const lifecycle=createLifecycle({controller,connection,scope,document,window,canRun,onState});
        const dispose=()=>{if(disposed)return;disposed=true;lifecycle.dispose();window.removeEventListener("pagehide",dispose);};
        window.addEventListener("pagehide",dispose,{once:true});
        return Object.freeze({controller,localCommitted:lifecycle.localCommitted,refresh:lifecycle.refresh,dispose});
    }
    // Explicit owner notifications, not a global route-history watcher.
    // A configured unified mount must supply the scope/busy gates and
    // install/dispose this object; this batch does not install it globally.
    function createOwnerEvents({runtime,canRun,isConnected,isRoutePlanning,onState=()=>{},writerGate=null}={}){
        if(typeof runtime?.captureRoute!=="function"||typeof runtime?.resumeOutbound!=="function"||
            ![canRun,isConnected,isRoutePlanning,onState].every(f=>typeof f==="function"))
            throw fail("ROUTE_RUNTIME_CONFIG");
        let disposed=false,tail=Promise.resolve();
        const actions=new Set(["workbook-start","clear-plan","complete-stop","google-optimize","google-insert","gig-membership","route-slot","map-complete","remaining-replan","day-assignment","day-context","scheduled-gig","workbook-pending","clear-workbook","clear-manual-work"]);
        const emit=value=>{if(!disposed)try{onState(value);}catch{}return value;};
        function notify(event){
            const e=clone(event);
            if(disposed)return Promise.resolve({status:"paused",code:"ROUTE_RUNTIME_NOT_READY"});
            let release=()=>{};
            try{
                if(writerGate)release=writerGate.beginCapture();
            }catch(error){
                return Promise.resolve(emit({status:"paused",code:error?.code??"LOCAL_WRITER_CAPTURE_PENDING"}));
            }
            tail=tail.catch(()=>{}).then(async()=>{
                try{
                    if(disposed)return;
                    if(canRun()!==true)return emit({status:"paused",code:"ROUTE_RUNTIME_NOT_READY"});
                    let independentPlanning=false;
                    if(e.kind==="gig"){
                        if(typeof runtime.captureGigOwner!=="function")
                            return emit({status:"review",code:"GIG_SYNC_OWNER_REVIEW"});
                    }else if(e.kind==="planning"&&e.action==="save"){
                        if(isRoutePlanning(e.workItemKind,e.workItemId)!==true){
                            if(e.workItemKind!=="gig"||typeof runtime.capturePlanningOwner!=="function")
                                return emit({status:"review",code:"ROUTE_PLANNING_SCOPE_REVIEW"});
                            independentPlanning=true;
                        }
                    }else if(e.kind!=="route"||!actions.has(e.action)){
                        return emit({status:"review",code:"ROUTE_OWNER_REVIEW"});
                    }
                    const staged=["work-row","compound-gig","compound-plan","compound-scheduled"].includes(writerGate?.readBoundary?.()?.kind)&&
                        typeof runtime.recoverWorkWrite==="function"
                        ?await runtime.recoverWorkWrite(e)
                        :writerGate?.readBoundary?.()?.kind==="route-slot"&&typeof runtime.recoverRouteWrite==="function"
                        ?await runtime.recoverRouteWrite(e)
                        :e.kind==="gig"
                        ?await runtime.captureGigOwner(e)
                        :independentPlanning?await runtime.capturePlanningOwner(e)
                        :await runtime.captureRoute({
                        retainSelection:e.kind==="route"&&e.action==="clear-plan",
                        ...(e.kind==="route"&&(e.action==="route-slot"||writerGate&&
                            ["complete-stop","map-complete","remaining-replan","day-context","workbook-pending",
                                "workbook-start","clear-plan","clear-workbook","google-optimize","google-insert","day-assignment","scheduled-gig"].includes(e.action))
                            ?{routeWrite:true,...(e.action==="route-slot"?{}:{ownerAction:e.action})}:{}),
                        ...(e.kind==="route"&&e.action==="clear-manual-work"?{clearIndependentSelections:true}:{}),
                        ...(e.kind==="route"&&["route-slot","complete-stop","map-complete","remaining-replan","day-context"].includes(e.action)
                            ?{coalesceUnsent:true}:{})
                    });
                    release(); // The exact intent is durable before the network phase.
                    if(disposed||canRun()!==true)return emit({status:"paused",code:"ROUTE_RUNTIME_NOT_READY"});
                    if(!staged.pending)return emit({status:"unchanged"});
                    if(isConnected()!==true)return emit({status:"offline",pending:true});
                    const result=await runtime.resumeOutbound();
                    return emit(result.localChanged?{status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"}:
                        {status:result.pending?"queued":"synced",...result});
                }catch(error){return emit({status:"paused",code:errorCode(error)});}
                finally{release();}
            });
            return tail;
        }
        let refreshPending=null;
        function refresh(){
            if(disposed||isConnected()!==true||typeof runtime.receiveNewer!=="function")
                return Promise.resolve({status:"offline"});
            if(refreshPending)return refreshPending;
            const next=tail.catch(()=>{}).then(async()=>{
                if(disposed||canRun()!==true)
                    return emit({status:"paused",code:"ROUTE_RUNTIME_NOT_READY"});
                try{
                    let s=await runtime.localReviewStatus();
                    if(s.recovery){
                        const recovered=await runtime.recover();
                        return emit({status:"synced",projected:!!recovered.applied});
                    }
                    if(!s.joined)return emit({status:"review",code:"ROUTE_DEVICE_JOIN"});
                    if(["route-slot","work-row","compound-gig","compound-plan","compound-scheduled"].includes(s.boundary)){
                        let release=()=>{};
                        try{
                            // Let the unified receiver evaluate a newer
                            // verified replacement before replaying an
                            // obsolete route-slot write. If no replacement is
                            // available it returns the existing boundary
                            // review and normal recovery continues below.
                            if(s.boundary==="route-slot"&&!s.pending){
                                const incoming=await runtime.receiveNewer();
                                if(!(incoming.status==="review"&&
                                    incoming.code==="ROUTE_DEVICE_LOCAL_BOUNDARY"))
                                    return emit(incoming);
                            }
                            if(writerGate)release=writerGate.beginCapture();
                            if(s.boundary!=="route-slot")await runtime.recoverWorkWrite();
                            else await runtime.recoverRouteWrite();
                        }finally{release();}
                        s=await runtime.localReviewStatus();
                    }
                    if(s.pending){
                        const sent=await runtime.resumeOutbound();
                        if(sent.localChanged)return emit({
                            status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"
                        });
                        if(sent.pending)return emit({status:"queued",...sent});
                        if(sent.projected)return emit({status:"synced",projected:true});
                        s=await runtime.localReviewStatus();
                    }
                    return emit(await runtime.receiveNewer());
                }catch(e){
                    return emit({status:"paused",code:errorCode(e)});
                }
            });
            tail=next;
            refreshPending=next.finally(()=>{refreshPending=null;});
            return refreshPending;
        }
        // Manual recovery resolves recorded evidence only, not an unrelated
        // incoming read or a drain of earlier queued saves.
        function recoverInterrupted(){
            const next=tail.catch(()=>{}).then(async()=>{
                if(disposed||canRun()!==true)throw fail("LOCAL_WORK_BUSY");
                const before=await runtime.localReviewStatus();
                if(disposed||canRun()!==true)throw fail("LOCAL_WORK_BUSY");
                let kind="none",applied=false;
                if(before.recovery){
                    if(isConnected()!==true)throw fail("ROUTE_DEVICE_OFFLINE");
                    const result=await runtime.recover();
                    kind="incoming";applied=result?.applied===true;
                }else if(localBoundary(before.boundary)){
                    if(!before.joined)throw fail("ROUTE_DEVICE_JOIN");
                    let release=()=>{};
                    try{
                        if(writerGate)release=writerGate.beginCapture();
                        if(before.boundary==="route-slot")await runtime.recoverRouteWrite();
                        else await runtime.recoverWorkWrite();
                        kind="local";
                    }finally{release();}
                }
                return {kind,applied,state:kind==="none"?before:await runtime.localReviewStatus()};
            });
            tail=next;
            return next;
        }
        function discardInterruptedRoute(expectedHistory){
            const expected=clone(expectedHistory);
            const next=tail.catch(()=>{}).then(()=>{
                if(disposed||canRun()!==true)throw fail("LOCAL_WORK_BUSY");
                if(isConnected()!==true)throw fail("ROUTE_DEVICE_OFFLINE");
                return runtime.discardInterruptedRoute(expected);
            });
            tail=next;
            return next;
        }
        return Object.freeze({notify,refresh,recoverInterrupted,discardInterruptedRoute,flush:()=>tail,dispose:()=>{disposed=true;}});
    }
    async function createConfiguredUnified({
        root,addressController,enabled=false,onState=()=>{},prepared=null
    }={}){
        if(enabled!==true)return null;

        const connection=root?.FMRRouteConnection;
        const scope=connection?.sharedScope?.();
        const bridge=root?.FMRRouteBridge;

        if(scope?.environment!=="candidate"||
            root.FMRStartup?.ownsStorage?.()!==true||
            connection.canUseLocal()!==true||
            (root.FMRLocalWorkWriterGate&&root.FMRLocalWorkWriterGate!==prepared?.gate)||
            root.FMRActiveRouteOwnerEvents||
            typeof addressController?.withVerifiedRouteMapping!=="function")
            throw fail("ROUTE_RUNTIME_CONFIG");

        const local=prepared??await root.FMRLocalWorkWriterGuard.prepareLocalWriter(root);
        if(!same(local.scope,scope))throw fail("ROUTE_RUNTIME_CONFIG");
        const store=local.store;

        let disposed=false;

        const ownsStorage=()=>!disposed&&
            root.FMRStartup.ownsStorage()===true;

        const allowed=()=>ownsStorage()&&
            connection.canUseLocal()===true&&
            same(connection.sharedScope(),scope);

        const canRun=()=>allowed()&&
            bridge.canProjectActiveRoute()===true;

        const writerGate=local.gate;

        const runtime=root.FMRUnifiedWorkRuntime.createUnifiedWorkRuntime({
            scope,addressController,
            transport:createTransport(connection,scope),
            store,locks:root.navigator.locks,
            crypto:root.crypto,
            routeStorage:root.localStorage,
            gigOwner:root.FMRManualGigs,
            planningOwner:root.FMRWorkItemPlanningRuntime,
            canProject:canRun,
            canUseLocal:allowed,
            isConnected:()=>allowed()&&
                connection.isConnected()===true,
            timingContextForDay:(day,work)=>
                bridge.timingContextForDay(day,work),
            refreshPresentation:history=>bridge.refreshProjectedRoute(history),
            writerGate
        });

        const events=createOwnerEvents({
            runtime,canRun,
            isConnected:()=>allowed()&&
                connection.isConnected()===true,
            isRoutePlanning:(kind,id)=>
                bridge.isCurrentRoutePlanning(kind,id),
            onState,writerGate
        });

        root.FMRLocalWorkWriterGate=writerGate;
        root.FMRActiveRouteOwnerEvents=events;

        function dispose(){
            disposed=true;
            events.dispose();
            writerGate.dispose();
        }

        // No automatic adoption, network refresh or startup mount.
        return Object.freeze({runtime,events,refresh:events.refresh,recoverInterrupted:events.recoverInterrupted,writerGate,dispose});
    }

    return Object.freeze({
        createTransport,createLifecycle,createRuntime,
        createOwnerEvents,createConfiguredUnified
    });
});
