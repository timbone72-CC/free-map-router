(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRSharedSyncQueue = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const DB = "fmr-shared-sync-v1", STORE = "pending";
    const MAX_ENTRIES = 100, MAX_BYTES = 8 * 1024 * 1024;
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const HASH = /^[0-9a-f]{64}$/;
    const ID = /^[A-Za-z0-9_-]{1,128}$/;
    const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
        Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
    const fail = code => Object.assign(Error(code), { code });
    const clone = v => JSON.parse(JSON.stringify(v));
    const bytes = v => new TextEncoder().encode(JSON.stringify(v)).length;
    const revision = v => Number.isSafeInteger(v) && v >= 0;
    const safeId = v => typeof v === "string" && ID.test(v) &&
        !Object.hasOwn(Object.prototype,v) && v !== "prototype";
    const canonical = v => Array.isArray(v) ? v.map(canonical) :
        v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k,canonical(v[k])])) : v;
    function scopeKey(scope) {
        if (!exact(scope,["environment","workspaceId","subject","deviceId"]) ||
            scope.environment !== "candidate" || !safeId(scope.workspaceId) ||
            !safeId(scope.subject) || typeof scope.deviceId !== "string" || !UUID.test(scope.deviceId))
            throw fail("SYNC_SCOPE_INVALID");
        return JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
    }
    const fields=["identity","pin","label","source","notes"];
    const text=v=>typeof v==="string";
    const identity=v=>exact(v,["address","addressAliases"]) && text(v.address) &&
        Array.isArray(v.addressAliases) && v.addressAliases.every(text);
    const pin=v=>exact(v,["latitude","longitude","placeId","pinStatus"]) &&
        (v.latitude===null && v.longitude===null || Number.isFinite(v.latitude) && Number.isFinite(v.longitude)) &&
        text(v.placeId) && ["unverified","geocoded","manual"].includes(v.pinStatus);
    const validField=(f,v)=>f==="identity"?identity(v):f==="pin"?pin(v):text(v);
    const proofToken=v=>typeof v==="string" && HASH.test(v);
    function validChange(c,p) {
        if(c.kind==="create") return exact(c,["kind","localId",...fields]) && safeId(c.localId) &&
            fields.every(f=>validField(f,c[f])) && exact(p,[]);
        if(c.kind==="private") return exact(c,["kind","field","baseFieldRevision","value"]) &&
            revision(c.baseFieldRevision) &&
            (c.field==="home" && (c.value===null || exact(c.value,["identity","pin"]) && identity(c.value.identity) && pin(c.value.pin)) &&
                exact(p,["home"]) && proofToken(p.home) ||
             c.field==="homeByEnabled" && typeof c.value==="boolean" && exact(p,["homeByEnabled"]) && proofToken(p.homeByEnabled));
        if(c.kind==="delete")return exact(c,["kind","id","generation","baseRecordRevision"])&&safeId(c.id)&&
            revision(c.generation)&&c.generation>0&&revision(c.baseRecordRevision)&&c.baseRecordRevision>0&&
            exact(p,["removal"])&&proofToken(p.removal);
        if(c.kind==="readd")return exact(c,["kind","id","generation","deletedRevision",...fields])&&safeId(c.id)&&
            revision(c.generation)&&c.generation>0&&revision(c.deletedRevision)&&c.deletedRevision>0&&
            fields.every(f=>validField(f,c[f]))&&exact(p,["removal"])&&proofToken(p.removal);
        if(c.kind==="edit") {
            if(!exact(c,["kind","id","generation","fields"]) || !safeId(c.id) ||
                !revision(c.generation) || c.generation===0 || !c.fields || typeof c.fields!=="object" ||
                Array.isArray(c.fields)) return false;
            const names=Object.keys(c.fields);
            return names.length>0 && names.every(f=>fields.includes(f) &&
                exact(c.fields[f],["baseFieldRevision","value"]) && revision(c.fields[f].baseFieldRevision) &&
                validField(f,c.fields[f].value)) && exact(p,names) && names.every(f=>proofToken(p[f]));
        }
        return false;
    }
    function workbookProof(w) {
        return exact(w,["digest","updatedAt","orderIds"])&&proofToken(w.digest)&&
            typeof w.updatedAt==="string"&&Number.isFinite(Date.parse(w.updatedAt))&&new Date(w.updatedAt).toISOString()===w.updatedAt&&
            Array.isArray(w.orderIds)&&w.orderIds.length>0&&w.orderIds.length<=1000&&
            w.orderIds.every(x=>typeof x==="string"&&x.length>0&&x.length<=256&&x===x.trim())&&new Set(w.orderIds).size===w.orderIds.length;
    }
    // A reviewed protected Home downgrade is disjoint from ordinary
    // address saves. Keep the complete tail in its original order.
    function homePinReview(entries,review) {
        const head=entries[0],changes=head?.envelope?.operation?.changes,
            c=changes?.[0],shared=review?.record?.ownerPrivate?.home?.value;
        return Boolean(changes?.length===1&&c.kind==="private"&&c.field==="home"&&
            c.value&&c.value.pin.pinStatus!=="manual"&&shared?.pin?.pinStatus==="manual"&&
            head.intentApplied&&!head.receipt&&
            entries.slice(1).every(e=>!e.receipt&&!e.resolution&&!e.independentWorkbook&&
                e.envelope.operation.changes.every(c=>c.kind==="create"||c.kind==="edit")));
    }
    function validateEnvelope(e) {
        const o = e?.operation, p = e?.proof;
        if (!exact(e,["operation","proof"]) || !exact(o,["schemaVersion","epoch","operationId","baseRevision","changes"]) ||
            o.schemaVersion !== 1 || typeof o.epoch !== "string" || !UUID.test(o.epoch) ||
            typeof o.operationId !== "string" || !UUID.test(o.operationId) || !revision(o.baseRevision) ||
            !Array.isArray(o.changes) || !o.changes.length || o.changes.length > 100 ||
            o.changes.some(c => !["create","edit","private","delete","readd"].includes(c?.kind)) ||
            !(exact(p,["root","changes"])||exact(p,["root","changes","workbook"])&&
                o.changes.length===1&&o.changes[0].kind==="readd"&&workbookProof(p.workbook)) || typeof p.root !== "string" || !HASH.test(p.root) ||
            !Array.isArray(p.changes) || p.changes.length !== o.changes.length ||
            !o.changes.every((c,i)=>validChange(c,p.changes[i])) ||
            (o.changes.some(c=>c.kind==="delete")&&(!o.changes.every(c=>c.kind==="delete")||new Set(o.changes.map(c=>c.id)).size!==o.changes.length)) ||
            (o.changes.some(c=>c.kind==="readd")&&o.changes.length!==1) ||
            bytes(o) > 65536 || bytes(e) > 131072) throw fail("SYNC_OPERATION_INVALID");
    }
    const independentEligible=e=>e.operation.changes.every(c=>c.kind==="create"||c.kind==="edit")||
        (e.operation.changes.length===1&&e.operation.changes[0].kind==="readd"&&workbookProof(e.proof.workbook));
    async function digest(crypto, op) {
        const value = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(canonical(op))));
        return Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,"0")).join("");
    }
    function validReceipt(r, entry) {
        const keys = ["requestDigest","revision","outcome",...(r && Object.hasOwn(r,"idRemap")?["idRemap"]:[])];
        if (!exact(r,keys) || r.requestDigest !== entry.digest || !revision(r.revision) ||
            r.revision < entry.envelope.operation.baseRevision ||
            !["applied","unchanged"].includes(r.outcome)) return false;
        const creates = entry.envelope.operation.changes.filter(c=>c.kind==="create").map(c=>c.localId);
        return creates.length ? new Set(creates).size === creates.length &&
            exact(r.idRemap,creates) && Object.values(r.idRemap).every(safeId) : !Object.hasOwn(r,"idRemap");
    }
    // Separate origin-local business queue. Never include session/device secrets.
    // The caller serializes read/replace under one origin-wide Web Lock.
    function createIndexedDBStore(indexedDB) {
        if (typeof indexedDB?.open !== "function") throw fail("SYNC_STORAGE_UNAVAILABLE");
        let opening;
        const storageFailure=e=>fail(e?.name==="QuotaExceededError"?"SYNC_STORAGE_QUOTA":"SYNC_STORAGE_UNAVAILABLE");
        function open() {
            if (!opening) opening = new Promise((resolve,reject)=>{
                let req;
                try{req=indexedDB.open(DB,1);}catch(e){reject(storageFailure(e));return;}
                req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);};
                req.onerror=()=>reject(storageFailure(req.error));
                req.onblocked=()=>reject(fail("SYNC_STORAGE_UNAVAILABLE"));
                req.onsuccess=()=>{const db=req.result; db.onversionchange=()=>{db.close();opening=null;}; resolve(db);};
            }).catch(e=>{opening=null;throw e;});
            return opening;
        }
        async function run(mode, action) {
            const db=await open();
            return new Promise((resolve,reject)=>{
                try {
                    const tx=db.transaction(STORE,mode), req=action(tx.objectStore(STORE));
                    tx.oncomplete=()=>resolve(req.result);
                    tx.onerror=event=>reject(storageFailure(event?.target?.error??tx.error));
                    tx.onabort=()=>reject(storageFailure(tx.error));
                } catch(e) {reject(storageFailure(e));}
            });
        }
        return Object.freeze({read:async key=>(await run("readonly",s=>s.get(key)))??null,
            replace:(key,value)=>run("readwrite",s=>s.put(value,key)),
            replacePair:(firstKey,firstValue,secondKey,secondValue)=>{
                if(firstKey===secondKey)
                    throw fail("SYNC_STORAGE_INVALID");

                return run("readwrite",s=>{
                    try{
                        s.put(firstValue,firstKey);
                        return s.put(secondValue,secondKey);
                    }catch(error){
                        s.transaction.abort();
                        throw error;
                    }
                });
            }});
    }
    function createQueue({scope,store,locks,crypto,canUseLocal,isConnected,request,applyIntent,applyReceipt,applyResolution=null,beforeDispatch=()=>true,onState=()=>{}}={}) {
        const key=scopeKey(scope), lockName="fnr-shared-sync:"+key;
        if (typeof store?.read!=="function" || typeof store?.replace!=="function" ||
            typeof locks?.request!=="function" || typeof crypto?.subtle?.digest!=="function" ||
            [canUseLocal,isConnected,request,applyIntent,applyReceipt,beforeDispatch,onState].some(f=>typeof f!=="function"))
            throw fail("SYNC_CONFIGURATION_INVALID");
        if(applyResolution!==null&&typeof applyResolution!=="function")throw fail("SYNC_CONFIGURATION_INVALID");
        let disposed=false, running=null;
        const locked=fn=>locks.request(lockName,{mode:"exclusive"},fn);
        const local=()=>{if(disposed || canUseLocal()!==true) throw fail("SYNC_LOCAL_DENIED");};
        const emit=(status,count,code)=>{try{onState({status,count,...(code?{code}:{})});}catch{}};
        async function read() {
            const q=await store.read(key);
            if(q===null) return {version:1,scope:key,entries:[]};
            if(!exact(q,["version","scope","entries"]) || q.version!==1 || q.scope!==key ||
                !Array.isArray(q.entries) || q.entries.length>MAX_ENTRIES || bytes(q)>MAX_BYTES)
                throw fail("SYNC_STORAGE_INVALID");
            const seen=new Set();
            for(const e of q.entries) {
                const entryKeys=["envelope","digest","receipt","intentApplied",
                    ...(Object.hasOwn(e,"resolution")?["resolution"]:[]),
                    ...(Object.hasOwn(e,"independentWorkbook")?["independentWorkbook"]:[])];
                if(!exact(e,entryKeys) || (Object.hasOwn(e,"independentWorkbook")&&e.independentWorkbook!==true) || typeof e.digest!=="string" || !HASH.test(e.digest) || typeof e.intentApplied!=="boolean" || (e.receipt!==null && !e.intentApplied)) throw fail("SYNC_STORAGE_INVALID");
                validateEnvelope(e.envelope);
                if(e.independentWorkbook&&(!independentEligible(e.envelope)||
                    Object.hasOwn(e,"resolution")))throw fail("SYNC_STORAGE_INVALID");
                if(Object.hasOwn(e,"resolution")&&(!e.resolution||!e.intentApplied||e.receipt!==null||
                    (q.entries.length!==1&&(e!==q.entries[0]||!homePinReview(q.entries,e.resolution)))||
                    !applyResolution))throw fail("SYNC_STORAGE_INVALID");
                const id=e.envelope.operation.operationId;
                if(seen.has(id) || await digest(crypto,e.envelope.operation)!==e.digest ||
                    (e.receipt!==null && !validReceipt(e.receipt,e))) throw fail("SYNC_STORAGE_INVALID");
                seen.add(id);
            }
            return q;
        }
        async function persist(q) {
            if(q.entries.length>MAX_ENTRIES || bytes(q)>MAX_BYTES) throw fail("SYNC_QUEUE_FULL");
            await store.replace(key,clone(q));
        }
        async function ensureIntent(q,e) {
            if(e.intentApplied) return;
            local();
            if(await applyIntent(clone(e.envelope))!==true) throw fail("SYNC_LOCAL_INTENT_REQUIRED");
            e.intentApplied=true;
            await persist(q);
        }
        async function enqueue(envelope,{independentWorkbook=false}={}) {
            local(); const input=clone(envelope);validateEnvelope(input);
            if(typeof independentWorkbook!=="boolean"||independentWorkbook&&
                !independentEligible(input))throw fail("SYNC_OPERATION_INVALID");
            const hash=await digest(crypto,input.operation);
            const count=await locked(async()=>{
                local();const q=await read();
                const existing=q.entries.find(e=>e.envelope.operation.operationId===input.operation.operationId);
                if(existing) {
                    if(existing.digest!==hash || Boolean(existing.independentWorkbook)!==independentWorkbook ||
                        JSON.stringify(canonical(existing.envelope))!==JSON.stringify(canonical(input)))
                        throw fail("SYNC_OPERATION_ID_REUSED");
                    await ensureIntent(q,existing);
                    return q.entries.length;
                }
                if(q.entries.some(e=>e.independentWorkbook||e.resolution)||
                    independentWorkbook&&(q.entries.length!==1||!q.entries[0].intentApplied||
                        q.entries[0].receipt||q.entries[0].resolution||
                        !q.entries[0].envelope.operation.changes.every(c=>c.kind==="edit"||c.kind==="private")))
                    throw fail("SYNC_PENDING_REVIEW");
                const entry={envelope:input,digest:hash,receipt:null,intentApplied:false,
                    ...(independentWorkbook?{independentWorkbook:true}:{})};
                q.entries.push(entry);
                await persist(q);
                await ensureIntent(q,entry);
                return q.entries.length;
            });
            emit("pending",count);
            // Local intent is committed under the same queue lock before dispatch.
            return count;
        }
        function resume() {
            if(running) return running;
            running=locked(async()=>{
                local();const q=await read();
                // At most the entries present at invocation, no spin or timer.
                while(q.entries.length && !disposed && canUseLocal()===true) {
                    const e=q.entries[0];
                    try {
                        await ensureIntent(q,e);
                        if(disposed || isConnected()!==true || canUseLocal()!==true) break;
                        if(e.resolution){
                            if(await applyResolution(clone(e.envelope),clone(e.resolution))!==true)
                                throw fail("SYNC_LOCAL_APPLY_REQUIRED");
                            q.entries.shift();await persist(q);continue;
                        }
                        if(!e.receipt) {
                            if(await beforeDispatch(clone(e.envelope))!==true)throw fail("SYNC_PROTECTED_REFERENCE");
                            const result=await request("sharedSync",clone(e.envelope));
                            if(!exact(result,["receipt","replay"]) || typeof result.replay!=="boolean" ||
                                !validReceipt(result.receipt,e)) throw fail("SYNC_RECEIPT_INVALID");
                            e.receipt=clone(result.receipt);
                            await persist(q);
                        }
                        if(disposed || canUseLocal()!==true || isConnected()!==true) break;
                        // Must be idempotent after crash between application and
                        // removal; true only after all local remaps are durable.
                        if(await applyReceipt(clone(e.envelope),clone(e.receipt))!==true)
                            throw fail("SYNC_LOCAL_APPLY_REQUIRED");
                        q.entries.shift(); await persist(q);
                    } catch(error) {
                        // A definite server rejection before dispatch (or an
                        // exact receipt replay if already committed) is safe
                        // to retire for this non-local-mutating intent only.
                        if(!e.receipt&&e.envelope.proof.workbook&&error?.statusCode===409&&
                            error.code==="WORKBOOK_FRESHNESS_REQUIRED"){
                            q.entries.shift();await persist(q);
                        }
                        emit("paused",q.entries.length,error?.code||"SYNC_UNCONFIRMED");
                        return {pending:q.entries.length,paused:true,code:error?.code||"SYNC_UNCONFIRMED"};
                    }
                }
                emit(q.entries.length?"pending":"idle",q.entries.length);
                return {pending:q.entries.length,paused:false};
            }).finally(()=>{running=null;});
            return running;
        }
        function reconcileConfirmedAddressReceipt(verifyEquivalent=null){
            return locked(async()=>{
                local();const q=await read(),e=q.entries[0];
                if(!e||!e.intentApplied||e.resolution||e.independentWorkbook||
                    e.envelope.proof.workbook||!e.envelope.operation.changes.every(c=>c.kind==="create"||c.kind==="edit")||
                    isConnected()!==true)
                    return {pending:q.entries.length,paused:false,applied:false};
                try{
                    if(!e.receipt){
                        // A single ordinary, already applied intent whose full
                        // equivalent state was proven by the address owner can
                        // obtain its own receipt without another local write.
                        if(q.entries.length!==1||typeof verifyEquivalent!=="function"||
                            await verifyEquivalent(clone(e.envelope))!==true)
                            return {pending:q.entries.length,paused:false,applied:false};
                        local();
                        if(!isConnected())return {pending:q.entries.length,paused:false,applied:false};
                        const result=await request("sharedSync",clone(e.envelope));
                        if(!exact(result,["receipt","replay"])||typeof result.replay!=="boolean"||
                            !validReceipt(result.receipt,e))throw fail("SYNC_RECEIPT_INVALID");
                        e.receipt=clone(result.receipt);
                        await persist(q);
                    }
                    // read() validated the exact receipt and operation digest.
                    // For ordinary address receipts the owner only commits the
                    // address baseline, never a local route/stop projection.
                    if(await applyReceipt(clone(e.envelope),clone(e.receipt))!==true)
                        throw fail("SYNC_LOCAL_APPLY_REQUIRED");
                    local();
                    const remaining={...q,entries:q.entries.slice(1)};
                    await persist(remaining);
                    emit(remaining.entries.length?"pending":"idle",remaining.entries.length);
                    return {pending:remaining.entries.length,paused:false,applied:true};
                }catch(error){
                    const code=error?.code||"SYNC_UNCONFIRMED";
                    emit("paused",q.entries.length,code);
                    return {pending:q.entries.length,paused:true,applied:false,code};
                }
            });
        }
        async function resumeIndependent(operationId,verifyIndependent){
            if(typeof verifyIndependent!=="function")throw fail("SYNC_CONFIGURATION_INVALID");
            return locked(async()=>{
                local();const q=await read(),head=q.entries[0],entry=q.entries[1];
                if(!isConnected()||q.entries.length!==2||!head.intentApplied||head.receipt||head.resolution||
                    !head.envelope.operation.changes.every(c=>c.kind==="edit"||c.kind==="private")||
                    entry.envelope.operation.operationId!==operationId||entry.resolution||entry.independentWorkbook!==true||
                    !independentEligible(entry.envelope)||
                    await verifyIndependent(clone(head),clone(entry))!==true)throw fail("SYNC_PENDING_REVIEW");
                // Exact retry distinguishes a lost success from a definite
                // field rejection. Never discard a successful head receipt.
                try{
                    const result=await request("sharedSync",clone(head.envelope));
                    if(!exact(result,["receipt","replay"])||typeof result.replay!=="boolean"||
                        !validReceipt(result.receipt,head))throw fail("SYNC_RECEIPT_INVALID");
                    head.receipt=clone(result.receipt);await persist(q);
                    return {pending:2,paused:true,code:"SYNC_PENDING_REVIEW"};
                }catch(e){
                    if(e?.statusCode!==409||e.code!=="FIELD_CONFLICT")throw e;
                }
                local();
                if(!isConnected()||await verifyIndependent(clone(head),clone(entry))!==true)
                    throw fail("SYNC_PENDING_REVIEW");
                await ensureIntent(q,entry);
                local();
                if(!entry.receipt){
                    if(!isConnected()||await beforeDispatch(clone(entry.envelope))!==true)throw fail("SYNC_PROTECTED_REFERENCE");
                    let result;
                    try{result=await request("sharedSync",clone(entry.envelope));}
                    catch(error){
                        // Definitive pre-dispatch freshness refusal of an
                        // automatic readd has no local mutation to discard.
                        // Exact receipt replay wins at the server if saved.
                        if(entry.envelope.proof.workbook&&error?.statusCode===409&&error.code==="WORKBOOK_FRESHNESS_REQUIRED"){
                            q.entries.splice(1,1);await persist(q);
                            emit("paused",1,"FIELD_CONFLICT");
                            return {pending:1,paused:true,code:"FIELD_CONFLICT",independentRejected:true};
                        }
                        throw error;
                    }
                    if(!exact(result,["receipt","replay"])||typeof result.replay!=="boolean"||
                        !validReceipt(result.receipt,entry))throw fail("SYNC_RECEIPT_INVALID");
                    entry.receipt=clone(result.receipt);await persist(q);
                }
                local();if(!isConnected()||await applyReceipt(clone(entry.envelope),clone(entry.receipt))!==true)
                    throw fail("SYNC_LOCAL_APPLY_REQUIRED");
                q.entries.splice(1,1);await persist(q);
                emit("paused",1,"FIELD_CONFLICT");
                return {pending:1,paused:true,code:"FIELD_CONFLICT",independentApplied:true};
            });
        }
        // Resolve only a single, definitively rejected field operation.
        // Retry the exact request first: a lost successful response must
        // return its original receipt, never be discarded as a conflict.
        async function resolveRejected(operationId,review,verifyReview){
            if(!applyResolution||typeof verifyReview!=="function")throw fail("SYNC_CONFIGURATION_INVALID");
            return locked(async()=>{
                local();const q=await read(),e=q.entries[0];
                const deletion=e?.envelope.operation.changes.every(c=>c.kind==="delete");
                const staleDeletion=deletion&&e.envelope.operation.changes.some(c=>{
                    const row=review?.record?.stops?.[c.id];
                    return !row||row.generation!==c.generation||
                        Math.max(...["identity","pin","label","source","notes"].map(f=>row[f]?.revision??-1))!==c.baseRecordRevision;
                });
                const protectedHome=homePinReview(q.entries,review);
                if(!isConnected()||(!protectedHome&&q.entries.length!==1)||!e.intentApplied||e.receipt||e.resolution||
                    e.envelope.operation.operationId!==operationId||
                    !(staleDeletion||e.envelope.operation.changes.every(c=>c.kind==="edit"||c.kind==="private")))
                    throw fail("SYNC_PENDING_REVIEW");
                // A fresh stale generation/record revision cannot become the
                // old revision again. An exact retry is safe: success can
                // only be the original receipt; never discard a lost success.
                if(staleDeletion&&await verifyReview(clone(review))!==true)throw fail("SYNC_REVIEW_CHANGED");
                let result;
                try{result=await request("sharedSync",clone(e.envelope));}
                catch(error){
                    if(error?.statusCode!==409||
                        !(error.code==="FIELD_CONFLICT"||(staleDeletion&&error.code==="STALE_GENERATION")||
                            (protectedHome&&error.code==="MANUAL_PIN_PROTECTED")))throw error;
                    if(await verifyReview(clone(review))!==true)throw fail("SYNC_REVIEW_CHANGED");
                    local();
                    e.resolution=clone(review);
                    await persist(q);
                    return {rejected:true};
                }
                if(!exact(result,["receipt","replay"])||typeof result.replay!=="boolean"||
                    !validReceipt(result.receipt,e))throw fail("SYNC_RECEIPT_INVALID");
                e.receipt=clone(result.receipt);await persist(q);
                return {rejected:false};
            });
        }
        const inspect=()=>locked(async()=>{local();return clone((await read()).entries);});
        return Object.freeze({enqueue,resume,reconcileConfirmedAddressReceipt,resumeIndependent,inspect,resolveRejected,dispose(){disposed=true;}});
    }
    // Reuse authorized startup, connection and foreground events, including
    // focus, page navigation and one bounded visible-document refresh timer.
    function attachLifecycle({queue,connection,document,window,pageMenu,periodic,clock=Date.now,onError=()=>{}}={}) {
        if(typeof queue?.resume!=="function" || typeof connection?.subscribe!=="function" ||
            typeof connection?.isConnected!=="function" || !document?.addEventListener) throw fail("SYNC_CONFIGURATION_INVALID");
        let disposed=false,pending=false,periodicPending=false,followup=false;
        let lastStart=null, wasConnected=false;
        const resume=(run=()=>queue.resume(),isPeriodic=false)=>{
            if(disposed||!connection.isConnected())return;
            if(pending){if(!isPeriodic&&periodicPending)followup=true;return;}
            pending=true;periodicPending=isPeriodic;lastStart=clock();
            Promise.resolve().then(()=>{if(!disposed&&connection.isConnected())return run();})
                .catch(e=>{try{onError(e);}catch{}}).finally(()=>{
                    pending=false;periodicPending=false;
                    if(followup){followup=false;resume();}
                });
        };
        const unsubscribe=connection.subscribe(connected=>{
            const reconnected=connected===true&&!wasConnected;
            wasConnected=connected===true;
            if(reconnected)resume();
        });
        const visible=()=>{
            if(document.visibilityState!=="visible")return;
            const elapsed=lastStart===null?Infinity:clock()-lastStart;
            if(!pending&&elapsed>=0&&elapsed<30000)return;
            resume();
        };
        document.addEventListener("visibilitychange",visible);
        window?.addEventListener("focus",visible);
        pageMenu?.addEventListener("change",visible);
        const timer=typeof periodic==="function"?window.setInterval(()=>{
            const elapsed=lastStart===null?Infinity:clock()-lastStart;
            if(document.visibilityState==="visible"&&(elapsed<0||elapsed>=30000))resume(periodic,true);
        },60000):null;
        resume();
        return ()=>{
            disposed=true;if(timer!==null)window.clearInterval(timer);unsubscribe();document.removeEventListener("visibilitychange",visible);
            window?.removeEventListener("focus",visible);
            pageMenu?.removeEventListener("change",visible);
        };
    }
    return Object.freeze({createIndexedDBStore,createQueue,attachLifecycle,homePinReview});
});
