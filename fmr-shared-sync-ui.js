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
    const storageCode=error=>error?.name==="QuotaExceededError"?"SYNC_STORAGE_QUOTA":
        error?.name==="SecurityError"?"SYNC_STORAGE_UNAVAILABLE":error?.code;
    function storageMessage(error){
        const code=storageCode(error);
        if(code==="SYNC_STORAGE_QUOTA")
            return "Browser storage capacity is exhausted. Keep saved work and recovery evidence. Do not clear site data.";
        if(code==="LOCAL_WRITER_BOUNDARY_LIMIT")
            return "The recovery record exceeds its safe size limit. Keep saved work. Do not clear site data.";
        if(code==="SYNC_STORAGE_UNAVAILABLE")
            return "Browser storage could not be accessed. Do not clear site data. Retry when storage is available.";
        if(["LOCAL_WORK_BUSY","LOCAL_WRITER_CAPTURE_PENDING","ROUTE_RUNTIME_NOT_READY"].includes(code))
            return "Finish or cancel the current edit or save, then review again.";
        return null;
    }
    function describe(state,connected){
        if(state.paused||state.status==="paused"){
            const message=storageMessage(state);if(message)return message;
            if(["SYNC_ROUTE_REVIEW","SYNC_PROTECTED_REFERENCE"].includes(state.code))
                return "Sync waiting for route or work review. Saved work kept.";
            if(state.code==="IDENTITY_CONFLICT"||state.code==="FIELD_CONFLICT")
                return (state.code==="IDENTITY_CONFLICT"?"Address conflict":"Shared data conflict")+
                    " — Settings > Review pending changes. Saved work kept.";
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
    function addressIdentity(v){
        return v&&typeof v==="object"&&Object.keys(v).length===2&&
            typeof v.address==="string"&&Array.isArray(v.addressAliases)&&
            v.addressAliases.every(alias=>typeof alias==="string");
    }
    function showPendingField(doc,container,f){
        const evidence=f.field+": This device: "+format(f.local)+" | Shared: "+format(f.shared);
        if(f.field!=="identity"||!addressIdentity(f.local)||!addressIdentity(f.shared)){
            addLine(doc,container,evidence);
            return;
        }
        if(f.local.address===f.shared.address)
            addLine(doc,container,"Saved address: matches ("+f.local.address+")");
        else{
            addLine(doc,container,"This device — saved address: "+f.local.address);
            addLine(doc,container,"Shared — saved address: "+f.shared.address);
        }
        const aliases=v=>v.addressAliases.length?v.addressAliases.join("; "):"None";
        addLine(doc,container,"This device — alternate spellings: "+aliases(f.local));
        addLine(doc,container,"Shared — alternate spellings: "+aliases(f.shared));
        const diagnostic=doc.createElement("details"),summary=doc.createElement("summary");
        summary.textContent="Technical identity details";
        diagnostic.appendChild(summary);
        addLine(doc,diagnostic,evidence);
        container.appendChild(diagnostic);
    }
    function showDifferences(doc,container,review){
        container.replaceChildren();
        addLine(doc,container,review.localCount+" local addresses; "+review.sharedCount+" shared addresses.");
        for(const c of review.conflicts)addLine(doc,container,(c.address??c.type)+": "+c.reason);
        for(const d of review.differences)addLine(doc,container,(d.address??d.type)+" — "+d.field+": This device: "+format(d.local)+" | Shared: "+format(d.shared));
    }
    function mountRouteRecovery(root,container,runtime,recoverInterrupted){
        const doc=root.document;
        const section=doc.createElement("section");
        const heading=doc.createElement("h4");
        heading.textContent="Route and job synchronization";
        section.appendChild(heading);
        const status=doc.createElement("p");
        status.setAttribute?.("role","status");
        status.textContent="Review shared work or retry an earlier confirmed action.";
        section.appendChild(status);
        const lifecycleStatus=doc.createElement("p");
        lifecycleStatus.setAttribute?.("role","status");
        section.appendChild(lifecycleStatus);
        const eventStatus=doc.createElement("p");
        eventStatus.setAttribute?.("role","status");
        section.appendChild(eventStatus);
        const tools=doc.createElement("details");
        tools.className="frnDisclosure frnRecoveryTools";
        const summary=doc.createElement("summary");
        summary.textContent="Recovery Tools";
        const description=doc.createElement("span");
        description.className="frnDisclosureDescription";
        description.textContent="Review conflicts and recover interrupted saves.";
        summary.appendChild(description);
        tools.appendChild(summary);
        const controls=doc.createElement("div");
        controls.className="btnRow";
        tools.appendChild(controls);
        const details=doc.createElement("div");
        const buttons=[],detailButtons=[];
        let busy=false,disposed=false,sequence=0,stateVersion=0;
        const setDisabled=value=>[...buttons,...detailButtons].forEach(b=>b.disabled=value);
        const interrupted=s=>s.recovery||["route-slot","work-row","compound-gig","compound-plan","compound-scheduled"].includes(s.boundary);
        function showReviewState(s){
            lifecycleStatus.textContent=s.recovery?"Interrupted incoming recovery needs review. Saved work is protected.":
                interrupted(s)?"An interrupted local work save is being kept for exact recovery.":
                s.boundary==="local-only"?"This work remains on this device only. Review before publishing.":
                !s.joined?"Review shared route or Review publishing this device’s route in Recovery Tools. Saved work is kept.":
                s.localChanged?"Local route or gig changes are not acknowledged. Review before applying shared work.":
                s.pending?"An earlier shared save is pending. Retry when connected.":"No unresolved route recovery was found.";
        }
        function refreshReviewState(){
            if(typeof runtime.localReviewStatus!=="function"||disposed)return;
            const version=++stateVersion;
            void runtime.localReviewStatus().then(s=>{
                if(!disposed&&!busy&&version===stateVersion)showReviewState(s);
            }).catch(e=>{
                if(!disposed&&!busy&&version===stateVersion)lifecycleStatus.textContent=storageMessage(e)||
                    "Synchronization state could not be verified. Saved work is kept.";
            });
        }

        function addButton(parent,label,fn){
            const b=doc.createElement("button");
            b.type="button";b.className="btn btnSmall";
            b.textContent=label;
            b.disabled=busy||disposed;
            b.addEventListener("click",fn);
            parent.appendChild(b);
            if(parent===details)detailButtons.push(b);
            return b;
        }
        function stateMessage(event){
            if(disposed)return;
            stateVersion++;
            const message={
                synced:"Route and gig save verified.",
                offline:"Offline — changes remain on this device.",
                queued:"Shared saves still queued; synchronization will continue when available.",
                review:"Route or gig changes need review.",
                paused:"Route and gig synchronization paused.",
                unchanged:"No shared change was needed."
            }[event?.status];
            if(message)eventStatus.textContent="Last synchronization: "+(storageMessage(event)||message+
                (event?.code?" ("+event.code+")":""));
            if(!busy)refreshReviewState();
        }
        async function run(action){
            if(busy||disposed)return;
            busy=true;stateVersion++;setDisabled(true);
            status.textContent="Checking saved work…";
            try{await action();}
            catch(e){
                status.textContent=storageMessage(e)||("Not confirmed. Saved work and recovery evidence kept. "+
                    (typeof e?.code==="string"?"("+e.code+")":"Review again when ready."));
            }finally{
                busy=false;setDisabled(disposed);
                refreshReviewState();
            }
        }
        function invalidate(){
            sequence++;
            detailButtons.forEach(b=>b.disabled=true);detailButtons.length=0;
            details.replaceChildren();
        }
        function show(label,value){
            const disclosure=doc.createElement("details");
            const summary=doc.createElement("summary");
            summary.textContent=label;
            const pre=doc.createElement("pre");
            pre.style?.setProperty?.("white-space","pre-wrap");
            pre.textContent=JSON.stringify(value,null,2);
            disclosure.appendChild(summary);
            disclosure.appendChild(pre);
            details.appendChild(disclosure);
        }
        function historySummary(history){
            return {
                days:history?.activePlan?.days?.length??0,
                pendingStops:history?.pending?.routeIds?.length??0,
                activePlan:history?.activePlan??null,
                pending:history?.pending??null
            };
        }
        function showRouteReview(label,history){
            const summary=historySummary(history),plan=summary.activePlan;
            const count=(n,word)=>n+" "+word+(n===1?"":"s");
            const stops=snapshot=>Array.isArray(snapshot?.routeIds)?count(snapshot.routeIds.length,"stop"):"not set";
            const parts=[plan?count(summary.days,"planned day"):"no active plan"];
            const index=plan?.days?.findIndex(day=>day.dayId===plan.activeDayId)??-1;
            if(index>=0){
                const day=plan.days[index],date=day.dayContext?.routeDate;
                parts.push("active Day "+(index+1)+(date?" ("+date+")":""),
                    "Google: "+stops(day.google),"Basic: "+stops(day.basic));
            }
            parts.push(summary.pending?"pending workbook preview: "+stops(summary.pending):"no pending workbook preview");
            addLine(doc,details,label+": "+parts.join("; ")+".");
            show(label,summary);
        }
        function reviewButton(label,inspect,accept,mode){
            const b=addButton(controls,label,()=>run(async()=>{
                invalidate();
                const generation=sequence;
                const review=await inspect();
                if(disposed||generation!==sequence)return;
                const projection=mode==="superseded"?review:review.projection;
                const current=mode==="conflict"?review.local:review.current;
                addLine(doc,details,"Review revision "+projection.target.base.revision+
                    ". Expand the current and proposed records before applying.");
                if(mode==="conflict"){
                    addLine(doc,details,"Accepting shared work resolves the reviewed pending intent. Local-only records may remain unsynchronized; this is not a promise that your local changes were uploaded.");
                    if(review.queuedOperations){
                        addLine(doc,details,"This review includes "+review.queuedOperations.length+" staged saves. Applying shared work discards these reviewed queued intentions without uploading them.");
                        show("Exact queued operations",review.queuedOperations);
                    }
                }
                showRouteReview("Current route",current.history);
                showRouteReview("Shared route",projection.target.history);
                if(mode==="superseded"){
                    show("Current work records",{gigs:current.gigs,planning:current.planning});
                    show("Proposed work records",{gigs:review.proposed.gigs,planning:review.proposed.planning});
                }else{
                    show("Exact gig and planning differences",projection.differences);
                }
                const approve=addButton(details,"Apply reviewed shared work",()=>run(async()=>{
                    if(disposed||generation!==sequence)return;
                    if(!root.confirm("Apply the reviewed shared route and work changes? This can replace conflicting local route or work values. "+
                        (review.queuedOperations?"All displayed queued intentions will be discarded, not uploaded. ":"")+
                        "The exact review will be checked again.")){
                        status.textContent="Cancelled. Saved work unchanged.";
                        return;
                    }
                    approve.disabled=true;
                    // Invalidate the review even if the operation is interrupted.
                    invalidate();
                    await accept(review);
                    root.FMRRouteBridge?.setRouteStatus?.("Shared route review applied.");
                    status.textContent="Reviewed shared work applied.";
                }));
                status.textContent="Review ready. Nothing has been applied.";
            }));
            buttons.push(b);
        }
        reviewButton("Review shared route",()=>runtime.inspectOperator(),
            r=>runtime.apply(r.projection),"ordinary");
        reviewButton("Review conflict",()=>runtime.inspectConflict(),
            r=>runtime.acceptRemote(r),"conflict");
        reviewButton("Review newer recovery target",()=>runtime.inspectSuperseded(),
            r=>runtime.acceptSuperseded(r),"superseded");
        if(typeof runtime.inspectUncapturedRoute==="function"){
            buttons.push(addButton(controls,"Review unsynchronized local route",()=>run(async()=>{
                invalidate();
                const generation=sequence,review=await runtime.inspectUncapturedRoute();
                if(disposed||generation!==sequence)return;
                addLine(doc,details,"A local route differs from the acknowledged shared route. Nothing will be published unless you approve this exact replacement. Gig and planning changes need separate review.");
                show("Acknowledged shared route",review.shared);
                show("Proposed route",review.payload);
                addButton(details,"Publish reviewed route changes",()=>run(async()=>{
                    if(disposed||generation!==sequence)return;
                    if(!root.confirm("Replace the shared route with these exact local route changes? This affects your other approved devices."))return;
                    invalidate();
                    await runtime.stageUncapturedRoute(review);
                    const result=await runtime.resumeOutbound();
                    status.textContent=result.pending?"Reviewed route changes queued.":
                        result.localChanged?"Reviewed route saved; newer local work needs review.":
                        "Reviewed route changes saved and verified.";
                }));
                status.textContent="Review ready. Nothing has been sent.";
            })));
        }
        if(typeof runtime.inspectLocalJoin==="function"){
            buttons.push(addButton(controls,"Review publishing this device's route",()=>run(async()=>{
                invalidate();
                const generation=sequence;
                const review=await runtime.inspectLocalJoin();
                if(disposed||generation!==sequence)return;
                addLine(doc,details,"The shared route is empty. This action publishes this device's current route and its exact attached work.");
                show("Route and attached work",review.payload);
                if(review.localOnly.length){
                    addLine(doc,details,"The following independent gigs will remain local; they are not silently published.");
                    show("Local-only gigs",review.localOnly);
                }
                addButton(details,"Publish reviewed local route",()=>run(async()=>{
                    if(disposed||generation!==sequence)return;
                    if(!root.confirm("Publish this exact reviewed local route to the empty shared plan?"))return;
                    invalidate();
                    await runtime.joinLocal(review);
                    const result=await runtime.resumeOutbound();
                    status.textContent=result.pending
                        ?"Reviewed route save is queued."
                        :result.localChanged
                        ?"Shared route saved; newer local work needs review."
                        :"Local route published and verified.";
                }));
                status.textContent="Local route review ready. Nothing has been sent.";
            })));
        }
        if(typeof runtime.inspectPristineMigration==="function"){
            buttons.push(addButton(controls,"Review initial local gig migration",()=>run(async()=>{
                invalidate();
                const generation=sequence;
                const review=await runtime.inspectPristineMigration();
                if(disposed||generation!==sequence)return;
                addLine(doc,details,"Initial setup only: publish the displayed route (if present) and all "+review.eligible.length+" eligible local gigs. Verify these are real occurrences to keep; no prior shared history exists in this collection.");
                show("Route and attached work",review.payload);
                show("Eligible gigs and planning",review.eligible);
                if(review.excluded.length)show("Excluded gigs — remain local",review.excluded);
                addButton(details,"Publish reviewed initial work",()=>run(async()=>{
                    if(disposed||generation!==sequence)return;
                    if(!root.confirm("Publish these exact reviewed existing gigs and route to the pristine shared collection? Excluded work stays local."))return;
                    invalidate();
                    await runtime.joinPristineMigration(review);
                    const result=await runtime.resumeOutbound();
                    status.textContent=result.pending
                        ?"Reviewed initial work is queued; remaining saves have not been verified yet."
                        :result.localChanged
                        ?"Initial work saved; newer local changes need review."
                        :"Reviewed initial work published and verified.";
                }));
                status.textContent="Migration review ready. Nothing has been sent.";
            })));
        }
        for(const [label,method,message] of [
            ["Retry pending save","resumeOutbound","Retry the exact previously staged saves in order? No unstaged work will be submitted."],
            ["Resume interrupted recovery","recoverInterrupted","Resume the exact recorded local save or reviewed incoming recovery? No unrelated queued save will be submitted."]
        ]){
            buttons.push(addButton(controls,label,()=>run(async()=>{
                invalidate();
                if(!root.confirm(message)){
                    status.textContent="Cancelled. Saved work unchanged.";
                    return;
                }
                if(method==="recoverInterrupted"){
                    if(typeof recoverInterrupted!=="function")throw Object.assign(Error("Recovery unavailable"),{code:"ROUTE_RUNTIME_NOT_READY"});
                    const {kind,applied,state}=await recoverInterrupted();
                    if(disposed)return;
                    showReviewState(state);
                    status.textContent=interrupted(state)?"Recovery remains pending. Saved work is kept.":
                        kind==="local"?"Recorded local save reconciled. No shared save submitted.":
                        kind==="incoming"&&applied?"Reviewed incoming recovery applied.":
                        "No interrupted recovery was applied.";
                    return;
                }
                const result=await runtime[method]();
                root.FMRRouteBridge?.setRouteStatus?.("Route synchronization checked.");
                status.textContent=result?.pending
                    ?"More shared saves remain queued."
                    :result?.localChanged
                    ?"Save verified; newer local changes still need review."
                    :"Recovery or save checked. Review again if needed.";
            })));
        }
        tools.appendChild(details);
        section.appendChild(tools);
        container.appendChild(section);
        refreshReviewState();
        return Object.freeze({stateMessage,dispose(){
            disposed=true;invalidate();setDisabled(true);
        }});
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
        let routeOutcome=null;
        const resolve=doc.getElementById("fmrSharedSyncResolve");
        const routePaused=()=>Boolean((state.paused||state.status==="paused")&&state.code==="SYNC_ROUTE_REVIEW");
        const display=()=>{
            let message=describe(state,connection.isConnected());
            // Address status still owns retry decisions; route outcomes only
            // qualify what the operator sees.
            if(routeOutcome&&!["synced","unchanged"].includes(routeOutcome.status)){
                const routeMessage={
                    queued:"Route or gig saves queued.",
                    offline:"Route or gig changes saved on this device.",
                    review:routeOutcome.code==="ROUTE_DEVICE_JOIN"?"Route membership needs review — Settings > Recovery Tools.":"Route or gig sync needs review. Saved work kept.",
                    paused:"Route or gig sync paused. Saved work kept."
                }[routeOutcome.status]??"Checking route and gig sync…";
                if(message==="Shared data synced")message="Addresses synced";
                message+=" — "+routeMessage;
            }
            if(status.textContent!==message)status.textContent=message;
            if(header.textContent!==message)header.textContent=message;
            if(resolve&&resolve.hidden===routePaused())resolve.hidden=!routePaused();};
        const controller=buildController(root,scope,controls.local,event=>{state=event;display();});
        const initial=await controller.onboarding();
        async function start(){
            let recoveryControls=null;
            const showRouteOutcome=event=>{
                if(event){routeOutcome=event;display();}
            };
            const activeRoute=await root.FMRStartup
                ?.prepareActiveRoute?.(controller,event=>{
                    showRouteOutcome(event);
                    recoveryControls?.stateMessage(event);
                });

            if(activeRoute){
                routeOutcome??={status:"pending"};
                recoveryControls=mountRouteRecovery(root,panel,activeRoute.runtime,activeRoute.recoverInterrupted);
            }

            const corrections=root.FMRConnectionUI.createCorrectionQueue({storage:root.localStorage,scope,
                api:root.FMRPermanentRecords,parse:root.FMRAddressCorrections.parseCorrectionRecord,
                canUseLocal:()=>connection.canUseLocal()&&sameScope(connection.sharedScope(),scope),isConnected:connection.isConnected});
            controls.bind(Object.freeze({...controller,resume,resumeFresh,resumeAfterImport:resumeFresh,resumeAddresses:async({settleOnly=false}={})=>{
                const deletion=activeRoute?.writerGate.readBoundary?.()?.kind==="compound-address-delete";
                const result=await controller.resume(deletion||settleOnly?{settleOnly:true}:undefined);
                if(activeRoute&&!result.paused&&!result.pending&&
                    activeRoute.writerGate.readBoundary?.()?.kind==="compound-address-delete"){
                    const route=await activeRoute.refresh();
                    if(activeRoute.writerGate.readBoundary?.()?.kind==="compound-address-delete")
                        return {...result,paused:true,code:route?.code??"LOCAL_WORK_PENDING"};
                }
                return result;
            }}),corrections);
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
                    if(state.code)addLine(doc,details,state.code==="IDENTITY_CONFLICT"?
                        "Address identity needs review (IDENTITY_CONFLICT)":"Sync status: "+state.code);
                    if(!review.entries.length){addLine(doc,details,"No pending address operations. If sync is deferred, finish the protected route or edit, then Sync now.");return;}
                    for(const e of review.entries){
                        addLine(doc,details,(e.confirmed?"Confirmed, awaiting local application":"Pending")+" — "+e.operationId);
                        for(const c of e.changes){
                            addLine(doc,details,(c.address??c.kind));
                            for(const f of c.fields??[])showPendingField(doc,details,f);
                        }
                    }
                    if(review.resolvable){
                        const button=doc.createElement("button");button.type="button";button.className="btn btnSmall";
                        button.textContent=review.homePinResolution?"Use shared Home pin":review.staleDeletion?"Resolve rejected deletion":"Use shared values";
                        button.addEventListener("click",async()=>{
                            if(!root.confirm(review.homePinResolution
                                ?"Keep the protected shared Home pin? Only the rejected Home change will be replaced after its exact outcome is verified. Other pending address saves are kept and retried."
                                :review.staleDeletion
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
            // The existing lifecycle retries a temporarily rate-limited
            // pass after the server deadline. This is not a new timer or a
            // permission to discard queued writes or ignore conflicts.
            let retryRateLimited=false;
            const cooldown=()=>Number(connection.syncRetryDelay?.()??0)>0;
            function rememberCooldown(){
                if(!cooldown())return false;
                retryRateLimited=true;
                return true;
            }
            function cooldownState(){
                state={...state,status:"paused",paused:true,code:"AUTH_RATE_LIMITED"};
                display();
                return state;
            }
            async function refreshRouteMembership(){
                let routeResult=await activeRoute.refresh();
                if(routeResult?.code==="ROUTE_DEVICE_JOIN"){
                    const runtime=activeRoute.runtime;
                    try{
                        const membership=await runtime.localReviewStatus();
                        const gate=activeRoute.writerGate;
                        const boundary=membership.boundary==="route-slot"?gate.readBoundary():null;
                        const phase=boundary&&!boundary.localOnlyBefore?gate.boundaryState(boundary):null;
                        // A recorded route-slot write is not itself a conflict.
                        // The existing projection can acknowledge membership and
                        // resolve the record in one commit, before normal sync.
                        if(membership.joined===false&&(!membership.boundary||
                            phase==="prepared"||phase==="committed")){
                            const {current,projection}=await runtime.inspectOperator();
                            const history=current.history;
                            const before=phase==="committed"?JSON.parse(boundary.before.history):null;
                            // Do not interpret a committed clear of local work
                            // as an empty, newly initialized device.
                            if((JSON.stringify(history)===JSON.stringify(projection.target.history)||
                                (!history.activePlan&&!history.pending&&
                                    !before?.activePlan&&!before?.pending))&&
                                projection.differences.every(d=>d.local===null)){
                                await runtime.apply(projection);
                                root.FMRRouteBridge?.setRouteStatus?.("Shared route updated.");
                                routeResult=await activeRoute.refresh();
                            }
                        }
                    }catch(error){
                        routeResult={status:"paused",code:storageCode(error)??"ROUTE_RUNTIME_UNCONFIRMED"};
                        recoveryControls?.stateMessage(routeResult);
                    }
                }
                showRouteOutcome(routeResult);
                return routeResult;
            }
            async function resume({periodic=false}={}){
                if(disposed)return;
                if(rememberCooldown())return cooldownState();
                if(retryRateLimited){periodic=false;retryRateLimited=false;}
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
                        if(activeRoute?.writerGate.canWrite()===false){
                            const boundary=activeRoute.writerGate.readBoundary?.();
                            if(boundary?.kind==="compound-address-delete"){
                                state=await controller.resume({incomingOnly:periodic,settleOnly:true});
                                if(rememberCooldown())return cooldownState();
                                if(state.paused||state.pending||!connection.isConnected())return state;
                                await activeRoute.refresh();
                                if(activeRoute.writerGate.canWrite()===false)
                                    return state={...state,status:"paused",paused:true,code:"LOCAL_WORK_PENDING"};
                            }else if(root.FMRRouteHistory?.isTimingInvalidationBoundary(boundary)){
                                // Finish recorded address effects before route
                                // capture, without pulling an unrelated target
                                // into this writer fence. No nested locks.
                                state=await controller.resume({incomingOnly:periodic,settleOnly:true});
                                if(rememberCooldown())return cooldownState();
                                if(state.paused)return state;
                                if(connection.isConnected()){
                                    if(state.pending)return state;
                                    await refreshRouteMembership();
                                }else await activeRoute.events.notify({kind:"route",action:"route-slot"});
                                if(activeRoute.writerGate.canWrite()===false)
                                    return state={...state,status:"paused",paused:true,code:"LOCAL_WORK_PENDING"};
                                // Offline intent is already durable. Don't
                                // immediately drain the same queue again.
                                if(!connection.isConnected())return state;
                            }else if(connection.isConnected()){
                                // A confirmed address receipt may be preventing
                                // recovery of any local writer boundary. The
                                // controller reconciles an exact receipt, or
                                // obtains one for a fully verified equivalent
                                // mixed intent; no general drain or unrelated projection.
                                if(activeRoute.writerGate.readBoundary?.()){
                                    const receipt=await controller.reconcileConfirmedAddressReceipt();
                                    state=receipt;
                                    if(rememberCooldown())return cooldownState();
                                    if(receipt.paused)return state;
                                }
                                const route=await refreshRouteMembership();
                                // An incoming journal can fence the address pull
                                // that would establish its missing route identities.
                                // Repair only this exact receiving-side dependency;
                                // never drain queued operations or cross a local
                                // writer boundary. Retry the recorded route once.
                                if(route?.status==="paused"&&route.code==="ROUTE_DEVICE_GENERATION"&&
                                    !rememberCooldown()&&connection.isConnected()&&
                                    activeRoute.writerGate.readBoundary?.()===null&&
                                    (await activeRoute.runtime?.localReviewStatus?.())?.recovery===true&&
                                    activeRoute.writerGate.readBoundary?.()===null&&
                                    activeRoute.writerGate.canWrite()===false){
                                    state=await controller.resume({incomingOnly:true,recoveryPrerequisitesOnly:true});
                                    if(rememberCooldown())return cooldownState();
                                    if(state.paused||state.pending||!connection.isConnected())return state;
                                    await activeRoute.refresh();
                                }
                            }
                            if(rememberCooldown())return cooldownState();
                            if(activeRoute.writerGate.canWrite()===false)
                                return state={...state,status:"paused",paused:true,code:"LOCAL_WORK_PENDING"};
                        }
                        const result=await controller.resume({incomingOnly:periodic});
                        state=result;
                        if(rememberCooldown())return cooldownState();
                        if(!result.paused&&!result.pending&&connection.isConnected()&&
                            activeRoute?.writerGate.readBoundary?.()?.kind==="compound-address-delete"){
                            const route=await activeRoute.refresh();
                            if(activeRoute.writerGate.readBoundary?.()?.kind==="compound-address-delete")
                                return state={...result,paused:true,code:route?.code??"LOCAL_WORK_PENDING"};
                            return state;
                        }
                        // Permanent-record sync is serialized by its existing owners.
                        // Never pull library/corrections ahead of pending address changes.
                        if(!result.paused&&!result.pending&&connection.isConnected()){
                            const corrections=await controls.refreshCorrections({quiet:periodic});
                            if(rememberCooldown())return state={status:"paused",code:"AUTH_RATE_LIMITED",count:0};
                            const library=await root.FMRManualGigs.syncManualWork({quiet:periodic});
                            if(rememberCooldown())return state={status:"paused",code:"AUTH_RATE_LIMITED",count:0};
                            if(library?.deferred&&corrections===true){
                                state={...result,status:"pending"};return state;
                            }
                            if(corrections!==true||library?.saved!==true)
                                state={status:"paused",code:"PERMANENT_REVIEW",count:0};
                            else if(library.restoredCount>0&&!periodic)state=await controller.resume();
                        }
                        if(activeRoute&&connection.isConnected()){
                            const routeResult=await refreshRouteMembership();
                            rememberCooldown();
                            if(routeResult?.projected)
                                root.FMRRouteBridge?.setRouteStatus?.("Shared route updated.");
                        }
                    }catch(error){
                        const code=storageCode(error);
                        state={status:"paused",code:["SYNC_STORAGE_QUOTA","SYNC_STORAGE_UNAVAILABLE"].includes(code)?code:"SYNC_UNCONFIRMED",count:0};
                    }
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
                if(rememberCooldown())return;
                if(retryRateLimited||state.code==="AUTH_RATE_LIMITED")return resume();
                if(activeRoute?.writerGate.canWrite()===false)return resume({periodic:true});
                if((state.pending??state.count??0)>0){
                    if(activeRoute)await activeRoute.refresh();
                    return;
                }
                if(state.paused||state.status==="paused"){
                    const block=controls.getProjectionBlock?.();
                    if(!["SHARED_RECORD_CHANGED","SHARED_RECOVERY_REQUIRED"].includes(state.code)&&
                        !(state.code==="SYNC_ROUTE_REVIEW"&&block&&!block.canClearPlan))return;
                }
                return resume({periodic:true});
            }
            const stop=root.FMRSharedSyncQueue.attachLifecycle({queue:{resume},connection,document:doc,window:root,
                pageMenu:doc.getElementById("pageMenu"),periodic:periodicRefresh,onError:()=>{state={status:"paused",count:0};display();}});
            root.addEventListener("pagehide",()=>{disposed=true;recoveryControls?.dispose();activeRoute?.dispose();stop();controller.dispose();},{once:true});
            display();
            if(!connection.isConnected())void resume();
        }
        if(initial.initialized){
            mark(root,scope);await start();return true;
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
                await controller.joinReviewed(initial);
                setup.hidden=true;
                await start();
                opened();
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
    return Object.freeze({mount,mountRouteRecovery,restoreVerifier,scopeFor,describe,showDifferences});
});
