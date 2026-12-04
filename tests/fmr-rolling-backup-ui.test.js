"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto,createHash}=require("node:crypto");
const {createController,applyReviewedRestore,readState,KEY,STAGE}=require("../fmr-rolling-backup-ui.js");
const recovery=require("../fmr-device-recovery.js"),contract=require("../contract.js"),routes=require("../route-history.js");
const library=require("../manual-work-library.js"),backup=require("../backup.js");
const now="2026-11-29T12:00:00.000Z";
const hash=s=>createHash("sha256").update(s).digest("hex");
const copy=x=>JSON.parse(JSON.stringify(x));
function memory(){
    const map=new Map();
    return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};
}
function localRecord(address="100 Main St, Elk City, OK"){
    const stops=contract.normalizeStopList([{id:"a",address}]);
    const history=routes.normalizeRouteHistory({version:6,google:{routeIds:["a"],sourceUpdatedAt:now,orderIdsByStopId:{a:["ORDER-A"]}},basic:{routeIds:["a"]}});
    return copy({...backup.createBackup({home:contract.normalizeHome({address:"200 Main St, Cordell, OK"}),stops,gigs:[],planning:[],routes:history}),createdAt:now});
}
function fixture(remoteRecord=localRecord()){
    const storage=memory(),sessionStorage=memory();
    let local=localRecord(),remote=remoteRecord,revision=1,deviceLabel="Laptop",online=true,confirmed=true,fail="",status="",staged=false,failLocal=false;
    const calls=[],messages=[];
    const snapshot=()=>{const contents=JSON.stringify(remote,null,2);return {contents,digest:hash(contents),revision,deviceLabel,updatedAt:now};};
    const connection={
        async read(){calls.push(["read"]);return snapshot();},
        async save(input){calls.push(["save",copy(input)]);if(fail)throw Object.assign(Error(fail),{code:fail});
            assert.equal(input.expectedRevision,revision);remote=copy(input.backup);revision++;deviceLabel=input.deviceLabel;
            const {contents,...m}=snapshot();return {...m,operationId:input.operationId};},
        async clear(input){calls.push(["clear",copy(input)]);if(fail)throw Object.assign(Error(fail),{code:fail});
            assert.equal(input.expectedRevision,revision);revision++;deviceLabel=input.deviceLabel;
            return {revision,digest:"a".repeat(64),deviceLabel,updatedAt:now,operationId:input.operationId};},
    };
    function clearLocal(slot){
        assert.ok(readState(storage).pending||!readState(storage).baseline);
        if(failLocal)throw Error("Local write interrupted");
        const h=routes.replaceRoute(local.routes,slot,[],new Set(local.stops.map(s=>s.id)));
        local.routes=copy(h);
        local.routeIds=h.google?.routeIds.length?h.google.routeIds:h.basic?.routeIds||[];
        return true;
    }
    const create=()=>createController({storage,sessionStorage,connection:()=>connection,capture:()=>copy(local),clearLocal,
        confirm:m=>{messages.push(m);return confirmed;},prompt:()=>"Primary phone",crypto:webcrypto,online:()=>online,
        stageReload:()=>{staged=true;},status:m=>{status=m;}});
    return {storage,sessionStorage,create,snapshot,calls,messages,status:()=>status,staged:()=>staged,local:()=>local,
        setOnline:x=>{online=x;},confirm:x=>{confirmed=x;},fail:x=>{fail=x;},failLocal:x=>{failLocal=x;},
        replaceRemote:x=>{remote=x;revision++;deviceLabel="A16";},replaceLocal:x=>{local=x;}};
}
test("Back Up Now requires explicit review of current shared revision, never automatically retries stale save",async()=>{
    const f=fixture(),c=f.create();
    f.confirm(false);
    assert.equal(await c.save(),false);
    assert.equal(f.calls.filter(x=>x[0]==="save").length,0);
    f.confirm(true);
    assert.equal(await c.save(),true);
    assert.equal(c.state().baseline.revision,2);
    assert.match(f.messages.at(-1),/Laptop.*revision 1/s);
    f.replaceRemote(localRecord("300 Main St, Elk City, OK"));
    f.fail("BACKUP_STALE");
    assert.equal(await c.save(),false);
    assert.equal(c.state().baseline.revision,2);
    assert.equal(f.calls.filter(x=>x[0]==="save").length,2);
    assert.match(f.messages.at(-1),/has not applied that revision/);
});
test("offline Clear Route persists exact operation before local mutation and reconnect sends once",async()=>{
    const f=fixture(),c=f.create();assert.equal(await c.save(),true);
    f.setOnline(false);
    assert.equal(c.clear("google"),true);
    const pending=copy(c.state().pending);
    assert.equal(pending.phase,"ready");
    assert.equal(pending.request.expectedRevision,2);
    assert.equal(pending.request.target.slot,"google");
    assert.equal(f.calls.filter(x=>x[0]==="clear").length,0);
    assert.ok(!f.local().routes.activePlan.days[0].google?.routeIds.length);
    f.setOnline(true);
    const restarted=f.create();assert.equal(await restarted.resume(),true);
    assert.deepEqual(f.calls.filter(x=>x[0]==="clear"),[["clear",pending.request]]);
    assert.equal(restarted.state().pending,null);
    assert.equal(restarted.state().baseline,null);
    assert.equal(await restarted.resume(),true);
    assert.equal(f.calls.filter(x=>x[0]==="clear").length,1);
});
test("interrupted local clear remains prepared and cannot send before local clearing is confirmed",async()=>{
    const f=fixture(),c=f.create();await c.save();
    f.failLocal(true);assert.equal(c.clear("google"),false);
    const pending=copy(c.state().pending);
    assert.equal(pending.phase,"prepared");
    const restarted=f.create();
    assert.equal(await restarted.resume(),false);
    assert.equal(f.calls.filter(x=>x[0]==="clear").length,0);
    f.failLocal(false);f.setOnline(false);
    assert.equal(restarted.clear("google"),true);
    assert.deepEqual(restarted.state().pending.request,pending.request);
    assert.equal(restarted.state().pending.phase,"ready");
});
test("stale offline clear is never rebased or silently discarded; replacement requires explicit conflict decision",async()=>{
    const f=fixture(),c=f.create();await c.save();f.setOnline(false);c.clear("google");
    const request=copy(c.state().pending.request);
    f.replaceRemote(localRecord("300 Main St, Elk City, OK"));f.setOnline(true);f.fail("BACKUP_STALE");
    assert.equal(await c.resume(),false);
    assert.equal(c.state().pending.phase,"conflict");
    assert.deepEqual(c.state().pending.request,request);
    assert.equal(await c.resume(),false);
    assert.equal(f.calls.filter(x=>x[0]==="clear").length,1);
    f.confirm(false);
    assert.equal(await c.restore(),false);
    assert.equal(c.state().pending.phase,"conflict");
    f.confirm(true);f.fail("");
    assert.equal(await c.restore(),true);
    assert.equal(c.state().pending,null);
    assert.equal(f.staged(),true);
});
test("shared restore rechecks exact reviewed revision before journal replacement and retains permanent records",async()=>{
    const f=fixture(),c=f.create();
    contract.writeStops(f.storage,[{id:"old",address:"400 Main St, Elk City, OK"}]);
    let lib=library.upsertPropertyFromStop(library.emptyLibrary(),contract.readStops(f.storage).stops[0],{now:new Date(now),idFactory:()=>"property-one"});
    library.writeManualWork(f.storage,lib);
    f.storage.setItem("fmr_home_by_enabled","false");
    const before=recovery.restoreBasis(f.storage);
    assert.equal(await c.restore(),true);
    assert.equal(recovery.restoreBasis(f.storage),before);
    f.replaceRemote(localRecord("500 Main St, Elk City, OK"));
    const apply=()=>applyReviewedRestore({storage:f.storage,sessionStorage:f.sessionStorage,crypto:webcrypto,read:async()=>f.snapshot()});
    await assert.rejects(apply(),/changed after review/);
    assert.equal(recovery.restoreBasis(f.storage),before);
    assert.equal(await c.restore(),true);
    const result=await apply();
    assert.equal(result.addressCount,1);
    assert.equal(contract.readStops(f.storage).stops[0].address,"500 Main St, Elk City, OK");
    assert.deepEqual(library.readManualWork(f.storage).properties,lib.properties);
    assert.equal(f.storage.getItem("fmr_home_by_enabled"),"false");
    assert.equal(readState(f.storage).baseline.revision,2);
    assert.equal(f.sessionStorage.getItem(STAGE),null);
    assert.equal(f.storage.getItem(recovery.MARKER),null);
});
test("shared restore rejects local edits after review and journal failure rolls back prior revision",async()=>{
    const f=fixture(),c=f.create();
    await c.save();
    const before=readState(f.storage);
    assert.equal(await c.restore(),true);
    f.storage.setItem("fmr_home_by_enabled","true");
    const apply=()=>applyReviewedRestore({storage:f.storage,sessionStorage:f.sessionStorage,crypto:webcrypto,read:async()=>f.snapshot()});
    await assert.rejects(apply(),/Local work changed/);
    assert.deepEqual(readState(f.storage),before);
    assert.equal(await c.restore(),true);
    const basis=recovery.restoreBasis(f.storage);
    const set=f.storage.setItem;
    let fail=true;
    f.storage.setItem=(k,v)=>{if(k===KEY&&fail){fail=false;throw Error("quota");}set(k,v);};
    await assert.rejects(apply(),/prior local data was restored/);
    assert.equal(recovery.restoreBasis(f.storage),basis);
    assert.equal(f.storage.getItem(recovery.MARKER),null);
});

