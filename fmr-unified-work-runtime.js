(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-device-route-sync.js"):root.FMRDeviceRouteSync,
        node?require("./fmr-local-work-projection.js"):root.FMRLocalWorkProjection,
        node?require("./route-history.js"):root.FMRRouteHistory,
        node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-gig-membership.js"):root.FMRGigMembership,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync,
        node?require("./fmr-portable-route-state.js"):root.FMRPortableRouteState,
        node?require("./route-work-clear.js"):root.FMRRouteWorkClear);
    if(node)module.exports=api;else root.FMRUnifiedWorkRuntime=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(device,local,routes,work,membership,independent,portable,clear){
    "use strict";
    // One opt-in device state/lock, shared with the inactive route-only
    // controller. Modes cannot coexist or silently migrate pending work.
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(v,c="UNIFIED_WORK_REVIEW")=>{if(!v)throw Object.assign(Error(c),{code:c});};
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const copy=v=>JSON.parse(JSON.stringify(v));
    const hash=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
    const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
    const rev=v=>Number.isSafeInteger(v)&&v>=0;
    const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?
        Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
    const semantic=(a,b)=>equal(stable(a),stable(b));
    const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).length,MAX=1024*1024;
    function createUnifiedWorkRuntime({scope,addressController,transport,store,locks,crypto,routeStorage,gigOwner,planningOwner,
        canProject,canUseLocal=null,isConnected=null,timingContextForDay=null,writerGate=null,
        refreshPresentation=null}={}){
        check(exact(scope,["environment","workspaceId","subject","deviceId"])&&scope.environment==="candidate"&&
            typeof addressController?.withVerifiedRouteMapping==="function"&&typeof transport?.read==="function"&&
            typeof canProject==="function","UNIFIED_WORK_CONFIG");
        scope=Object.freeze({...scope});
        const outbound=canUseLocal!==null||isConnected!==null;
        if(outbound)check(typeof canUseLocal==="function"&&typeof isConnected==="function"&&uuid(scope.deviceId)&&
            typeof crypto?.randomUUID==="function"&&typeof crypto?.subtle?.digest==="function"&&
            typeof transport.prepareIntent==="function"&&
            typeof transport.save==="function"&&
            typeof store?.replacePair==="function","UNIFIED_WORK_CONFIG");
        const key="active-route-device:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        const journalKey="active-route-local-work:"+JSON.stringify(
            Object.fromEntries(["environment","workspaceId","subject","deviceId"].map(k=>[k,scope[k]]))
        );
        const allowed=()=>{if(outbound)check(canUseLocal()===true,"ROUTE_DEVICE_DENIED");};
        const online=()=>{allowed();if(outbound)check(isConnected()===true,"ROUTE_DEVICE_OFFLINE");};
        const serial=fn=>locks.request("fnr-active-route:"+key,{mode:"exclusive"},async()=>{allowed();return fn();});
        async function digest(v){
            const result=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(stable(v))));
            return Array.from(new Uint8Array(result),x=>x.toString(16).padStart(2,"0")).join("");
        }
        const validBase=b=>exact(b,["epoch","revision","digest","token"])&&uuid(b.epoch)&&rev(b.revision)&&hash(b.digest)&&hash(b.token);
        function receiptValid(r,o){
            return exact(r,["receipt","digest"])&&hash(r.digest)&&exact(r.receipt,["operationId","revision","outcome"])&&
                r.receipt.operationId===o.operationId&&(r.receipt.outcome==="unchanged"&&r.receipt.revision===o.baseRevision||
                    ["committed","replay"].includes(r.receipt.outcome)&&r.receipt.revision===o.baseRevision+1);
        }
        function snapshot(){
            allowed();check(canProject()===true&&gigOwner.canProjectSyncGigs()===true,"LOCAL_WORK_BUSY");
            const raw=routeStorage.getItem(routes.STORAGE_KEY);
            const history=raw===null?copy(routes.normalizeRouteHistory(null)):JSON.parse(raw);
            check(equal(history,copy(routes.normalizeRouteHistory(history))),"LOCAL_WORK_HISTORY");
            return {history,gigs:copy(gigOwner.readSyncGigs()),planning:copy(planningOwner.readSyncPlanning())};
        }
        const boundary=()=>writerGate?.readBoundary?.()??null;
        function requireNoBoundary(){
            check(boundary()===null,"ROUTE_DEVICE_LOCAL_BOUNDARY");
        }
        function boundaryBefore(b){
            return {
                history:b.before.history===null?copy(routes.normalizeRouteHistory(null)):JSON.parse(b.before.history),
                gigs:b.before.gigs===null?[]:JSON.parse(b.before.gigs),
                planning:b.before.planning===null?[]:JSON.parse(b.before.planning)
            };
        }
        async function remote(mapping,{retire=false,observed=null,unchangedBase=null}={}){
            online();
            let r;
            try{r=observed??await transport.read();}
            catch(error){
                if(retire!==true||error?.code!=="ROUTE_SYNC_REFERENCE_CONFLICT"||
                    typeof transport.retireDeletedReferences!=="function")throw error;
                online();
                await transport.retireDeletedReferences();
                online();
                r=await transport.read();
            }
            const record=r?.record,b=r?.base;
            online();
            check(exact(record,["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload"])&&
                record.schemaVersion===1&&record.workspaceId===scope.workspaceId&&record.subject===scope.subject&&
                record.addressEpoch===mapping.workspaceEpoch&&validBase(b)&&
                b.epoch===record.epoch&&b.revision===record.revision&&b.digest===r.digest,
                "UNIFIED_WORK_TARGET");
            check(Object.hasOwn(record.payload,"work")||
                record.payload.history.activePlan===null&&record.payload.history.pending===null,
                "UNIFIED_WORK_LEGACY_REVIEW");
            // An exact acknowledged base can prove an outbound invalidation
            // without rehydrating its obsolete schedule. New targets still
            // require the full portable timing validation.
            let projected;
            if(unchangedBase&&semantic(b,unchangedBase)){
                const {timing:rows,...plain}=record.payload;
                if(rows!==undefined)portable.validate(record.payload);
                projected=device.toLocalState(plain,mapping);
            }else projected=await portable.project(record.payload,mapping,timingContextForDay,crypto);
            // A recovered work identity can be exact while its corrected pin
            // is still awaiting ordinary projection. Never validate a timed
            // Day against the old pin instead of the confirmed shared pin.
            const deferredPins=mappingEvidence.get(mapping)?.deferredPins;
            if(deferredPins?.length)check(!record.payload.timing?.some(row=>
                record.payload.history.activePlan?.days.find(day=>day.dayId===row.dayId)
                    ?.google?.routeIds.some(id=>deferredPins.includes(id))),"ROUTE_TIMING_STALE");
            const target={...projected,base:{epoch:b.epoch,revision:b.revision,digest:b.digest}};
            return {target,base:copy(b),payload:copy(record.payload)};
        }
        const MAX_TAIL=63, DRAIN_LIMIT=16;
        function orderedWork(gigs,planning){
            return {
                gigs:[...gigs].sort((a,b)=>a.id.localeCompare(b.id)),
                planning:[...planning].sort((a,b)=>
                    (a.kind+":"+a.workItemId).localeCompare(b.kind+":"+b.workItemId))
            };
        }
        async function localEvidence(current){
            return {historyDigest:await digest(current.history),
                workDigest:await digest(orderedWork(current.gigs,current.planning))};
        }
        function evidenceValid(v){
            return exact(v,["historyDigest","workDigest"])&&
                hash(v.historyDigest)&&hash(v.workDigest);
        }
        function checksum(p){
            return {operation:p.operation,localDigest:p.localDigest,expectedDigest:p.expectedDigest,
                ...(Object.hasOwn(p,"localWorkDigest")?{localWorkDigest:p.localWorkDigest}:{}),
                ...(Object.hasOwn(p,"localEvidence")?{localEvidence:p.localEvidence}:{})};
        }
        async function validatePending(p,base,tail=false){
            const o=p?.operation;
            check(exact(p,["operation","localDigest","expectedDigest","intentDigest","proof","receipt",
                    ...(Object.hasOwn(p,"localWorkDigest")?["localWorkDigest"]:[]),
                    ...(Object.hasOwn(p,"localEvidence")?["localEvidence"]:[])])&&
                (!Object.hasOwn(p,"localWorkDigest")||hash(p.localWorkDigest))&&
                (!Object.hasOwn(p,"localEvidence")||evidenceValid(p.localEvidence))&&
                hash(p.localDigest)&&hash(p.expectedDigest)&&hash(p.intentDigest)&&o?.schemaVersion===1&&
                o.epoch===base.epoch&&o.baseRevision===base.revision&&typeof o.operationId==="string"&&
                o.operationId.startsWith(o.baseRevision+":")&&uuid(o.operationId.slice(String(o.baseRevision).length+1))&&
                bytes(o)<=MAX&&await digest(checksum(p))===p.intentDigest&&
                (p.proof===null||!tail&&exact(p.proof,["base","intent"])&&equal(p.proof.base,base)&&hash(p.proof.intent))&&
                (p.receipt===null||!tail&&p.proof!==null&&receiptValid(p.receipt,o))&&
                (!tail||evidenceValid(p.localEvidence)),"UNIFIED_WORK_STATE");
        }
        async function state(){
            const s=await store.read(key);
            if(s===null)return null;
            check(exact(s,["version","base","addressEpoch","payload","payloadDigest","localDigest","pending",
                    ...(Object.hasOwn(s,"tail")?["tail"]:[]),
                    ...(Object.hasOwn(s,"retirementBasis")?["retirementBasis"]:[])])&&
                s.version===2&&validBase(s.base)&&uuid(s.addressEpoch)&&hash(s.payloadDigest)&&hash(s.localDigest)&&
                bytes(s)<=3*MAX&&await digest(s.payload)===s.payloadDigest&&
                (!Object.hasOwn(s,"tail")||Array.isArray(s.tail)&&s.tail.length>0&&
                    s.tail.length<=MAX_TAIL&&s.pending!==null),"UNIFIED_WORK_STATE");
            if(s.pending)await validatePending(s.pending,s.base);
            if(s.tail)await queueTip(s);
            return s;
        }
        async function persist(s){allowed();check(bytes(s)<=3*MAX,"UNIFIED_WORK_LIMIT");await store.replace(key,copy(s));}
        async function acknowledgment(r,m,localDigest){
            const next={
                version:2,
                base:r.base,
                addressEpoch:m.workspaceEpoch,
                payload:r.payload,
                payloadDigest:await digest(r.payload),
                localDigest,
                pending:null
            };
            // Retain only current acknowledged identity/order metadata.
            // The payload and localDigest already bind the prior work.
            // No second route snapshot or history is stored.
            const current=snapshot();
            if(await digest(current)===localDigest){
                const generations=new Map(Object.entries(r.payload.generations));
                for(const row of r.payload.independentGigs??[])
                    generations.set(row.gig.stopId,row.generation);
                const basis={
                    references:copy(m.references.filter(ref=>generations.get(ref.serverId)===ref.generation)),
                    gigIds:current.gigs.map(g=>g.id)
                };
                if(basis.references.length===generations.size&&
                    bytes({...next,retirementBasis:basis})<=3*MAX)
                    next.retirementBasis=basis;
            }
            return next;
        }

        async function acknowledge(r,m,localDigest){
            await persist(await acknowledgment(r,m,localDigest));
        }

        async function commitProjection(journal,m){
            const s=await state();
            const r=await remote(m);
            const basis=await conflictBase(s,r,m);

            check(equal(
                reviewedTarget(basis,r,m),journal.target
            ),"LOCAL_WORK_TARGET_CHANGED");

            const next=await acknowledgment(
                r,m,await digest(journal.snapshot)
            );

            check(bytes(next)<=3*MAX,
                "UNIFIED_WORK_LIMIT");

            online();

            check(semantic(snapshot(),journal.snapshot),
                "UNIFIED_WORK_LOCAL_CHANGED");

            if(refreshPresentation!==null){
                check(refreshPresentation(copy(journal.snapshot.history))===true,
                    "LOCAL_WORK_PRESENTATION");
                check(semantic(snapshot(),journal.snapshot),"UNIFIED_WORK_LOCAL_CHANGED");
            }

            // Both records use the existing IndexedDB object store.
            // Neither may be committed independently.
            const b=boundary();
            await store.replacePair(
                key,copy(next),journal.journalKey,null
            );
            if(b?.kind==="compound-address-delete")writerGate.clearAddressDeletion(b);
            else if(b)writerGate.clearBoundary(b);
        }
        function progress(s,r,m){
            if(s)check(s.addressEpoch===m.workspaceEpoch&&r.base.epoch===s.base.epoch&&r.base.revision>=s.base.revision&&
                (r.base.revision!==s.base.revision||r.base.digest===s.base.digest),"ROUTE_DEVICE_REMOTE_CHANGED");
        }
        async function expectedPayload(s,p){
            const o=p.operation;
            let expected;

            if(Object.hasOwn(o,"gigIntent")){
                const i=o.gigIntent;
                const generations=Object.fromEntries(
                    [i.before,i.after].filter(Boolean)
                        .map(row=>[row.gig.stopId,row.generation])
                );
                const protectedGigIds=new Set(
                    [...work.refs(s.payload.history).values()]
                        .filter(ref=>ref.kind==="gig")
                        .map(ref=>ref.workItemId)
                );
                const result=independent.prepare({
                    addressEpoch:s.addressEpoch,
                    revision:s.base.revision,
                    gigs:s.payload.independentGigs??[]
                },i,{
                    addressEpoch:s.addressEpoch,
                    generations,protectedGigIds,
                    approvedDeletion:i.kind==="delete"
                });
                expected={
                    ...s.payload,
                    independentGigs:result.gigs
                };
            }else{
                const rows=membership.apply(
                    s.payload,o.payload,o.transfers??[]
                );
                expected={
                    ...o.payload,
                    ...(rows.length||
                        Object.hasOwn(s.payload,"independentGigs")||
                        o.transfers?.some(t=>t.direction==="delete")
                        ?{independentGigs:rows}:{})
                };
            }

            check(await digest(expected)===p.expectedDigest,
                "ROUTE_DEVICE_RECEIPT");
            return expected;
        }
        async function queueTip(s){
            let tip=s;
            const ids=new Set();
            for(const [i,p] of [s.pending,...(s.tail??[])].entries()){
                if(!p)break;
                if(i)await validatePending(p,tip.base,true);
                check(!ids.has(p.operation.operationId),"UNIFIED_WORK_STATE");
                ids.add(p.operation.operationId);
                const payload=await expectedPayload(tip,p);
                const revision=tip.base.revision+(semantic(payload,tip.payload)?0:1);
                check(rev(revision)&&(!p.receipt||p.receipt.receipt.revision===revision),
                    "ROUTE_DEVICE_RECEIPT");
                tip={...tip,base:{epoch:tip.base.epoch,revision},payload,pending:null};
            }
            return tip;
        }
        // Establish exact acknowledged basis for conflict review.
        // Never infer success from equality with current remote contents.
        async function conflictBase(s,r,m){
            progress(s,r,m);
            if(!s?.pending)return s;
            const p=s.pending;
            // A verified newer retirement makes an old route-only request
            // stale even if its response was lost. Mixed and same-plan work
            // must still establish the original receipt.
            if(p.proof!==null&&p.receipt===null)
                check(retirementTarget(s,r)&&await routeOnlyQueue(s,true),"ROUTE_DEVICE_UNCONFIRMED");
            if(!p.receipt)return s;
            const expected=await expectedPayload(s,p);
            const receipt=p.receipt;
            const basis={
                ...s,
                payload:expected,
                base:{
                    epoch:s.base.epoch,
                    revision:receipt.receipt.revision,
                    digest:receipt.digest
                }
            };

            progress(basis,r,m);
            return basis;
        }

        const mappingEvidence=new WeakMap();
        function reviewedTarget(s,r,m){
            const evidence=mappingEvidence.get(m);
            progress(s,r,m);
            const prior=s?.payload.independentGigs??[];
            const priorRouted=(s?.payload.work?.gigs??[]).map(gig=>({
                gig,generation:s.payload.generations[gig.stopId],
                planning:s.payload.work.planning.find(p=>p.kind==="gig"&&p.workItemId===gig.id)??null
            }));
            if((!prior.length&&!priorRouted.length)||r.base.revision===s.base.revision)
                return r.target;

            check(!prior.length||Object.hasOwn(r.payload,"independentGigs"),
                "GIG_SYNC_DELETE_REVIEW");

            const present=new Set([
                ...(r.payload.independentGigs??[]).map(row=>row.gig.id),
                ...[...work.refs(r.payload.history).values()]
                    .filter(ref=>ref.kind==="gig")
                    .map(ref=>ref.workItemId)
            ]);

            const missingRouted=priorRouted.filter(row=>!present.has(row.gig.id));
            const retired=row=>evidence?.retired?.some(t=>
                t.serverId===row.gig.stopId&&t.generation===row.generation);
            // Canonical address retirement has already been handled by the
            // permanent address owner. A surviving local occurrence must
            // not be ignored merely because its old mapping is missing.
            const retiredLocally=row=>retired(row)&&
                !snapshot().gigs.some(g=>g.id===row.gig.id);
            check(!missingRouted.length||Object.hasOwn(r.payload,"independentGigs")||
                missingRouted.every(retiredLocally),"GIG_SYNC_DELETE_REVIEW");
            const mapDeleted=rows=>rows.filter(row=>!present.has(row.gig.id)).flatMap(row=>{
                const ref=m.references.find(ref=>
                    ref.serverId===row.gig.stopId&&ref.generation===row.generation);
                if(!ref&&retiredLocally(row))return [];
                check(ref,"ROUTE_DEVICE_GENERATION");
                return [{...copy(row),gig:{...row.gig,stopId:ref.localId}}];
            });
            const deleted=mapDeleted(prior),deletedRouted=mapDeleted(missingRouted);
            const moved=[];
            for(const old of prior){
                const next=(r.payload.independentGigs??[]).find(row=>row.gig.id===old.gig.id);
                if(!next||old.gig.stopId===next.gig.stopId)continue;
                const from=m.references.find(ref=>ref.serverId===old.gig.stopId&&ref.generation===old.generation);
                const to=m.references.find(ref=>ref.serverId===next.gig.stopId&&ref.generation===next.generation);
                check(from&&to&&old.gig.createdAt===next.gig.createdAt,
                    "GIG_SYNC_IDENTITY");
                moved.push({...copy(old),gig:{...old.gig,stopId:from.localId}});
            }
            const routedMoved=[];
            for(const old of priorRouted){
                const next=r.payload.work?.gigs.find(g=>g.id===old.gig.id);
                if(!next||old.gig.stopId===next.stopId)continue;
                const from=m.references.find(ref=>ref.serverId===old.gig.stopId&&ref.generation===old.generation);
                const to=m.references.find(ref=>ref.serverId===next.stopId&&ref.generation===r.payload.generations[next.stopId]);
                check(from&&to&&old.gig.createdAt===next.createdAt,"GIG_SYNC_IDENTITY");
                routedMoved.push({...copy(old),gig:{...old.gig,stopId:from.localId}});
            }
            return {...r.target,
                ...(routedMoved.length?{movedRoutedGigs:routedMoved}:{}),
                ...(moved.length?{movedIndependentGigs:moved}:{}),
                ...(deleted.length?{deletedIndependentGigs:deleted}:{}),
                ...(deletedRouted.length?{deletedRoutedGigs:deletedRouted}:{})};
        }

        function withProjection(fn,connected=true,combined=false,locationPending=false,addressDeletion=false,recoveryPins=false){
            return serial(async()=>{
                if(connected)online();
                // Single use under the address owner's lock. Later target
                // confirmation and recovery always read fresh.
                let observed=null;
                const readFresh=combined&&connected&&outbound&&!boundary()&&
                    typeof transport.readCombined==="function"?async()=>{
                    let pair;
                    try{pair=await transport.readCombined();}
                    catch(error){
                        // Old server or canonical retirement: retain the
                        // original independently authorized read path.
                        if(error?.statusCode===404||error?.code==="ROUTE_SYNC_REFERENCE_CONFLICT")return null;
                        throw error;
                    }
                    online();
                    check(exact(pair,["route","shared"])&&rev(pair.shared?.record?.revision)&&
                        pair.route?.addressRevision===pair.shared.record.revision&&
                        pair.route?.record?.addressEpoch===pair.shared.record.epoch,"UNIFIED_WORK_TARGET");
                    observed=pair.route;
                    return pair.shared;
                }:null;
                const recoveringPins=recoveryPins&&outbound&&connected&&!boundary()&&await store.read(journalKey)!==null;
                return addressController.withVerifiedRouteMapping({
                    online:connected,...(outbound&&connected?{allowDisplayPending:true,allowUnrelated:true}:{}),
                    ...(recoveringPins?{recoveryPins:true}:{}),
                    ...(!connected&&locationPending?{allowLocationPending:true}:{}),
                    ...(readFresh?{readFresh}:{})
                },async (mapping,evidence)=>{
                if(evidence)mappingEvidence.set(mapping,evidence);
                check(canProject()===true,"LOCAL_WORK_BUSY");
                const projection=local.createProjection({scope,store,locks,crypto,routeStorage,gigOwner,planningOwner,
                    canProject:()=>{allowed();return canProject()===true;},
                    validIds:()=>new Set(mapping.references.map(r=>r.localId)),
                    verifyTarget:async expected=>{
                        const s=outbound?await state():null;
                        const r=await remote(mapping);
                        const basis=await conflictBase(s,r,mapping);
                        return equal(
                            reviewedTarget(basis,r,mapping),expected
                        );
                    },returnSnapshot:outbound,writerGate,
                    addressDeletion:addressDeletion&&boundary()?.kind==="compound-address-delete"?boundary():null,
                    commitProjection:outbound
                        ?journal=>commitProjection(journal,mapping)
                        :null});
                    return fn(projection,mapping,observed);
                });
            });
        }
        async function noPending(p){
            const s=await state();check(!s?.pending,"ROUTE_DEVICE_PENDING");
            check(!await p.pending(),"LOCAL_WORK_PENDING");return s;
        }
        function inspect(){
            return withProjection(async(p,m)=>{
                const s=outbound?await noPending(p):null,r=await remote(m);progress(s,r,m);
                return p.inspect(reviewedTarget(s,r,m));
            });
        }
        // A tombstone is evidence of canonical retirement, not permission
        // to acknowledge arbitrary local differences. Reconstruct the
        // exact acknowledged local work using only its saved identity
        // mapping, ordered gig IDs, retained rows and prior shared payload.
        // Accept only the same removal the existing address owner performs.
        async function verifiedRetirementPrior(s,r,m,current){
            const basis=s.retirementBasis,tombs=mappingEvidence.get(m)?.retired;
            if(!exact(basis,["references","gigIds"])||!Array.isArray(basis.references)||
                !Array.isArray(basis.gigIds)||!Array.isArray(tombs)||
                r.base.revision<=s.base.revision||typeof clear?.removeSelectedStops!=="function")
                return null;
            try{
                const retired=basis.references.filter(ref=>tombs.some(t=>
                    t.serverId===ref.serverId&&t.generation===ref.generation)&&
                    !m.references.some(v=>v.localId===ref.localId||
                        v.serverId===ref.serverId&&v.generation===ref.generation)&&
                    r.payload.generations[ref.serverId]!==ref.generation&&
                    !(r.payload.independentGigs??[]).some(row=>
                        row.gig.stopId===ref.serverId&&row.generation===ref.generation));
                if(!retired.length||!basis.references.every(ref=>retired.includes(ref)||
                    m.references.some(v=>semantic(v,ref))))return null;
                const ids=new Set(retired.map(ref=>ref.localId));
                if(current.gigs.some(g=>ids.has(g.stopId)))return null;
                const prior=await portable.project(s.payload,{
                    workspaceEpoch:m.workspaceEpoch,references:basis.references
                },timingContextForDay,crypto);
                const known=new Map([...prior.work.gigs,
                    ...(prior.independentGigs??[]).map(row=>row.gig)]
                    .filter(g=>ids.has(g.stopId)).map(g=>[g.id,g]));
                const surviving=new Map(current.gigs.map(g=>[g.id,g]));
                const oldGigs=basis.gigIds.map(id=>surviving.get(id)??known.get(id));
                if(oldGigs.some(g=>!g)||!semantic(oldGigs.filter(g=>!ids.has(g.stopId)),current.gigs))
                    return null;
                const before={history:prior.history,gigs:oldGigs,planning:current.planning};
                if(await digest(before)!==s.localDigest)return null;
                const expected=clear.removeSelectedStops(prior.history,[...ids],
                    current.history.activePlan?.updatedAt??"1970-01-01T00:00:00.000Z");
                if(!semantic(expected,current.history))return null;
                return prior;
            }catch{
                // Old records, missing mappings, timing or locally retained
                // work that cannot be proven continue to require review.
                return null;
            }
        }

        async function automaticReview(p,s,r,m,current,retirementPrior=null){
            check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
            const target=reviewedTarget(s,r,m);
            const review=await p.inspect(target);
            // Prior work is used only for identity and exact row comparison.
            // Validate the acknowledged timing shape without rebuilding its
            // schedule against inputs that may have legitimately changed.
            let prior=retirementPrior;
            if(!prior){
                const {timing:rows,...plain}=s.payload;
                if(rows!==undefined)portable.validate(s.payload);
                prior=device.toLocalState(plain,m);
            }
            const knownGigs=new Map(prior.work.gigs.map(g=>[g.id,g]));
            const knownPlans=new Map(prior.work.planning.map(v=>
                [v.kind+":"+v.workItemId,v]));
            for(const row of prior.independentGigs??[]){
                knownGigs.set(row.gig.id,row.gig);
                if(row.planning)knownPlans.set("gig:"+row.gig.id,row.planning);
            }
            // An acknowledged device may still contain local-only records.
            // A matching identity newly arriving from another device does
            // not authorize overwriting those records.
            for(const d of review.differences){
                if(d.local===null)continue;
                const plans=d.kind==="planning"||d.kind==="independentPlanning";
                const previous=(plans?knownPlans:knownGigs).get(d.key);
                check(previous&&semantic(previous,d.local),
                    "ROUTE_DEVICE_LOCAL_ONLY_REVIEW");
            }
            check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
            return review;
        }

        // A confirmed fresh workbook start replaces the old plan. Prove the
        // exact acknowledged work first, then allow only derived invalidations
        // and monotonic bookkeeping on that superseded plan. Never mask a
        // changed stop, order, assignment, completion, gig, or planning row.
        // A known workbook planning row that belongs exclusively to the
        // retired plan need not block replacement. Reconstruct the exact
        // acknowledged digest using its prior value, but leave the real
        // local row untouched. Never do this for gigs or incoming work.
        async function matchesReplacementBasis(acknowledged,prior,current,targetHistory){
            const baseline={...current,history:prior.history};
            if(await digest(baseline)===acknowledged)return true;
            const incoming=work.refs(targetHistory);
            const old=new Map(prior.work.planning.filter(p=>p.kind==="workbook")
                .map(p=>["workbook:"+p.workItemId,p]));
            const planning=current.planning.map(p=>{
                const key=p.kind+":"+p.workItemId;
                return !incoming.has(key)&&old.has(key)?old.get(key):p;
            });
            return await digest({...baseline,planning})===acknowledged;
        }
        async function verifiedReceivedPreview(s,r,m,current,retire=false){
            const pending=current.history.pending;
            if(!pending||r.base.revision<=s.base.revision)return false;
            try{
                const target=r.target.history,replacement=retirementTarget(s,r);
                if(retire&&replacement){
                    const localPlan=current.history.activePlan;
                    // A different, locally started plan is not merely a
                    // retired preview unless its export is strictly older.
                    if(localPlan&&localPlan.planId!==s.payload.history.activePlan?.planId&&
                        localPlan.planId!==target.activePlan?.planId&&!emptyActive(current.history)){
                        const stamp=localPlan.days.flatMap(d=>[d.google?.sourceUpdatedAt,d.basic?.sourceUpdatedAt])
                            .filter(Boolean).sort().at(-1);
                        if(!stamp||routes.workbookRouteRelation(target,stamp)!=="older")return false;
                    }
                    if(routes.workbookRouteRelation(target,pending.sourceUpdatedAt)==="older")return true;
                }else{
                    // Without a local-only marker or verified retirement
                    // context, keep the existing protection for unrecorded
                    // local changes. Derived timing and old-plan metadata
                    // can be reconstructed here, not in a separate recovery.
                    const {timing:_timing,...plain}=s.payload;
                    const priorHistory=device.toLocalState(plain,m).history;
                    if(await digest({...current,history:{...current.history,pending:priorHistory.pending}})!==s.localDigest){
                        if(!replacement||target.pending!==null)return false;
                        const prior=await portable.project(s.payload,m,timingContextForDay,crypto);
                        if(!await matchesReplacementBasis(s.localDigest,prior,current,target))return false;
                        const p=copy(prior.history.activePlan),next=current.history.activePlan;
                        if(!p||!next||p.planId!==next.planId||p.days.length!==next.days.length)return false;
                        const bookkeeping=(a,b)=>{
                            if(!rev(b.revision)||b.revision<a.revision||
                                !Number.isFinite(Date.parse(b.updatedAt))||
                                Date.parse(b.updatedAt)<Date.parse(a.updatedAt))return false;
                            a.revision=b.revision;a.updatedAt=b.updatedAt;
                            return true;
                        };
                        if(!bookkeeping(p,next))return false;
                        for(const [i,day] of p.days.entries()){
                            const localDay=next.days[i];
                            if(day.dayId!==localDay.dayId||!bookkeeping(day,localDay))return false;
                            for(const slot of ["google","basic"]){
                                if(day[slot]?.routeIds.length&&localDay[slot]?.optimizationStatus==="not_optimized"&&
                                    localDay[slot].schedule===null)
                                    day[slot]={...day[slot],optimizationStatus:"not_optimized",schedule:null};
                            }
                        }
                        if(!semantic(p,next))return false;
                    }
                }
                if(semantic(target.pending,pending))return true;
                if(!replacement){
                    // A same-plan addition may already have been inserted or
                    // completed remotely. Only the acknowledged preview may
                    // be retired; receive the authoritative plan, never insert it again.
                    const plan=current.history.activePlan;
                    const day=target.activePlan?.days.find(d=>d.dayId===plan?.activeDayId);
                    if(!pending.routeAddition||target.pending!==null||!plan||
                        target.activePlan?.planId!==plan.planId||
                        day?.google?.sourceUpdatedAt!==pending.sourceUpdatedAt)return false;
                    const history=routes.normalizeRouteHistory(current.history);
                    return pending.routeIds.every(stopId=>{
                        const addition=routes.workbookAdditionForStop(history,stopId);
                        return addition&&addition.ids.every(id=>
                            (day.google.orderIdsByStopId[stopId]??[]).includes(id)||
                            (day.completedWorkItems??[]).some(w=>
                                w.kind==="workbook"&&w.workItemId===id&&w.stopId===stopId));
                    });
                }
                const day=target.activePlan?.days?.[0];
                if(target.pending!==null||target.activePlan?.days.length!==1||!day||
                    (pending.planningDate&&day.dayContext?.routeDate!==pending.planningDate))return false;
                // A receiver may miss the initial publication and see an
                // already completed stop. Prove exact workbook identities
                // from the temporary completion records, never resurrect it.
                const completed=(day.completedWorkItems??[]).filter(w=>w.kind==="workbook");
                const expectedOrders=new Map();
                for(const [stopId,ids] of Object.entries(pending.orderIdsByStopId))
                    for(const id of ids){
                        if(expectedOrders.has(id))return false;
                        expectedOrders.set(id,stopId);
                    }
                const planOrders=target.activePlan.workItems.filter(w=>w.kind==="workbook");
                const matches=w=>expectedOrders.get(w.workItemId)===w.stopId;
                if(planOrders.length!==expectedOrders.size||
                    new Set(planOrders.map(w=>w.workItemId)).size!==expectedOrders.size||
                    !planOrders.every(matches)||!completed.every(matches))return false;
                const completedIds=new Set(completed.map(w=>w.workItemId));
                const completedStandalone=new Set((day.completedStandaloneStops??[]).map(w=>w.stopId));
                const completedStops=new Set(pending.routeIds.filter(stopId=>{
                    const ids=pending.orderIdsByStopId[stopId]??[];
                    return ids.length?ids.every(id=>completedIds.has(id)):completedStandalone.has(stopId);
                }));
                // A partial exact-work completion must not hide a changed
                // assignment at a physical stop.
                if(completed.some(w=>!completedStops.has(w.stopId)))return false;
                const remaining=pending.routeIds.filter(id=>!completedStops.has(id));
                const remainingMap=map=>Object.fromEntries(
                    Object.entries(map).filter(([id])=>!completedStops.has(id)));
                return [day.google,day.basic].every(slot=>slot&&
                    slot.sourceUpdatedAt===pending.sourceUpdatedAt&&
                    semantic(slot.orderIdsByStopId,remainingMap(pending.orderIdsByStopId))&&
                    semantic(slot.workbookPayByStopId,remainingMap(pending.workbookPayByStopId))&&
                    semantic(slot.routeIds.filter(id=>pending.routeIds.includes(id)).sort(),[...remaining].sort())&&
                    slot.routeIds.every(id=>pending.routeIds.includes(id)||
                        (slot.gigIdsByStopId?.[id]??[]).length>0));
            }catch{return false;}
        }
        async function verifiedSupersededRouteBoundary(s,r,m,current,b){
            if(b?.kind!=="route-slot"||r.base.revision<=s.base.revision||
                r.target.history.pending!==null||!r.target.history.activePlan||
                r.target.history.activePlan.planId===current.history.activePlan?.planId)
                return false;
            try{
                const before=boundaryBefore(b);
                // A route-slot boundary contains only temporary route state.
                // Its before-image must be the acknowledged state, allowing
                // only the existing superseded-workbook planning exception;
                // independent gigs and any other work remain exact.
                if(writerGate.boundaryState(b)==="changed")return false;
                if(await digest(before)===s.localDigest)return true;
                const {timing:_timing,...plain}=s.payload;
                const prior=device.toLocalState(plain,m);
                return await matchesReplacementBasis(s.localDigest,prior,before,r.target.history);
            }catch{return false;}
        }
        function deletionMapping(b,m){
            const evidence=mappingEvidence.get(m)?.retired;
            return b.event.addressEpoch===m.workspaceEpoch&&b.event.references.every(ref=>
                evidence?.some(t=>t.serverId===ref.serverId&&t.generation===ref.generation)&&
                !m.references.some(r=>r.localId===ref.localId||
                    r.serverId===ref.serverId&&r.generation===ref.generation));
        }
        function payloadRetired(payload,b){
            return b.event.references.every(ref=>payload.generations[ref.serverId]!==ref.generation&&
                !(payload.independentGigs??[]).some(row=>row.gig.stopId===ref.serverId&&row.generation===ref.generation));
        }
        // An unscheduled received timing invalidation needs no extra
        // writer record when the exact acknowledged local work can be
        // reconstructed from its existing portable payload.
        async function verifiedDerivedTiming(s,m,current){
            try{
                if(s.payload.timing?.length)return false;
                const {timing:_timing,...plain}=s.payload;
                const prior=device.toLocalState(plain,m).history;
                return routes.onlyDerivedTimingChanged(prior,current.history)&&
                    await digest({...current,history:prior})===s.localDigest;
            }catch{return false;}
        }
        function receiveNewer(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection(async(p,m,observed)=>{
                const s=await noPending(p);
                if(!s)return {status:"review",code:"ROUTE_DEVICE_JOIN"};
                const b=boundary();
                if(b&&b.kind!=="local-only"&&b.kind!=="route-slot"&&b.kind!=="compound-address-delete")
                    return {status:"review",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"};
                const current=snapshot();
                if(b?.kind==="compound-address-delete"){
                    check(deletionMapping(b,m),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    // The only bypass is the exact acknowledged before-image
                    // and the recorded, fully committed removal. A completed
                    // prior projection may have committed ack before clearing.
                    const currentDigest=await digest(current);
                    const alreadyAcknowledged=currentDigest===s.localDigest&&payloadRetired(s.payload,b);
                    if(!alreadyAcknowledged)check(writerGate.verifyAddressDeletion(b)&&
                        writerGate.boundaryState(b)==="committed"&&
                        await digest(boundaryBefore(b))===s.localDigest,"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    const r=await remote(m,{retire:true});
                    progress(s,r,m);
                    check(payloadRetired(r.payload,b),"ROUTE_DEVICE_GENERATION");
                    if(alreadyAcknowledged&&r.base.revision===s.base.revision){
                        writerGate.clearAddressDeletion(b);
                        return {status:"synced"};
                    }
                    check(r.base.revision>s.base.revision,"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    const review=await automaticReview(p,s,r,m,current,retirementWork(s,m));
                    await p.apply(review);
                    return {status:"synced",projected:true};
                }
                const timingBoundary=routes.isTimingInvalidationBoundary(b)&&
                    writerGate.boundaryState(b)==="committed"&&
                    await digest(boundaryBefore(b))===s.localDigest;
                const r=await remote(m,{retire:!b,observed:b?null:observed,
                    unchangedBase:timingBoundary?s.base:null});
                progress(s,r,m);
                if(timingBoundary&&r.base.revision>s.base.revision){
                    // A verified derived invalidation is not competing work.
                    // Incoming authoritative state must still pass exact
                    // projection and prior-work checks.
                    const review=await automaticReview(p,s,r,m,current);
                    await p.apply(review);
                    return {status:"synced",projected:true};
                }
                // An intentionally cleared route is not a competing edit.
                // Do not restore an unchanged old shared plan.
                if(locallyCleared(current)&&retirementTarget(s,r)){
                    const review=await automaticReview(p,s,r,m,current,retirementWork(s,m));
                    await p.apply(review);
                    return {status:"synced",projected:true};
                }
                const changed=await digest(current)!==s.localDigest;
                if(!b&&changed&&await verifiedDerivedTiming(s,m,current)){
                    if(r.base.revision===s.base.revision){
                        check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
                        await acknowledge(r,m,await digest(current));
                        return {status:"synced"};
                    }
                    const review=await automaticReview(p,s,r,m,current);
                    await p.apply(review);
                    return {status:"synced",projected:true};
                }
                // Recovery may have committed the new acknowledged plan
                // before clearing the old same-plan route-slot record.
                if(b?.kind==="route-slot"&&!changed&&r.base.revision===s.base.revision&&
                    current.history.pending===null&&current.history.activePlan&&
                    semantic(current.history,r.target.history)&&writerGate.boundaryState(b)==="changed"){
                    const old=boundaryBefore(b).history.activePlan?.planId;
                    if(old&&old!==current.history.activePlan.planId&&
                        JSON.parse(b.afterHistory).activePlan?.planId===old){
                        writerGate.clearBoundary(b);
                        return {status:"synced"};
                    }
                }
                const preview=r.base.revision>s.base.revision&&await verifiedReceivedPreview(s,r,m,current,b?.kind==="local-only");
                const supersededBoundary=r.base.revision>s.base.revision&&
                    await verifiedSupersededRouteBoundary(s,r,m,current,b);
                // An unchanged local-only marker is not pending work. A
                // verified consumed/retired preview likewise is not a
                // competing edit; the projection clears its marker.
                const emptyMarker=b?.kind==="local-only"&&!changed;
                if(b&&!emptyMarker&&!preview&&!supersededBoundary)
                    return {status:"review",code:"ROUTE_DEVICE_LOCAL_BOUNDARY"};
                const prior=changed&&!preview&&!supersededBoundary?await verifiedRetirementPrior(s,r,m,current):null;
                if(changed&&!prior&&!preview&&!supersededBoundary)
                    return {status:"review",code:"ROUTE_DEVICE_LOCAL_CHANGED"};
                if(r.base.revision===s.base.revision){
                    if(emptyMarker)writerGate.clearBoundary(b);
                    return {status:"unchanged"};
                }
                const review=await automaticReview(p,s,r,m,current,
                    supersededBoundary||preview&&retirementTarget(s,r)?retirementWork(s,m):prior);
                // Keep the existing boundary until commitProjection durably
                // acknowledges the replacement using the existing journal.
                await p.apply(review);
                return {status:"synced",projected:true};
            },true,true,false,true);
        }

        // Explicit first-device seed only while the verified remote plan
        // and independent collection are empty. The operator sees the
        // exact local and shared work, not a silent last-writer choice.
        async function localJoinReview(p,m){
            const b=boundary();
            check(!(b?.localOnly===true&&["compound-gig","compound-plan"].includes(b.kind)),
                "ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(b?.kind==="compound-scheduled")check(!b.localOnly&&gigOwner.verifyScheduledLocal?.(b)===true&&
                writerGate.verifyScheduledCommit(b)===true,"ROUTE_DEVICE_LOCAL_BOUNDARY");
            check(!await noPending(p),"ROUTE_DEVICE_JOINED");
            const current=snapshot(),r=await remote(m);
            check(r.base.revision===0&&membership.isClearedPlan(r.payload)&&
                !(r.payload.independentGigs??[]).length&&
                !(r.payload.work?.gigs??[]).length&&
                !(r.payload.work?.planning??[]).length,
                "ROUTE_DEVICE_JOIN_REMOTE_WORK");
            const payload=await canonicalRoute(current,m);
            check(Object.keys(payload.generations).length>0,
                "ROUTE_DEVICE_JOIN_NO_ROUTE");
            const ids=new Set(payload.work.gigs.map(g=>g.id));
            // No implicit migration of unrelated gig occurrences.
            const localOnly=current.gigs.filter(g=>!ids.has(g.id));
            check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
            return {current,payload,localOnly,remoteBase:r.base,boundary:boundary()};
        }
        function inspectLocalJoin(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection((p,m)=>localJoinReview(p,m));
        }
        function joinLocal(review){
            check(outbound,"UNIFIED_WORK_CONFIG");
            review=copy(review);
            return withProjection(async(p,m)=>{
                const current=await localJoinReview(p,m);
                check(equal(review,current),"ROUTE_DEVICE_REVIEW_CHANGED");
                const r=await remote(m);
                check(equal(r.base,review.remoteBase),"ROUTE_DEVICE_REMOTE_CHANGED");
                const initial=await acknowledgment(r,m,await digest(review.current));
                const expected={...review.payload,
                    ...(Object.hasOwn(r.payload,"independentGigs")?{independentGigs:[]}:{}),
                    ...(Object.hasOwn(r.payload,"timing")&&!Object.hasOwn(review.payload,"timing")?{timing:[]}:{}),
                };
                const payload={...review.payload,
                    ...(Object.hasOwn(expected,"timing")?{timing:expected.timing}:{})};
                const result=await stage(initial,m,review.current,{payload},expected);
                if(review.boundary)writerGate.clearBoundary(review.boundary);
                return result;
            });
        }

        async function pristineMigrationReview(p,m){
            const b=boundary();
            check(!(b?.localOnly===true&&["compound-gig","compound-plan"].includes(b.kind)),
                "ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(b?.kind==="compound-scheduled")check(!b.localOnly&&gigOwner.verifyScheduledLocal?.(b)===true&&
                writerGate.verifyScheduledCommit(b)===true,"ROUTE_DEVICE_LOCAL_BOUNDARY");
            check(!await noPending(p),"ROUTE_DEVICE_JOINED");
            const current=snapshot(),r=await remote(m);
            check(r.base.revision===0&&membership.isClearedPlan(r.payload)&&
                !(r.payload.independentGigs??[]).length&&
                !(r.payload.work?.gigs??[]).length&&!(r.payload.work?.planning??[]).length,
                "ROUTE_DEVICE_JOIN_REMOTE_WORK");
            const payload=await canonicalRoute(current,m),ids=new Set(payload.work.gigs.map(g=>g.id));
            const eligible=[],excluded=[];
            for(const gig of current.gigs.filter(g=>!ids.has(g.id))){
                const ref=m.references.find(ref=>ref.localId===gig.stopId);
                if(!ref||gig.routeIncluded!==false){excluded.push(gig);continue;}
                const planning=current.planning.find(p=>p.kind==="gig"&&p.workItemId===gig.id)??null;
                eligible.push({gig,generation:ref.generation,planning});
            }
            check(eligible.length>0,"GIG_MIGRATION_NO_ELIGIBLE");
            // A cleared plan may still carry the accepted workbook export
            // watermark. Preserve that history even when no stops remain.
            const publishRoute=payload.history.activePlan!==null||payload.history.pending!==null;
            check(eligible.length<=MAX_TAIL+(publishRoute?0:1),
                "ROUTE_DEVICE_QUEUE_LIMIT");
            check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
            return {current,payload,eligible,excluded,publishRoute,remoteBase:r.base,boundary:boundary()};
        }
        function inspectPristineMigration(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection((p,m)=>pristineMigrationReview(p,m));
        }
        function joinPristineMigration(review){
            check(outbound,"UNIFIED_WORK_CONFIG");
            review=copy(review);
            return withProjection(async(p,m)=>{
                const exactReview=await pristineMigrationReview(p,m);
                check(equal(review,exactReview),"ROUTE_DEVICE_REVIEW_CHANGED");
                const r=await remote(m);
                check(equal(r.base,review.remoteBase),"ROUTE_DEVICE_REMOTE_CHANGED");
                const current=review.current;
                const initial=await acknowledgment(r,m,await digest(current));
                let next={...initial},tip=initial;
                async function append(fields,expected){
                    check(!semantic(expected,tip.payload),"UNIFIED_WORK_STATE");
                    const entry=await pendingEntry(tip,current,fields,expected);
                    if(!next.pending)next.pending=entry;
                    else next.tail=[...(next.tail??[]),entry];
                    tip=await queueTip(next);
                }
                // Preserve route and exact attached work if present.
                // An empty local plan is not uploaded merely to seed gigs.
                if(review.publishRoute){
                    const payload={...review.payload,
                        ...(Object.hasOwn(r.payload,"timing")&&!Object.hasOwn(review.payload,"timing")?{timing:[]}:{} )};
                    await append({payload},{...payload,
                        ...(Object.hasOwn(r.payload,"independentGigs")?{independentGigs:[]}:{} )});
                }else{
                    check(membership.isClearedPlan(review.payload),"ROUTE_DEVICE_JOIN_NO_ROUTE");
                }
                const generations=Object.fromEntries(m.references.map(ref=>[ref.serverId,ref.generation]));
                const protectedGigIds=new Set([...work.refs(tip.payload.history).values()]
                    .filter(ref=>ref.kind==="gig").map(ref=>ref.workItemId));
                for(const row of review.eligible){
                    const gigIntent=device.toCanonicalGigIntent({
                        kind:"create",id:row.gig.id,before:null,after:row,observedRevision:tip.base.revision
                    },m);
                    const result=independent.prepare({
                        addressEpoch:tip.addressEpoch,revision:tip.base.revision,gigs:tip.payload.independentGigs??[]
                    },gigIntent,{addressEpoch:m.workspaceEpoch,generations,protectedGigIds});
                    await append({gigIntent},{...tip.payload,independentGigs:result.gigs});
                }
                check(equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
                await persist(next);
                if(review.boundary)writerGate.clearBoundary(review.boundary);
                return {pending:true};
            });
        }

        async function uncapturedRouteReview(p,m){
            const b=boundary();
            check(b?.kind!=="compound-scheduled"&&
                !(b?.localOnly===true&&["compound-gig","compound-plan"].includes(b.kind)),
                "ROUTE_DEVICE_LOCAL_BOUNDARY");
            const s=await noPending(p);
            check(s,"ROUTE_DEVICE_JOIN");
            const current=snapshot(),r=await remote(m);
            check(equal(r.base,s.base),"ROUTE_DEVICE_REMOTE_CHANGED");
            check(await digest(current)!==s.localDigest,"ROUTE_DEVICE_LOCAL_UNCHANGED");
            const payload=await canonicalRoute(current,m);
            const prior=withoutIndependent(s.payload);
            if(Object.hasOwn(prior,"timing")&&!Object.hasOwn(payload,"timing"))payload.timing=[];
            check(semantic(payload.work,prior.work??{gigs:[],planning:[]})&&
                membership.expectedTransfers(s.payload,payload).length===0,
                "GIG_SYNC_ROUTE_REVIEW");
            const governed=new Set((payload.work.gigs??[]).map(g=>g.id));
            const governedPlans=new Map(payload.work.planning.map(p=>[p.kind+":"+p.workItemId,p]));
            for(const row of s.payload.independentGigs??[]){
                localRow(current,m,row);governed.add(row.gig.id);
                check(semantic(current.planning.find(p=>p.kind==="gig"&&p.workItemId===row.gig.id)??null,
                    row.planning??null),"GIG_SYNC_ROUTE_REVIEW");
                if(row.planning)governedPlans.set("gig:"+row.gig.id,row.planning);
            }
            // An untracked local-only occurrence or planning row may be
            // the very event that was interrupted. Do not acknowledge it.
            check(current.gigs.every(g=>governed.has(g.id))&&
                current.planning.every(p=>semantic(p,governedPlans.get(p.kind+":"+p.workItemId))),
                "GIG_SYNC_ROUTE_REVIEW");
            const expected={...payload,...(Object.hasOwn(s.payload,"independentGigs")?
                {independentGigs:s.payload.independentGigs}:{})};
            check(!semantic(expected,s.payload)&&equal(snapshot(),current),"ROUTE_DEVICE_LOCAL_CHANGED");
            return {current,shared:copy(s.payload),payload,expected,base:r.base,boundary:boundary()};
        }
        function inspectUncapturedRoute(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection((p,m)=>uncapturedRouteReview(p,m));
        }
        function stageUncapturedRoute(review){
            check(outbound,"UNIFIED_WORK_CONFIG");
            review=copy(review);
            return withProjection(async(p,m)=>{
                const fresh=await uncapturedRouteReview(p,m);
                check(equal(review,fresh),"ROUTE_DEVICE_REVIEW_CHANGED");
                const s=await noPending(p);
                check(equal(s.base,review.base),"ROUTE_DEVICE_REMOTE_CHANGED");
                const result=await stage(s,m,review.current,{payload:review.payload},review.expected);
                if(review.boundary)writerGate.clearBoundary(review.boundary);
                return result;
            });
        }

        function inspectOperator(){
            return withProjection(async(p,m)=>{
                const s=outbound?await noPending(p):null;
                const current=snapshot(),r=await remote(m,{retire:outbound});
                progress(s,r,m);
                const projection=await p.inspect(reviewedTarget(s,r,m));
                check(equal(snapshot(),current),"UNIFIED_WORK_LOCAL_CHANGED");
                return {current,projection};
            });
        }
        function apply(review){
            return withProjection(async(p,m)=>{
                const s=outbound?await noPending(p):null,r=await remote(m);progress(s,r,m);
                check(equal(reviewedTarget(s,r,m),review.target),
                    "LOCAL_WORK_TARGET_CHANGED");
                const result=await p.apply(copy(review));

                const {snapshot:_snapshot,...status}=result;return status;
            });
        }
        async function conflictReview(s,p,m){
            check(s,"ROUTE_DEVICE_JOIN");
            check(!await p.pending(),"LOCAL_WORK_PENDING");

            const before=snapshot();
            const r=await remote(m);
            const basis=await conflictBase(s,r,m);
            const review=await p.inspect(
                reviewedTarget(basis,r,m)
            );

            check(equal(snapshot(),before),
                "UNIFIED_WORK_LOCAL_CHANGED");

            return {
                r,
                review:{
                    pendingId:s.pending?.operation.operationId??null,
                    ...(s.tail?{queuedOperations:[s.pending,...s.tail].map(p=>copy(p.operation))}:{}),
                    local:before,
                    projection:review
                }
            };
        }

        function inspectConflict(){
            return withProjection(async(p,m)=>{
                const v=await conflictReview(await state(),p,m);
                return v.review;
            });
        }

        function acceptRemote(review){
            review=copy(review);
            return withProjection(async(p,m)=>{
                const s=await state();
                const v=await conflictReview(s,p,m);

                check(equal(review,v.review),
                    "ROUTE_DEVICE_REVIEW_CHANGED");

                await p.apply(review.projection);

                return {pending:false,projected:true};
            });
        }

        // The existing explicit Clear Entire Route Plan confirmation permits
        // discarding an interrupted temporary slot edit, not unrelated work.
        function discardInterruptedRoute(expectedHistory){
            expectedHistory=copy(expectedHistory);
            return withProjection(async(p,m)=>{
                const s=await state(),b=boundary();
                check(s&&!s.pending&&!s.tail&&b?.kind==="route-slot"&&
                    (b.action??"route-slot")==="route-slot"&&!b.localOnlyBefore&&
                    writerGate.boundaryState(b)==="committed","ROUTE_DEVICE_LOCAL_BOUNDARY");
                const v=await conflictReview(s,p,m),current=v.review.local;
                const target=v.review.projection.target.history,prior=boundaryBefore(b);
                check(semantic(current.history,expectedHistory)&&
                    semantic(current.gigs,prior.gigs)&&semantic(current.planning,prior.planning)&&
                    semantic(s.base,v.r.base)&&
                    current.history.activePlan?.planId===target.activePlan?.planId&&
                    semantic(current.history.pending,target.pending)&&
                    await digest({...current,history:target})===s.localDigest&&
                    v.review.projection.differences.length===0&&
                    equal(boundary(),b)&&writerGate.boundaryState(b)==="committed",
                    "ROUTE_DEVICE_LOCAL_BOUNDARY");
                await p.apply(v.review.projection);
                return copy(snapshot().history);
            });
        }

        function inspectSuperseded(){
            check(outbound,"UNIFIED_WORK_CONFIG");

            return withProjection(async(p,m)=>{
                const s=await state();
                const r=await remote(m);
                const basis=await conflictBase(s,r,m);

                return p.inspectSuperseded(
                    reviewedTarget(basis,r,m)
                );
            });
        }

        function acceptSuperseded(review){
            check(outbound,"UNIFIED_WORK_CONFIG");
            review=copy(review);

            return withProjection(async(p,m)=>{
                const s=await state();
                const r=await remote(m);
                const basis=await conflictBase(s,r,m);

                check(equal(
                    reviewedTarget(basis,r,m),review.target
                ),"LOCAL_WORK_TARGET_CHANGED");

                await p.acceptSuperseded(review);

                return {pending:false,projected:true};
            });
        }

        function recover(){
            return withProjection(async(p,m)=>{
                const s=outbound?await state():null;
                const had=await p.pending();
                const b=boundary();
                if(b?.kind==="compound-address-delete")
                    check(had&&s&&!s.pending&&deletionMapping(b,m)&&
                        await digest(boundaryBefore(b))===s.localDigest,"ROUTE_DEVICE_LOCAL_BOUNDARY");

                check(!s?.pending||had,
                    "ROUTE_DEVICE_PENDING");

                let result;
                try{result=await p.recover();}
                catch(error){
                    if(!outbound||!had||error?.code!=="LOCAL_WORK_TARGET_CHANGED"||!s||s.pending)throw error;
                    const r=await remote(m);
                    const basis=await conflictBase(s,r,m);
                    const review=await p.inspectSuperseded(reviewedTarget(basis,r,m));
                    // The existing exact journal review already verifies
                    // revision, original basis and every partial local write.
                    // Auto-replace only when no gig/planning row would change
                    // and no distinct newer local preview would be lost.
                    if(!semantic(review.current.gigs,review.proposed.gigs)||
                        !semantic(review.current.planning,review.proposed.planning)||
                        (review.current.history.pending&&
                            !await verifiedReceivedPreview(s,r,m,review.current,true)))throw error;
                    result=await p.acceptSuperseded(review);
                }
                const {snapshot:_snapshot,...status}=result;return status;
            },true,false,false,true,true);
        }
        function canonicalRoute(current,m){
            return portable.capture(current.history,work.capture(current.history,current.gigs,current.planning),m,timingContextForDay,crypto);
        }
        function withoutIndependent(payload){const {independentGigs,...route}=payload;return route;}
        function requireMappedPayload(payload,m){
            const generations=new Map(m.references.map(ref=>[ref.serverId,ref.generation]));
            check(Object.entries(payload.generations).every(([id,g])=>generations.get(id)===g)&&
                (payload.independentGigs??[]).every(row=>generations.get(row.gig.stopId)===row.generation),
                "ROUTE_DEVICE_GENERATION");
        }
        function localRow(current,m,row){
            const ref=m.references.find(r=>r.serverId===row.gig.stopId&&r.generation===row.generation);
            check(ref,"ROUTE_DEVICE_GENERATION");
            const gig=current.gigs.find(g=>g.id===row.gig.id);
            check(gig&&semantic(gig,{...row.gig,stopId:ref.localId}),"UNIFIED_WORK_LOCAL_CHANGED");
            if(Object.hasOwn(row,"planning"))check(semantic(current.planning.find(p=>p.kind==="gig"&&p.workItemId===gig.id)??null,row.planning),
                "UNIFIED_WORK_LOCAL_CHANGED");
        }
        async function pendingEntry(s,current,fields,expected){
            const operation={schemaVersion:1,epoch:s.base.epoch,baseRevision:s.base.revision,
                operationId:s.base.revision+":"+crypto.randomUUID(),...fields};
            check(bytes(operation)<=MAX&&bytes(expected)<=MAX,"UNIFIED_WORK_LIMIT");
            const localDigest=await digest(current),expectedDigest=await digest(expected);
            const localWorkDigest=await digest({gigs:current.gigs,planning:current.planning});
            const evidence=await localEvidence(current);
            const entry={operation,localDigest,expectedDigest,localWorkDigest,
                localEvidence:evidence,proof:null,receipt:null};
            entry.intentDigest=await digest(checksum(entry));
            return entry;
        }
        async function stage(s,m,current,fields,expected,queuedState=null){
            requireMappedPayload(s.payload,m);
            requireMappedPayload(expected,m);
            const entry=await pendingEntry(s,current,fields,expected);
            check(equal(snapshot(),current),"UNIFIED_WORK_LOCAL_CHANGED");
            if(queuedState){
                const tail=[...(queuedState.tail??[]),entry];
                check(tail.length<=MAX_TAIL&&!semantic(expected,s.payload),"ROUTE_DEVICE_QUEUE_LIMIT");
                const next={...queuedState,tail};
                await queueTip(next);
                await persist(next);
            }else await persist({...s,pending:entry});
            return {pending:true};
        }
        // Pending workbook reception is not publication authority. When the
        // operator explicitly starts a fresh plan, prove that all other local
        // work was acknowledged and that the exact pending route (including
        // selected gigs) produced the committed history. The prior local
        // route may be replaced by this explicit action, not uploaded.
        async function acknowledgedWorkbookStart(root,b,m,current,acknowledged){
            const before=boundaryBefore(b),tip=root.pending?await queueTip(root):root;
            if(!before.history.pending?.routeIds.length||current.history.pending!==null||
                !semantic(before.gigs,current.gigs)||!semantic(before.planning,current.planning))return false;
            try{
                const {timing,...plain}=tip.payload;
                const prior=device.toLocalState(plain,m).history;
                const pendingOnly={...before,history:{...before.history,pending:prior.pending}};
                let proven=await digest(pendingOnly)===acknowledged;
                if(!proven){
                    // The initiating owner explicitly authorized discarding
                    // the old plan. Prove the acknowledged work basis, not
                    // an exact copy of the superseded local route.
                    const projected=timing===undefined?device.toLocalState(plain,m):
                        await portable.project(tip.payload,m,timingContextForDay,crypto);
                    proven=await matchesReplacementBasis(acknowledged,projected,before,current.history);
                }
                if(!proven)return false;
                const ids=new Set(m.references.map(ref=>ref.localId));
                const next=routes.startPendingRoute(before.history,ids,
                    routes.normalizeRouteHistory(current.history).dayContext,before.gigs).history;
                const expected=routes.prepareRouteHistoryWrite({getItem:()=>b.before.history},next,ids);
                const comparable=h=>{
                    const value=copy(h);
                    if(value.activePlan){
                        delete value.activePlan.updatedAt;
                        for(const day of value.activePlan.days)delete day.updatedAt;
                    }
                    return value;
                };
                return semantic(comparable(expected),comparable(current.history));
            }catch{return false;}
        }
        // Explicit owner notification only. No inference of independent
        // creation/deletion from the entire saved-gig collection.
        function captureRoute({retainSelection=false,clearIndependentSelections=false,coalesceUnsent=false,routeWrite=false,ownerAction="route-slot"}={}){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection(async(p,m)=>{
                const root=await state();check(root&&root.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                check(!await p.pending(),"LOCAL_WORK_PENDING");
                let current=snapshot();
                const b=boundary(),compound=b?.kind==="compound-gig"&&
                    b.event.kind==="route"&&b.event.action==="clear-manual-work";
                const planCompound=b?.kind==="compound-plan",scheduled=b?.kind==="compound-scheduled";
                const explicitClear=b?.kind==="route-slot"&&ownerAction==="clear-plan";
                if(!b&&(routeWrite===true||clearIndependentSelections===true)&&writerGate?.readBoundary){
                    // A slot notification without a write-ahead record is
                    // a no-op only if the exact acknowledged tip matches.
                    check(await digest(current)===(root.tail?.at(-1)?.localDigest??
                        root.pending?.localDigest??root.localDigest),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    return {pending:!!root.pending};
                }
                if(compound||planCompound||scheduled){
                    check(scheduled?ownerAction==="scheduled-gig":compound?clearIndependentSelections===true:ownerAction==="day-assignment",
                        "ROUTE_DEVICE_LOCAL_BOUNDARY");
                    const result=await settleCompound(root,m,b);
                    if(result.done)return {pending:!!root.pending};
                    current=result.current;
                }else if(b){
                    check(routeWrite===true&&b.kind==="route-slot"&&(b.action??"route-slot")===ownerAction,
                        "ROUTE_DEVICE_LOCAL_BOUNDARY");
                    const phase=writerGate.boundaryState(b);
                    const acknowledged=root.tail?.at(-1)?.localDigest??root.pending?.localDigest??root.localDigest;
                    if(phase==="prepared"){
                        // No route write committed. Do not publish it.
                        check(await digest(current)===await digest(boundaryBefore(b)),
                            "ROUTE_DEVICE_LOCAL_BOUNDARY");
                        if(b.localOnlyBefore)writerGate.restoreLocalOnly(b);
                        else writerGate.clearBoundary(b);
                        return {pending:!!root.pending};
                    }
                    check(phase==="committed","ROUTE_DEVICE_LOCAL_BOUNDARY");
                    const alreadyStagedClear=explicitClear&&root.pending&&
                        membership.isClearedPlan((await queueTip(root)).payload);
                    if((!explicitClear||alreadyStagedClear)&&await digest(current)===acknowledged){
                        // Staging committed before a restart; never duplicate it.
                        writerGate.clearBoundary(b);
                        return {pending:!!root.pending};
                    }
                    const beforeMatches=await digest(boundaryBefore(b))===acknowledged||
                        !root.pending&&!b.localOnlyBefore&&
                        await verifiedDerivedTiming(root,m,boundaryBefore(b));
                    const verifiedStart=ownerAction==="workbook-start"&&
                        (b.localOnlyBefore||!beforeMatches)&&
                        await acknowledgedWorkbookStart(root,b,m,current,acknowledged);
                    let verifiedPending=false;
                    if(ownerAction==="workbook-pending"&&b.localOnlyBefore){
                        const tip=root.pending?await queueTip(root):root;
                        const {timing:_timing,...plain}=tip.payload;
                        const prior=device.toLocalState(plain,m).history;
                        verifiedPending=!!current.history.pending&&
                            await digest({...current,history:{...current.history,pending:prior.pending}})===acknowledged;
                    }
                    if(explicitClear){
                        check(current.history.pending===null&&emptyActive(current.history),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    }else{
                        if(b.localOnlyBefore&&!verifiedStart&&!verifiedPending){
                            writerGate.restoreLocalOnly(b);
                            check(false,"ROUTE_DEVICE_LOCAL_BOUNDARY");
                        }
                        check(beforeMatches||verifiedStart||verifiedPending,"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    }
                }
                const payload=await canonicalRoute(current,m);
                let s=root,queuedState=null;
                if(explicitClear&&root.pending){
                    check(root.pending.proof===null&&root.pending.receipt===null&&await routeOnlyQueue(root,true),
                        "ROUTE_DEVICE_PENDING");
                    const {tail:_tail,...base}=root;
                    s={...base,pending:null};
                }else if(root.pending&&(compound||planCompound||scheduled||b?.kind==="route-slot"&&ownerAction!=="route-slot")){
                    // The recorded before snapshot was verified above.
                    // Keep all prior queue entries immutable and append
                    // this exact owner transition rather than coalescing.
                    s=await queueTip(root);queuedState=root;
                }else if(root.pending){
                    const head=root.pending,last=root.tail?.at(-1)??head;
                    check(coalesceUnsent===true&&!retainSelection&&!clearIndependentSelections&&
                        evidenceValid(last.localEvidence)&&
                        (await localEvidence(current)).workDigest===last.localEvidence.workDigest,
                        "ROUTE_DEVICE_PENDING");
                    const tip=await queueTip(root);
                    check(semantic(payload.work,tip.payload.work??{gigs:[],planning:[]})&&
                        membership.expectedTransfers(tip.payload,payload).length===0,
                        "ROUTE_DEVICE_PENDING");
                    const replace=!root.tail&&isConnected()!==true&&
                        head.proof===null&&head.receipt===null&&
                        Object.hasOwn(head.operation,"payload")&&!Object.hasOwn(head.operation,"transfers")&&
                        membership.expectedTransfers(root.payload,payload).length===0;
                    if(!replace){
                        check(!semantic(payload,withoutIndependent(tip.payload)),
                            "ROUTE_DEVICE_PENDING");
                        s=tip;queuedState=root;
                    }
                }
                if(Object.hasOwn(s.payload,"timing")&&!Object.hasOwn(payload,"timing"))payload.timing=[];
                const transfers=membership.expectedTransfers(s.payload,payload).map(t=>{
                    if(t.direction!=="out")return t;
                    const local=current.gigs.find(g=>g.id===t.id);
                    check(local,"GIG_SYNC_ROUTE_REVIEW");
                    if(local.routeIncluded===true){
                        check(retainSelection===true&&membership.isClearedPlan(payload),
                            "GIG_SYNC_ROUTE_REVIEW");
                        return {...t,retainSelection:true};
                    }
                    check(local.routeIncluded===false,"GIG_SYNC_ROUTE_REVIEW");
                    return {...t,updatedAt:local.updatedAt};
                });
                if(clearIndependentSelections===true){
                    // Clear Manual Gig Work changes selection, never notes,
                    // pay, completion, planning, identity or occurrence existence.
                    const entering=new Set(transfers.filter(t=>t.direction==="in").map(t=>t.id));
                    for(const row of s.payload.independentGigs??[]){
                        if(row.gig.routeIncluded!==true||entering.has(row.gig.id))continue;
                        const ref=m.references.find(r=>r.serverId===row.gig.stopId&&r.generation===row.generation);
                        const gig=current.gigs.find(g=>g.id===row.gig.id);
                        check(ref&&gig&&semantic(gig,{...row.gig,stopId:ref.localId,
                            routeIncluded:false,updatedAt:gig.updatedAt}),"GIG_SYNC_ROUTE_REVIEW");
                        transfers.push({id:row.gig.id,direction:"unselect",updatedAt:gig.updatedAt});
                    }
                }
                const rows=membership.apply(s.payload,payload,transfers);
                const expected={...payload,...(rows.length||Object.hasOwn(s.payload,"independentGigs")?{independentGigs:rows}:{})};
                // All governed independent occurrences must still exist.
                // A transfer-out must be reflected by the existing owner;
                // do not infer deletion or silently change its checkbox.
                for(const row of rows){
                    localRow(current,m,row);
                    if(transfers.some(t=>t.id===row.gig.id&&t.retainSelection)){
                        check(semantic(current.planning.find(p=>
                            p.kind==="gig"&&p.workItemId===row.gig.id)??null,
                            row.planning??null),"UNIFIED_WORK_LOCAL_CHANGED");
                    }
                }
                if(semantic(expected,s.payload)&&!s.pending&&!explicitClear){
                    check(!b,"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    return {pending:false};
                }
                const result=await stage(s,m,current,{payload,...(transfers.length?{transfers}:{})},expected,queuedState);
                if(b)writerGate.clearBoundary(b);
                return result;
            },isConnected()===true,false,true);
        }
        function captureGigOwner(event){
            check(exact(event,["kind","action","before","after",
                    ...(Object.hasOwn(event??{},"beforeHistory")?["beforeHistory"]:[])])&&
                (!Object.hasOwn(event,"beforeHistory")||event.action==="edit"&&
                    event.before&&event.after&&event.before.stopId!==event.after.stopId)&&
                event.kind==="gig"&&
                ["create","edit","delete"].includes(event.action),
                "GIG_SYNC_INVALID");
            return captureGig(event,true);
        }
        function capturePlanningOwner(event){
            check(exact(event,["kind","action","workItemKind","workItemId","before","after"])&&
                event.kind==="planning"&&event.action==="save"&&event.workItemKind==="gig"&&
                event.after?.kind==="gig"&&event.after.workItemId===event.workItemId&&
                (event.before===null||event.before?.kind==="gig"&&event.before.workItemId===event.workItemId),
                "GIG_SYNC_INVALID");
            return captureGig(event,"planning");
        }
        async function deferredGigState(root,current,event,mode){
            check(mode===true||mode==="planning","ROUTE_DEVICE_PENDING");
            const last=root.tail?.at(-1)??root.pending;
            check(evidenceValid(last.localEvidence),"ROUTE_DEVICE_PENDING");
            const previous=copy(current);
            if(mode==="planning"){
                const {workItemId:id,before,after}=event;
                check(semantic(previous.planning.find(p=>p.kind==="gig"&&p.workItemId===id)??null,after),
                    "UNIFIED_WORK_LOCAL_CHANGED");
                previous.planning=previous.planning.filter(p=>!(p.kind==="gig"&&p.workItemId===id));
                if(before)previous.planning.push(before);
            }else{
                const {action,before,after}=event;
                check(action==="create"?before===null&&after:
                    action==="edit"?before&&after:action==="delete"&&before&&after===null,
                    "GIG_SYNC_INVALID");
                const id=(before??after).id;
                check((!before||!after||before.id===after.id)&&
                    semantic(previous.gigs.find(g=>g.id===id)??null,after),
                    "UNIFIED_WORK_LOCAL_CHANGED");
                previous.gigs=previous.gigs.filter(g=>g.id!==id);
                if(before)previous.gigs.push(before);
            }
            if(mode===true&&Object.hasOwn(event,"beforeHistory")){
                const expected=routes.prepareRoutedGigMove(event.beforeHistory,event.before,event.after,
                    {now:current.history.activePlan?.updatedAt});
                check(semantic(expected,current.history),"GIG_SYNC_ROUTE_REVIEW");
                previous.history=copy(event.beforeHistory);
            }
            // Other membership-changing actions still require a separate
            // exact transition, not a guessed prior route.
            check(semantic(await localEvidence(previous),last.localEvidence),
                "ROUTE_DEVICE_PENDING");
            return queueTip(root);
        }
        async function settleCompound(root,m,b){
            check(["compound-gig","compound-plan","compound-scheduled"].includes(b?.kind),"ROUTE_DEVICE_LOCAL_BOUNDARY");
            const phase=writerGate.boundaryState(b);
            const acknowledged=root.tail?.at(-1)?.localDigest??root.pending?.localDigest??root.localDigest;
            const current=snapshot();
            const scheduled=b.kind==="compound-scheduled",localOnly=b.localOnly===true;
            const wholeClear=b.kind==="compound-gig"&&b.event.kind==="route"&&
                clear.isWholePlanClear(boundaryBefore(b).history,JSON.parse(b.after.history));
            if(scheduled)check(gigOwner.verifyScheduledLocal?.(b)===true,"ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(phase==="prepared"&&!scheduled&&!localOnly&&!wholeClear){
                check(await digest(current)===await digest(boundaryBefore(b)),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                writerGate.clearBoundary(b);
                return {done:true,current};
            }
            check(phase==="partial"||phase==="committed"||(scheduled||localOnly||wholeClear)&&phase==="prepared","ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(phase==="committed"&&!b.localOnly&&await digest(current)===acknowledged){
                writerGate.clearBoundary(b);
                return {done:true,current};
            }
            let beforeMatches=await digest(boundaryBefore(b))===acknowledged;
            if(!beforeMatches&&!localOnly&&wholeClear){
                // Confirmed full retirement may discard an unpublished route
                // preview, never an unrelated unacknowledged gig edit.
                const tip=root.pending?await queueTip(root):root;
                const {timing,...plain}=tip.payload;
                const prior=timing===undefined?device.toLocalState(plain,m):
                    await portable.project(tip.payload,m,timingContextForDay,crypto);
                beforeMatches=await matchesReplacementBasis(acknowledged,prior,boundaryBefore(b),
                    JSON.parse(b.after.history));
            }
            check(localOnly||beforeMatches,"ROUTE_DEVICE_LOCAL_BOUNDARY");
            const ids=new Set(m.references.map(r=>r.localId));
            const history=JSON.parse(b.after.history),gigs=JSON.parse(b.after.gigs??"[]"),
                planning=JSON.parse(b.after.planning??"[]");
            check(semantic(history,copy(routes.normalizeRouteHistory(history,ids)))&&
                (b.kind==="compound-plan"||gigs.every(g=>ids.has(g.stopId))),"ROUTE_DEVICE_GENERATION");
            if(scheduled||localOnly||phase==="partial"||wholeClear&&phase==="prepared")writerGate.finishCompound(b,{
                gigs:()=>gigOwner.applySyncGigs(current.gigs,gigs),
                planning:()=>planningOwner.applySyncPlanning(current.planning,planning),
                history:()=>routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(history),ids),
                ...(scheduled?{library:()=>gigOwner.applySyncScheduledLibrary(b.libraryBefore,b.libraryAfter)}:{})
            });
            const next=snapshot();
            check(writerGate.boundaryState(b)==="committed"&&semantic(next.history,history)&&
                semantic(next.gigs,gigs)&&semantic(next.planning,planning),"ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(refreshPresentation)check(refreshPresentation(history)===true,"LOCAL_WORK_PRESENTATION");
            if(localOnly){
                if(scheduled)writerGate.clearBoundary(b);
                check(boundary()?.kind==="local-only","ROUTE_DEVICE_LOCAL_BOUNDARY");
                return {done:true,current:next};
            }
            return {done:false,current:next};
        }
        async function resolveRowBoundary(root,current,event){
            const b=boundary();
            if(!b)return {b:null,done:false};
            check(b.kind==="work-row"&&semantic(b.event,event),"ROUTE_DEVICE_LOCAL_BOUNDARY");
            const phase=writerGate.boundaryState(b);
            const acknowledged=root.tail?.at(-1)?.localDigest??root.pending?.localDigest??root.localDigest;
            if(phase==="prepared"){
                check(await digest(current)===await digest(boundaryBefore(b)),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                writerGate.clearBoundary(b);
                return {b:null,done:true};
            }
            check(phase==="committed","ROUTE_DEVICE_LOCAL_BOUNDARY");
            if(await digest(current)===acknowledged){
                writerGate.clearBoundary(b);
                return {b:null,done:true};
            }
            check(await digest(boundaryBefore(b))===acknowledged,"ROUTE_DEVICE_LOCAL_BOUNDARY");
            return {b,done:false};
        }
        function captureGig(intent,ownerEvent=false){
            check(outbound,"UNIFIED_WORK_CONFIG");
            intent=copy(intent);
            return withProjection(async(p,m)=>{
                const root=await state();check(root&&root.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                check(!await p.pending(),"LOCAL_WORK_PENDING");
                let current=snapshot(),b,done;
                const pendingBoundary=boundary();
                if(pendingBoundary?.kind==="compound-gig"){
                    check(semantic(intent,pendingBoundary.event),"ROUTE_DEVICE_LOCAL_BOUNDARY");
                    b=pendingBoundary;
                    ({current,done}=await settleCompound(root,m,b));
                }else({b,done}=await resolveRowBoundary(root,current,intent));
                if(done)return {pending:!!root.pending};
                const s=root.pending?(b?await queueTip(root):await deferredGigState(root,current,intent,ownerEvent)):root;
                const queued=root.pending?root:null;
                const commit=async(fields,expected)=>{
                    const result=await stage(s,m,current,fields,expected,queued);
                    if(b)writerGate.clearBoundary(b);
                    return result;
                };
                const route=await canonicalRoute(current,m),oldRoute=withoutIndependent(s.payload);
                if(Object.hasOwn(oldRoute,"timing")&&!Object.hasOwn(route,"timing"))route.timing=[];
                if(b?.kind==="compound-gig"&&intent.action==="membership"){
                    const id=intent.before.id;
                    const transfers=membership.expectedTransfers(s.payload,route);
                    check(transfers.length===1&&transfers[0].id===id&&
                        transfers[0].direction===(intent.after.routeIncluded?"in":"out"),
                        "GIG_SYNC_ROUTE_REVIEW");
                    if(!intent.after.routeIncluded)transfers[0].updatedAt=intent.after.updatedAt;
                    const rows=membership.apply(s.payload,route,transfers);
                    for(const row of rows)localRow(current,m,row);
                    const expected={...route,independentGigs:rows};
                    return commit({payload:route,transfers},expected);
                }
                if(ownerEvent==="route-planning"){
                    check(b&&intent.kind==="planning"&&intent.action==="save","GIG_SYNC_PLANNING_REVIEW");
                    const {workItemKind:kind,workItemId:id,before,after}=intent;
                    const sameItem=p=>p.kind===kind&&p.workItemId===id;
                    const prior=oldRoute.work?.planning??[];
                    const expected=[...prior.filter(p=>!sameItem(p)),after];
                    check(work.refs(oldRoute.history).has(kind+":"+id)&&
                        semantic(prior.find(sameItem)??null,before)&&
                        semantic(route.history,oldRoute.history)&&
                        semantic(route.generations,oldRoute.generations)&&
                        semantic(route.work.gigs,oldRoute.work.gigs)&&
                        semantic(orderedWork([],route.work.planning),orderedWork([],expected)),
                        "GIG_SYNC_PLANNING_REVIEW");
                    for(const row of s.payload.independentGigs??[])localRow(current,m,row);
                    return commit({payload:route},{...route,...(Object.hasOwn(s.payload,"independentGigs")?
                        {independentGigs:s.payload.independentGigs}:{})});
                }
                if(ownerEvent===true&&intent.action==="delete"&&intent.before&&intent.after===null){
                    const before=intent.before,prior=oldRoute.work?.gigs.find(g=>g.id===before.id);
                    if(prior){
                        const ref=m.references.find(r=>r.localId===before.stopId&&r.serverId===prior.stopId&&
                            r.generation===oldRoute.generations[prior.stopId]);
                        check(ref&&semantic(prior,{...before,stopId:ref.serverId})&&
                            !current.gigs.some(g=>g.id===before.id),"GIG_SYNC_DELETE_REVIEW");
                        const oldRefs=work.refs(oldRoute.history),newRefs=work.refs(route.history);
                        const key="gig:"+before.id;
                        check(oldRefs.has(key)&&!newRefs.has(key)&&oldRefs.size===newRefs.size+1&&
                            [...newRefs].every(([k,v])=>semantic(v,oldRefs.get(k)))&&
                            semantic(route.work.gigs,oldRoute.work.gigs.filter(g=>g.id!==before.id))&&
                            semantic(route.work.planning,oldRoute.work.planning.filter(p=>!(p.kind==="gig"&&p.workItemId===before.id))),
                            "GIG_SYNC_DELETE_REVIEW");
                        const transfers=[{id:before.id,direction:"delete"}];
                        const rows=membership.apply(s.payload,route,transfers);
                        for(const row of rows)localRow(current,m,row);
                        const expected={...route,independentGigs:rows};
                        return commit({payload:route,transfers},expected);
                    }
                }
                if(ownerEvent&&intent.action==="edit"&&intent.before&&intent.after){
                    const {before,after}=intent;
                    const prior=oldRoute.work?.gigs.find(g=>g.id===before.id);
                    if(prior){
                        const ref=m.references.find(r=>r.localId===before.stopId&&r.serverId===prior.stopId&&
                            r.generation===oldRoute.generations[prior.stopId]);
                        check(ref&&after.id===before.id&&
                            after.createdAt===before.createdAt&&after.routeIncluded===before.routeIncluded&&
                            semantic(prior,{...before,stopId:ref.serverId})&&
                            semantic(current.gigs.find(g=>g.id===before.id),after),
                            "GIG_SYNC_IDENTITY");
                        if(after.stopId!==before.stopId){
                            const dest=m.references.find(r=>r.localId===after.stopId);
                            check(dest&&route.generations[dest.serverId]===dest.generation&&
                                semantic(route.work.gigs.find(g=>g.id===before.id),{...after,stopId:dest.serverId}),
                                "GIG_SYNC_IDENTITY");
                            const transfers=[{id:before.id,direction:"move"}];
                            const rows=membership.apply(s.payload,route,transfers);
                            for(const row of rows)localRow(current,m,row);
                            const expected={...route,...(rows.length||Object.hasOwn(s.payload,"independentGigs")?
                                {independentGigs:rows}:{})};
                            return commit({payload:route,transfers},expected);
                        }
                        const expectedWork={...oldRoute.work,gigs:oldRoute.work.gigs.map(g=>
                            g.id===prior.id?{...after,stopId:ref.serverId}:g)};
                        check(semantic(route.history,oldRoute.history)&&semantic(route.generations,oldRoute.generations)&&
                            semantic(route.work,expectedWork),"UNIFIED_WORK_ROUTE_CHANGED");
                        for(const row of s.payload.independentGigs??[])localRow(current,m,row);
                        const expected={...route,...(Object.hasOwn(s.payload,"independentGigs")?
                            {independentGigs:s.payload.independentGigs}:{})};
                        if(semantic(expected,s.payload))return {pending:!!queued};
                        return commit({payload:route},expected);
                    }
                }
                // A legacy empty seed has no work field. No nonempty
                // route/planning edit is acknowledged by an independent op.
                const {work:routeWork,...routeOnly}=route;
                check(semantic(route,oldRoute)||!Object.hasOwn(oldRoute,"work")&&
                    route.history.activePlan===null&&route.history.pending===null&&semantic(routeOnly,oldRoute)&&
                    routeWork.gigs.length===0&&routeWork.planning.length===0,
                    "UNIFIED_WORK_ROUTE_CHANGED");
                if(ownerEvent==="planning"){
                    const {workItemId:id,before,after}=intent;
                    const prior=(s.payload.independentGigs??[]).find(row=>row.gig.id===id);
                    check(prior&&Object.hasOwn(prior,"planning")&&semantic(prior.planning,before),
                        "GIG_SYNC_PLANNING_REVIEW");
                    const ref=m.references.find(r=>r.serverId===prior.gig.stopId&&r.generation===prior.generation);
                    const gig=current.gigs.find(g=>g.id===id);
                    check(ref&&gig&&semantic(gig,{...prior.gig,stopId:ref.localId})&&
                        semantic(current.planning.find(p=>p.kind==="gig"&&p.workItemId===id)??null,after),
                        "UNIFIED_WORK_LOCAL_CHANGED");
                    intent={kind:"edit",id,before:{gig,generation:prior.generation,planning:before},
                        after:{gig,generation:prior.generation,planning:after},observedRevision:s.base.revision};
                }else if(ownerEvent){
                    const {action,before,after}=intent;
                    check(action==="create"?before===null&&after:
                        action==="edit"?before&&after:
                        before&&after===null,"GIG_SYNC_INVALID");
                    const id=(before??after).id;
                    check(!before||!after||before.id===after.id,
                        "GIG_SYNC_IDENTITY");
                    check(semantic(current.gigs.find(g=>g.id===id)??null,after),
                        "UNIFIED_WORK_LOCAL_CHANGED");
                    const prior=(s.payload.independentGigs??[])
                        .find(row=>row.gig.id===id);
                    check(action==="create"?!prior:!!prior,
                        "GIG_SYNC_CONFLICT");
                    const plan=current.planning.find(p=>
                        p.kind==="gig"&&p.workItemId===id)??null;
                    if(prior)check(semantic(plan,prior.planning??null),
                        "UNIFIED_WORK_LOCAL_CHANGED");
                    const row=gig=>{
                        if(gig===null)return null;
                        const ref=m.references.find(r=>r.localId===gig.stopId);
                        check(ref,"ROUTE_DEVICE_GENERATION");
                        return {gig,generation:ref.generation,
                            ...(!prior||Object.hasOwn(prior,"planning")
                                ?{planning:plan}:{})};
                    };
                    const kind=action==="edit"&&before.stopId!==after.stopId?"move":action;
                    intent={kind,id,before:row(before),
                        after:row(after),observedRevision:s.base.revision};
                }
                const gigIntent=device.toCanonicalGigIntent(intent,m);
                check(gigIntent.observedRevision===s.base.revision,"ROUTE_DEVICE_REMOTE_CHANGED");
                const generations=Object.fromEntries(m.references.map(r=>[r.serverId,r.generation]));
                const protectedGigIds=new Set([...work.refs(s.payload.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
                const result=independent.prepare({addressEpoch:s.addressEpoch,revision:s.base.revision,gigs:s.payload.independentGigs??[]},
                    gigIntent,{addressEpoch:m.workspaceEpoch,generations,protectedGigIds,approvedDeletion:gigIntent.kind==="delete"});
                for(const row of result.gigs)localRow(current,m,row);
                if(gigIntent.kind==="delete")check(!current.gigs.some(g=>g.id===gigIntent.id),"UNIFIED_WORK_LOCAL_CHANGED");
                if(!result.changed)return {pending:!!queued};
                return commit({gigIntent},{...s.payload,independentGigs:result.gigs});
            },isConnected()===true);
        }
        // An empty plan can retain an export watermark, but no route work.
        const emptyActive=history=>membership.isClearedPlan({
            history:{...history,pending:null},generations:{}
        });
        function retirementTarget(s,r){
            const before=s.payload.history,target=r.target.history;
            return r.base.revision>s.base.revision&&(
                target.pending===null&&target.activePlan?.planId!==before.activePlan?.planId||
                emptyActive(target)&&(!emptyActive(before)||!!before.pending||!!target.pending)
            );
        }
        function locallyCleared(current){
            return boundary()?.kind==="local-only"&&current.history.pending===null&&emptyActive(current.history);
        }
        // Validate every queued operation for independent changes. Obsolete
        // route snapshots need neither exact old route bytes nor old mappings.
        async function routeOnlyQueue(s,explicitClear=false){
            if(!s.pending)return null;
            const oldPlan=s.payload.history.activePlan?.planId;
            const rows=payload=>orderedWork(payload.work?.gigs??[],payload.work?.planning??[]);
            let tip=s;
            for(const entry of [s.pending,...(s.tail??[])]){
                if(!Object.hasOwn(entry.operation,"payload")||Object.hasOwn(entry.operation,"gigIntent")||
                    (entry.operation.transfers??[]).length)return null;
                const next=await expectedPayload(tip,entry);
                if((!explicitClear&&next.history.activePlan?.planId!==oldPlan)||
                    !semantic(rows(next),rows(tip.payload))||
                    !semantic(next.independentGigs??[],tip.payload.independentGigs??[]))return null;
                tip={...tip,payload:next};
            }
            return tip;
        }
        // Review independent rows without projecting retired workbook stops.
        function retirementWork(s,m){
            const mapGig=(gig,generation)=>{
                const ref=m.references.find(v=>v.serverId===gig.stopId&&v.generation===generation);
                return ref?{...gig,stopId:ref.localId}:null;
            };
            return {work:{gigs:(s.payload.work?.gigs??[]).map(g=>mapGig(g,s.payload.generations[g.stopId])).filter(Boolean),
                planning:s.payload.work?.planning??[]},
                independentGigs:(s.payload.independentGigs??[]).flatMap(row=>{
                    const gig=mapGig(row.gig,row.generation);
                    return gig?[{...row,gig}]:[];
                })};
        }
        async function adoptSupersededQueue(s,r,m,p){
            if(!retirementTarget(s,r))return false;
            const current=snapshot(),cleared=locallyCleared(current);
            if(boundary()&&!cleared)return false;
            const tip=await routeOnlyQueue(s,cleared);
            if(!tip)return false;
            if(!cleared){
                if(!s.payload.history.activePlan||current.history.activePlan?.planId!==s.payload.history.activePlan.planId)return false;
                if(current.history.pending&&!await verifiedReceivedPreview(s,r,m,current,true))return false;
            }
            const basis=await conflictBase(s,r,m);
            if(r.base.revision<=basis.base.revision)return false;
            const review=await automaticReview(p,basis,r,m,current,retirementWork(basis,m));
            // Retire queue and old route together through the existing journal.
            await p.apply(review);
            return true;
        }
        function resumeOutbound(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection(async(p,m)=>{
                online();check(!await p.pending(),"LOCAL_WORK_PENDING");
                let s=await state();check(s&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                if(!s.pending)return {pending:false};
                for(let n=0;n<DRAIN_LIMIT;n++){
                    const pending=s.pending,received=!!pending.receipt;
                    // Receive retirement before validating or replaying
                    // obsolete route references.
                    const expected=await expectedPayload(s,pending);
                    const invalidatesTiming=Array.isArray(s.payload.timing)&&
                        Array.isArray(expected.timing)&&expected.timing.length<s.payload.timing.length&&
                        expected.timing.every(row=>s.payload.timing.some(old=>semantic(row,old)));
                    const observed=await remote(m,{unchangedBase:invalidatesTiming?s.base:null});
                    progress(s,observed,m);
                    if(await adoptSupersededQueue(s,observed,m,p))
                        return {pending:false,localChanged:false,projected:true};
                    requireMappedPayload(s.payload,m);
                    requireMappedPayload(expected,m);
                    await device.dispatchPending(pending,s.base,{transport,online,receiptValid,
                        readBase:async()=>observed.base,persist:()=>persist(s)});
                    const r=received?observed:await remote(m);progress(s,r,m);
                    check(r.base.revision===pending.receipt.receipt.revision&&r.base.digest===pending.receipt.digest&&
                        await digest(r.payload)===pending.expectedDigest,"ROUTE_DEVICE_REMOTE_CHANGED");
                    const next=await acknowledgment(r,m,pending.localDigest);
                    if(!s.tail?.length){
                        await persist(next);
                        return {pending:false,localChanged:await digest(snapshot())!==pending.localDigest};
                    }
                    const [head,...tail]=s.tail;
                    await validatePending(head,next.base,true);
                    next.pending=head;
                    if(tail.length)next.tail=tail;
                    await queueTip(next);
                    await persist(next);
                    s=next;
                }
                return {pending:true,remaining:1+(s.tail?.length??0),
                    localChanged:await digest(snapshot())!==(s.tail?.at(-1)?.localDigest??s.pending.localDigest)};
            });
        }
        async function recoverWorkWrite(event=null){
            const b=boundary();
            check(["work-row","compound-gig","compound-plan","compound-scheduled"].includes(b?.kind)&&
                (!event||semantic(event,b.event)||b.kind==="compound-scheduled"&&
                    semantic(event,{kind:"route",action:"scheduled-gig"})||b.kind==="compound-gig"&&
                    b.event.action==="membership"&&semantic(event,{kind:"route",action:"gig-membership"})),
                "ROUTE_DEVICE_LOCAL_BOUNDARY");
            const e=b.event;
            if(b.kind==="compound-scheduled")return captureRoute({ownerAction:"scheduled-gig",routeWrite:true});
            if(b.kind==="compound-plan")return captureRoute({ownerAction:"day-assignment"});
            if(b.kind==="compound-gig"&&e.kind==="route")
                return captureRoute({clearIndependentSelections:true});
            if(b.kind==="compound-gig"&&e.action==="membership")return captureGig(e,true);
            if(e.kind==="gig")return captureGigOwner(e);
            if(work.refs(snapshot().history).has(e.workItemKind+":"+e.workItemId))
                return captureGig(e,"route-planning");
            return capturePlanningOwner(e);
        }
        function recoverRouteWrite(event=null){
            const b=boundary(),action=b?.action??"route-slot";
            check(!event||semantic(event,{kind:"route",action}),"ROUTE_DEVICE_LOCAL_BOUNDARY");
            return captureRoute({coalesceUnsent:true,routeWrite:true,ownerAction:action,retainSelection:action==="clear-plan"});
        }
        function localReviewStatus(){
            return serial(async()=>{
                const s=await state();
                if(await store.read(journalKey)!==null)return {recovery:true};
                const b=boundary();
                if(!s)return {joined:false,...(b?{boundary:b.kind}:{})};
                return {joined:true,pending:!!s.pending,...(b?{boundary:b.kind}:{}),
                    localChanged:await digest(snapshot())!==(s.tail?.at(-1)?.localDigest??s.pending?.localDigest??s.localDigest),
                    ...(s.tail?{queuedCount:s.tail.length+1}:{})};
            });
        }
        function status(){return serial(async()=>{const s=await state();return {joined:!!s,pending:!!s?.pending};});}
        return Object.freeze({inspect,inspectOperator,inspectUncapturedRoute,stageUncapturedRoute,inspectLocalJoin,joinLocal,inspectPristineMigration,joinPristineMigration,receiveNewer,apply,recover,captureRoute,captureGig,captureGigOwner,capturePlanningOwner,recoverRouteWrite,recoverWorkWrite,resumeOutbound,
            inspectConflict,acceptRemote,discardInterruptedRoute,
            inspectSuperseded,acceptSuperseded,status,localReviewStatus});
    }
    return Object.freeze({createUnifiedWorkRuntime});
});
