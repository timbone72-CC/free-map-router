"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const engine = require("../fmr-active-route-sync.js");
const shared = require("../fmr-shared-sync.js");
const routes = require("../route-history.js");
const clone = v => JSON.parse(JSON.stringify(v));
const scope = {workspaceId:"workspace-a",subject:"owner-a"};
const device = randomUUID();
const secondDevice = randomUUID();
const time = "2026-12-06T12:00:00.000Z";
function fixture() {
    let addresses = shared.createRecord(scope);
    const changes = ["a","b"].map((localId,i)=>({kind:"create",localId,
        identity:{address:(i+1)+" Example St",addressAliases:[]},
        pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"GIS",notes:""}));
    const result = shared.applyOperation(addresses,{schemaVersion:1,epoch:addresses.epoch,
        operationId:randomUUID(),baseRevision:addresses.revision,changes},
        {...scope,deviceId:device,authorize:()=>true,canDelete:()=>true});
    addresses = result.record;
    const ids = Object.values(result.receipt.idRemap);
    const valid = new Set(ids);
    const pending = routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),ids,time,valid,
        {[ids[0]]:["WO-1","WO-2"],[ids[1]]:["WO-3"]}).history;
    const active = routes.startPendingRoute(pending,valid).history;
    const completed = routes.completeActivePlanStop(active,ids[0],valid,time);
    const record = engine.createRecord({...scope,addressEpoch:addresses.epoch});
    const context = {...scope,environment:"candidate",role:"owner",deviceId:device,sharedRecord:addresses,authorize:()=>true};
    const payload = history=>({history:clone(history),generations:Object.fromEntries(ids.map(k=>[k,1]))});
    const op=(base,history,overrides={})=>({schemaVersion:1,epoch:record.epoch,baseRevision:base,
        operationId:base+":"+randomUUID(),payload:payload(history),...overrides});
    return {record,context,ids,active,pending,completed,payload,op,addresses};
}
test("actual route model preserves both route orders, exact workbook IDs and pending export",()=>{
    const f=fixture(), before=clone(f.record), op=f.op(0,f.active);
    const r=engine.prepareRouteUpdate(f.record,op,f.context);
    assert.equal(r.writeRequired,true);assert.equal(r.receipt.outcome,"prepared");
    assert.equal(r.record.revision,1);assert.equal(r.expectedRevision,0);
    assert.equal(r.addressRevision,f.addresses.revision);
    assert.deepEqual(r.record.payload.history,clone(f.active));
    const day=r.record.payload.history.activePlan.days[0];
    assert.deepEqual(day.google.routeIds,f.ids);assert.deepEqual(day.basic.routeIds,f.ids);
    assert.deepEqual(day.google.orderIdsByStopId[f.ids[0]],["WO-1","WO-2"]);
    assert.deepEqual(f.record,before);
    assert.deepEqual(engine.prepareRouteUpdate(f.record,f.op(0,f.pending),f.context).record.payload.history.pending,
        clone(f.pending).pending);
});
test("new completion survives stale competing device and stale clear",()=>{
    const f=fixture(), first=engine.prepareRouteUpdate(f.record,f.op(0,f.active),f.context).record;
    const done=engine.prepareRouteUpdate(first,f.op(1,f.completed),f.context).record;
    const other={...f.context,deviceId:secondDevice};
    assert.throws(()=>engine.prepareRouteUpdate(done,f.op(1,f.active),other),{code:"ROUTE_SYNC_STALE"});
    const clear=f.op(1,f.active,{payload:{history:clone(routes.normalizeRouteHistory(null)),generations:{}}});
    assert.throws(()=>engine.prepareRouteUpdate(done,clear,other),{code:"ROUTE_SYNC_STALE"});
    const day=done.payload.history.activePlan.days[0];
    assert.deepEqual(day.completedWorkItems.map(x=>x.workItemId),["WO-1","WO-2"]);
    assert.deepEqual(day.google.routeIds,[f.ids[1]]);
    assert.deepEqual(day.basic.routeIds,[f.ids[1]]);
});
test("exact latest retry is read-only; altered retry or different device is refused",()=>{
    const f=fixture(), op=f.op(0,f.active), applied=engine.prepareRouteUpdate(f.record,op,f.context);
    const replay=engine.prepareRouteUpdate(applied.record,op,f.context);
    assert.equal(replay.writeRequired,false);assert.equal(replay.receipt.outcome,"replay");
    assert.deepEqual(replay.record,applied.record);
    assert.throws(()=>engine.prepareRouteUpdate(applied.record,{...op,payload:f.payload(f.completed)},f.context),
        {code:"ROUTE_SYNC_OPERATION_CONFLICT"});
    assert.throws(()=>engine.prepareRouteUpdate(applied.record,op,{...f.context,deviceId:secondDevice}),
        {code:"ROUTE_SYNC_OPERATION_CONFLICT"});
    const unchanged=engine.prepareRouteUpdate(applied.record,f.op(1,f.active),f.context);
    assert.equal(unchanged.writeRequired,false);assert.equal(unchanged.record.revision,1);
});
test("scope, authorization, epoch and unbound operation IDs fail closed",()=>{
    const f=fixture(),op=f.op(0,f.active);
    for(const c of [{...f.context,subject:"another"},{...f.context,role:"member"},{...f.context,environment:"production"},
        {...f.context,authorize:()=>false}])
        assert.throws(()=>engine.prepareRouteUpdate(f.record,op,c),{code:"ROUTE_SYNC_ACCESS_DENIED"});
    assert.throws(()=>engine.prepareRouteUpdate(f.record,{...op,epoch:randomUUID()},f.context),{code:"ROUTE_SYNC_EPOCH_CONFLICT"});
    assert.throws(()=>engine.prepareRouteUpdate(f.record,{...op,operationId:"1:"+randomUUID()},f.context),{code:"ROUTE_SYNC_INVALID"});
    assert.throws(()=>engine.prepareRouteUpdate(f.record,op,{...f.context,sharedRecord:shared.createRecord(scope)}),
        {code:"ROUTE_SYNC_ADDRESS_SCOPE"});
});
test("missing, wrong-generation, extra, or deleted address cannot be silently removed or recreated",()=>{
    const f=fixture(), op=f.op(0,f.active), ref=f.ids[0];
    const wrong=clone(op);wrong.payload.generations[ref]=2;
    assert.throws(()=>engine.prepareRouteUpdate(f.record,wrong,f.context),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    const missing=clone(op);delete missing.payload.generations[ref];
    assert.throws(()=>engine.prepareRouteUpdate(f.record,missing,f.context),{code:"ROUTE_SYNC_INVALID"});
    const extra=clone(op);extra.payload.generations.extra=1;
    assert.throws(()=>engine.prepareRouteUpdate(f.record,extra,f.context),{code:"ROUTE_SYNC_INVALID"});
    const deleted=shared.applyOperation(f.addresses,{schemaVersion:1,epoch:f.addresses.epoch,baseRevision:f.addresses.revision,
        operationId:randomUUID(),changes:[{kind:"delete",id:ref,generation:1,baseRecordRevision:f.addresses.revision}]},
        {...scope,deviceId:device,authorize:()=>true,canDelete:()=>true}).record;
    assert.throws(()=>engine.prepareRouteUpdate(f.record,op,{...f.context,sharedRecord:deleted}),
        {code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    const previous=f.addresses.stops[ref];
    const readded=shared.applyOperation(deleted,{schemaVersion:1,epoch:deleted.epoch,baseRevision:deleted.revision,
        operationId:randomUUID(),changes:[{kind:"readd",id:ref,generation:1,deletedRevision:deleted.revision,
            ...Object.fromEntries(["identity","pin","label","source","notes"].map(k=>[k,previous[k].value]))}]},
        {...scope,deviceId:device,authorize:()=>true,canDelete:()=>true}).record;
    assert.equal(readded.stops[ref].generation,2);
    assert.throws(()=>engine.prepareRouteUpdate(f.record,op,{...f.context,sharedRecord:readded}),
        {code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    wrong.payload.generations[ref]=2;
    assert.equal(engine.prepareRouteUpdate(f.record,wrong,{...f.context,sharedRecord:readded}).writeRequired,true);
});
test("explicit current clear prepares an empty record, not a backup or history archive",()=>{
    const f=fixture(), first=engine.prepareRouteUpdate(f.record,f.op(0,f.active),f.context).record;
    const clear=f.op(1,f.active,{payload:{history:clone(routes.normalizeRouteHistory(null)),generations:{}}});
    const result=engine.prepareRouteUpdate(first,clear,f.context);
    assert.equal(result.record.revision,2);assert.equal(result.record.payload.history.activePlan,null);
    assert.equal(result.record.payload.history.pending,null);
    assert.deepEqual(result.record.payload.generations,{});
    assert.deepEqual(Object.keys(result.record.lastOperation).sort(),["deviceId","digest","id"]);
    assert.deepEqual(first.payload.history,clone(f.active));
});
test("malformed and unknown history or oversized payload never normalize into a partial route",()=>{
    const f=fixture(), op=f.op(0,f.active), malformed=clone(op);
    malformed.payload.history.activePlan.days[0].google.routeIds.push(f.ids[0]);
    assert.throws(()=>engine.prepareRouteUpdate(f.record,malformed,f.context),{code:"ROUTE_SYNC_INVALID_HISTORY"});
    const unknown=clone(op);unknown.payload.history.gps={latitude:1,longitude:2};
    assert.throws(()=>engine.prepareRouteUpdate(f.record,unknown,f.context),{code:"ROUTE_SYNC_INVALID"});
    const huge=clone(op);huge.payload.history.activePlan.planId="x".repeat(engine.MAX_BYTES);
    assert.throws(()=>engine.prepareRouteUpdate(f.record,huge,f.context),{code:"ROUTE_SYNC_LIMIT"});
});

test("retirement uses canonical tombstones even after re-add and retains unrelated completion",()=>{
    const {planRetirement}=require("../fmr-active-route-retirement.js");
    const f=fixture(),retired=f.ids[1],kept=f.ids[0];
    const before=engine.prepareRouteUpdate(f.record,f.op(0,f.completed),f.context).record;
    const ctx={...scope,deviceId:device,authorize:()=>true,canDelete:()=>true};
    const change=(base,changes)=>shared.applyOperation(base,{schemaVersion:1,epoch:base.epoch,
        baseRevision:base.revision,operationId:randomUUID(),changes},ctx).record;
    const gone=change(f.addresses,[{kind:"delete",id:retired,generation:1,baseRecordRevision:f.addresses.revision}]);
    const previous=f.addresses.stops[retired];
    const fresh=change(gone,[{kind:"readd",id:retired,generation:1,deletedRevision:gone.revision,
        ...Object.fromEntries(["identity","pin","label","source","notes"].map(k=>[k,previous[k].value]))}]);
    assert.equal(fresh.stops[retired].generation,2);
    const projected=planRetirement(before,fresh,Date.parse(time));
    assert.deepEqual(projected.payload.history,clone(require("../route-work-clear.js")
        .removeSelectedStops(before.payload.history,[retired],new Date(time).toISOString())));
    assert.deepEqual(projected.retired,[retired]);
    assert.deepEqual(projected.payload.generations,{[kept]:1});
    const oldDay=before.payload.history.activePlan.days[0],newDay=projected.payload.history.activePlan.days[0];
    assert.deepEqual(newDay.completedWorkItems,oldDay.completedWorkItems);
    assert.deepEqual(projected.payload.history.activePlan.workItems.map(x=>x.workItemId),["WO-1","WO-2"]);
    assert.equal(projected.payload.history.activePlan.planId,before.payload.history.activePlan.planId);
    assert.equal(projected.payload.history.activePlan.revision,before.payload.history.activePlan.revision+1);
    const unproven=clone(f.addresses);
    delete unproven.stops[retired];
    assert.throws(()=>planRetirement(before,unproven),{code:"ROUTE_SYNC_REFERENCE_CONFLICT"});
    const pending=engine.prepareRouteUpdate(f.record,f.op(0,f.pending),f.context).record;
    const pendingProjection=planRetirement(pending,fresh,Date.parse(time));
    assert.deepEqual(pendingProjection.payload.history.pending.routeIds,[kept]);
    assert.deepEqual(pendingProjection.payload.history.pending.orderIdsByStopId[kept],["WO-1","WO-2"]);
    assert.equal(pendingProjection.payload.history.activePlan,null);
});