function initialBackup(){
    return copy({...backup.createBackup({home:null,stops:[],gigs:[],planning:[],routeIds:[]}),createdAt:now});
}
test("first save replaces only verified empty initial backup with explicit confirmation; restore remains blocked",async()=>{
    const f=fixture(initialBackup()),c=f.create(),before=copy(f.local());
    assert.equal(await c.restore(),false);
    assert.match(f.status(),/no Home address/);
    assert.equal(f.staged(),false);
    f.confirm(false);
    assert.equal(await c.save(),false);
    assert.match(f.messages.at(-1),/Create the first shared backup/);
    assert.equal(f.calls.filter(x=>x[0]==="save").length,0);
    f.confirm(true);
    assert.equal(await c.save(),true);
    assert.equal(c.state().baseline.revision,2);
    assert.deepEqual(f.local(),before);
    assert.deepEqual(JSON.parse(f.snapshot().contents),before);
    assert.equal(await c.restore(),true);
});
test("initial backup exception rejects populated, later revision or missing local Home",async()=>{
    const populated=localRecord();populated.home=null;
    const f=fixture(populated),c=f.create();
    assert.equal(await c.save(),false);
    assert.match(f.status(),/no Home address/);
    assert.equal(f.calls.filter(x=>x[0]==="save").length,0);
    const g=fixture(initialBackup()),d=g.create();
    g.replaceRemote(initialBackup());
    assert.equal(await d.save(),false);
    assert.equal(g.calls.filter(x=>x[0]==="save").length,0);
    const h=fixture(initialBackup()),e=h.create();
    h.replaceLocal(initialBackup());
    assert.equal(await e.save(),false);
    assert.match(h.status(),/Set a Home address/);
    assert.equal(h.calls.filter(x=>x[0]==="save").length,0);
});

