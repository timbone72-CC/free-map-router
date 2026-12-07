(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-device-route-sync.js"):root.FMRDeviceRouteSync,
        node?require("./fmr-local-work-projection.js"):root.FMRLocalWorkProjection,
        node?require("./route-history.js"):root.FMRRouteHistory,
        node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-gig-membership.js"):root.FMRGigMembership,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync,
        node?require("./fmr-portable-route-state.js"):root.FMRPortableRouteState);
    if(node)module.exports=api;else root.FMRUnifiedWorkRuntime=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(device,local,routes,work,membership,independent,portable){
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
        canProject,canUseLocal=null,isConnected=null,timingContextForDay=null}={}){
        check(exact(scope,["environment","workspaceId","subject","deviceId"])&&scope.environment==="candidate"&&
            typeof addressController?.withVerifiedRouteMapping==="function"&&typeof transport?.read==="function"&&
            typeof canProject==="function","UNIFIED_WORK_CONFIG");
        scope=Object.freeze({...scope});
        const outbound=canUseLocal!==null||isConnected!==null;
        if(outbound)check(typeof canUseLocal==="function"&&typeof isConnected==="function"&&uuid(scope.deviceId)&&
            typeof crypto?.randomUUID==="function"&&typeof crypto?.subtle?.digest==="function"&&
            typeof transport.prepareIntent==="function"&&typeof transport.save==="function","UNIFIED_WORK_CONFIG");
        const key="active-route-device:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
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
        async function remote(mapping){
            online();
            const r=await transport.read(),record=r?.record,b=r?.base;
            online();
            check(exact(record,["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload"])&&
                record.schemaVersion===1&&record.workspaceId===scope.workspaceId&&record.subject===scope.subject&&
                record.addressEpoch===mapping.workspaceEpoch&&validBase(b)&&
                b.epoch===record.epoch&&b.revision===record.revision&&b.digest===r.digest,
                "UNIFIED_WORK_TARGET");
            check(Object.hasOwn(record.payload,"work")||
                record.payload.history.activePlan===null&&record.payload.history.pending===null,
                "UNIFIED_WORK_LEGACY_REVIEW");
            const target={...await portable.project(record.payload,mapping,timingContextForDay,crypto),base:{epoch:b.epoch,revision:b.revision,digest:b.digest}};
            return {target,base:copy(b),payload:copy(record.payload)};
        }
        async function state(){
            const s=await store.read(key);
            if(s===null)return null;
            check(exact(s,["version","base","addressEpoch","payload","payloadDigest","localDigest","pending"])&&
                s.version===2&&validBase(s.base)&&uuid(s.addressEpoch)&&hash(s.payloadDigest)&&hash(s.localDigest)&&
                bytes(s)<=3*MAX&&await digest(s.payload)===s.payloadDigest,"UNIFIED_WORK_STATE");
            if(s.pending){
                const p=s.pending,o=p.operation;
                check(exact(p,["operation","localDigest","expectedDigest","intentDigest","proof","receipt"])&&
                    hash(p.localDigest)&&hash(p.expectedDigest)&&hash(p.intentDigest)&&o?.schemaVersion===1&&
                    o.epoch===s.base.epoch&&o.baseRevision===s.base.revision&&typeof o.operationId==="string"&&
                    o.operationId.startsWith(o.baseRevision+":")&&uuid(o.operationId.slice(String(o.baseRevision).length+1))&&
                    bytes(o)<=MAX&&await digest({operation:o,localDigest:p.localDigest,expectedDigest:p.expectedDigest})===p.intentDigest&&
                    (p.proof===null||exact(p.proof,["base","intent"])&&equal(p.proof.base,s.base)&&hash(p.proof.intent))&&
                    (p.receipt===null||p.proof!==null&&receiptValid(p.receipt,o)),"UNIFIED_WORK_STATE");
            }
            return s;
        }
        async function persist(s){allowed();check(bytes(s)<=3*MAX,"UNIFIED_WORK_LIMIT");await store.replace(key,copy(s));}
        async function acknowledge(r,m,localDigest){
            await persist({version:2,base:r.base,addressEpoch:m.workspaceEpoch,payload:r.payload,
                payloadDigest:await digest(r.payload),localDigest,pending:null});
        }
        function progress(s,r,m){
            if(s)check(s.addressEpoch===m.workspaceEpoch&&r.base.epoch===s.base.epoch&&r.base.revision>=s.base.revision&&
                (r.base.revision!==s.base.revision||r.base.digest===s.base.digest),"ROUTE_DEVICE_REMOTE_CHANGED");
        }
        function withProjection(fn,connected=true){
            return serial(async()=>{
                if(connected)online();
                return addressController.withVerifiedRouteMapping({online:connected},async mapping=>{
                check(canProject()===true,"LOCAL_WORK_BUSY");
                const projection=local.createProjection({scope,store,locks,crypto,routeStorage,gigOwner,planningOwner,
                    canProject:()=>{allowed();return canProject()===true;},
                    validIds:()=>new Set(mapping.references.map(r=>r.localId)),
                    verifyTarget:async expected=>equal((await remote(mapping)).target,expected),returnSnapshot:outbound});
                    return fn(projection,mapping);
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
                return p.inspect(r.target);
            });
        }
        function apply(review){
            return withProjection(async(p,m)=>{
                const s=outbound?await noPending(p):null,r=await remote(m);progress(s,r,m);
                check(equal(r.target,review.target),"LOCAL_WORK_TARGET_CHANGED");
                const result=await p.apply(copy(review));
                if(outbound){
                    const after=await remote(m);check(equal(after.base,r.base)&&equal(after.target,r.target),"LOCAL_WORK_TARGET_CHANGED");
                    check(semantic(snapshot(),result.snapshot),"UNIFIED_WORK_LOCAL_CHANGED");
                    await acknowledge(after,m,await digest(result.snapshot));
                }
                const {snapshot:_snapshot,...status}=result;return status;
            });
        }
        function recover(){
            return withProjection(async(p,m)=>{
                const s=outbound?await state():null;check(!s?.pending,"ROUTE_DEVICE_PENDING");
                const had=await p.pending(),r=await remote(m);progress(s,r,m);
                const result=await p.recover();
                if(outbound&&had){
                    const after=await remote(m);check(equal(after.target,r.target),"LOCAL_WORK_TARGET_CHANGED");
                    check(semantic(snapshot(),result.snapshot),"UNIFIED_WORK_LOCAL_CHANGED");
                    await acknowledge(after,m,await digest(result.snapshot));
                }
                const {snapshot:_snapshot,...status}=result;return status;
            });
        }
        function canonicalRoute(current,m){
            return portable.capture(current.history,work.capture(current.history,current.gigs,current.planning),m,timingContextForDay,crypto);
        }
        function withoutIndependent(payload){const {independentGigs,...route}=payload;return route;}
        function localRow(current,m,row){
            const ref=m.references.find(r=>r.serverId===row.gig.stopId&&r.generation===row.generation);
            check(ref,"ROUTE_DEVICE_GENERATION");
            const gig=current.gigs.find(g=>g.id===row.gig.id);
            check(gig&&semantic(gig,{...row.gig,stopId:ref.localId}),"UNIFIED_WORK_LOCAL_CHANGED");
            if(Object.hasOwn(row,"planning"))check(semantic(current.planning.find(p=>p.kind==="gig"&&p.workItemId===gig.id)??null,row.planning),
                "UNIFIED_WORK_LOCAL_CHANGED");
        }
        async function stage(s,m,current,fields,expected){
            const operation={schemaVersion:1,epoch:s.base.epoch,baseRevision:s.base.revision,
                operationId:s.base.revision+":"+crypto.randomUUID(),...fields};
            check(bytes(operation)<=MAX&&bytes(expected)<=MAX,"UNIFIED_WORK_LIMIT");
            const localDigest=await digest(current),expectedDigest=await digest(expected);
            const intentDigest=await digest({operation,localDigest,expectedDigest});
            check(equal(snapshot(),current),"UNIFIED_WORK_LOCAL_CHANGED");
            await persist({...s,pending:{operation,localDigest,expectedDigest,intentDigest,proof:null,receipt:null}});
            return {pending:true};
        }
        // Explicit owner notification only. No inference of independent
        // creation/deletion from the entire saved-gig collection.
        function captureRoute(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection(async(p,m)=>{
                const s=await noPending(p);check(s&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                const current=snapshot(),payload=await canonicalRoute(current,m);
                if(Object.hasOwn(s.payload,"timing")&&!Object.hasOwn(payload,"timing"))payload.timing=[];
                const transfers=membership.expectedTransfers(s.payload,payload).map(t=>{
                    if(t.direction!=="out")return t;
                    const local=current.gigs.find(g=>g.id===t.id);
                    check(local&&local.routeIncluded===false,"GIG_SYNC_ROUTE_REVIEW");
                    return {...t,updatedAt:local.updatedAt};
                });
                const rows=membership.apply(s.payload,payload,transfers);
                const expected={...payload,...(rows.length||Object.hasOwn(s.payload,"independentGigs")?{independentGigs:rows}:{})};
                // All governed independent occurrences must still exist.
                // A transfer-out must be reflected by the existing owner;
                // do not infer deletion or silently change its checkbox.
                for(const row of rows)localRow(current,m,row);
                if(semantic(expected,s.payload))return {pending:false};
                return stage(s,m,current,{payload,...(transfers.length?{transfers}:{})},expected);
            },isConnected()===true);
        }
        function captureGig(intent){
            check(outbound,"UNIFIED_WORK_CONFIG");
            intent=copy(intent);
            return withProjection(async(p,m)=>{
                const s=await noPending(p);check(s&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                const current=snapshot(),route=await canonicalRoute(current,m),oldRoute=withoutIndependent(s.payload);
                if(Object.hasOwn(oldRoute,"timing")&&!Object.hasOwn(route,"timing"))route.timing=[];
                // A legacy empty seed has no work field. No nonempty
                // route/planning edit is acknowledged by an independent op.
                const {work:routeWork,...routeOnly}=route;
                check(semantic(route,oldRoute)||!Object.hasOwn(oldRoute,"work")&&
                    route.history.activePlan===null&&route.history.pending===null&&semantic(routeOnly,oldRoute)&&
                    routeWork.gigs.length===0&&routeWork.planning.length===0,
                    "UNIFIED_WORK_ROUTE_CHANGED");
                const gigIntent=device.toCanonicalGigIntent(intent,m);
                check(gigIntent.observedRevision===s.base.revision,"ROUTE_DEVICE_REMOTE_CHANGED");
                const generations=Object.fromEntries(m.references.map(r=>[r.serverId,r.generation]));
                const protectedGigIds=new Set([...work.refs(s.payload.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
                const result=independent.prepare({addressEpoch:s.addressEpoch,revision:s.base.revision,gigs:s.payload.independentGigs??[]},
                    gigIntent,{addressEpoch:m.workspaceEpoch,generations,protectedGigIds,approvedDeletion:gigIntent.kind==="delete"});
                for(const row of result.gigs)localRow(current,m,row);
                if(gigIntent.kind==="delete")check(!current.gigs.some(g=>g.id===gigIntent.id),"UNIFIED_WORK_LOCAL_CHANGED");
                if(!result.changed)return {pending:false};
                return stage(s,m,current,{gigIntent},{...s.payload,independentGigs:result.gigs});
            },isConnected()===true);
        }
        function resumeOutbound(){
            check(outbound,"UNIFIED_WORK_CONFIG");
            return withProjection(async(p,m)=>{
                online();check(!await p.pending(),"LOCAL_WORK_PENDING");
                const s=await state();check(s&&s.addressEpoch===m.workspaceEpoch,"ROUTE_DEVICE_JOIN");
                if(!s.pending)return {pending:false};
                const pending=s.pending;
                await device.dispatchPending(pending,s.base,{transport,online,receiptValid,
                    readBase:async()=>{const r=await remote(m);progress(s,r,m);return r.base;},persist:()=>persist(s)});
                const r=await remote(m);progress(s,r,m);
                check(r.base.revision===pending.receipt.receipt.revision&&r.base.digest===pending.receipt.digest&&
                    await digest(r.payload)===pending.expectedDigest,"ROUTE_DEVICE_REMOTE_CHANGED");
                await acknowledge(r,m,pending.localDigest);
                return {pending:false,localChanged:await digest(snapshot())!==pending.localDigest};
            });
        }
        function status(){return serial(async()=>{const s=await state();return {joined:!!s,pending:!!s?.pending};});}
        return Object.freeze({inspect,apply,recover,captureRoute,captureGig,resumeOutbound,status});
    }
    return Object.freeze({createUnifiedWorkRuntime});
});
