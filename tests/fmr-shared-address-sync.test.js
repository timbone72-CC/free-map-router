"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {webcrypto,randomUUID}=require("node:crypto");
const {readFileSync}=require("node:fs");
const contract=require("../contract.js");
const {createRecord,applyOperation}=require("../fmr-shared-sync.js");
const {createSharedSyncProof}=require("../fmr-shared-sync-proof.js");
const {createController}=require("../fmr-shared-address-sync.js");
const scope={environment:"candidate",workspaceId:"first",subject:"owner",deviceId:randomUUID()};
const proof=createSharedSyncProof({workspaceId:scope.workspaceId,subject:scope.subject,fileId:"file",key:"a".repeat(64)});
const stop=(id,address,extra={})=>contract.normalizeStop({id,address,...extra});
function fixture(){
    const rows=new Map(),calls=[],references={routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]};
    const tails=new Map();
    let online=true,allowed=true,lose=false,failLocal=false;
    let stops=[],home=null,record=createRecord(scope);
    const clone=v=>structuredClone(v);
    const storage={async read(k){return clone(rows.get(k)??null);},async replace(k,v){rows.set(k,clone(v));}};
    const locks={request(name,_opts,fn){const task=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(fn);tails.set(name,task);return task;}};
    const local={readStops:()=>clone(stops),readHome:()=>clone(home),
        writeStops(next){if(failLocal)return false;stops=clone(next);return true;},
        writeHome(next){if(failLocal)return false;home=clone(next);return true;}};
    const snapshot=()=>{const {receipts,...projection}=record;return {record:clone(projection),proofs:proof.issue(record,scope.deviceId)};};
    const request=async(kind,e)=>{
        assert.equal(kind,"sharedSync");
        if(!online)throw Error("offline");
        if(e===undefined)return snapshot();
        calls.push(clone(e));proof.verify(e.operation,e.proof,scope.deviceId);
        const result=applyOperation(record,e.operation,{...scope,authorize:()=>true,canDelete:()=>true});
        record=result.record;if(lose)throw Error("network lost");
        return {receipt:result.receipt,replay:result.replay};
    };
    const controller=()=>createController({scope,store:storage,locks,crypto:webcrypto,request,canUseLocal:()=>allowed,
        isConnected:()=>online,local});
    function seed(s){
        const operation={schemaVersion:1,epoch:record.epoch,operationId:randomUUID(),baseRevision:record.revision,
            changes:[{kind:"create",localId:s.id,identity:{address:s.address,addressAliases:s.addressAliases},
                pin:{latitude:s.latitude,longitude:s.longitude,placeId:s.placeId,pinStatus:s.pinStatus},
                label:s.label,source:s.source,notes:s.notes}]};
        const result=applyOperation(record,operation,{...scope,authorize:()=>true,canDelete:()=>true});
        record=result.record;stops.push(clone(s));return result.receipt.idRemap[s.id];
    }
    return {controller,snapshot,seed,local,calls,references,record:()=>record,rows,online:v=>{online=v;},
        allowed:v=>{allowed=v;},lose:v=>{lose=v;},failLocal:v=>{failLocal=v;}};
}
test("initial baseline requires exact approved local/server match; never overwrites existing data",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    f.local.writeStops([stop("local-a","2 Example St")]);
    await assert.rejects(c.initialize(f.snapshot(),{"local-a":server}),{code:"SYNC_CONSOLIDATION_REQUIRED"});
    assert.equal(f.local.readStops()[0].address,"2 Example St");
    f.local.writeStops([a]);await c.initialize(f.snapshot(),{"local-a":server});
    await assert.rejects(c.initialize(f.snapshot(),{"local-a":server}),{code:"SYNC_BASELINE_EXISTS"});
});
test("offline address and Home save retain local IDs and exact original revision after restart",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.online(false);const edited=stop(a.id,a.address,{notes:"field note"});
    await c.saveStop(edited,a);
    const home=contract.normalizeHome({address:"Home"});
    await c.saveHome(home,null);
    assert.equal(f.local.readStops()[0].notes,"field note");assert.equal(f.local.readHome().address,"Home");
    assert.equal((await c.inspect()).length,2);assert.equal(f.calls.length,0);
    f.online(true);assert.equal((await f.controller().resume()).pending,0);
    assert.equal(f.record().stops[server].notes.value,"field note");
    assert.equal(f.record().ownerPrivate.home.value.identity.address,"Home");
    assert.equal(f.local.readStops()[0].id,"local-a");
    assert.deepEqual(f.references,{routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]});
});
test("new address receipt maps canonical ID but preserves local ID for later edits",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    const a=stop("local-a","1 Example St");await c.saveStop(a,null);
    f.lose(true);assert.equal((await c.resume()).paused,true);
    assert.equal(f.local.readStops()[0].id,a.id);f.lose(false);
    assert.equal((await f.controller().resume()).pending,0);
    const server=Object.keys(f.record().stops)[0];assert.notEqual(server,a.id);
    await c.saveStop(stop(a.id,a.address,{label:"label"}),a);
    await c.resume();assert.equal(f.record().stops[server].label.value,"label");
    assert.equal(f.calls[0].operation.operationId,f.calls[1].operation.operationId);
    assert.equal(f.local.readStops()[0].id,a.id);
});
test("duplicate merge and stale local edits are rejected before queueing or changing references",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const sa=f.seed(a),sb=f.seed(b),c=f.controller();await c.initialize(f.snapshot(),{"local-a":sa,"local-b":sb});
    await assert.rejects(c.saveStop(stop(a.id,b.address),a),{code:"SYNC_DUPLICATE_REVIEW"});
    await assert.rejects(c.saveStop(stop(a.id,a.address,{notes:"change"}),b),{code:"SYNC_LOCAL_CONFLICT"});
    assert.deepEqual(f.local.readStops(),[a,b]);assert.equal((await c.inspect()).length,0);
});
test("pending same-field edits are not silently rebased; disjoint edits can queue",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});f.online(false);
    const b=stop(a.id,a.address,{notes:"first"});await c.saveStop(b,a);
    await assert.rejects(c.saveStop(stop(a.id,a.address,{notes:"second"}),b),{code:"SYNC_PENDING_REVIEW"});
    const d=stop(a.id,a.address,{notes:"first",label:"label"});await c.saveStop(d,b);
    f.online(true);await c.resume();
    assert.equal(f.record().stops[server].notes.value,"first");assert.equal(f.record().stops[server].label.value,"label");
});
test("failed local application cannot dispatch; recovered intent applies before send",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    const a=stop("local-a","1 Example St");f.failLocal(true);
    await assert.rejects(c.saveStop(a,null),{code:"SYNC_LOCAL_INTENT_REQUIRED"});
    assert.equal((await c.resume()).paused,true);assert.equal(f.calls.length,0);
    f.failLocal(false);assert.equal((await f.controller().resume()).pending,0);
    assert.equal(f.local.readStops()[0].id,a.id);
});
test("actual existing Home and address form owners call shared controller with fallback retained",()=>{
    const source=readFileSync(require.resolve("../app.js"),"utf8");
    assert.match(source,/sharedAddressController\.saveHome\(nextHome, previousHome\)/);
    assert.match(source,/sharedAddressController\.saveStop\(next, before\)/);
    assert.match(source,/sharedAddressController\.saveStop\(job, null\)/);
    assert.match(source,/globalThis\.FMRSharedAddressControls = Object\.freeze/);
    assert.match(source,/Object\.keys\(edited\.idRemap\)\.length/);
    assert.match(source,/home = writeHome\(localStorage, nextHome\)/);
});