test("reviewed cloud restore keeps current pins and remaps route and original cloud clear membership",async()=>{
    const f=fixture(),c=f.create(),original=JSON.parse(f.snapshot().contents);
    const dest=contract.normalizeStop({...original.stops[0],id:"receiving-a",latitude:35,longitude:-99,pinStatus:"manual"});
    contract.writeStops(f.storage,[dest]);contract.writeHome(f.storage,original.home);
    recovery.markSharedManaged(f.storage);
    const before=f.storage.getItem(contract.STOPS_STORAGE_KEY);
    assert.equal(await c.restore(),true);
    assert.match(f.messages.at(-1),/Google Route: 1 stops; Basic Route: 1 stops/);
    const apply=()=>applyReviewedRestore({storage:f.storage,sessionStorage:f.sessionStorage,crypto:webcrypto,read:async()=>f.snapshot(),
        verifyPermanent:async()=>({remap:{a:"receiving-a"}})});
    await apply();
    assert.equal(f.storage.getItem(contract.STOPS_STORAGE_KEY),before);
    const restored=routes.readRouteHistory(f.storage,new Set(["receiving-a"]));
    assert.deepEqual(restored.google.routeIds,["receiving-a"]);
    assert.deepEqual(restored.basic.routeIds,["receiving-a"]);
    assert.deepEqual(restored.google.orderIdsByStopId,{"receiving-a":["ORDER-A"]});
    const t=readState(f.storage).baseline.targets.find(x=>x.target.slot==="google");
    assert.equal(t.target.planRevision,original.routes.activePlan.revision);
    assert.ok(t.refs.includes(JSON.stringify(["stop","receiving-a"])));
    assert.ok(t.refs.includes(JSON.stringify(["order","receiving-a","ORDER-A"])));
    assert.equal(f.calls.filter(x=>x[0]!=="read").length,0);
});
