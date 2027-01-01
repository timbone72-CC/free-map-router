"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {webcrypto,randomUUID}=require("node:crypto");
const {createQueue,attachLifecycle}=require("../fmr-shared-sync-queue.js");
const {createRecord,applyOperation}=require("../fmr-shared-sync.js");
const {createSharedSyncProof}=require("../fmr-shared-sync-proof.js");
const scope={environment:"candidate",workspaceId:"first",subject:"owner",deviceId:randomUUID()};
const proof=createSharedSyncProof({workspaceId:scope.workspaceId,subject:scope.subject,fileId:"file",key:"a".repeat(64)});
function fixture(){
    const rows=new Map(), calls=[], intents=[], applied=[];
    let tail=Promise.resolve(), online=false, allowed=true, lose=false, bad=false, localFail=false,intentFail=false,storageFail=false;
    let record=createRecord(scope);
    const store={async read(k){return structuredClone(rows.get(k)??null);},
        async replace(k,v){if(storageFail) throw Error("disk full");rows.set(k,structuredClone(v));}};
    const locks={request(_name,_opts,fn){const task=tail.catch(()=>{}).then(fn);tail=task;return task;}};
    const request=async(kind,e)=>{
        assert.equal(kind,"sharedSync"); calls.push(structuredClone(e));
        proof.verify(e.operation,e.proof,scope.deviceId);
        const result=applyOperation(record,e.operation,{...scope,authorize:()=>true,canDelete:()=>true});
        record=result.record;
        if(lose) throw Error("network lost");
        return {receipt:bad?{...result.receipt,requestDigest:"b".repeat(64)}:result.receipt,replay:result.replay};
    };
    const queue=(override={})=>createQueue({scope,store,locks,crypto:webcrypto,canUseLocal:()=>allowed,isConnected:()=>online,request,
        applyIntent:async e=>{intents.push(e.operation.operationId);return !intentFail;},
        applyReceipt:async(e,r)=>{applied.push({id:e.operation.operationId,receipt:r});return !localFail;},...override});
    const envelope=(address="1 Example St")=>({operation:{schemaVersion:1,epoch:record.epoch,operationId:randomUUID(),
        baseRevision:record.revision,changes:[{kind:"create",localId:randomUUID(),identity:{address,addressAliases:[]},
            pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"",notes:""}]},
        proof:{root:proof.issue(record,scope.deviceId).root,changes:[{}]}});
    return {queue,envelope,calls,intents,applied,rows,record:()=>record,online:v=>{online=v;},allowed:v=>{allowed=v;},
        lose:v=>{lose=v;},bad:v=>{bad=v;},localFail:v=>{localFail=v;},intentFail:v=>{intentFail=v;},storageFail:v=>{storageFail=v;}};
}
test("offline intent persists, survives reconstruction and sends exact original operation on reconnect",async()=>{
    const f=fixture(),q=f.queue(),e=f.envelope();
    await q.enqueue(e); assert.equal(f.intents.length,1); assert.equal((await q.resume()).pending,1);
    assert.equal(f.calls.length,0);q.dispose();
    f.online(true);const next=f.queue();assert.equal((await next.resume()).pending,0);
    assert.deepEqual(f.calls,[e]);assert.equal(f.applied.length,1);
    assert.equal(Object.keys(f.record().stops).length,1);
});
test("lost response retains original operation; retry returns receipt without duplicate records",async()=>{
    const f=fixture(),q=f.queue(),e=f.envelope();await q.enqueue(e);f.online(true);f.lose(true);
    assert.equal((await q.resume()).paused,true);assert.equal((await q.inspect()).length,1);
    f.lose(false);assert.equal((await f.queue().resume()).pending,0);
    assert.deepEqual(f.calls,[e,e]);assert.equal(Object.keys(f.record().stops).length,1);
});
test("verified receipt survives local apply failure and is not sent again",async()=>{
    const f=fixture(),q=f.queue();await q.enqueue(f.envelope());f.online(true);f.localFail(true);
    assert.equal((await q.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
    assert.ok((await q.inspect())[0].receipt);f.localFail(false);
    assert.equal((await f.queue().resume()).pending,0);assert.equal(f.calls.length,1);
});
test("failed local intent cannot dispatch; recovery retries exact durable intent",async()=>{
    const f=fixture(),q=f.queue(),e=f.envelope();f.intentFail(true);
    await assert.rejects(q.enqueue(e),{code:"SYNC_LOCAL_INTENT_REQUIRED"});
    f.online(true);assert.equal((await q.resume()).paused,true);assert.equal(f.calls.length,0);
    f.intentFail(false);assert.equal((await f.queue().resume()).pending,0);assert.deepEqual(f.calls,[e]);
});
test("scope isolation, invalid receipt, revoked local authority and storage failure preserve pending data",async()=>{
    const f=fixture(),q=f.queue(),e=f.envelope();await q.enqueue(e);
    const other=f.queue({scope:{...scope,deviceId:randomUUID()}});
    assert.deepEqual(await other.inspect(),[]);
    f.online(true);f.bad(true);assert.equal((await q.resume()).code,"SYNC_RECEIPT_INVALID");
    assert.equal((await q.inspect())[0].receipt,null);
    f.allowed(false);await assert.rejects(q.resume(),{code:"SYNC_LOCAL_DENIED"});
    f.allowed(true);f.storageFail(true);await assert.rejects(q.enqueue(f.envelope("2 Example St")));
    assert.equal((await q.inspect()).length,1);
});
test("concurrent queue instances serialize and duplicate enqueue preserves exact original request",async()=>{
    const f=fixture(),a=f.queue(),b=f.queue(),e=f.envelope();
    await Promise.all([a.enqueue(e),b.enqueue(e)]);assert.equal((await a.inspect()).length,1);
    const changed=structuredClone(e);changed.operation.changes[0].notes="other";
    await assert.rejects(b.enqueue(changed),{code:"SYNC_OPERATION_ID_REUSED"});
    f.online(true);await Promise.all([a.resume(),b.resume()]);assert.equal(f.calls.length,1);
});
test("lifecycle coalesces connection and foreground events and stops after disposal",async()=>{
    let connected=false,subscriber,visible,resumes=0,unsubscribed=false;
    const document={visibilityState:"visible",addEventListener(_k,fn){visible=fn;},removeEventListener(){visible=null;}};
    const stop=attachLifecycle({queue:{async resume(){resumes++;}},connection:{isConnected:()=>connected,
        subscribe(fn){subscriber=fn;fn(connected);return()=>{unsubscribed=true;};}},document});
    assert.equal(resumes,0);connected=true;subscriber(true);visible();subscriber(true);
    await new Promise(setImmediate);assert.equal(resumes,1);stop();subscriber(true);
    await new Promise(setImmediate);assert.equal(resumes,1);assert.equal(unsubscribed,true);
});
test("queue rejects unknown fields, credentials, and unsupported deletion before local persistence",async()=>{
    const f=fixture(),q=f.queue();
    const a=f.envelope();a.operation.changes[0].deviceSecret="fixture";
    await assert.rejects(q.enqueue(a),{code:"SYNC_OPERATION_INVALID"});
    const b=f.envelope();b.operation.changes[0].kind="delete";
    await assert.rejects(q.enqueue(b),{code:"SYNC_OPERATION_INVALID"});
    assert.deepEqual(await q.inspect(),[]);assert.equal(f.intents.length,0);
});

test("visible focus and page navigation refresh already-connected devices without a manual sync",async()=>{
    function target(){
        const events=new Map();
        return {events,addEventListener(k,fn){events.set(k,fn);},
            removeEventListener(k,fn){assert.equal(events.get(k),fn);events.delete(k);},
            fire(k){events.get(k)?.();}};
    }
    const document=Object.assign(target(),{visibilityState:"visible"}),window=target(),pageMenu=target();
    let connected=true,subscriber,resumes=0,release,now=10000;
    const settle=()=>new Promise(setImmediate);
    const stop=attachLifecycle({document,window,pageMenu,clock:()=>now,
        connection:{isConnected:()=>connected,subscribe(fn){subscriber=fn;fn(connected);return()=>{subscriber=null;};}},
        queue:{async resume(){resumes++;if(resumes===2)await new Promise(resolve=>{release=resolve;});}}});
    await settle();assert.equal(resumes,1);
    window.fire("focus");pageMenu.fire("change");
    await settle();assert.equal(resumes,1);
    now+=30000;window.fire("focus");pageMenu.fire("change");subscriber(true);
    await settle();assert.equal(resumes,2);
    pageMenu.fire("change");await settle();assert.equal(resumes,2);
    release();await settle();
    pageMenu.fire("change");await settle();assert.equal(resumes,2);
    now+=30000;pageMenu.fire("change");await settle();assert.equal(resumes,3);
    document.visibilityState="hidden";window.fire("focus");pageMenu.fire("change");
    await settle();assert.equal(resumes,3);
    document.visibilityState="visible";connected=false;window.fire("focus");pageMenu.fire("change");
    await settle();assert.equal(resumes,3);
    subscriber(false);connected=true;subscriber(true);await settle();assert.equal(resumes,4);
    stop();assert.equal(subscriber,null);
    assert.equal(document.events.size+window.events.size+pageMenu.events.size,0);
    window.fire("focus");pageMenu.fire("change");await settle();assert.equal(resumes,4);
});

test("60-second same-page refresh is bounded, single-flight, visible and connected only",async()=>{
    let tick,connected=true,subscriber,checks=0,ordinary=0,release,cleared=0,now=0;
    const document={visibilityState:"visible",addEventListener(){},removeEventListener(){}};
    const window={addEventListener(){},removeEventListener(){},setInterval(fn,ms){
        assert.equal(ms,60000);assert.equal(tick,undefined);tick=fn;return 42;
    },clearInterval(id){assert.equal(id,42);cleared++;}};
    const stop=attachLifecycle({document,window,clock:()=>now,
        connection:{isConnected:()=>connected,subscribe(fn){subscriber=fn;fn(connected);return()=>{subscriber=null;};}},
        queue:{async resume(){ordinary++;}},periodic:async()=>{checks++;if(checks===1)await new Promise(resolve=>{release=resolve;});}});
    const settle=()=>new Promise(setImmediate);
    await settle();assert.equal(ordinary,1);
    now+=60000;tick();await settle();assert.equal(checks,1);
    tick();subscriber(true);await settle();assert.equal(checks,1);assert.equal(ordinary,1);
    release();await settle();assert.equal(ordinary,1);now+=60000;tick();await settle();assert.equal(checks,2);
    document.visibilityState="hidden";tick();await settle();assert.equal(checks,2);
    document.visibilityState="visible";connected=false;tick();await settle();assert.equal(checks,2);
    connected=true;now+=60000;tick();await settle();assert.equal(checks,3);
    stop();assert.equal(cleared,1);tick();await settle();assert.equal(checks,3);
});

test("IndexedDB distinguishes quota from unavailable transactions",async()=>{
    const {createIndexedDBStore}=require("../fmr-shared-sync-queue.js");
    let errorName="QuotaExceededError",value="old";
    const db={transaction(){
        const tx={error:null,objectStore(){return {put(next){
            queueMicrotask(()=>{if(errorName){tx.error={name:errorName};tx.onabort();}
                else{value=next;tx.oncomplete();}});return {result:next};}}}};
        return tx;
    }};
    const indexedDB={open(){const req={result:db};queueMicrotask(()=>req.onsuccess());return req;}};
    const store=createIndexedDBStore(indexedDB);
    await assert.rejects(store.replace("key","new"),{code:"SYNC_STORAGE_QUOTA"});
    assert.equal(value,"old");errorName="InvalidStateError";
    await assert.rejects(store.replace("key","new"),{code:"SYNC_STORAGE_UNAVAILABLE"});
    assert.equal(value,"old");errorName=null;
    await store.replace("key","new");assert.equal(value,"new");
});

test("receipt-only recovery never dispatches or applies an unconfirmed queued intent",async()=>{
    const f=fixture(),q=f.queue(),first=f.envelope(),second=f.envelope("2 Example St");
    await q.enqueue(first);f.online(true);f.localFail(true);
    assert.equal((await q.resume()).paused,true);
    await q.enqueue(second);
    const saved=await q.inspect();assert.ok(saved[0].receipt);assert.equal(saved[1].receipt,null);
    const intents=structuredClone(f.intents);
    f.localFail(false);
    assert.deepEqual(await q.reconcileConfirmedAddressReceipt(),{pending:1,paused:false,applied:true});
    assert.deepEqual(await q.inspect(),[saved[1]]);
    assert.deepEqual(await q.reconcileConfirmedAddressReceipt(),{pending:1,paused:false,applied:false});
    assert.deepEqual(await q.inspect(),[saved[1]]);assert.deepEqual(f.calls,[first]);
    assert.deepEqual(f.intents,intents);
});

test("receipt-only recovery retains exact evidence on offline, authorization or persistence failure",async()=>{
    const f=fixture(),q=f.queue();await q.enqueue(f.envelope());f.online(true);f.localFail(true);
    await q.resume();const saved=await q.inspect();assert.ok(saved[0].receipt);
    f.localFail(false);f.online(false);
    assert.deepEqual(await q.reconcileConfirmedAddressReceipt(),{pending:1,paused:false,applied:false});
    f.online(true);f.allowed(false);await assert.rejects(q.reconcileConfirmedAddressReceipt(),{code:"SYNC_LOCAL_DENIED"});
    f.allowed(true);f.storageFail(true);
    assert.equal((await q.reconcileConfirmedAddressReceipt()).pending,1);
    assert.deepEqual(await q.inspect(),saved);assert.equal(f.calls.length,1);
    f.storageFail(false);
    assert.equal((await q.reconcileConfirmedAddressReceipt()).applied,true);assert.equal(f.calls.length,1);
});
