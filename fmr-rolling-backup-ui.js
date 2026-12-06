(function attach(root,factory) {
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./backup.js"):root.FMRBackup,
        node?require("./fmr-device-recovery.js"):root.FMRDeviceRecovery,
        node?require("./route-history.js"):root.FMRRouteHistory);
    if(node)module.exports=api;else root.FMRRollingBackupUI=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(backup,recovery,routes) {
    "use strict";
    const KEY=recovery.ROLLING_KEY, STAGE="fmr_shared_restore_review_v1", HASH="#shared-backup-restore";
    const plain=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
    const rev=x=>Number.isSafeInteger(x)&&x>=1;
    const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
    const validLabel=x=>typeof x==="string"&&x.trim()===x&&x.length>0&&x.length<=80&&!/[\x00-\x1f\x7f]/.test(x);
    const validId=x=>typeof x==="string"&&x.length>0&&x.length<=256;
    const opId=x=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
    const targetValid=t=>plain(t)&&validId(t.planId)&&rev(t.planRevision)&&validId(t.dayId)&&rev(t.dayRevision)&&["google","basic"].includes(t.slot);
    const metadataValid=m=>plain(m)&&rev(m.revision)&&hex(m.digest)&&validLabel(m.deviceLabel)&&typeof m.updatedAt==="string"&&
        Number.isFinite(Date.parse(m.updatedAt))&&new Date(m.updatedAt).toISOString()===m.updatedAt;
    const keysValid=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
    const strings=x=>Array.isArray(x)&&x.every(v=>typeof v==="string")&&new Set(x).size===x.length;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const meta=x=>({revision:x.revision,digest:x.digest,deviceLabel:x.deviceLabel,updatedAt:x.updatedAt});
    const empty=()=>({version:1,deviceLabel:null,baseline:null,pending:null});
    function readState(storage) {
        const raw=storage.getItem(KEY);
        if(raw===null)return empty();
        try {
            const s=JSON.parse(raw);
            if(!keysValid(s,["version","deviceLabel","baseline","pending"])||s.version!==1||
                (s.deviceLabel!==null&&!validLabel(s.deviceLabel)))throw Error();
            if(s.baseline!==null&&(!keysValid(s.baseline,["revision","digest","deviceLabel","updatedAt","targets"])||
                !metadataValid(s.baseline)||!Array.isArray(s.baseline.targets)||s.baseline.targets.length>2||
                !s.baseline.targets.every(t=>keysValid(t,["target","refs"])&&targetValid(t.target)&&strings(t.refs))))throw Error();
            if(s.pending!==null&&(!keysValid(s.pending,["phase","request"])||
                !["prepared","ready","conflict"].includes(s.pending.phase)||
                !keysValid(s.pending.request,["expectedRevision","operationId","deviceLabel","target"])||
                !rev(s.pending.request.expectedRevision)||!opId(s.pending.request.operationId)||
                !validLabel(s.pending.request.deviceLabel)||!targetValid(s.pending.request.target)))throw Error();
            return s;
        }catch{throw Error("Shared backup state is damaged. Keep local work; contact the administrator before replacing it.");}
    }
    function put(storage,s) {
        const raw=JSON.stringify(s);storage.setItem(KEY,raw);
        if(storage.getItem(KEY)!==raw)throw Error("Could not verify local backup state. Local work was kept.");
        return s;
    }
    async function digest(crypto,text) {
        const bytes=new TextEncoder().encode(text);
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    }
    function history(value,stops) {
        return routes.normalizeRouteHistory(value,new Set(stops.map(s=>s.id)));
    }
    // Exact physical stop + workbook/gig membership, independent of ordering.
    function refs(snapshot) {
        return (snapshot?.routeIds||[]).flatMap(stop=>[
            JSON.stringify(["stop",stop]),
            ...(snapshot.orderIdsByStopId?.[stop]||[]).map(id=>JSON.stringify(["order",stop,id])),
            ...(snapshot.gigIdsByStopId?.[stop]||[]).map(id=>JSON.stringify(["gig",stop,id])),
        ]).sort();
    }
    function targets(value) {
        const p=value.activePlan,d=p?.days.find(x=>x.dayId===p.activeDayId);
        if(!d)return [];
        return ["google","basic"].filter(slot=>d[slot]?.routeIds.length).map(slot=>({
            target:{planId:p.planId,planRevision:p.revision,dayId:d.dayId,dayRevision:d.revision,slot},
            refs:refs(d[slot]),
        }));
    }
    function baseline(snapshot,record) {
        return {...meta(snapshot),targets:targets(history(record.routes,record.stops))};
    }
    function localMatch(record,t) {
        const p=record.routes.activePlan,d=p?.days.find(x=>x.dayId===p.activeDayId);
        return p?.planId===t.planId&&d?.dayId===t.dayId;
    }
    function currentTarget(record,s,slot) {
        if(!s.baseline)return null;
        const t=s.baseline.targets.find(x=>x.target.slot===slot&&localMatch(record,x.target));
        if(!t)return null;
        const d=record.routes.activePlan.days.find(x=>x.dayId===t.target.dayId);
        // Completion/removal may reduce the local membership; adding unrelated
        // work must never make the old shared route eligible for automatic clear.
        const allowed=new Set(t.refs);
        return refs(d[slot]).every(ref=>allowed.has(ref))?t.target:null;
    }
    function describe(m) {return m.deviceLabel+" — "+new Date(m.updatedAt).toLocaleString()+" (revision "+m.revision+")";}
    // A newly provisioned rolling backup is an exact empty v5 record.
    // Recognize only the verified first revision, not a populated or damaged
    // backup that merely normalizes to an empty route or lacks Home.
    function emptyInitialBackup(snapshot) {
        if(snapshot.revision!==1)return false;
        const raw=JSON.parse(snapshot.contents);
        const legacy=["app","backupVersion","createdAt","home","stops","gigs","planning","routeIds","routes"];
        return (keysValid(raw,legacy)||keysValid(raw,[...legacy,"routeIdentity"])) &&
            raw.app==="free-map-router" && raw.backupVersion===backup.BACKUP_VERSION && raw.home===null &&
            ["stops","gigs","planning","routeIds"].every(key=>Array.isArray(raw[key])&&raw[key].length===0) &&
            keysValid(raw.routes,["version","activePlan","pending"]) &&
            raw.routes.version===routes.normalizeRouteHistory(null).version && (raw.routeIdentity===undefined||raw.routeIdentity===null) &&
            raw.routes.activePlan===null && raw.routes.pending===null;
    }
    async function inspectSnapshot(snapshot,crypto,{allowInitialSave=false}={}) {
        if(!metadataValid(snapshot)||typeof snapshot.contents!=="string"||
            new TextEncoder().encode(snapshot.contents).length>recovery.MAX_BYTES||
            await digest(crypto,snapshot.contents)!==snapshot.digest)throw Error("Shared backup could not be verified.");
        // Review must not leave the ordinary file-restore handoff flags armed.
        let parsed;
        try { parsed=backup.parseBackup(snapshot.contents); }
        finally {
            backup.takeParsedGigsForRestore();
            backup.takeParsedPlanningForRestore();
            backup.takeParsedGoogleScheduleForRestore();
        }
        if(!parsed.home&&!(allowInitialSave&&emptyInitialBackup(snapshot)))
            throw Error("The shared backup has no Home address. Local work was kept.");
        return parsed;
    }
    function createController({storage,sessionStorage,connection,capture,captureRouteIdentity=null,clearLocal,confirm,prompt,crypto,online,
        stageReload,status,routeStatus=status}={}) {
        let busy=false;
        const get=()=>readState(storage);
        const api=()=>{const x=connection();if(!x)throw Error("Google connection is not ready. Check Settings.");return x;};
        const report=(e,show=status)=>show(e?.message||"Shared backup operation not confirmed. Keep local work.");
        function device(s) {
            if(s.deviceLabel)return s;
            const value=prompt("Name this device (Laptop, Primary phone or A16):");
            if(value===null)return null;
            const label=value.trim();
            if(!validLabel(label))throw Error("Enter a device name of 1 to 80 characters.");
            return put(storage,{...s,deviceLabel:label});
        }
        function discardConflict(s) {
            if(s.pending?.phase!=="conflict")return s;
            if(!confirm("The pending clear no longer matches the shared backup. Discard ONLY that pending cloud instruction? Your local work and the newer shared backup stay unchanged."))return null;
            return put(storage,{...s,baseline:null,pending:null});
        }
        async function resolvePending(show=routeStatus) {
            if(busy)return false;
            let s=get(),p=s.pending;
            if(!p)return true;
            if(p.phase==="conflict"){show("Shared clear conflicts with newer work. Review using Back Up Now or Restore from Drive.");return false;}
            if(p.phase==="prepared"){
                const local=capture(),t=p.request.target;
                const d=local.routes.activePlan?.days.find(x=>x.dayId===t.dayId);
                if(!localMatch(local,t)||d?.[t.slot]?.routeIds.length){
                    show("Shared clear was interrupted before local clearing was confirmed. Review the route and tap Clear Route again.");
                    return false;
                }
                s=put(storage,{...s,pending:{...p,phase:"ready"}});p=s.pending;
            }
            if(!online()){show("Route cleared on this device. Shared clear pending until online.");return false;}
            busy=true;
            try {
                const result=await api().clear(p.request);
                // The controller receipt checks the exact operation ID and revision.
                if(!metadataValid(result)||result.operationId!==p.request.operationId||
                    result.revision!==p.request.expectedRevision+1)throw Error("Shared clear could not be verified.");
                put(storage,{...get(),baseline:null,pending:null});
                show("Route cleared on this device and in the shared backup. Saved addresses and other work were kept.");
                return true;
            }catch(e){
                if(["BACKUP_STALE","BACKUP_ROUTE_MISMATCH"].includes(e?.code)){
                    put(storage,{...get(),pending:{...p,phase:"conflict"}});
                    show("Shared clear did not match the latest backup. Local clear kept; newer shared work was not changed. Review in Backup settings.");
                }else report(e,show);
                return false;
            }finally{busy=false;}
        }
        async function readyForReplacement() {
            let s=get();
            if(s.pending?.phase==="conflict")return discardConflict(s);
            if(s.pending&&!await resolvePending(status))throw Error("Resolve the pending shared clear before backing up or restoring.");
            return get();
        }
        async function save() {
            if(busy)return false;
            let owned=false;
            try {
                const allowed=await readyForReplacement();
                if(!allowed||busy||get().pending)return false;
                busy=true;owned=true;
                let s=device(get());if(!s)return false;
                const current=await api().read();
                const parsed=await inspectSnapshot(current,crypto,{allowInitialSave:true});
                const initial=!parsed.home;
                const warning=s.baseline?.revision===current.revision&&s.baseline.digest===current.digest?"":"\nThis device has not applied that revision. Restore from Drive to review it, or explicitly replace it here. Replacing may bring back locally retained older routes.";
                const question=initial
                    ?"Create the first shared backup from this device? The existing backup is empty. Your current local work will become the shared backup."
                    :"Replace the shared backup from "+describe(current)+"?\n"+parsed.stops.length+" saved addresses. "+warning+"\nYour current local work will become the shared backup.";
                if(!confirm(question))return false;
                let record=capture();
                if(initial&&!record.home)throw Error("Set a Home address on this device before creating the first shared backup. Local work was kept.");
                if(captureRouteIdentity){
                    const identity=await captureRouteIdentity(record);
                    if(!identity)throw Error("Route identity provenance could not be captured. Local work was kept.");
                    record={...record,routeIdentity:identity};
                }
                const input={expectedRevision:current.revision,operationId:crypto.randomUUID(),deviceLabel:s.deviceLabel,backup:record};
                const result=await api().save(input);
                if(!metadataValid(result)||result.operationId!==input.operationId||result.revision!==input.expectedRevision+1||
                    await digest(crypto,JSON.stringify(record,null,2))!==result.digest)throw Error("Shared backup save could not be verified.");
                put(storage,{...get(),baseline:baseline(result,record),pending:null});
                status("Backup complete: "+describe(result)+".");
                return true;
            }catch(e){report(e);return false;}finally{if(owned)busy=false;}
        }
        async function restore() {
            if(busy)return false;
            let owned=false;
            try{
                const allowed=await readyForReplacement();
                if(!allowed||busy||get().pending)return false;
                busy=true;owned=true;
                const current=await api().read(),parsed=await inspectSnapshot(current,crypto);
                const before=recovery.restoreBasis(storage);
                const impact=recovery.sharedManaged(storage)
                    ? "Current shared addresses, Home, library and preferences are kept. Route, gigs and planning on this device will be replaced; timing may need recalculation."
                    : "This replaces this device's saved Home, addresses, route, gigs and planning. Permanent library and preferences stay on this device.";
                const plan=parsed.routes.activePlan,day=plan?.days.find(d=>d.dayId===plan.activeDayId);
                const summary="Google Route: "+(day?.google?.routeIds.length??0)+" stops; Basic Route: "+(day?.basic?.routeIds.length??0)+" stops.";
                if(!confirm("Restore shared backup from "+describe(current)+"?\n"+parsed.stops.length+" addresses. "+summary+" "+impact))return false;
                const reviewed={...meta(current),basis:await digest(crypto,before)};
                if(recovery.restoreBasis(storage)!==before)throw Error("Local work changed during review. Review the backup again.");
                const raw=JSON.stringify(reviewed);
                sessionStorage.setItem(STAGE,raw);
                if(sessionStorage.getItem(STAGE)!==raw)throw Error("Could not stage restore. Local work was kept.");
                stageReload();
                return true;
            }catch(e){report(e);return false;}finally{if(owned)busy=false;}
        }
        function clear(slot) {
            if(busy){routeStatus("Finish the current backup operation before clearing a route.");return false;}
            try{
                let s=get(),record=capture();
                if(s.pending){
                    if(s.pending.phase==="prepared"&&same(currentTarget(record,s,slot),s.pending.request.target)){
                        if(clearLocal(slot)===false)throw Error("Local route clear not confirmed.");
                        if(capture().routes.activePlan?.days.find(d=>d.dayId===s.pending.request.target.dayId)?.[slot]?.routeIds.length)throw Error("Local route clear not confirmed.");
                        put(storage,{...s,pending:{...s.pending,phase:"ready"}});
                        void resolvePending().catch(e=>report(e,routeStatus));return true;
                    }
                    routeStatus("A shared clear is pending. Review the backup or reconnect before clearing another route.");
                    void resolvePending().catch(e=>report(e,routeStatus));return false;
                }
                const target=currentTarget(record,s,slot);
                if(!target){
                    if(!confirm("Clear this route on this device only? It does not match a verified shared backup. The shared backup will not change."))return false;
                    if(clearLocal(slot)===false)throw Error("Local route clear not confirmed.");
                    routeStatus("Route cleared locally. Shared backup unchanged (no matching verified route).");return true;
                }
                s=device(s);if(!s)return false;
                // Persist exact shared target and operation ID BEFORE changing local route.
                s=put(storage,{...s,pending:{phase:"prepared",request:{
                    expectedRevision:s.baseline.revision,operationId:crypto.randomUUID(),
                    deviceLabel:s.deviceLabel,target,
                }}});
                if(clearLocal(slot)===false)throw Error("Local route clear not confirmed.");
                if(capture().routes.activePlan?.days.find(d=>d.dayId===target.dayId)?.[slot]?.routeIds.length)throw Error("Local route clear not confirmed.");
                put(storage,{...s,pending:{...s.pending,phase:"ready"}});
                void resolvePending().catch(e=>report(e,routeStatus));return true;
            }catch(e){report(e,routeStatus);return false;}
        }
        return Object.freeze({save,restore,clear,resume:()=>resolvePending(),state:get});
    }
    // Runs in the exclusive startup recovery view, with no normal app writers.
    async function applyReviewedRestore({storage,sessionStorage,crypto,read,verifyPermanent}={}) {
        const raw=sessionStorage.getItem(STAGE);
        let review;
        try{review=JSON.parse(raw);}catch{throw Error("Restore review is unavailable. Review the shared backup again.");}
        if(!keysValid(review,["revision","digest","deviceLabel","updatedAt","basis"])||!metadataValid(review)||!hex(review.basis))throw Error("Restore review is unavailable. Review the shared backup again.");
        const before=recovery.restoreBasis(storage);
        if(await digest(crypto,before)!==review.basis||readState(storage).pending)throw Error("Local work changed after review. No data was replaced.");
        const snapshot=await read();
        const parsed=await inspectSnapshot(snapshot,crypto);
        if(!same(meta(snapshot),meta(review))||recovery.restoreBasis(storage)!==before)throw Error("Shared backup or local work changed after review. No data was replaced.");
        const state={...readState(storage),baseline:baseline(snapshot,parsed),pending:null};
        // Keep the original shared plan/day/revision as the cloud clear
        // target; only translate membership references to receiving IDs.
        const stateForRestore=remap=>JSON.stringify({...state,baseline:{...state.baseline,
            targets:state.baseline.targets.map(t=>({...t,refs:t.refs.map(ref=>{
                const parts=JSON.parse(ref);
                if(Object.hasOwn(remap,parts[1]))parts[1]=remap[parts[1]];
                return JSON.stringify(parts);
            }).sort()}))}});
        const verified=typeof verifyPermanent==="function"?async (...args)=>{
            const result=await verifyPermanent(...args);
            if(result?.reviewedLegacy===true){
                const latest=await read();
                await inspectSnapshot(latest,crypto);
                if(!same(meta(latest),meta(review))||recovery.restoreBasis(storage)!==before)
                    throw Error("Shared backup or local work changed during recovery review. No data was replaced.");
            }
            return result;
        }:verifyPermanent;
        const result=await recovery.restoreReviewedShared(storage,parsed,stateForRestore,verified);
        sessionStorage.removeItem(STAGE);
        return result;
    }
    return Object.freeze({KEY,STAGE,HASH,readState,createController,applyReviewedRestore});
});
