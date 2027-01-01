(function attach(root,factory){
    "use strict";
    const api=factory();
    if(typeof module==="object"&&module.exports)
        module.exports=api;
    else root.FMRLocalWorkWriterGuard=api;
})(globalThis,function build(){
    "use strict";

    const keys=Object.freeze({
        history:"fmr_route_history_v1",
        gigs:"fmr_v1_gigs",
        planning:"fmr_work_item_planning_v1"
    });

    const libraryKey="fmr_v1_manual_work_library";
    // Compatibility release: read and settle the new deletion journal,
    // but originate it only after a recovery-capable rollback revision exists.
    const ORIGINATE_ADDRESS_DELETION=true;
    const check=(ok,code)=>{
        if(!ok)throw Object.assign(Error(code),{code});
    };

    function scopedKeys(scope){
        const fields=["environment","workspaceId","subject","deviceId"];
        check(scope?.environment==="candidate"&&
            Object.keys(scope).length===fields.length&&
            fields.every(k=>typeof scope[k]==="string"&&scope[k].length>0),
            "LOCAL_WRITER_CONFIG");
        const ordered=Object.fromEntries(fields.map(k=>[k,scope[k]]));
        return {
            journal:"active-route-local-work:"+JSON.stringify(ordered),
            device:"active-route-device:"+JSON.stringify(fields.map(k=>ordered[k])),
            boundary:"fmr-local-work-boundary-v1:"+JSON.stringify(fields.map(k=>ordered[k]))
        };
    }

    async function prepareLocalWriter(root){
        const connection=root.FMRRouteConnection;
        const scope=connection?.sharedScope?.();
        const keys=scopedKeys(scope);
        const ownsStorage=()=>root.FMRStartup.ownsStorage()===true&&
            connection.canUseLocal()===true&&
            ["environment","workspaceId","subject","deviceId"].every(
                k=>connection.sharedScope()?.[k]===scope[k]);
        check(ownsStorage(),"LOCAL_WRITER_NOT_OWNER");
        const store=root.FMRSharedSyncQueue.createIndexedDBStore(root.indexedDB);
        const gate=createWriterGate({
            storage:root.localStorage,ownsStorage,boundaryKey:keys.boundary,
            readPending:async()=>await store.read(keys.journal)!==null
        });
        check(await gate.start(),"LOCAL_WRITER_NOT_OWNER");
        return Object.freeze({scope:Object.freeze({...scope}),store,gate,keys,
            storage:root.localStorage,crypto:root.crypto});
    }

    async function verifyRestoreBoundary(prepared){
        const journal=await prepared.store.read(prepared.keys.journal);
        const device=await prepared.store.read(prepared.keys.device);
        check(prepared.gate.readBoundary()===null&&journal===null&&
            (device===null||device.version===2&&Object.hasOwn(device,"pending")&&device.pending===null&&
                !Object.hasOwn(device,"tail")&&typeof device.localDigest==="string"),
            "LOCAL_WRITER_RECOVERY_REQUIRED");
        if(device){
            // Startup restore runs before the ordinary route/gig owners
            // load. Compare the exact durable bytes' canonical values,
            // using the same stable JSON digest as the unified runtime.
            // Unknown schema, malformed values and missing evidence fail closed.
            try{
                const read=(k,fallback)=>{
                    const raw=prepared.storage.getItem(k);
                    return raw===null?fallback:JSON.parse(raw);
                };
                const current={
                    history:read(keys.history,{version:7,activePlan:null,pending:null}),
                    gigs:read(keys.gigs,[]),planning:read(keys.planning,[])
                };
                check(current.history?.version===7&&Array.isArray(current.gigs)&&
                    Array.isArray(current.planning),"LOCAL_WRITER_RECOVERY_REQUIRED");
                const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?
                    Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
                const value=await prepared.crypto.subtle.digest("SHA-256",
                    new TextEncoder().encode(JSON.stringify(stable(current))));
                const digest=Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,"0")).join("");
                check(digest===device.localDigest,"LOCAL_WRITER_RECOVERY_REQUIRED");
            }catch{throw Object.assign(Error("Unsynchronized local work must be reviewed before restoring."),
                {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});}
        }
        return true;
    }

    function createWriterGate({
        ownsStorage,storage,readPending,boundaryKey=null
    }={}){
        check(typeof ownsStorage==="function"&&
            storage&&typeof readPending==="function",
            "LOCAL_WRITER_CONFIG");

        let started=false,closed=false,blocked=true;
        let running=false,permit=null,capturing=false;

        const owns=()=>!closed&&ownsStorage()===true;

        async function refresh(){
            blocked=true;
            try{
                blocked=(await readPending())!==false;
            }catch{
                blocked=true;
            }
        }

        async function start(){
            if(!owns())return false;
            await refresh();
            started=owns();
            return started;
        }

        const available=()=>started&&owns()&&!blocked&&!running&&!capturing;
        function canWrite(){
            if(!available())return false;
            try{const b=readBoundary();return !b||b.kind==="local-only";}catch{return false;}
        }

        function assertWrite(target,key,serialized){
            check(started&&owns()&&target===storage,
                "LOCAL_WRITER_NOT_OWNER");

            if(permit&&permit.key===key&&!permit.used){
                check(!Object.hasOwn(permit,"serialized")||permit.serialized===serialized,
                    "LOCAL_WRITER_BOUNDARY_CHANGED");
                permit.used=true;
                return;
            }

            if(capturing)throw Object.assign(Error("A route or gig save is being recorded. Try this action again when saving finishes."),
                {code:"LOCAL_WRITER_CAPTURE_PENDING"});
            check(canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
        }

        // Library ownership stays independent except during this exact
        // scheduled compound transition. Other journal formats are unchanged.
        function assertLibraryWrite(target,key,serialized){
            if(readBoundary()?.kind!=="compound-scheduled")return;
            check(key===libraryKey&&permit?.key===key,"LOCAL_WRITER_RECOVERY_REQUIRED");
            assertWrite(target,key,serialized);
        }
        const routeActions=new Set(["route-slot","complete-stop","map-complete",
            "remaining-replan","day-context","day-assignment","workbook-pending",
            "workbook-start","clear-plan","clear-workbook","google-optimize","google-insert"]);
        const rawWork=()=>Object.fromEntries(Object.entries(keys).map(([field,key])=>
            [field,storage.getItem(key)]));
        function readBoundary(){
            if(!boundaryKey)return null;
            const raw=storage.getItem(boundaryKey);
            if(raw===null)return null;
            let b;
            try{b=JSON.parse(raw);}catch{}
            const exact=(v,fields)=>v&&typeof v==="object"&&!Array.isArray(v)&&
                Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
            const textOrNull=v=>v===null||typeof v==="string";
            check(b?.version===1&&(
                b.kind==="local-only"&&exact(b,["version","kind"])||
                b.kind==="route-slot"&&exact(b,["version","kind","before","afterHistory",
                    ...(Object.hasOwn(b,"action")?["action"]:[]),
                    ...(Object.hasOwn(b,"localOnlyBefore")?["localOnlyBefore"]:[])])&&
                    (!Object.hasOwn(b,"action")||routeActions.has(b.action))&&
                    (!Object.hasOwn(b,"localOnlyBefore")||b.localOnlyBefore===true&&["workbook-start","workbook-pending","clear-plan"].includes(b.action))&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    typeof b.afterHistory==="string"||
                b.kind==="work-row"&&exact(b,["version","kind","before","field","after","event"])&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    ["gigs","planning"].includes(b.field)&&typeof b.after==="string"&&
                    b.event?.kind===(b.field==="gigs"?"gig":"planning")||
                b.kind==="compound-gig"&&exact(b,["version","kind","before","after","event",
                    ...(Object.hasOwn(b,"localOnly")?["localOnly"]:[])])&&
                    (!Object.hasOwn(b,"localOnly")||b.localOnly===true)&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    exact(b.after,Object.keys(keys))&&Object.values(b.after).every(textOrNull)&&
                    typeof b.after.history==="string"&&typeof b.after.gigs==="string"&&
                    b.before.planning===b.after.planning&&(
                        b.event?.kind==="gig"&&["edit","delete","membership"].includes(b.event.action)||
                        b.event?.kind==="route"&&b.event.action==="clear-manual-work"&&
                            exact(b.event,["kind","action"]))||
                b.kind==="compound-scheduled"&&exact(b,["version","kind","before","after","libraryBefore","libraryAfter","event","localOnly"])&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    exact(b.after,Object.keys(keys))&&Object.values(b.after).every(textOrNull)&&
                    typeof b.after.history==="string"&&typeof b.after.gigs==="string"&&
                    b.before.planning===b.after.planning&&typeof b.libraryBefore==="string"&&
                    typeof b.libraryAfter==="string"&&typeof b.localOnly==="boolean"&&
                    exact(b.event,["kind","action","templateId","gigId","at","date"])&&
                    b.event.kind==="route"&&b.event.action==="scheduled-gig"||
                b.kind==="compound-address-delete"&&exact(b,["version","kind","before","after","event"])&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    exact(b.after,Object.keys(keys))&&Object.values(b.after).every(textOrNull)&&
                    b.before.planning===b.after.planning&&validAddressDeletionEvent(b.event)||
                b.kind==="compound-plan"&&exact(b,["version","kind","before","after","event",
                    ...(Object.hasOwn(b,"localOnly")?["localOnly"]:[])])&&
                    (!Object.hasOwn(b,"localOnly")||b.localOnly===true)&&
                    exact(b.before,Object.keys(keys))&&Object.values(b.before).every(textOrNull)&&
                    exact(b.after,Object.keys(keys))&&Object.values(b.after).every(textOrNull)&&
                    typeof b.after.history==="string"&&typeof b.after.planning==="string"&&
                    b.before.gigs===b.after.gigs&&exact(b.event,["kind","action"])&&
                    b.event.kind==="route"&&b.event.action==="day-assignment"
            ),"LOCAL_WRITER_BOUNDARY_INVALID");
            return b;
        }
        function writeBoundary(b){
            check(boundaryKey&&owns()&&started,"LOCAL_WRITER_NOT_OWNER");
            const raw=JSON.stringify(b);
            check(new TextEncoder().encode(raw).length<=3*1024*1024,"LOCAL_WRITER_BOUNDARY_LIMIT");
            try{storage.setItem(boundaryKey,raw);}
            catch(e){
                // Classify recognized browser storage failures without masking
                // unrelated exceptions from the existing storage owner.
                if(!["QuotaExceededError","SecurityError","InvalidStateError"].includes(e?.name))throw e;
                throw Object.assign(Error("Recovery evidence could not be saved."),{
                    code:e.name==="QuotaExceededError"?"SYNC_STORAGE_QUOTA":"SYNC_STORAGE_UNAVAILABLE"
                });
            }
            check(storage.getItem(boundaryKey)===raw,"LOCAL_WRITER_BOUNDARY_INVALID");
        }
        function markLocalOnly(){
            if(!boundaryKey)return;
            check(canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
            const b=readBoundary();
            check(!b||b.kind==="local-only","LOCAL_WRITER_BOUNDARY_PENDING");
            if(!b)writeBoundary({version:1,kind:"local-only"});
        }
        function prepareRouteWrite(target,key,afterHistory,action="route-slot"){
            if(!boundaryKey)return;
            check(canWrite()&&target===storage&&key===keys.history&&routeActions.has(action),"LOCAL_WRITER_NOT_OWNER");
            const b=readBoundary();
            const localOnlyBefore=b?.kind==="local-only";
            if(localOnlyBefore&&!["workbook-start","workbook-pending","clear-plan"].includes(action))return;
            check(!b||localOnlyBefore,"LOCAL_WRITER_BOUNDARY_PENDING");
            const before=rawWork();
            // Explicit clear can retire an already locally cleared plan.
            // Explicit search can publish an already staged local preview.
            if(before.history===afterHistory&&action!=="clear-plan"&&
                !(localOnlyBefore&&action==="workbook-pending"))return;
            writeBoundary({version:1,kind:"route-slot",before,afterHistory,
                ...(action==="route-slot"?{}:{action}),
                ...(localOnlyBefore?{localOnlyBefore:true}:{})});
        }
        function prepareRowWrite(target,key,after,event){
            if(!boundaryKey)return;
            check(canWrite()&&target===storage,"LOCAL_WRITER_NOT_OWNER");
            const field=Object.keys(keys).find(f=>keys[f]===key);
            check(["gigs","planning"].includes(field)&&event?.kind===(field==="gigs"?"gig":"planning"),
                "LOCAL_WRITER_BOUNDARY_INVALID");
            const b=readBoundary();
            if(b?.kind==="local-only")return;
            check(!b,"LOCAL_WRITER_BOUNDARY_PENDING");
            const before=rawWork();
            if(before[field]===after)return;
            // The real owner supplied an exact occurrence edit. Validate
            // all other rows, not just the changed record.
            const rows=JSON.parse(before[field]??"[]"),next=JSON.parse(after);
            const identify=field==="gigs"?r=>r.id:r=>r.kind+":"+r.workItemId;
            const id=field==="gigs"?(event.before??event.after)?.id:event.workItemKind+":"+event.workItemId;
            const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
            check(Array.isArray(rows)&&Array.isArray(next)&&id&&
                same(rows.find(r=>identify(r)===id)??null,event.before)&&
                same(next.find(r=>identify(r)===id)??null,event.after)&&
                same(rows.filter(r=>identify(r)!==id),next.filter(r=>identify(r)!==id)),
                "LOCAL_WRITER_BOUNDARY_INVALID");
            writeBoundary({version:1,kind:"work-row",before,field,after,event});
        }
        // Local evidence of an exact reviewed removal. This record does
        // not itself prove a server receipt or authorize any work write.
        function validAddressDeletionEvent(e){
            const refs=e?.references;
            const exact=(v,names)=>v&&typeof v==="object"&&!Array.isArray(v)&&
                Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
            const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
            const id=v=>typeof v==="string"&&v.length>0&&v.length<=256&&v.trim()===v;
            return exact(e,["kind","action","addressEpoch","operationId","references"])&&
                e.kind==="route"&&e.action==="address-delete"&&uuid(e.addressEpoch)&&
                (e.operationId===null||uuid(e.operationId))&&Array.isArray(refs)&&
                refs.length>0&&(e.operationId===null||refs.length<=100)&&refs.every(r=>exact(r,["localId","serverId","generation"])&&
                    id(r.localId)&&id(r.serverId)&&Number.isSafeInteger(r.generation)&&r.generation>0)&&
                new Set(refs.map(r=>r.localId)).size===refs.length&&
                new Set(refs.map(r=>r.serverId)).size===refs.length;
        }
        function validateAddressDeletion(b){
            check(validAddressDeletionEvent(b.event),"LOCAL_WRITER_BOUNDARY_INVALID");
            const refs=b.event.references;
            const routes=globalThis.FMRRouteHistory,clear=globalThis.FMRRouteWorkClear,gigs=globalThis.FMRGigContract;
            const before=routes.normalizeRouteHistory(JSON.parse(b.before.history??"null"));
            const rows=JSON.parse(b.before.gigs??"[]");
            const target=JSON.parse(b.after.history??"null");
            const timestamp=target?.activePlan?.updatedAt??before.activePlan?.updatedAt??"1970-01-01T00:00:00.000Z";
            const selected=new Set(refs.map(r=>r.localId));
            const history=clear.removeSelectedStops(before,[...selected],timestamp);
            const nextRows=rows.filter(g=>!selected.has(g.stopId));
            const historyAfter=JSON.stringify(history)===JSON.stringify(before)?b.before.history:JSON.stringify(history);
            const gigsAfter=rows.length===nextRows.length?b.before.gigs:JSON.stringify(nextRows);
            check((b.before.history===null||JSON.stringify(before)===b.before.history)&&
                Array.isArray(rows)&&JSON.stringify(rows)===JSON.stringify(gigs.normalizeGigList(rows))&&
                (b.before.gigs===null||JSON.stringify(rows)===b.before.gigs)&&
                b.after.history===historyAfter&&b.after.gigs===gigsAfter&&b.after.planning===b.before.planning,
                "LOCAL_WRITER_BOUNDARY_INVALID");
        }
        function prepareAddressDeletion(event,now=new Date().toISOString(),expected=null){
            check(boundaryKey&&canWrite()&&readBoundary()===null,"LOCAL_WRITER_RECOVERY_REQUIRED");
            check(validAddressDeletionEvent(event),"LOCAL_WRITER_BOUNDARY_INVALID");
            const before=rawWork(),routes=globalThis.FMRRouteHistory,clear=globalThis.FMRRouteWorkClear;
            check(expected===null||JSON.stringify(expected)===JSON.stringify(before),"LOCAL_WRITER_BOUNDARY_CHANGED");
            const prior=routes.normalizeRouteHistory(JSON.parse(before.history??"null"));
            const ids=new Set(event.references.map(r=>r.localId));
            const history=clear.removeSelectedStops(prior,[...ids],now);
            const rows=JSON.parse(before.gigs??"[]"),remaining=rows.filter(g=>!ids.has(g.stopId));
            const b={version:1,kind:"compound-address-delete",before,after:{...before,
                history:JSON.stringify(history)===JSON.stringify(prior)?before.history:JSON.stringify(history),
                gigs:rows.length===remaining.length?before.gigs:JSON.stringify(remaining)},event};
            validateAddressDeletion(b);
            writeBoundary(b);
            return b;
        }
        function verifyAddressDeletion(b){
            check(b?.kind==="compound-address-delete"&&
                JSON.stringify(readBoundary())===JSON.stringify(b),"LOCAL_WRITER_BOUNDARY_CHANGED");
            validateAddressDeletion(b);
            check(boundaryState(b)!=="changed","LOCAL_WRITER_BOUNDARY_CHANGED");
            return true;
        }
        function validateCompound(b){
            // Generic compound recovery must not apply an address deletion.
            check(b.kind!=="compound-address-delete","LOCAL_WRITER_RECOVERY_REQUIRED");
            if(b.kind==="compound-scheduled"){
                const library=globalThis.FMRManualWorkLibrary,gigApi=globalThis.FMRGigContract,
                    routes=globalThis.FMRRouteHistory,e=b.event;
                const same=(a,c)=>JSON.stringify(a)===JSON.stringify(c);
                const old=JSON.parse(b.before.gigs??"[]"),next=JSON.parse(b.after.gigs);
                const original=library.parseManualWorkRecord(b.libraryBefore);
                const t=original.templates.find(t=>t.templateId===e.templateId);
                const prop=original.properties.find(p=>p.propertyId===t?.propertyId);
                const g=next.find(g=>g.id===e.gigId);
                check(t&&prop&&!prop.archived&&g&&e.gigId!==e.templateId&&
                    typeof e.at==="string"&&Number.isFinite(Date.parse(e.at))&&new Date(e.at).toISOString()===e.at&&
                    library.normalizeCalendarDate(e.date)===e.date&&["overdue","due-today","due-soon"].includes(library.dueState(t,e.date)?.code)&&
                    same(original,JSON.parse(b.libraryBefore))&&same(old,gigApi.normalizeGigList(old))&&
                    same(next,gigApi.normalizeGigList(next))&&!old.some(g=>g.id===e.gigId)&&
                    same(next,[...old,g])&&g.routeIncluded===true&&g.workOrderId===""&&
                    g.source===t.source&&g.expectedPay===t.expectedPay&&g.notes===t.notes&&
                    g.dueDate===t.nextDueDate&&g.completedDate===null&&g.createdAt===e.at&&g.updatedAt===e.at,
                    "LOCAL_WRITER_BOUNDARY_INVALID");
                check(JSON.stringify(library.advanceTemplateDue(original,t.templateId,e.date,{now:e.at}))===b.libraryAfter,
                    "LOCAL_WRITER_BOUNDARY_INVALID");
                const prior=routes.normalizeRouteHistory(JSON.parse(b.before.history??"null"));
                check(b.before.history===null||JSON.stringify(prior)===b.before.history,
                    "LOCAL_WRITER_BOUNDARY_INVALID");
                const scratch={getItem:k=>k===keys.history?b.before.history:null};
                const expected=routes.prepareRouteHistoryWrite(scratch,
                    routes.setGigRouteMembership(prior,g,true),null,{timestamp:e.at});
                check(JSON.stringify(expected)===b.after.history&&same(prior.pending,expected.pending)&&
                    ["google","basic"].every(k=>expected[k]?.gigIdsByStopId?.[g.stopId]?.includes(g.id)),
                    "LOCAL_WRITER_BOUNDARY_INVALID");
                return;
            }
            if(b.kind==="compound-plan"){
                const old=JSON.parse(b.before.planning??"[]"),next=JSON.parse(b.after.planning);
                const history=JSON.parse(b.before.history??"null");
                const id=p=>p.kind+":"+p.workItemId;
                const owned=new Set((history?.activePlan?.workItems??[]).map(id));
                const same=(a,c)=>JSON.stringify(a)===JSON.stringify(c);
                check(Array.isArray(old)&&Array.isArray(next)&&
                    new Set(next.map(id)).size===next.length&&
                    old.every(p=>next.some(q=>id(q)===id(p)))&&
                    next.every(p=>{
                        const prior=old.find(q=>id(q)===id(p));
                        if(prior&&same(prior,p))return true;
                        if(!owned.has(id(p)))return false;
                        if(!prior)return p.serviceMinutes===null&&p.revision===1;
                        return same(p,{...prior,assignedDate:p.assignedDate,lockedDay:p.lockedDay,
                            revision:prior.revision+1,updatedAt:p.updatedAt});
                    }),"LOCAL_WRITER_BOUNDARY_INVALID");
                return;
            }
            const before=JSON.parse(b.before.gigs??"[]"),after=JSON.parse(b.after.gigs);
            const event=b.event,id=event.before?.id;
            const same=(a,c)=>JSON.stringify(a)===JSON.stringify(c);
            if(event.kind==="route"){
                check(Array.isArray(before)&&Array.isArray(after)&&before.length===after.length&&
                    before.every((g,i)=>same(after[i],g.routeIncluded?
                        {...g,routeIncluded:false,updatedAt:after[i]?.updatedAt}:g)&&
                        (!g.routeIncluded||typeof after[i]?.updatedAt==="string")),
                    "LOCAL_WRITER_BOUNDARY_INVALID");
                return;
            }
            check(id&&Array.isArray(before)&&Array.isArray(after)&&
                same(before.find(g=>g.id===id),event.before)&&
                same(after.find(g=>g.id===id)??null,event.after)&&
                same(before.filter(g=>g.id!==id),after.filter(g=>g.id!==id))&&
                (event.action==="delete"?event.after===null&&event.before.routeIncluded===true:
                    event.after?.id===id&&event.after.createdAt===event.before.createdAt&&
                    (event.action==="membership"?
                        event.before.stopId===event.after.stopId&&event.before.routeIncluded!==event.after.routeIncluded:
                        event.before.routeIncluded===true&&event.after.routeIncluded===true&&
                        event.before.stopId!==event.after.stopId)),
                "LOCAL_WRITER_BOUNDARY_INVALID");
        }
        function prepareCompound(gigs,history,event,{publishWholePlan=false}={}){
            if(!boundaryKey)return null;
            check(canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
            const before=rawWork(),after={...before,gigs,history};
            if(publishWholePlan)check(event.kind==="route"&&event.action==="clear-manual-work"&&
                globalThis.FMRRouteWorkClear.isWholePlanClear(JSON.parse(before.history??"null"),JSON.parse(history)),
                "LOCAL_WRITER_BOUNDARY_INVALID");
            // Reuse the same exact gig+history record. Explicit whole-plan
            // retirement may replace local-only route drift, but capture
            // must prove its acknowledged work basis before publication.
            const localOnly=readBoundary()?.kind==="local-only"&&!publishWholePlan;
            const b={version:1,kind:"compound-gig",before,after,event,...(localOnly?{localOnly:true}:{})};
            validateCompound(b);
            if(!publishWholePlan&&Object.keys(keys).every(f=>before[f]===after[f]))return null;
            writeBoundary(b);
            return b;
        }
        function preparePlan(planning,history){
            if(!boundaryKey)return null;
            check(canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
            const localOnly=readBoundary()?.kind==="local-only";
            const before=rawWork(),after={...before,planning,history};
            const b={version:1,kind:"compound-plan",before,after,event:{kind:"route",action:"day-assignment"},
                ...(localOnly?{localOnly:true}:{})};
            validateCompound(b);
            if(Object.keys(keys).every(f=>before[f]===after[f]))return null;
            writeBoundary(b);
            return b;
        }
        function prepareScheduled(gigs,history,libraryAfter,event){
            check(boundaryKey&&canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
            const old=readBoundary(),before=rawWork();
            const b={version:1,kind:"compound-scheduled",before,after:{...before,gigs,history},
                libraryBefore:storage.getItem(libraryKey),libraryAfter,event,localOnly:old?.kind==="local-only"};
            validateCompound(b);
            writeBoundary(b);
            return b;
        }
        function finishAddressDeletion(b,writers){
            verifyAddressDeletion(b);
            // Only called by the address owner after authenticated receipt
            // or tombstone verification. The journal is not authorization.
            return finishCompoundInternal(b,writers,true);
        }
        function finishCompound(b,writers){return finishCompoundInternal(b,writers);}
        function finishCompoundInternal(b,writers,confirmedDeletion=false){
            check(started&&owns()&&!blocked&&!running&&!permit&&
                JSON.stringify(readBoundary())===JSON.stringify(b),"LOCAL_WRITER_BOUNDARY_CHANGED");
            if(confirmedDeletion===true&&b.kind==="compound-address-delete")validateAddressDeletion(b);
            else validateCompound(b);
            check(boundaryState(b)!=="changed","LOCAL_WRITER_BOUNDARY_CHANGED");
            const scheduled=b.kind==="compound-scheduled";
            const fields=scheduled?["gigs","history","library"]:[b.kind==="compound-plan"?"planning":"gigs","history"];
            for(const field of fields){
                const key=field==="library"?libraryKey:keys[field];
                const after=field==="library"?b.libraryAfter:b.after[field];
                if(storage.getItem(key)===after)continue;
                check(boundaryState(b)!=="changed"&&typeof writers[field]==="function",
                    "LOCAL_WRITER_BOUNDARY_CHANGED");
                permit={key,serialized:after,used:false};
                try{
                    const result=writers[field]();
                    check(!result?.then&&permit.used&&storage.getItem(key)===after,
                        "LOCAL_WRITER_BOUNDARY_CHANGED");
                }finally{permit=null;}
            }
            check(boundaryState(b)==="committed","LOCAL_WRITER_BOUNDARY_CHANGED");
            // Local-only compound writes can finish without any shared
            // acknowledgment. Restore their original fence, never authorize
            // capture of the accumulated local divergence.
            if(b.localOnly===true&&!scheduled)clearBoundary(b);
        }
        function recoverLocalCompound(validIds){
            const b=readBoundary();
            if(!b?.localOnly||!["compound-gig","compound-plan"].includes(b.kind))return false;
            const routes=globalThis.FMRRouteHistory,gigs=globalThis.FMRGigContract,
                planning=globalThis.FMRWorkItemPlanning;
            const history=JSON.parse(b.after.history),rows=JSON.parse(b.after.gigs??"[]"),
                assignments=JSON.parse(b.after.planning??"[]");
            check(validIds instanceof Set&&
                JSON.stringify(routes.normalizeRouteHistory(history,validIds))===b.after.history&&
                JSON.stringify(gigs.normalizeGigList(rows,{validStopIds:validIds}))===JSON.stringify(rows)&&
                JSON.stringify(planning.normalizePlanningList(assignments))===JSON.stringify(assignments),
                "LOCAL_WRITER_BOUNDARY_CHANGED");
            finishCompound(b,{
                gigs:()=>gigs.writeGigs(storage,rows,validIds),
                planning:()=>planning.writePlanningRecords(storage,assignments),
                history:()=>routes.writeRouteHistory(storage,routes.markRestoreReplacement(history),validIds)
            });
            return true;
        }
        function boundaryState(b){
            if(["compound-gig","compound-plan","compound-scheduled","compound-address-delete"].includes(b?.kind)){
                const now=rawWork(),before={...b.before},after={...b.after};
                if(b.kind==="compound-scheduled"){
                    now.library=storage.getItem(libraryKey);
                    before.library=b.libraryBefore;after.library=b.libraryAfter;
                }
                const fields=Object.keys(now);
                if(fields.some(f=>now[f]!==before[f]&&now[f]!==after[f]))return "changed";
                if(fields.every(f=>now[f]===after[f]))return "committed";
                if(fields.every(f=>now[f]===before[f]))return "prepared";
                return "partial";
            }
            check(["route-slot","work-row"].includes(b?.kind),"LOCAL_WRITER_BOUNDARY_INVALID");
            const field=b.kind==="route-slot"?"history":b.field;
            const after=b.kind==="route-slot"?b.afterHistory:b.after;
            const now=rawWork();
            if(Object.keys(keys).some(f=>f!==field&&now[f]!==b.before[f]))return "changed";
            if(now[field]===after)return "committed";
            if(now[field]===b.before[field])return "prepared";
            return "changed";
        }
        function verifyScheduledCommit(b){
            check(b?.kind==="compound-scheduled"&&JSON.stringify(readBoundary())===JSON.stringify(b)&&
                boundaryState(b)==="committed","LOCAL_WRITER_BOUNDARY_CHANGED");
            validateCompound(b);
            return true;
        }
        function restoreLocalOnly(expected){
            check(owns()&&started&&expected?.kind==="route-slot"&&expected.localOnlyBefore===true&&
                JSON.stringify(readBoundary())===JSON.stringify(expected)&&
                ["prepared","committed"].includes(boundaryState(expected)),
                "LOCAL_WRITER_BOUNDARY_CHANGED");
            writeBoundary({version:1,kind:"local-only"});
        }
        function clearAddressDeletion(expected,{cancel=false}={}){
            check(owns()&&started&&expected?.kind==="compound-address-delete"&&
                JSON.stringify(readBoundary())===JSON.stringify(expected),"LOCAL_WRITER_BOUNDARY_CHANGED");
            validateAddressDeletion(expected);
            if(cancel)check(JSON.stringify(rawWork())===JSON.stringify(expected.before),"LOCAL_WRITER_BOUNDARY_CHANGED");
            storage.removeItem(boundaryKey);
            check(storage.getItem(boundaryKey)===null,"LOCAL_WRITER_BOUNDARY_INVALID");
        }
        function clearBoundary(expected){
            if(!boundaryKey||expected===null)return;
            check(owns()&&started&&JSON.stringify(readBoundary())===JSON.stringify(expected),
                "LOCAL_WRITER_BOUNDARY_CHANGED");
            check(expected.kind!=="compound-address-delete","LOCAL_WRITER_RECOVERY_REQUIRED");
            if(expected.kind==="compound-scheduled"){
                verifyScheduledCommit(expected);
                if(expected.localOnly){writeBoundary({version:1,kind:"local-only"});return;}
            }
            if(expected.localOnly===true&&["compound-gig","compound-plan"].includes(expected.kind)){
                check(boundaryState(expected)==="committed","LOCAL_WRITER_BOUNDARY_CHANGED");
                validateCompound(expected);
                writeBoundary({version:1,kind:"local-only"});
                return;
            }
            storage.removeItem(boundaryKey);
            check(storage.getItem(boundaryKey)===null,"LOCAL_WRITER_BOUNDARY_INVALID");
        }

        function beginCapture(){
            check(available(),"LOCAL_WRITER_CAPTURE_PENDING");
            capturing=true;
            let released=false;
            return ()=>{
                if(released)return;
                released=true;
                capturing=false;
            };
        }

        function writeProjection(field,fn){
            check(started&&owns()&&running&&!permit&&
                Object.hasOwn(keys,field),
                "LOCAL_WRITER_PROJECTION");

            permit={key:keys[field],used:false};

            try{
                const result=fn();
                check(permit.used&&!result?.then,
                    "LOCAL_WRITER_PROJECTION");
                return result;
            }finally{
                permit=null;
            }
        }

        async function runProjection(fn,addressDeletion=null){
            const b=readBoundary();
            check(b?.kind!=="compound-scheduled"&&
                (b?.kind!=="compound-address-delete"||JSON.stringify(b)===JSON.stringify(addressDeletion))&&
                !(b?.localOnly===true&&["compound-gig","compound-plan"].includes(b.kind)),
                "LOCAL_WRITER_RECOVERY_REQUIRED");
            check(started&&owns()&&!running&&!capturing,
                "LOCAL_WRITER_NOT_OWNER");

            running=true;
            blocked=true;

            try{
                return await fn();
            }finally{
                await refresh();
                running=false;
            }
        }

        function dispose(){
            closed=true;
            blocked=true;
        }

        return Object.freeze({
            start,canWrite,assertWrite,beginCapture,
            readBoundary,markLocalOnly,prepareRouteWrite,prepareRowWrite,prepareCompound,preparePlan,prepareScheduled,...(ORIGINATE_ADDRESS_DELETION?{prepareAddressDeletion}:{}),verifyAddressDeletion,readAddressDeletionWork:rawWork,finishAddressDeletion,clearAddressDeletion,assertLibraryWrite,finishCompound,recoverLocalCompound,boundaryState,verifyScheduledCommit,clearBoundary,restoreLocalOnly,
            runProjection,writeProjection,dispose
        });
    }

    return Object.freeze({createWriterGate,scopedKeys,prepareLocalWriter,verifyRestoreBoundary});
});
