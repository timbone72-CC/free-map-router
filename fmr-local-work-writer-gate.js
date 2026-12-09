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
            device:"active-route-device:"+JSON.stringify(fields.map(k=>ordered[k]))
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
            storage:root.localStorage,ownsStorage,
            readPending:async()=>await store.read(keys.journal)!==null
        });
        check(await gate.start(),"LOCAL_WRITER_NOT_OWNER");
        return Object.freeze({scope:Object.freeze({...scope}),store,gate,keys,
            storage:root.localStorage,crypto:root.crypto});
    }

    async function verifyRestoreBoundary(prepared){
        const journal=await prepared.store.read(prepared.keys.journal);
        const device=await prepared.store.read(prepared.keys.device);
        check(journal===null&&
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
        ownsStorage,storage,readPending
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

        function canWrite(){
            return started&&owns()&&!blocked&&!running&&!capturing;
        }

        function assertWrite(target,key){
            check(started&&owns()&&target===storage,
                "LOCAL_WRITER_NOT_OWNER");

            if(permit&&permit.key===key&&!permit.used){
                permit.used=true;
                return;
            }

            if(capturing)throw Object.assign(Error("A route or gig save is being recorded. Try this action again when saving finishes."),
                {code:"LOCAL_WRITER_CAPTURE_PENDING"});
            check(canWrite(),"LOCAL_WRITER_RECOVERY_REQUIRED");
        }

        function beginCapture(){
            check(canWrite(),"LOCAL_WRITER_CAPTURE_PENDING");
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

        async function runProjection(fn){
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
            runProjection,writeProjection,dispose
        });
    }

    return Object.freeze({createWriterGate,scopedKeys,prepareLocalWriter,verifyRestoreBoundary});
});
