(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./fmr-device-route-sync.js"):root.FMRDeviceRouteSync,
        node?require("./fmr-local-work-projection.js"):root.FMRLocalWorkProjection);
    if(node)module.exports=api;else root.FMRUnifiedWorkRuntime=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(device,local){
    "use strict";
    // Opt-in explicit review path, no automatic mount. Reuse the actual
    // authenticated transport and verified address mapping for every
    // inspection, projection and recovery. No second route writer.
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(v,c="UNIFIED_WORK_REVIEW")=>{if(!v)throw Object.assign(Error(c),{code:c});};
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const copy=v=>JSON.parse(JSON.stringify(v));
    const hash=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
    function createUnifiedWorkRuntime({scope,addressController,transport,store,locks,crypto,routeStorage,gigOwner,planningOwner,canProject}={}){
        check(exact(scope,["environment","workspaceId","subject","deviceId"])&&scope.environment==="candidate"&&
            typeof addressController?.withVerifiedRouteMapping==="function"&&typeof transport?.read==="function"&&
            typeof canProject==="function","UNIFIED_WORK_CONFIG");
        scope=Object.freeze({...scope});
        async function target(mapping){
            const r=await transport.read(),record=r?.record,b=r?.base;
            check(exact(record,["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload"])&&
                record.schemaVersion===1&&record.workspaceId===scope.workspaceId&&record.subject===scope.subject&&
                record.addressEpoch===mapping.workspaceEpoch&&exact(b,["epoch","revision","digest","token"])&&
                b.epoch===record.epoch&&b.revision===record.revision&&b.digest===r.digest&&hash(b.digest)&&hash(b.token),
                "UNIFIED_WORK_TARGET");
            // An older route without a work bundle is not a declaration
            // that existing local planning should be erased.
            check(Object.hasOwn(record.payload,"work")||
                record.payload.history.activePlan===null&&record.payload.history.pending===null,
                "UNIFIED_WORK_LEGACY_REVIEW");
            return {...device.toLocalState(record.payload,mapping),base:{epoch:b.epoch,revision:b.revision,digest:b.digest}};
        }
        function withProjection(fn){
            return addressController.withVerifiedRouteMapping({online:true},async mapping=>{
                check(canProject()===true,"LOCAL_WORK_BUSY");
                const projection=local.createProjection({scope,store,locks,crypto,routeStorage,gigOwner,planningOwner,
                    canProject,validIds:()=>new Set(mapping.references.map(r=>r.localId)),
                    verifyTarget:async expected=>equal(await target(mapping),expected)});
                return fn(projection,mapping);
            });
        }
        return Object.freeze({
            inspect:()=>withProjection(async(p,m)=>p.inspect(await target(m))),
            apply:review=>withProjection(p=>p.apply(copy(review))),
            recover:()=>withProjection(p=>p.recover())
        });
    }
    return Object.freeze({createUnifiedWorkRuntime});
});
