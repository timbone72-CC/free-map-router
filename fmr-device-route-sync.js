(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./route-history.js"):root.FMRRouteHistory,
        node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync);
    if(typeof module==="object"&&module.exports)module.exports=api;else root.FMRDeviceRouteSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(routes,work,independent){
    "use strict";
    // Inactive browser-compatible adapter. No endpoint, listener, timer,
    // cache asset, DOM or live storage registration is installed here.
    const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
    const HASH=/^[a-f0-9]{64}$/;
    const MAX=1024*1024;
    const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!Object.hasOwn(Object.prototype,v)&&v!=="prototype";
    const uuid=v=>typeof v==="string"&&UUID.test(v);
    const hash=v=>typeof v==="string"&&HASH.test(v);
    const rev=v=>Number.isSafeInteger(v)&&v>=0;
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const fail=code=>Object.assign(Error(code),{code});
    const check=(v,c="ROUTE_DEVICE_REVIEW")=>{if(!v)throw fail(c);};
    const clone=v=>JSON.parse(JSON.stringify(v));
    const raw=v=>JSON.stringify(v);
    const equal=(a,b)=>raw(a)===raw(b);
    const bytes=v=>new TextEncoder().encode(raw(v)).length;
    function canonical(history){
        const next=clone(routes.normalizeRouteHistory(history));
        check(equal(history,next),"ROUTE_DEVICE_HISTORY_INVALID");
        check(bytes(next)<=MAX,"ROUTE_DEVICE_LIMIT");
        return next;
    }
    function references(history,allowWork=false){
        const ids=new Set();
        const add=s=>{
            if(!s)return;
            // These facts have additional device-local owners. Until their
            // projection is implemented, refuse, never strip them.
            check(s.schedule===null&&(!s.fieldStart||allowWork)&&(allowWork||
                Object.keys(s.gigIdsByStopId).length===0&&s.gigManagedStopIds.length===0),"ROUTE_DEVICE_FEATURE_REVIEW");
            for(const k of s.routeIds)ids.add(k);
        };
        const items=list=>{for(const item of list||[]){
            check(allowWork||item.kind!=="gig","ROUTE_DEVICE_FEATURE_REVIEW");ids.add(item.stopId);
        }};
        add(history.pending);
        if(history.activePlan){
            items(history.activePlan.workItems);items(history.activePlan.standaloneStops);
            for(const day of history.activePlan.days){
                add(day.google);add(day.basic);items(day.completedWorkItems);items(day.completedStandaloneStops);
            }
        }
        check(ids.size<=5000&&[...ids].every(id),"ROUTE_DEVICE_MAPPING");
        return [...ids];
    }
    function mapping(value){
        check(exact(value,["workspaceEpoch","references"])&&uuid(value.workspaceEpoch)&&
            Array.isArray(value.references)&&value.references.length<=5000,"ROUTE_DEVICE_MAPPING");
        const from=new Map(),to=new Map();
        for(const r of value.references){
            check(exact(r,["localId","serverId","generation"])&&id(r.localId)&&id(r.serverId)&&
                rev(r.generation)&&r.generation>0&&!from.has(r.localId)&&!to.has(r.serverId),"ROUTE_DEVICE_MAPPING");
            from.set(r.localId,r);to.set(r.serverId,r);
        }
        return {epoch:value.workspaceEpoch,from,to};
    }
    function transform(history,lookup,allowWork=false){
        const h=canonical(history),ids=references(h,allowWork);
        const mapped=new Map(ids.map(k=>[k,lookup(k)]));
        check([...mapped.values()].every(id)&&new Set(mapped.values()).size===mapped.size,"ROUTE_DEVICE_MAPPING");
        const get=k=>{check(mapped.has(k),"ROUTE_DEVICE_MAPPING");return mapped.get(k);};
        const items=list=>list?.map(x=>({...x,stopId:get(x.stopId)}));
        function snapshot(s){
            if(!s)return null;
            const next={...s,routeIds:s.routeIds.map(get),gigManagedStopIds:s.gigManagedStopIds.map(get)};
            for(const k of ["orderIdsByStopId","workbookPayByStopId","gigIdsByStopId"])
                next[k]=Object.fromEntries(Object.entries(s[k]).map(([key,value])=>[get(key),value]));
            return next;
        }
        if(h.activePlan){
            const p=h.activePlan;
            p.workItems=items(p.workItems);p.standaloneStops=items(p.standaloneStops);
            p.days=p.days.map(d=>({...d,google:snapshot(d.google),basic:snapshot(d.basic),
                ...(d.completedWorkItems?{completedWorkItems:items(d.completedWorkItems)}:{}),
                ...(d.completedStandaloneStops?{completedStandaloneStops:items(d.completedStandaloneStops)}:{})}));
        }
        h.pending=snapshot(h.pending);
        return canonical(h);
    }
    function toCanonical(history,proof){
        const m=mapping(proof),generations={};
        const mapped=transform(history,k=>{
            const ref=m.from.get(k);check(ref,"ROUTE_DEVICE_MAPPING");
            generations[ref.serverId]=ref.generation;return ref.serverId;
        });
        const payload={history:mapped,generations};
        check(bytes(payload)<=MAX,"ROUTE_DEVICE_LIMIT");
        return payload;
    }
    function toLocal(payload,proof){
        const m=mapping(proof);
        check(exact(payload,["history","generations"]),"ROUTE_DEVICE_MAPPING");
        const ids=references(canonical(payload.history));
        check(exact(payload.generations,ids),"ROUTE_DEVICE_MAPPING");
        const result=transform(payload.history,k=>{
            const ref=m.to.get(k);
            check(ref&&ref.generation===payload.generations[k],"ROUTE_DEVICE_GENERATION");
            return ref.localId;
        });
        // Prove the mapping is reversible, including work identity and all
        // supported route metadata, not merely the list of physical stops.
        const again=toCanonical(result,proof);
        check(equal(again.history,payload.history)&&Object.entries(payload.generations).every(([k,v])=>again.generations[k]===v),"ROUTE_DEVICE_MAPPING");
        return result;
    }
    // Exact full current-plan work mapping. The old route-only API still
    // refuses gig dependencies, so older controllers cannot discard them.
    function toCanonicalWork(history,bundle,proof){
        const m=mapping(proof),generations={};
        const lookup=k=>{const ref=m.from.get(k);check(ref,"ROUTE_DEVICE_MAPPING");return ref.serverId;};
        const mapped=transform(history,k=>{
            const ref=m.from.get(k);check(ref,"ROUTE_DEVICE_MAPPING");
            generations[ref.serverId]=ref.generation;return ref.serverId;
        },true);
        const payload={history:mapped,generations,work:work.remap(history,mapped,bundle,lookup)};
        check(bytes(payload)<=MAX,"ROUTE_DEVICE_LIMIT");
        return payload;
    }
    function toLocalWork(payload,proof){
        const m=mapping(proof);
        check(exact(payload,["history","generations","work"]),"ROUTE_DEVICE_MAPPING");
        const ids=references(canonical(payload.history),true);
        check(exact(payload.generations,ids),"ROUTE_DEVICE_MAPPING");
        const lookup=k=>{const ref=m.to.get(k);check(ref&&ref.generation===payload.generations[k],"ROUTE_DEVICE_GENERATION");return ref.localId;};
        const history=transform(payload.history,lookup,true);
        const bundle=work.remap(payload.history,history,payload.work,lookup);
        const result={history,work:bundle};
        const again=toCanonicalWork(history,bundle,proof);
        check(equal(again.history,payload.history)&&equal(again.work,payload.work)&&
            Object.entries(payload.generations).every(([k,v])=>again.generations[k]===v),"ROUTE_DEVICE_MAPPING");
        return result;
    }
    // Unified read projection. Independent occurrences have their own
    // authoritative canonical address generation, even outside the plan.
    function toLocalState(payload,proof){
        check(exact(payload,["history","generations",...(Object.hasOwn(payload,"work")?["work"]:[]),
            ...(Object.hasOwn(payload,"independentGigs")?["independentGigs"]:[])]),"ROUTE_DEVICE_MAPPING");
        const m=mapping(proof);
        const {independentGigs=[],...route}=payload;
        independent.validateCollection(independentGigs);
        const h=Object.hasOwn(route,"work")?toLocalWork(route,proof):{history:toLocal(route,proof),work:{gigs:[],planning:[]}};
        const refs=new Set([...work.refs(h.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
        check(independentGigs.every(r=>!refs.has(r.gig.id)),"ROUTE_DEVICE_MAPPING");
        const localRows=independentGigs.map(r=>{
            const ref=m.to.get(r.gig.stopId);
            check(ref&&ref.generation===r.generation,"ROUTE_DEVICE_GENERATION");
            return {...clone(r),gig:{...r.gig,stopId:ref.localId}};
        });
        independent.validateCollection(localRows);
        return {...h,independentGigs:localRows};
    }
    function toCanonicalGigIntent(intent,proof){
        check(exact(intent,["kind","id","before","after","observedRevision"]),"ROUTE_DEVICE_MAPPING");
        const m=mapping(proof);
        const convert=row=>{
            if(row===null)return null;
            independent.validateCollection([row]);
            const ref=m.from.get(row.gig.stopId);
            check(ref&&ref.generation===row.generation,"ROUTE_DEVICE_GENERATION");
            return {...clone(row),gig:{...row.gig,stopId:ref.serverId}};
        };
        return {...clone(intent),before:convert(intent.before),after:convert(intent.after)};
    }
    // Shared exact-envelope dispatch for either inactive controller mode.
    // Persist proof before dispatch and receipt before readback. Never
    // regenerate a proof or operation after a possible dispatch.
    async function dispatchPending(p,base,{transport,online,readBase,persist,receiptValid}){
        if(!p.proof){
            const current=await readBase();
            check(equal(current,base),"ROUTE_DEVICE_REMOTE_CHANGED");
            online();
            p.proof=clone(await transport.prepareIntent(clone(p.operation),clone(base)));
            check(exact(p.proof,["base","intent"])&&equal(p.proof.base,base)&&hash(p.proof.intent),"ROUTE_DEVICE_REMOTE");
            await persist();
        }
        if(!p.receipt){
            online();
            const result=clone(await transport.save(clone(p.operation),clone(p.proof)));
            check(receiptValid(result,p.operation),"ROUTE_DEVICE_RECEIPT");
            p.receipt=result;await persist();
        }
        return p.receipt;
    }
    function createDeviceRouteController({scope,store,locks,crypto,addressController,routeStorage,transport,canUseLocal,isConnected,canProject}={}){
        check(exact(scope,["environment","workspaceId","subject","deviceId"])&&scope.environment==="candidate"&&
            id(scope.workspaceId)&&id(scope.subject)&&uuid(scope.deviceId)&&typeof store?.read==="function"&&
            typeof store?.replace==="function"&&typeof locks?.request==="function"&&typeof crypto?.randomUUID==="function"&&
            typeof crypto?.subtle?.digest==="function"&&typeof addressController?.withVerifiedRouteMapping==="function"&&
            typeof routeStorage?.getItem==="function"&&typeof routeStorage?.setItem==="function"&&
            ["read","prepareIntent","save","retireDeletedReferences"].every(k=>typeof transport?.[k]==="function")&&
            [canUseLocal,isConnected,canProject].every(f=>typeof f==="function"),"ROUTE_DEVICE_CONFIG");
        scope=Object.freeze({...scope});
        const key="active-route-device:"+raw([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        const authorized=()=>check(canUseLocal()===true,"ROUTE_DEVICE_DENIED");
        const online=()=>{authorized();check(isConnected()===true,"ROUTE_DEVICE_OFFLINE");};
        const serial=fn=>locks.request("fnr-active-route:"+key,{mode:"exclusive"},async()=>{authorized();return fn();});
        const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw(v))))).map(b=>b.toString(16).padStart(2,"0")).join("");
        const baseValid=b=>exact(b,["epoch","revision","digest","token"])&&uuid(b.epoch)&&rev(b.revision)&&hash(b.digest)&&hash(b.token);
        const current=()=>{
            authorized();
            const stored=routeStorage.getItem(routes.STORAGE_KEY);
            // No tolerant read that could silently convert corrupt data to
            // an empty plan. The existing owner still performs actual writes.
            const h=stored===null?clone(routes.normalizeRouteHistory(null)):canonical(JSON.parse(stored));
            references(h);return h;
        };
        async function state(){
            const s=await store.read(key);
            if(s===null)return null;
            check(exact(s,["version","base","addressEpoch","localDigest","pending","projection"])&&s.version===1&&
                baseValid(s.base)&&uuid(s.addressEpoch)&&hash(s.localDigest)&&bytes(s)<=3*MAX,"ROUTE_DEVICE_STORAGE");
            if(s.pending){
                const p=s.pending,o=p.operation;
                check(exact(p,["operation","localDigest","proof","receipt","intentDigest"])&&hash(p.localDigest)&&hash(p.intentDigest)&&
                    exact(o,["schemaVersion","epoch","baseRevision","operationId","payload"])&&o.schemaVersion===1&&
                    o.epoch===s.base.epoch&&o.baseRevision===s.base.revision&&typeof o.operationId==="string"&&
                    o.operationId.startsWith(o.baseRevision+":")&&uuid(o.operationId.slice(String(o.baseRevision).length+1))&&
                    exact(o.payload,["history","generations"])&&bytes(o)<=MAX&&
                    exact(o.payload.generations,references(canonical(o.payload.history)))&&
                    Object.values(o.payload.generations).every(v=>rev(v)&&v>0)&&
                    await digest({operation:o,localDigest:p.localDigest})===p.intentDigest&&
                    (p.proof===null||exact(p.proof,["base","intent"])&&equal(p.proof.base,s.base)&&hash(p.proof.intent))&&
                    (p.receipt===null||p.proof!==null&&receiptValid(p.receipt,o)),"ROUTE_DEVICE_STORAGE");
            }
            if(s.projection){
                const p=s.projection;
                check(!s.pending&&exact(p,["beforeDigest","afterDigest","history","base","addressEpoch"])&&
                    hash(p.beforeDigest)&&hash(p.afterDigest)&&baseValid(p.base)&&uuid(p.addressEpoch)&&
                    await digest(canonical(p.history))===p.afterDigest,"ROUTE_DEVICE_STORAGE");
            }
            return s;
        }
        async function persist(s){authorized();check(bytes(s)<=3*MAX,"ROUTE_DEVICE_LIMIT");await store.replace(key,clone(s));}
        function receiptValid(r,o){
            return exact(r,["receipt","digest"])&&hash(r.digest)&&exact(r.receipt,["operationId","revision","outcome"])&&
                r.receipt.operationId===o.operationId&&
                (r.receipt.outcome==="unchanged"&&r.receipt.revision===o.baseRevision||
                    ["committed","replay"].includes(r.receipt.outcome)&&r.receipt.revision===o.baseRevision+1);
        }
        async function remote(m){
            online();
            const r=clone(await transport.read());
            online();
            check(exact(r,["record","digest","addressRevision","base"])&&baseValid(r.base)&&hash(r.digest)&&
                r.base.digest===r.digest&&rev(r.addressRevision)&&
                exact(r.record,["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload"])&&
                r.record.schemaVersion===1&&r.record.workspaceId===scope.workspaceId&&r.record.subject===scope.subject&&
                r.record.epoch===r.base.epoch&&r.record.revision===r.base.revision&&r.record.addressEpoch===m.workspaceEpoch,
                "ROUTE_DEVICE_REMOTE");
            return {base:r.base,addressEpoch:r.record.addressEpoch,local:toLocal(r.record.payload,m),payload:r.record.payload};
        }
        function progress(s,r){
            check(r.addressEpoch===s.addressEpoch&&r.base.epoch===s.base.epoch&&r.base.revision>=s.base.revision&&
                (r.base.revision!==s.base.revision||r.base.digest===s.base.digest),"ROUTE_DEVICE_REMOTE_CHANGED");
        }
        async function recover(s,m){
            if(!s?.projection)return s;
            const p=s.projection;
            check(m.workspaceEpoch===p.addressEpoch,"ROUTE_DEVICE_MAPPING");
            // Revalidate the exact remote target on reconnect. Do not apply
            // an older journal after another device has replaced its plan.
            const r=await remote(m);
            check(equal(r.base,p.base)&&equal(r.local,p.history),"ROUTE_DEVICE_REMOTE_CHANGED");
            const present=await digest(current());
            check(present===p.beforeDigest||present===p.afterDigest,"ROUTE_DEVICE_LOCAL_CHANGED");
            if(present!==p.afterDigest){
                online();check(canProject()===true,"ROUTE_DEVICE_LOCAL_BUSY");
                // Check synchronously again immediately before the existing
                // route owner writes. No await between the check and write.
                const expected=current();
                check(await digest(expected)===p.beforeDigest,"ROUTE_DEVICE_LOCAL_CHANGED");
                online();check(canProject()===true&&equal(current(),expected),"ROUTE_DEVICE_LOCAL_CHANGED");
                routes.writeRouteHistory(routeStorage,routes.markRestoreReplacement(clone(p.history)),
                    new Set(m.references.map(x=>x.localId)));
                check(equal(current(),p.history),"ROUTE_DEVICE_PROJECTION");
            }
            const done={version:1,base:p.base,addressEpoch:p.addressEpoch,localDigest:p.afterDigest,pending:null,projection:null};
            await persist(done);return done;
        }
        async function project(s,r,m,expected){
            const beforeDigest=await digest(expected),afterDigest=await digest(r.local);
            check(equal(current(),expected),"ROUTE_DEVICE_LOCAL_CHANGED");
            if(beforeDigest===afterDigest){
                const done={version:1,base:r.base,addressEpoch:r.addressEpoch,localDigest:afterDigest,pending:null,projection:null};
                await persist(done);return done;
            }
            check(canProject()===true,"ROUTE_DEVICE_LOCAL_BUSY");
            const journal={...s,pending:null,projection:{beforeDigest,afterDigest,history:r.local,base:r.base,addressEpoch:r.addressEpoch}};
            await persist(journal);
            return recover(journal,m);
        }
        function withMap(connected,fn){return addressController.withVerifiedRouteMapping({online:connected},fn);}
        // Initial adoption requires an explicit review token returned by
        // inspectJoin, bound to the exact local and remote versions.
        function inspectJoin(){return serial(async()=>withMap(true,async m=>{
            check(await state()===null,"ROUTE_DEVICE_JOINED");
            const local=current(),r=await remote(m);
            return {localDigest:await digest(local),base:r.base,addressEpoch:r.addressEpoch,same:equal(local,r.local)};
        }));}
        function join(review,choice){return serial(async()=>withMap(true,async m=>{
            check(await state()===null&&["adopt","keepLocal"].includes(choice),"ROUTE_DEVICE_JOIN");
            const local=current(),r=await remote(m);
            check(exact(review,["localDigest","base","addressEpoch","same"])&&review.localDigest===await digest(local)&&
                equal(review.base,r.base)&&review.addressEpoch===r.addressEpoch&&review.same===equal(local,r.local)&&
                equal(current(),local),"ROUTE_DEVICE_JOIN_CHANGED");
            const s={version:1,base:r.base,addressEpoch:r.addressEpoch,localDigest:await digest(r.local),pending:null,projection:null};
            if(choice==="adopt")await project(s,r,m,local);
            else {await persist(s);await capture(s,m,local);}
            return {joined:true};
        }));}
        async function capture(s,m,history){
            check(s&&!s.projection&&!s.pending&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_PENDING");
            check(canProject()===true,"ROUTE_DEVICE_LOCAL_BUSY");
            const localDigest=await digest(history);
            if(localDigest===s.localDigest)return {pending:false};
            const operation={schemaVersion:1,epoch:s.base.epoch,baseRevision:s.base.revision,
                operationId:s.base.revision+":"+crypto.randomUUID(),payload:toCanonical(history,m)};
            check(bytes(operation)<=MAX&&equal(current(),history),"ROUTE_DEVICE_LOCAL_CHANGED");
            const pending={operation,localDigest,proof:null,receipt:null,intentDigest:await digest({operation,localDigest})};
            check(equal(current(),history),"ROUTE_DEVICE_LOCAL_CHANGED");
            await persist({...s,pending});return {pending:true};
        }
        function captureLocal(){return serial(async()=>withMap(isConnected()===true,async m=>{
            const s=await state();
            return capture(s,m,current());
        }));}
        function resume(){return serial(async()=>{
            online();
            return withMap(true,async m=>{
                let s=await state();
                check(s&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                if(s.projection){await recover(s,m);return {pending:false,projected:true};}
                if(s.pending){
                    const p=s.pending;
                    const mapped=toLocal(p.operation.payload,m);
                    check(await digest(mapped)===p.localDigest,"ROUTE_DEVICE_MAPPING");
                    await dispatchPending(p,s.base,{transport,online,receiptValid,
                        readBase:async()=>{const r=await remote(m);progress(s,r);return r.base;},
                        persist:()=>persist(s)});
                    const r=await remote(m);progress(s,r);
                    check(r.base.revision===p.receipt.receipt.revision&&r.base.digest===p.receipt.digest&&
                        equal(r.local,mapped),"ROUTE_DEVICE_REMOTE_CHANGED");
                    // A newer local edit remains untouched. It can be
                    // captured separately against this acknowledged base.
                    await persist({version:1,base:r.base,addressEpoch:r.addressEpoch,localDigest:p.localDigest,pending:null,projection:null});
                    return {pending:false,localChanged:await digest(current())!==p.localDigest};
                }
                const local=current();
                check(await digest(local)===s.localDigest,"ROUTE_DEVICE_LOCAL_CHANGED");
                // Internal maintenance is allowed only without local or
                // queued divergence; the server derives exact tombstones.
                let r;
                try{r=await remote(m);}
                catch(e){
                    if(e?.code!=="ROUTE_SYNC_REFERENCE_CONFLICT")throw e;
                    online();await transport.retireDeletedReferences();
                    r=await remote(m);
                }
                progress(s,r);
                await project(s,r,m,local);
                return {pending:false,projected:true};
            });
        });}
        // An explicit reviewed adoption can discard only a provably unsent
        // intent or one with an already verified receipt. A possible dispatch
        // without receipt must first be resolved through its exact retry.
        async function conflictReview(s,m){
            check(s&&!s.projection&&(!s.pending||s.pending.proof===null||s.pending.receipt!==null),
                "ROUTE_DEVICE_UNCONFIRMED");
            const local=current(),r=await remote(m);progress(s,r);
            if(s.pending?.receipt){
                const receipt=s.pending.receipt;
                check(r.base.revision>=receipt.receipt.revision&&
                    (r.base.revision!==receipt.receipt.revision||r.base.digest===receipt.digest),
                    "ROUTE_DEVICE_REMOTE_CHANGED");
            }
            const review={localDigest:await digest(local),base:r.base,addressEpoch:r.addressEpoch,
                pendingId:s.pending?.operation.operationId??null};
            check(equal(current(),local),"ROUTE_DEVICE_LOCAL_CHANGED");
            return {review,local,r};
        }
        function inspectConflict(){return serial(async()=>withMap(true,async m=>
            (await conflictReview(await state(),m)).review));}
        function acceptRemote(review){return serial(async()=>withMap(true,async m=>{
            const s=await state(),v=await conflictReview(s,m);
            check(equal(review,v.review),"ROUTE_DEVICE_REVIEW_CHANGED");
            await project(s,v.r,m,v.local);
            return {pending:false,projected:true};
        }));}
        function inspect(){return serial(async()=>{
            const s=await state();
            return {joined:s!==null,pending:!!s?.pending,projecting:!!s?.projection};
        });}
        return Object.freeze({inspectJoin,join,captureLocal,resume,inspectConflict,acceptRemote,inspect});
    }
    return Object.freeze({toCanonical,toLocal,toCanonicalWork,toLocalWork,toLocalState,toCanonicalGigIntent,dispatchPending,createDeviceRouteController});
});
