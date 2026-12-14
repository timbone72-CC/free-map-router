"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto,randomUUID,createHash}=require("node:crypto");
const routes=require("../route-history.js"),engine=require("../fmr-active-route-sync.js"),shared=require("../fmr-shared-sync.js");
const {toLocal,toCanonical,toCanonicalWork,toLocalWork,createDeviceRouteController}=require("../fmr-device-route-sync.js");
const clone=v=>JSON.parse(JSON.stringify(v));
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const scope={workspaceId:"fixture",subject:"owner"};
const actor={...scope,environment:"candidate",role:"owner",deviceId:randomUUID(),authorize:()=>true,canDelete:()=>true};
function fixture(){
    const initial=shared.createRecord(scope);
    const a=shared.applyOperation(initial,{schemaVersion:1,epoch:initial.epoch,baseRevision:0,operationId:randomUUID(),
        changes:[{kind:"create",localId:"seed",identity:{address:"1 Example St",addressAliases:[]},
            pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""}]},actor);
    const serverId=a.receipt.idRemap.seed,addresses=a.record;
    let record=engine.createRecord({...scope,addressEpoch:addresses.epoch}),writes=0;
    const pending=routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),[serverId],"2026-12-06T12:00:00Z",new Set([serverId]),{[serverId]:["WO-1","WO-2"]}).history;
    const active=routes.startPendingRoute(pending,new Set([serverId])).history;
    const payload={history:clone(active),generations:{[serverId]:1}};
    const base=()=>({epoch:record.epoch,revision:record.revision,digest:hash(record),token:hash(["fixture",record.revision])});
    function device(name){
        const ownScope={...scope,environment:"candidate",deviceId:randomUUID()};
        const mapping={workspaceEpoch:addresses.epoch,references:[{localId:name,serverId,generation:1}]};
        const rows=new Map(),values=new Map(),calls=[];
        let connected=true,lose=false,interrupt=false,busy=false;
        const local={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
        const store={read:async k=>structuredClone(rows.get(k)??null),
            replace:async(k,v)=>{if(interrupt&&v.projection===null&&rows.get(k)?.projection)throw Error("interrupted projection");rows.set(k,structuredClone(v));}};
        const transport={
            read:async()=>{const {lastOperation,...view}=record;return {record:clone(view),digest:hash(record),addressRevision:addresses.revision,base:base()};},
            prepareIntent:async(op,b)=>{assert.deepEqual(b,base());return {base:b,intent:hash(op)};},
            save:async(op,p)=>{
                calls.push(JSON.stringify({op,p}));assert.equal(p.intent,hash(op));
                const result=engine.prepareRouteUpdate(record,op,{...actor,deviceId:ownScope.deviceId,sharedRecord:addresses});
                if(result.writeRequired){record=result.record;writes++;}
                if(lose)throw Error("lost receipt");
                return {receipt:{...result.receipt,outcome:result.writeRequired?"committed":result.receipt.outcome},digest:hash(record)};
            },
            retireDeletedReferences:async()=>({retired:[]})
        };
        const create=()=>createDeviceRouteController({scope:ownScope,store,locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,
            addressController:{withVerifiedRouteMapping:async(_o,fn)=>fn(mapping)},routeStorage:local,transport,
            canUseLocal:()=>true,isConnected:()=>connected,canProject:()=>!busy});
        const write=h=>routes.writeRouteHistory(local,routes.markRestoreReplacement(h));
        const read=()=>clone(routes.readRouteHistory(local));
        return {mapping,create,write,read,calls,online:v=>{connected=v;},lose:v=>{lose=v;},interrupt:v=>{interrupt=v;},busy:v=>{busy=v;}};
    }
    return {payload,device,writes:()=>writes};
}
test("mapping is reversible without changing work IDs, plan revisions, or completion",()=>{
    const f=fixture(),a=f.device("local-a");
    const h=toLocal(f.payload,a.mapping);
    assert.deepEqual(toCanonical(h,a.mapping),f.payload);
    assert.throws(()=>toLocal(f.payload,{...a.mapping,references:[{...a.mapping.references[0],generation:2}]}),{code:"ROUTE_DEVICE_GENERATION"});
    assert.throws(()=>toCanonical(h,{...a.mapping,references:[]}),{code:"ROUTE_DEVICE_MAPPING"});
});
test("field-start routes use the existing work-capable mapping path without weakening legacy route-only refusal",()=>{
    const f=fixture(),a=f.device("local-a"),ids=new Set(["local-a"]),values=new Map();
    const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const local=toLocal(f.payload,a.mapping);
    routes.writeRouteHistory(storage,local,ids);
    const fieldStart=routes.commitRemainingReplan(
        storage,routes.prepareRemainingReplan(storage,"basic"),["local-a"],ids,
    );
    assert.equal(fieldStart.basic.fieldStart,true);
    assert.throws(()=>toCanonical(fieldStart,a.mapping),{code:"ROUTE_DEVICE_FEATURE_REVIEW"});
    const payload=toCanonicalWork(fieldStart,{gigs:[],planning:[]},a.mapping);
    assert.equal(payload.history.activePlan.days[0].basic.fieldStart,true);
    assert.deepEqual(toLocalWork(payload,a.mapping).history.activePlan.days[0].basic,
        fieldStart.activePlan.days[0].basic);
});
test("two ID spaces, offline completion, exact retry and interrupted inbound projection",async()=>{
    const f=fixture(),a=f.device("local-a"),b=f.device("local-b");
    a.write(toLocal(f.payload,a.mapping));
    await a.create().join(await a.create().inspectJoin(),"keepLocal");
    await a.create().resume();
    await b.create().join(await b.create().inspectJoin(),"adopt");
    assert.deepEqual(toCanonical(b.read(),b.mapping),f.payload);
    a.online(false);
    a.write(routes.completeActivePlanStop(a.read(),"local-a",new Set(["local-a"]),"2026-12-06T13:00:00Z"));
    await a.create().captureLocal();
    await assert.rejects(a.create().resume(),{code:"ROUTE_DEVICE_OFFLINE"});
    a.online(true);a.lose(true);
    await assert.rejects(a.create().resume(),/lost receipt/);
    assert.equal((await a.create().inspect()).pending,true);
    await assert.rejects(a.create().inspectConflict(),{code:"ROUTE_DEVICE_UNCONFIRMED"});
    a.lose(false);await a.create().resume();
    assert.equal(a.calls[1],a.calls[2]);assert.equal(f.writes(),2);
    b.interrupt(true);
    await assert.rejects(b.create().resume(),/interrupted projection/);
    assert.equal((await b.create().inspect()).projecting,true);
    b.interrupt(false);await b.create().resume();
    assert.equal((await b.create().inspect()).projecting,false);
    assert.deepEqual(toCanonical(a.read(),a.mapping),toCanonical(b.read(),b.mapping));
    assert.deepEqual(b.read().activePlan.days[0].completedWorkItems.map(x=>x.workItemId),["WO-1","WO-2"]);
});
test("competing offline edits preserve both device copies and never dispatch stale intent",async()=>{
    const f=fixture(),a=f.device("local-a"),b=f.device("local-b");
    a.write(toLocal(f.payload,a.mapping));
    await a.create().join(await a.create().inspectJoin(),"keepLocal");await a.create().resume();
    await b.create().join(await b.create().inspectJoin(),"adopt");
    b.online(false);b.write(routes.normalizeRouteHistory(null));await b.create().captureLocal();
    a.write(routes.completeActivePlanStop(a.read(),"local-a",new Set(["local-a"]),"2026-12-06T13:00:00Z"));
    await a.create().captureLocal();await a.create().resume();
    b.online(true);await assert.rejects(b.create().resume(),{code:"ROUTE_DEVICE_REMOTE_CHANGED"});
    assert.equal(b.calls.length,0);assert.equal((await b.create().inspect()).pending,true);
    assert.equal(b.read().activePlan,null);assert.equal(f.writes(),2);
    const review=await b.create().inspectConflict();
    await assert.rejects(b.create().acceptRemote({...review,localDigest:"0".repeat(64)}),{code:"ROUTE_DEVICE_REVIEW_CHANGED"});
    await b.create().acceptRemote(review);
    assert.equal((await b.create().inspect()).pending,false);
    assert.deepEqual(toCanonical(b.read(),b.mapping),toCanonical(a.read(),a.mapping));
    assert.equal(f.writes(),2);
});
