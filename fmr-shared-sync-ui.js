(function attach(root,factory){
    "use strict";
    const api=factory();
    if(typeof module==="object"&&module.exports)module.exports=api;
    else root.FMRSharedSyncUI=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(){
    "use strict";
    const MARKER="fmr_shared_sync_managed_v1", SCOPE="fmr_shared_sync_scope_v1";
    const fields=["environment","workspaceId","subject","deviceId"];
    const sameScope=(a,b)=>a&&b&&fields.every(k=>a[k]===b[k]);
    const format=v=>v===null?"Not set":typeof v==="boolean"?(v?"On":"Off"):typeof v==="string"?v:JSON.stringify(v);
    function scopeFor(root){
        const connection=root.FMRRouteConnection,storage=root.localStorage;
        const managed=storage.getItem(MARKER)!==null;
        const online=connection?.isConnected()===true;
        const scope=connection?.sharedScope?.();
        if(managed){
            let pinned;try{pinned=JSON.parse(storage.getItem(SCOPE));}catch{}
            if(!sameScope(pinned,scope))throw Error("Shared data belongs to a different or unverified workspace/device. Keep saved work and reconnect.");
            return scope;
        }
        // An ordinary signed offline lease does not activate synchronization.
        return online?scope:null;
    }
    function mark(root,scope){
        const s=root.localStorage;
        s.setItem(SCOPE,JSON.stringify(scope));
        if(!sameScope(JSON.parse(s.getItem(SCOPE)),scope))throw Error("Shared scope could not be saved.");
        root.FMRDeviceRecovery.markSharedManaged(s);
    }
    function buildController(root,scope,local,onState){
        const connection=root.FMRRouteConnection;
        return root.FMRSharedAddressSync.createController({scope,
            store:root.FMRSharedSyncQueue.createIndexedDBStore(root.indexedDB),locks:root.navigator.locks,crypto:root.crypto,
            request:connection.request,isConnected:connection.isConnected,
            canUseLocal:()=>connection.canUseLocal()&&sameScope(connection.sharedScope(),scope),local,onState});
    }
    function describe(state,connected){
        if(state.paused||state.status==="paused"){
            if(["SYNC_ROUTE_REVIEW","SYNC_PROTECTED_REFERENCE"].includes(state.code))
                return "Sync waiting for route or work review. Saved work kept.";
            return "Sync needs review. Saved work kept.";
        }
        const count=state.pending??state.count??0;
        if(state.status==="pending"&&!count&&connected)return "Checking shared data…";
        if(count)return count+" pending shared save"+(count===1?"":"s")+(connected?"":" — offline");
        return connected?"Shared data synced":"Offline — changes saved on this device";
    }
    function addLine(doc,container,text){
        const p=doc.createElement("p");p.textContent=text;container.appendChild(p);
    }
    function showDifferences(doc,container,review){
        container.replaceChildren();
        addLine(doc,container,review.localCount+" local addresses; "+review.sharedCount+" shared addresses.");
        for(const c of review.conflicts)addLine(doc,container,(c.address??c.type)+": "+c.reason);
        for(const d of review.differences)addLine(doc,container,(d.address??d.type)+" — "+d.field+": This device: "+format(d.local)+" | Shared: "+format(d.shared));
    }
    async function mount(root,{blocked,opened}={}){
        const scope=scopeFor(root);
        if(!scope)return true;
        const doc=root.document,connection=root.FMRRouteConnection,controls=root.FMRSharedAddressControls;
        const status=doc.getElementById("fmrSharedSyncStatus"),sync=doc.getElementById("fmrSharedSyncNow"),
            reviewButton=doc.getElementById("fmrSharedSyncReview"),details=doc.getElementById("fmrSharedSyncDetails");
        const panel=doc.getElementById("fmrSharedSyncPanel"),header=doc.getElementById("fmrSharedSyncHeader");
        if(!controls||!status||!sync||!reviewButton||!details||!panel||!header)throw Error("Shared sync controls unavailable.");
        let state={status:"pending",count:0},running=null,runningPeriodic=false,followup=null,disposed=false;
        const resolve=doc.getElementById("fmrSharedSyncResolve");
        const routePaused=()=>Boolean((state.paused||state.status==="paused")&&state.code==="SYNC_ROUTE_REVIEW");
        const display=()=>{const message=describe(state,connection.isConnected());
            if(status.textContent!==message)status.textContent=message;
            if(header.textContent!==message)header.textContent=message;
            if(resolve&&resolve.hidden===routePaused())resolve.hidden=!routePaused();};
        const controller=buildController(root,scope,controls.local,event=>{state=event;display();});
        const initial=await controller.onboarding();
        function start(){
            const corrections=root.FMRConnectionUI.createCorrectionQueue({storage:root.localStorage,scope,
                api:root.FMRPermanentRecords,parse:root.FMRAddressCorrections.parseCorrectionRecord,
                canUseLocal:()=>connection.canUseLocal()&&sameScope(connection.sharedScope(),scope),isConnected:connection.isConnected});
            controls.bind(Object.freeze({...controller,resume,resumeFresh,resumeAfterImport:resumeFresh,resumeAddresses:()=>controller.resume()}),corrections);
            panel.hidden=false;header.hidden=false;
            sync.addEventListener("click",()=>void resume());
            async function reviewChanges(){
                details.replaceChildren();
                if(routePaused()){
                    const block=controls.getProjectionBlock?.();
                    if(block){
                        addLine(doc,details,block.reason);
                        for(const address of block.addresses)addLine(doc,details,address);
                        if(block.canClearPlan&&typeof controls.clearEntireLocalPlan==="function"){
                            const button=doc.createElement("button");button.type="button";button.className="btn btnSmall";
                            button.textContent="Clear entire local plan and sync";
                            button.addEventListener("click",async()=>{
                                button.disabled=true;
                                try{
                                    if(!routePaused()||!controls.clearEntireLocalPlan())return;
                                    details.replaceChildren();await resumeFresh();
                                    if(routePaused())await reviewChanges();
                                }catch(e){addLine(doc,details,e?.message||"Plan could not be cleared. Saved work kept.");}
                                finally{button.disabled=false;}
                            });
                            details.appendChild(button);
                            addLine(doc,details,"Only clear if you no longer need this route. Saved addresses, manual gig records and the shared backup stay unchanged.");
                        }
                        return;
                    }
                }
                try{
                    const review=await controller.reviewPending();
                    if(Number.isInteger(review.localCount)&&Number.isInteger(review.sharedCount))
                        addLine(doc,details,review.localCount+" local addresses; "+review.sharedCount+" shared addresses.");
                    if(state.code)addLine(doc,details,"Sync status: "+state.code);
                    if(!review.entries.length){addLine(doc,details,"No pending address operations. If sync is deferred, finish the protected route or edit, then Sync now.");return;}
                    for(const e of review.entries){
                        addLine(doc,details,(e.confirmed?"Confirmed, awaiting local application":"Pending")+" — "+e.operationId);
                        for(const c of e.changes){
                            addLine(doc,details,(c.address??c.kind));
                            for(const f of c.fields??[])addLine(doc,details,f.field+": This device: "+format(f.local)+" | Shared: "+format(f.shared));
                        }
                    }
                    if(review.resolvable){
                        const button=doc.createElement("button");button.type="button";button.className="btn btnSmall";
                        button.textContent=review.staleDeletion?"Resolve rejected deletion":"Use shared values";
                        button.addEventListener("click",async()=>{
                            if(!root.confirm(review.staleDeletion
                                ?"Resolve this stale deletion? A confirmed earlier deletion will be kept; a definitively rejected deletion will be canceled. You can select remaining addresses again."
                                :"Use the shared values shown above? Your conflicting local edit will be replaced only after the server verifies that its original request was rejected. To keep your edit, note its value and enter it again after the shared version is applied."))return;
                            button.disabled=true;
                            try{
                                await controller.acceptSharedReview(review.entries[0].operationId);
                                await resume();details.replaceChildren();
                                addLine(doc,details,"Review submitted. Check sync status before editing again.");
                            }catch(e){addLine(doc,details,e?.message||"Conflict could not be resolved. Local work kept.");}
                        });
                        details.appendChild(button);
                    }
                    addLine(doc,details,"Pending operations are retained until verified. Retry after reviewing the affected records; do not clear browser storage.");
                }catch(e){addLine(doc,details,e?.message||"Review unavailable. Saved work kept.");}
            }
            reviewButton.addEventListener("click",reviewChanges);
            resolve?.addEventListener("click",()=>{
                controls.openSyncReview?.();
                void reviewChanges();
            });
            async function resume({periodic=false}={}){
                if(disposed)return;
                if(running){
                    // An explicit save or manual sync must not be swallowed by
                    // a read-only periodic pass. Coalesce one full follow-up.
                    if(!periodic&&runningPeriodic){
                        if(!followup)followup=running.then(()=>{followup=null;return resume();});
                        return followup;
                    }
                    return running;
                }
                runningPeriodic=periodic;
                running=(async()=>{
                    sync.disabled=true;
                    try{
                        const result=await controller.resume({incomingOnly:periodic});
                        state=result;
                        // Permanent-record sync is serialized by its existing owners.
                        // Never pull library/corrections ahead of pending address changes.
                        if(!result.paused&&!result.pending&&connection.isConnected()){
                            const corrections=await controls.refreshCorrections({quiet:periodic});
                            const library=await root.FMRManualGigs.syncManualWork({quiet:periodic});
                            if(library?.deferred&&corrections===true){
                                state={...result,status:"pending"};return state;
                            }
                            if(corrections!==true||library?.saved!==true)
                                state={status:"paused",code:"PERMANENT_REVIEW",count:0};
                            else if(library.restoredCount>0&&!periodic)state=await controller.resume();
                        }
                    }catch{state={status:"paused",code:"SYNC_UNCONFIRMED",count:0};}
                    finally{sync.disabled=false;display();}
                    return state;
                })().finally(()=>{running=null;runningPeriodic=false;});
                return running;
            }
            // After an import or confirmed plan clear, wait for an earlier
            // pass to settle, then read current state in a fresh full pass.
            async function resumeFresh(){
                if(running)await running;
                return resume();
            }
            async function periodicRefresh(){
                if(disposed||running||doc.visibilityState!=="visible"||!connection.isConnected()||
                    !controls.canAutoRefresh()||!root.FMRManualGigs.canAutoRefresh())return;
                if((state.pending??state.count??0)>0)return;
                if(state.paused||state.status==="paused"){
                    const block=controls.getProjectionBlock?.();
                    if(!["SHARED_RECORD_CHANGED","SHARED_RECOVERY_REQUIRED"].includes(state.code)&&
                        !(state.code==="SYNC_ROUTE_REVIEW"&&block&&!block.canClearPlan))return;
                }
                return resume({periodic:true});
            }
            const stop=root.FMRSharedSyncQueue.attachLifecycle({queue:{resume},connection,document:doc,window:root,
                pageMenu:doc.getElementById("pageMenu"),periodic:periodicRefresh,onError:()=>{state={status:"paused",count:0};display();}});
            root.addEventListener("pagehide",()=>{disposed=true;stop();controller.dispose();},{once:true});
            display();
            if(!connection.isConnected())void resume();
        }
        if(initial.initialized){
            mark(root,scope);start();return true;
        }
        // App is still concealed. No address mutation or remote write occurs here.
        const setup=doc.getElementById("fmrSharedJoin"),summary=doc.getElementById("fmrSharedJoinDetails"),
            join=doc.getElementById("fmrSharedJoinApprove"),download=doc.getElementById("fmrSharedJoinExport");
        if(!setup||!summary||!join||!download)throw Error("Shared setup controls unavailable.");
        const libraryReview=await root.FMRManualGigs.reviewSharedLibrary();
        const completeReview={...initial,conflicts:[...initial.conflicts,...libraryReview.conflicts],
            differences:[...initial.differences,...libraryReview.differences]};
        blocked("Review this device before joining shared data. Existing local work is kept.");
        setup.hidden=false;showDifferences(doc,summary,completeReview);join.disabled=completeReview.conflicts.length>0;
        addLine(doc,summary,"Manual Work Library: "+libraryReview.local.properties.length+" local properties; "+
            libraryReview.remote.record.properties.length+" shared properties.");
        download.addEventListener("click",()=>{
            try{
                const text=root.FMRDeviceRecovery.create(root.localStorage,{deviceLabel:root.prompt("Label this device for your private consolidation file","Device")||"Device"});
                const url=root.URL.createObjectURL(new root.Blob([text],{type:"application/json"}));
                const a=doc.createElement("a");a.href=url;a.download="fnr-device-consolidation.json";a.click();root.URL.revokeObjectURL(url);
            }catch(e){addLine(doc,summary,e.message);}
        });
        join.addEventListener("click",async()=>{
            if(!root.confirm("Use the reviewed shared records on this device, retaining its existing route and work IDs? Keep your private device recovery copy."))return;
            join.disabled=true;
            try{
                // Mark before committing baseline so an interrupted join cannot
                // reopen into unsynchronized legacy writes.
                if(!connection.isConnected()||!sameScope(connection.sharedScope(),scope))throw Error("Reconnect before joining.");
                mark(root,scope);
                await root.FMRManualGigs.adoptReviewedLibrary(libraryReview);
                await controller.joinReviewed(initial);setup.hidden=true;start();opened();
            }catch(e){addLine(doc,summary,e?.message||"Shared setup needs review. Retry online.");}
        });
        return false;
    }
    function restoreVerifier(root){
        const scope=scopeFor(root);
        if(!scope)return undefined;
        const contract=root.FMRContract,storage=root.localStorage;
        const local={readStops:()=>contract.readStops(storage).stops,readHome:()=>contract.readHome(storage),
            readPreference:()=>storage.getItem("fmr_home_by_enabled")!=="false",
            writeStops:()=>false,writeHome:()=>false,writePreference:()=>false,canProject:()=>false,canRemove:()=>false};
        const controller=buildController(root,scope,local,()=>{});
        return async (stops,home,referencedIds,provenance=null)=>{
            try{return await controller.verifyRouteRestore(stops,home,referencedIds,provenance,
                typeof root.confirm==="function" ? entries=>root.confirm(
                    "This older backup cannot prove the original identity of these re-added addresses:\n\n"+
                    entries.map(e=>e.address+" (current generation "+e.generation+")").join("\n")+
                    "\n\nUse the currently verified saved addresses for this route only? "+
                    "No saved address will be created, deleted or changed. The shared backup stays unchanged. Timing must be recalculated."
                ) : null);}
            catch(error){
                const descriptions={
                    SYNC_BASELINE_REQUIRED:"This device's shared identity baseline needs review.",
                    SYNC_LOCAL_DENIED:"This device's shared authorization could not be verified.",
                    SYNC_RESTORE_OFFLINE:"Connect online to verify the route addresses.",
                    SYNC_EPOCH_REVIEW:"The shared workspace history changed.",
                    SYNC_RESTORE_HOME:"A current Home address is required.",
                    SYNC_RESTORE_IDENTITY:"A saved route address is missing, ambiguous or changed identity.",
                    SYNC_RESTORE_DELETED:"A route address has been deleted, re-added or lacks a verified shared identity.",
                    SYNC_RESTORE_PENDING_ADDRESS:"A pending shared operation overlaps a route address.",
                    SYNC_RESTORE_REVIEW_CANCELLED:"Reviewed recovery was cancelled.",
                    SYNC_RESTORE_REVIEW_CHANGED:"Shared or local data changed during recovery review.",
                    SHARED_RECOVERY_REQUIRED:"A previous shared-data save needs server verification.",
                    SHARED_RECORD_CHANGED:"Shared data changed during verification. Review again.",
                    SYNC_STORAGE_INVALID:"The pending address queue needs review."
                };
                const code=typeof error?.code==="string"&&/^[A-Z][A-Z0-9_]{1,79}$/.test(error.code)?error.code:"SYNC_RESTORE_UNCONFIRMED";
                throw Object.assign(Error((descriptions[code]||"Shared route identity verification could not finish.")+
                    " Local work is kept. ("+code+")"),{code});
            }
        };
    }
    return Object.freeze({mount,restoreVerifier,scopeFor,describe,showDifferences});
});
