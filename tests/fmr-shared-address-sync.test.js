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
const proof=createSharedSyncProof({workspaceId:scope.workspaceId,subject:scope.subject,fileId:"file",key:"a".repeat(64),allowRemoval:true});
const stop=(id,address,extra={})=>contract.normalizeStop({id,address,...extra});
function fixture(){
    const rows=new Map(),calls=[],references={routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]};
    const tails=new Map();
    let online=true,allowed=true,lose=false,failLocal=false,protect=false,failHome=false,failCommit=false;
    const projections=[];
    let stops=[],home=null,preference=true,record=createRecord(scope);
    const clone=v=>structuredClone(v);
    const storage={async read(k){return clone(rows.get(k)??null);},async replace(k,v){if(failCommit&&k.startsWith("address-baseline:")&&v.journal===null)throw Error("fixture interrupted commit");rows.set(k,clone(v));}};
    const locks={request(name,_opts,fn){const task=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(fn);tails.set(name,task);return task;}};
    const local={readStops:()=>clone(stops),readHome:()=>clone(home),
        writeStops(next){if(failLocal)return false;stops=clone(next);return true;},
        writeHome(next){if(failLocal||failHome)return false;home=clone(next);return true;},
        readPreference:()=>preference,writePreference(value){preference=value;return true;},
        canProject:()=>!protect,canRemove:()=>!protect,onProjection:info=>projections.push(clone(info))};
    const snapshot=()=>{const {receipts,...projection}=record;return {record:clone(projection),proofs:proof.issue(record,scope.deviceId)};};
    const request=async(kind,e)=>{
        assert.equal(kind,"sharedSync");
        if(!online)throw Error("offline");
        if(e===undefined)return snapshot();
        calls.push(clone(e));proof.verify(e.operation,e.proof,scope.deviceId);
        let result;
        try{result=applyOperation(record,e.operation,{...scope,authorize:()=>true,canDelete:()=>true});}
        catch(e){e.statusCode=409;throw e;}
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
    function remote(changes){
        const operation={schemaVersion:1,epoch:record.epoch,operationId:randomUUID(),baseRevision:record.revision,changes};
        const result=applyOperation(record,operation,{...scope,deviceId:randomUUID(),authorize:()=>true,canDelete:()=>true});
        record=result.record;return result.receipt;
    }
    return {controller,snapshot,seed,local,calls,references,remote,projections,record:()=>record,rows,online:v=>{online=v;},
        protect:v=>{protect=v;},failHome:v=>{failHome=v;},failCommit:v=>{failCommit=v;},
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
const remoteEdit=(record,id,field,value)=>({kind:"edit",id,generation:record.stops[id].generation,
    fields:{[field]:{baseFieldRevision:record.stops[id][field].revision,value}}});
const remoteHome=(record,address)=>({kind:"private",field:"home",baseFieldRevision:record.ownerPrivate.home.revision,
    value:{identity:{address,addressAliases:[]},pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"}}});
const remoteCreate=(localId,address)=>({kind:"create",localId,identity:{address,addressAliases:[]},
    pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"",notes:""});
test("incoming additions, edits and Home apply without changing local route or gig IDs",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.remote([remoteEdit(f.record(),server,"notes","remote note"),remoteCreate("other","2 Example St"),
        remoteHome(f.record(),"Remote Home")]);
    const result=await c.resume();
    assert.equal(result.projected,true);
    assert.equal(f.local.readStops()[0].id,a.id);
    assert.equal(f.local.readStops()[0].notes,"remote note");
    assert.equal(f.local.readHome().address,"Remote Home");
    const newId=f.local.readStops()[1].id;
    assert.notEqual(newId,"other");
    assert.equal((await f.controller().resume()).projected,false);
    assert.equal(f.local.readStops()[1].id,newId);
    assert.equal(f.calls.length,0);
    assert.deepEqual(f.references,{routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]});
});
test("a receipt containing unrelated remote edits cannot consume them without local projection",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"local"}),a);
    f.remote([remoteEdit(f.record(),server,"label","remote")]);
    f.online(true);await c.resume();
    assert.equal(f.local.readStops()[0].notes,"local");
    assert.equal(f.local.readStops()[0].label,"remote");
    assert.equal(f.calls.length,1);
});
test("incoming changes defer when navigation or editing protection denies application",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.remote([remoteEdit(f.record(),server,"label","new")]);f.protect(true);
    assert.equal((await c.resume()).code,"SYNC_ROUTE_REVIEW");
    assert.deepEqual(f.local.readStops(),[a]);f.protect(false);
    assert.equal((await c.resume()).projected,true);
    assert.equal(f.local.readStops()[0].label,"new");
});
test("unexpected local edits, conflicts and tombstones cannot be overwritten by pull",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.remote([remoteEdit(f.record(),server,"label","new")]);
    const drift=stop(a.id,a.address,{notes:"untracked"});
    f.local.writeStops([drift]);
    assert.equal((await c.resume()).code,"SYNC_LOCAL_CONFLICT");
    assert.deepEqual(f.local.readStops(),[drift]);
    f.local.writeStops([a]);
    f.remote([{kind:"delete",id:server,generation:1,baseRecordRevision:f.record().revision}]);
    f.protect(true);
    assert.equal((await c.resume()).code,"SYNC_PROTECTED_REFERENCE");
    assert.deepEqual(f.local.readStops(),[a]);
    f.protect(false);
    assert.equal((await c.resume()).projected,true);
    assert.deepEqual(f.local.readStops(),[]);
});
test("journal recovers split local writes and never generates a second identity after restart",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    f.remote([remoteCreate("other","2 Example St"),remoteHome(f.record(),"Remote Home")]);
    f.failHome(true);
    assert.equal((await c.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
    const localId=f.local.readStops()[0].id;
    assert.equal(f.local.readHome(),null);
    f.failHome(false);await f.controller().resume();
    assert.equal(f.local.readStops().length,1);assert.equal(f.local.readStops()[0].id,localId);
    assert.equal(f.local.readHome().address,"Remote Home");
});
test("journal survives final metadata failure and detects unexpected edits during recovery",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    f.remote([remoteCreate("other","2 Example St")]);f.failCommit(true);
    assert.equal((await c.resume()).paused,true);
    const original=f.local.readStops()[0];
    f.failCommit(false);
    f.local.writeStops([stop(original.id,original.address,{notes:"new local edit"})]);
    assert.equal((await f.controller().resume()).code,"SYNC_LOCAL_CONFLICT");
    assert.equal(f.local.readStops()[0].notes,"new local edit");
    f.local.writeStops([original]);await f.controller().resume();
    assert.deepEqual(f.local.readStops(),[original]);
});
test("conflicting queued edit stops inbound projection and preserves original pending request",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"local"}),a);
    const before=await c.inspect();
    f.remote([remoteEdit(f.record(),server,"notes","remote"),remoteCreate("other","2 Example St")]);
    f.online(true);
    const result=await c.resume();
    assert.equal(result.code,"FIELD_CONFLICT");
    assert.deepEqual(await c.inspect(),before);
    assert.equal(f.local.readStops().length,1);
    assert.equal(f.local.readStops()[0].notes,"local");
});
test("app projection callbacks protect stored plan days and render without changing route membership",()=>{
    const source=readFileSync(require.resolve("../app.js"),"utf8");
    const start=source.indexOf("        canProject({ changedLocalIds, homeChanged, preferenceChanged })");
    const end=source.indexOf("\n    }),",start);
    assert.ok(start>=0&&end>start);
    const callback=source.slice(start,end);
    assert.match(callback,/currentProtectedRouteIds\(storedHistory\)/);
    const helper=source.slice(source.indexOf("function currentProtectedRouteIds("),source.indexOf("function clearEntireLocalRoutePlan("));
    assert.match(helper,/history\.activePlan\?\.days/);
    assert.match(helper,/history\.activePlan\?\.workItems/);
    assert.match(helper,/history\.pending/);
    assert.match(callback,/changedLocalIds\.filter\(id=>protectedIds\.has\(id\)\)/);
    assert.match(callback,/homeDraftLatitude/);
    assert.doesNotMatch(callback,/writeRouteHistory\(|writeGigs\(|remapRouteStopIds\(/);
});
test("multi-address import durably queues one operation and never deletes by omission",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    const next=stop(a.id,a.address,{notes:"updated"}),b=stop("local-b","2 Example St");
    f.online(false);
    await assert.rejects(c.saveStops([b],[a]),{code:"SYNC_DELETION_REVIEW"});
    await c.saveStops([next,b],[a]);
    assert.equal((await c.inspect()).length,1);
    assert.deepEqual(f.local.readStops(),[next,b]);
    f.online(true);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.calls[0].operation.changes.length,2);
    assert.equal(f.record().stops[server].notes.value,"updated");
    assert.equal(f.local.readStops()[1].id,b.id);
});
test("general Home By preference queues offline and incoming change respects route protection",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    f.online(false);await c.savePreference(false,true);
    assert.equal(f.local.readPreference(),false);
    f.online(true);assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().ownerPrivate.preferences.homeByEnabled.value,false);
    f.remote([{kind:"private",field:"homeByEnabled",baseFieldRevision:f.record().ownerPrivate.preferences.homeByEnabled.revision,value:true}]);
    f.protect(true);assert.equal((await c.resume()).code,"SYNC_ROUTE_REVIEW");
    assert.equal(f.local.readPreference(),false);
    f.protect(false);await c.resume();assert.equal(f.local.readPreference(),true);
});
test("explicit removal rechecks references, waits for receipt, and requires explicit re-add",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.protect(true);await assert.rejects(c.deleteStop(a),{code:"SYNC_PROTECTED_REFERENCE"});
    f.protect(false);await c.deleteStop(a);assert.deepEqual(f.local.readStops(),[a]);
    f.protect(true);assert.equal((await c.resume()).paused,true);assert.equal(f.calls.length,0);
    f.protect(false);assert.equal((await c.resume()).pending,0);
    assert.deepEqual(f.local.readStops(),[]);
    assert.ok(f.record().tombstones[server+":1"]);
    const b=stop("local-b",a.address);
    await assert.rejects(c.saveStops([b],[]),{code:"SYNC_DELETION_REVIEW"});
    assert.equal(await c.wasDeleted(b),true);
    await c.readdStop(b);assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().stops[server].generation,2);
    assert.equal(f.local.readStops()[0].address,a.address);
    assert.notEqual(f.local.readStops()[0].id,a.id);
});
test("route restoration requires exact current shared records and no pending writes",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    assert.equal(await c.verifyRestore([a],null),true);
    await assert.rejects(c.verifyRestore([],null),{code:"SYNC_RESTORE_REVIEW"});
    f.remote([remoteEdit(f.record(),server,"notes","new")]);
    await assert.rejects(c.verifyRestore([a],null),{code:"SYNC_RESTORE_REVIEW"});
    await c.resume();
    const current=f.local.readStops();
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),current[0]);
    await assert.rejects(c.verifyRestore(current,null),{code:"SYNC_PENDING_REVIEW"});
});
test("actual workbook inbox owner stages exact order IDs only after durable shared import",async()=>{
    const f=fixture(),c=f.controller();await c.initialize(f.snapshot(),{});
    f.online(false);
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,workbookInboxApplying:false,
        FMRRouteConnection:{isConnected:()=>false},
        jobs:[],routeHistory:history.normalizeRouteHistory(null),routeIds:[],activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:()=>true,renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const original=f.local.writeStops;
    f.local.writeStops=next=>{const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const saveStart=source.indexOf("async function saveSharedStopList("),saveEnd=source.indexOf("\nfunction blockSharedAddressDeletion",saveStart);
    const importStart=source.indexOf("async function syncWorkbookInboxFrom("),importEnd=source.indexOf("\nasync function checkWorkbookRouteFromDrive",importStart);
    vm.runInNewContext(source.slice(saveStart,saveEnd)+"\n"+source.slice(importStart,importEnd),context);
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-02T12:00:00.000Z",planningDate:"2026-12-03",addresses:[
            {address:"100 Example St, Elk City, OK 73644",source:"GIS",orderIds:["100001","100002"],expectedPay:0,expectedPayComplete:false}]};
    f.failLocal(true);
    await assert.rejects(context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)));
    assert.equal(context.routeHistory.pending,null);
    f.failLocal(false);await c.resume();
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"newer");
    const stored=history.readRouteHistory(localStorage,new Set(context.jobs.map(s=>s.id)));
    assert.equal(stored.pending.planningDate,payload.planningDate);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[context.jobs[0].id]),["100001","100002"]);
    assert.equal(context.jobs[0].source,"GIS");
    f.online(true);assert.equal((await c.resume()).pending,0);
});
test("reviewed initial join retains all local IDs, applies missing shared addresses and Home only after approval",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),id=f.seed(a),c=f.controller();
    f.remote([remoteCreate("other","2 Example St"),remoteHome(f.record(),"Shared Home"),
        {kind:"private",field:"homeByEnabled",baseFieldRevision:0,value:false}]);
    const review=await c.onboarding();
    assert.equal(review.initialized,false);assert.equal(review.conflicts.length,0);
    assert.equal(review.localCount,1);assert.equal(review.sharedCount,2);
    assert.equal(review.mapping[a.id],id);assert.equal(f.local.readHome(),null);
    await assert.rejects(c.joinReviewed({...review,revision:review.revision-1}),{code:"SYNC_CONSOLIDATION_REQUIRED"});
    await c.joinReviewed(review);
    assert.equal(f.local.readHome(),null);
    await c.resume();
    assert.equal(f.local.readStops().length,2);
    assert.equal(f.local.readStops()[0].id,a.id);
    assert.equal(f.local.readHome().address,"Shared Home");
    assert.equal(f.local.readPreference(),false);
    assert.equal((await f.controller().onboarding()).initialized,true);
    assert.equal(f.calls.length,0);
});
test("initial join cannot silently omit a local saved address or downgrade manual pin",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),id=f.seed(a),c=f.controller();
    f.remote([{kind:"private",field:"homeByEnabled",baseFieldRevision:0,value:true}]);
    const manual=stop(a.id,a.address,{latitude:35,longitude:-99,pinStatus:"manual"});
    f.local.writeStops([manual,stop("missing","Missing")]);
    const review=await c.onboarding();
    assert.equal(review.conflicts.length,2);
    await assert.rejects(c.joinReviewed(review),{code:"SYNC_CONSOLIDATION_REQUIRED"});
    assert.deepEqual(f.local.readStops(),[manual,stop("missing","Missing")]);
});
test("reviewed field conflict uses shared values only after definitive rejection; recovery retains original request",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),id=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:id});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"local edit"}),a);
    f.remote([remoteEdit(f.record(),id,"notes","shared edit")]);
    f.online(true);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const review=await c.reviewPending();
    assert.equal(review.resolvable,true);
    assert.deepEqual(review.entries[0].changes[0].fields,[{field:"notes",local:"local edit",shared:"shared edit"}]);
    await c.acceptSharedReview(review.entries[0].operationId);
    f.protect(true);assert.equal((await c.resume()).paused,true);
    assert.equal(f.local.readStops()[0].notes,"local edit");
    assert.ok((await c.inspect())[0].resolution);
    await assert.rejects(c.saveStop(stop(a.id,a.address,{notes:"local edit",label:"new"}),f.local.readStops()[0]),{code:"SYNC_PENDING_REVIEW"});
    f.protect(false);assert.equal((await f.controller().resume()).pending,0);
    assert.equal(f.local.readStops()[0].notes,"shared edit");
    assert.equal(f.calls.length,2);
    assert.deepEqual(f.calls[0],f.calls[1]);
});
test("review acceptance recovers a lost successful receipt instead of discarding the original save",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),id=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:id});
    await c.saveStop(stop(a.id,a.address,{notes:"local edit"}),a);
    f.lose(true);assert.equal((await c.resume()).paused,true);
    f.lose(false);
    const review=await c.reviewPending();
    assert.equal((await c.acceptSharedReview(review.entries[0].operationId)).rejected,false);
    await c.resume();
    assert.equal(f.local.readStops()[0].notes,"local edit");
    assert.equal(f.calls.length,2);assert.equal((await c.inspect()).length,0);
});

test("actual workbook refresh and projection guard recover shared changes before importing; obsolete plans still require review",async()=>{
    const f=fixture(),a=stop("local-a","100 Example St, Elk City, OK 73644",{source:"GIS"}),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-02T12:00:00.000Z",planningDate:"2026-12-03",addresses:[
            {address:a.address,source:"GIS",orderIds:["100001"],expectedPay:0,expectedPayComplete:false}]};
    const plan=history.startPendingRoute(history.stageWorkbookRoute(history.normalizeRouteHistory(null),[a.id],payload.updatedAt,
        new Set([a.id]),{[a.id]:["100001"]},null,payload.planningDate).history,new Set([a.id]),{routeDate:"2026-12-03",departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"}).history;
    const context={...history,...inbox,...corrections,localStorage,
        FMRRouteConnection:{isConnected:()=>true},FMRRouteWorkClear:require("../route-work-clear.js"),
        driveInboxSyncPromise:null,workbookInboxApplying:false,editingJobId:null,routeOrderSendPromise:null,
        googleInsertionBusy:false,pendingAssumedRouteLocation:null,pendingRemainingReplan:null,jobs:[a],routeHistory:plan,routeIds:[a.id],
        activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},readStops:()=>({stops:f.local.readStops()}),
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:()=>true,renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    history.writeRouteHistory(localStorage,plan,new Set([a.id]));
    const original=f.local.writeStops;
    f.local.writeStops=next=>{const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext(slice("async function saveSharedStopList(","\nfunction blockSharedAddressDeletion")+"\n"+
        slice("let sharedAddressController = null;","\nasync function saveSharedAddress")+"\n"+
        slice("async function syncWorkbookInboxFrom(","\nasync function checkWorkbookRouteFromDrive"),context);
    context.FMRSharedAddressControls.bind(c);
    // A replan preview is an active operator action. It must block shared
    // projection and destructive plan clearing until Apply or Cancel.
    const controls=context.FMRSharedAddressControls;
    const beforePreview=localStorage.getItem(history.STORAGE_KEY);
    context.pendingRemainingReplan={context:{slot:"google"},result:null};
    assert.equal(controls.canAutoRefresh(),false);
    assert.equal(controls.local.canProject({changedLocalIds:[a.id],homeChanged:false,preferenceChanged:false}),false);
    assert.equal(controls.getProjectionBlock().canClearPlan,false);
    assert.match(controls.getProjectionBlock().reason,/Apply or cancel the remaining-route preview/);
    assert.throws(()=>controls.clearEntireLocalPlan(),/Finish the current edit or route operation first/);
    assert.equal(localStorage.getItem(history.STORAGE_KEY),beforePreview);
    context.pendingRemainingReplan=null;
    assert.equal(controls.canAutoRefresh(),true);
    let checks=0;
    f.local.canProject=args=>{
        checks++;
        // The read-only inbox request is active, but it must NOT block projection.
        assert.ok(context.driveInboxSyncPromise);
        assert.equal(context.workbookInboxApplying,false);
        return context.FMRSharedAddressControls.local.canProject(args);
    };
    f.remote([{kind:"edit",id:server,generation:f.record().stops[server].generation,
        fields:{notes:{baseFieldRevision:f.record().stops[server].notes.revision,value:"shared update"}}}]);
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"sync-review");
    assert.equal(context.FMRSharedAddressControls.getProjectionBlock().canClearPlan,true);
    assert.equal(context.FMRSharedAddressControls.getProjectionBlock().addresses[0],a.address);
    assert.equal(context.jobs[0].notes,a.notes);
    assert.equal(f.calls.length,0);
    assert.equal(context.FMRSharedAddressControls.clearEntireLocalPlan(),true);
    // Simulate an interrupted projection write: the next workbook preflight
    // must recover the durable journal before deriving the imported stops.
    f.failLocal(true);
    f.local.canProject=context.FMRSharedAddressControls.local.canProject;
    assert.equal((await c.resume()).paused,true);
    f.failLocal(false);
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"same");
    assert.equal(context.jobs[0].notes,"shared update");
    assert.equal(context.jobs[0].id,a.id);
    assert.equal(context.routeHistory.pending,null);
    assert.equal(context.routeHistory.activePlan.workItems.length,0);
    assert.equal(context.driveInboxSyncPromise,null);
    assert.equal(context.workbookInboxApplying,false);
    assert.ok(checks>0);
    assert.equal((await c.resume()).paused,false);
});

test("periodic incoming-only refresh applies a remote note without dispatching pending local writes",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.remote([remoteEdit(f.record(),server,"notes","from phone")]);
    assert.equal(f.local.readStops()[0].notes,"");
    assert.equal((await c.resume({incomingOnly:true})).projected,true);
    assert.equal(f.local.readStops()[0].notes,"from phone");
    assert.equal((await c.resume({incomingOnly:true})).projected,false);
    assert.equal(f.projections.length,1);assert.equal(f.calls.length,0);
    const before=f.local.readStops()[0];
    await c.saveStop(stop(before.id,before.address,{notes:"local pending"}),before);
    assert.equal((await c.resume({incomingOnly:true})).pending,1);
    assert.equal(f.calls.length,0);assert.equal(f.local.readStops()[0].notes,"local pending");
    assert.equal((await c.resume()).pending,0);assert.equal(f.calls.length,1);
    assert.equal(f.record().stops[server].notes.value,"local pending");
});

test("quiet correction refresh reads changes without draining pending writes or redrawing unchanged records",async()=>{
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const start=source.indexOf("    async refreshCorrections("),end=source.indexOf("    async verifyRestore(",start);
    let pending=0,reads=0,dispatches=0,renders=0,next={corrections:[]};
    const context={
        correctionWriteQueue:Promise.resolve(),
        sharedCorrectionQueue:{count:()=>pending,async resume(){dispatches++;return {pending};}},
        streetCorrectionRecord:{corrections:[]},
        loadPermanentAddressCorrections:async()=>{reads++;return structuredClone(next);},
        renderJobsList:()=>{renders++;}
    };
    vm.runInNewContext("controls={"+source.slice(start,end)+"}",context);
    assert.equal(await context.controls.refreshCorrections({quiet:true}),true);
    assert.equal(reads,1);assert.equal(renders,0);assert.equal(dispatches,0);
    pending=1;assert.equal(await context.controls.refreshCorrections({quiet:true}),false);
    assert.equal(reads,1);assert.equal(dispatches,0);
    pending=0;next={corrections:[{id:"new"}]};
    assert.equal(await context.controls.refreshCorrections({quiet:true}),true);
    assert.equal(renders,1);assert.equal(dispatches,0);
    assert.equal(await context.controls.refreshCorrections(),true);
    assert.equal(renders,2);assert.equal(dispatches,1);
});

test("bulk pin save queues one exact pin-only operation, preserves protected route/work identities and manual pins",async()=>{
    const f=fixture(),a=stop("local-a","101 Main St",{source:"GIS",notes:"keep"}),
        b=stop("local-b","202 Main St"),manual=stop("local-c","303 Main St",{latitude:35,longitude:-99,pinStatus:"manual"});
    const sa=f.seed(a),sb=f.seed(b),sc=f.seed(manual),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":sa,"local-b":sb,"local-c":sc});
    const next=[contract.normalizeStop({...a,latitude:35.1,longitude:-99.1,pinStatus:"geocoded"}),
        contract.normalizeStop({...b,latitude:35.2,longitude:-99.2,pinStatus:"geocoded"}),manual];
    await c.saveStops(next,[a,b,manual]);
    assert.equal((await c.inspect()).length,1);
    assert.deepEqual(f.local.readStops(),next);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].operation.changes.length,2);
    for(const change of f.calls[0].operation.changes)assert.deepEqual(Object.keys(change.fields),["pin"]);
    assert.equal(f.record().stops[sa].pin.value.pinStatus,"geocoded");
    assert.equal(f.record().stops[sb].pin.value.pinStatus,"geocoded");
    assert.equal(f.record().stops[sc].pin.value.pinStatus,"manual");
    assert.deepEqual(f.references,{routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]});
});

async function guidedCleanupFixture({lostDelete=false,archiveFailure=false,archiveConflict=false,cancelArchive=false,offline=false}={}){
    const f=fixture(),library=require("../manual-work-library.js"),filters=require("../address-filters.js");
    const stops=[
        stop("ready-a","101 Test Address, Example, OK"),
        stop("ready-b","102 Test Address, Example, OK"),
        stop("archive-a","201 Test Address, Example, OK"),
        stop("archive-b","202 Test Address, Example, OK"),
        stop("gig","301 Work Address, Example, OK"),
        stop("route","401 Work Address, Example, OK"),
        stop("keep","501 Unselected Address, Example, OK",{latitude:35,longitude:-99,pinStatus:"manual"})
    ];
    const mapping=Object.fromEntries(stops.map(s=>[s.id,f.seed(s)]));
    const c=f.controller();await c.initialize(f.snapshot(),mapping);
    const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    contract.writeStops(storage,stops);filters.savePinReviewHistory(storage,stops,stops.slice(0,4));
    let record=library.emptyLibrary(new Date(0));
    for(const id of ["archive-a","archive-b","gig","keep"])record=library.upsertPropertyFromStop(record,stops.find(s=>s.id===id),{now:new Date(1000),idFactory:()=>id});
    const property=record.properties.find(p=>p.address===stops[2].address);
    record=library.upsertRepeatTemplate(record,property.propertyId,{source:"HNP",recurrenceCount:1,recurrenceUnit:"weeks",nextDueDate:"2026-12-09"},{now:new Date(2000),idFactory:()=>"repeat-a"});
    const originalLibrary=structuredClone(record);
    library.writeManualWork(storage,record);
    storage.setItem("fmr_manual_work_observed_v1",JSON.stringify(record));
    let remote=structuredClone(record),archiveCalls=0,libraryReads=0;
    const {createHash}=require("node:crypto"),digest=s=>createHash("sha256").update(s).digest("hex");
    const {createPermanentRecords}=require("../fmr-connection-ui.js");
    const api=createPermanentRecords({crypto:webcrypto,request:async(kind,payload)=>{
        assert.equal(kind,"manualWork");libraryReads++;
        if(!payload){
            if(archiveConflict){
                remote=library.setPropertyArchived(remote,remote.properties.find(p=>p.address===stops[6].address).propertyId,true,new Date(3000));
            }
            return {contents:JSON.stringify(remote)};
        }
        archiveCalls++;assert.equal(payload.expectedDigest,digest(JSON.stringify(remote)));
        assert.ok(payload.record.properties.every(p=>p.archived&&[stops[2].address,stops[3].address].includes(p.address)));
        assert.deepEqual(payload.record.templates,[]);
        remote=library.mergeManualWorkLibraries(remote,payload.record);
        if(archiveFailure)throw Error("Archive response lost");
        const contents=JSON.stringify(remote);return {contents,digest:digest(contents)};
    }});
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8"),manual=readFileSync(require.resolve("../manual-gigs.js"),"utf8");
    const nodes=new Map(),alerts=[],confirms=[];
    function node(tag="div"){
        return {tagName:tag,children:[],events:{},style:{},hidden:false,disabled:false,checked:false,open:false,
            set textContent(v){this.text=v;this.children=[];},get textContent(){return this.text||"";},
            appendChild(e){this.children.push(e);return e;},addEventListener(k,fn){this.events[k]=fn;},
            setAttribute(k,v){this[k]=v;},showModal(){this.open=true;},close(){this.open=false;}};
    }
    const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},
        createElement:node,createTextNode:s=>({textContent:s})};
    const gigs=[{id:"gig1",stopId:"gig",source:"HNP",workOrderId:"WO-KEEP"}];
    const routeIds=["route"],routeHistory={google:{routeIds:["route"]},activePlan:{workItems:[{stopId:"route",workItemId:"ORDER-KEEP"}]}};
    const context={...contract,localStorage:storage,jobs:contract.readStops(storage).stops,routeIds,routeHistory,els:{},
        FMRAddressFilters:filters,FMRManualWorkLibrary:library,FMRStartup:{},FMRPermanentRecords:api,
        navigator:{onLine:!offline},document:doc,alert:m=>alerts.push(m),confirm:m=>{confirms.push(m);return !cancelArchive;},
        readRouteHistory:()=>routeHistory,readGigs:()=>structuredClone(gigs),renderJobsList(){},renderAll(){},refreshAddressSuggestions(){},
        routeOrderSendPromise:null,workbookInboxApplying:false,googleInsertionBusy:false,pendingAssumedRouteLocation:null,pendingRemainingReplan:null,editingJobId:null};
    context.root=context;
    const slice=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
    // Run the actual app review actions and projection guards, and the actual
    // Manual Work Library owner with real permanent-record delta planning.
    vm.runInNewContext(slice(source,"const ADDRESS_DELETE_LIMIT","function ensureSelectionControls()")+"\n"+
        slice(source,"let sharedAddressController = null;","\nasync function saveSharedAddress")+
        "\nglobalThis.cleanupState=()=>pendingAddressDeletion;globalThis.cleanupSelection=()=>[...addressCleanupSelected];",context);
    context.FMRSharedAddressControls.bind(c);
    f.local.readStops=()=>contract.readStops(storage).stops;
    f.local.writeStops=context.FMRSharedAddressControls.local.writeStops;
    f.local.canRemove=context.FMRSharedAddressControls.local.canRemove;
    f.local.canProject=context.FMRSharedAddressControls.local.canProject;
    f.local.onProjection=context.FMRSharedAddressControls.local.onProjection;
    Object.assign(context,{readManualWork:library.readManualWork,parseManualWorkRecord:library.parseManualWorkRecord,
        setPropertyArchived:library.setPropertyArchived,propertyMatchesStop:library.propertyMatchesStop,
        manualWorkLibrary:library.readManualWork(storage),manualWorkSyncPromise:null,editingGigId:null,editingSchedulePropertyId:null,
        attachedGigCount:id=>gigs.filter(g=>g.stopId===id).length,
        persistManualWork(next){context.manualWorkLibrary=library.writeManualWork(storage,next);return context.manualWorkLibrary;},
        renderManualWorkList(){},renderHomeDueSummary(){}});
    // planDelta needs the actual stop contract in its module global.
    const previous=globalThis.FMRContract;globalThis.FMRContract=contract;
    try{
        vm.runInContext(slice(manual,"async function archiveForAddressDeletion(","    root.FMRManualGigs = Object.freeze("),context);
        context.FMRManualGigs={canAutoRefresh:()=>!context.manualWorkSyncPromise,archiveForAddressDeletion:context.archiveForAddressDeletion};
        f.online(!offline);f.lose(lostDelete);
        const state=()=>context.cleanupState();
        const open=ids=>{context.openAddressDeletion(ids);return state();};
        const action=async label=>{
            const button=doc.getElementById("addressDeleteActions").children.find(x=>x.textContent===label);
            assert.ok(button,"Missing button: "+label);
            button.events.click();
            // Actual click handlers deliberately do not return a promise.
            for(let i=0;i<1000&&state()?.running;i++)await new Promise(resolve=>setImmediate(resolve));
            assert.ok(!state()?.running,"Cleanup action did not finish");
        };
        return {f,c,context,stops,mapping,storage,library,originalLibrary,alerts,confirms,routeIds,routeHistory,gigs,open,state,action,
            restoreGlobal:()=>{globalThis.FMRContract=previous;},remaining:()=>contract.readStops(storage).stops,
            remote:()=>remote,archiveCalls:()=>archiveCalls,libraryReads:()=>libraryReads,nodes,
            reviewIds:()=>[...filters.readPinReviewHistory(storage,contract.readStops(storage).stops).keys()]};
    }catch(error){globalThis.FMRContract=previous;throw error;}
}

test("guided deletion Continue removes only unprotected selections, reviews protected properties and preserves exact route/work",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const state=h.open(["ready-a","archive-a","gig","route"]);
        assert.deepEqual(Array.from(state.rows,r=>r.review.kind),["ready","archive","protected","protected"]);
        assert.match(state.rows[2].review.reason,/WO-KEEP/);
        assert.match(state.rows[3].review.reason,/route selection/);
        assert.equal(h.context.FMRSharedAddressControls.canAutoRefresh(),false);
        await h.action("Continue");
        assert.equal(h.f.calls.length,1);
        assert.equal(h.f.calls[0].operation.changes[0].id,h.mapping["ready-a"]);
        assert.ok(h.f.record().tombstones[h.mapping["ready-a"]+":1"]);
        assert.equal(h.archiveCalls(),0);assert.equal(state.rows[0].status,"deleted");
        await h.action("Archive Property & Delete Address");
        assert.equal(h.archiveCalls(),1);assert.equal(state.rows[1].archived,1);assert.equal(state.rows[1].status,"deleted");
        assert.ok(h.remote().properties.find(p=>p.address===h.stops[2].address).archived);
        assert.deepEqual(h.remote().templates,h.originalLibrary.templates);
        assert.equal(h.f.calls.length,2);
        assert.ok(h.f.record().tombstones[h.mapping["archive-a"]+":1"]);
        await h.action("Skip & Next");await h.action("Skip & Next");
        assert.equal(state.rows[2].status,"skipped");assert.equal(state.rows[3].status,"skipped");
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-b","archive-b","gig","route","keep"]);
        assert.deepEqual(h.reviewIds(),["ready-b","archive-b"]);
        assert.deepEqual(h.routeIds,["route"]);
        assert.equal(h.routeHistory.activePlan.workItems[0].workItemId,"ORDER-KEEP");
        assert.equal(h.gigs[0].workOrderId,"WO-KEEP");
        await h.action("Done");
        assert.equal(h.state(),null);assert.equal(h.context.FMRSharedAddressControls.canAutoRefresh(),true);
    }finally{h.restoreGlobal();}
});
test("guided review archives only explicitly selected remaining properties together, then confirms each deletion",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const s=h.open(["archive-a","archive-b","gig"]);
        await h.action("Continue");await h.action("Review All Remaining Addresses");
        const list=h.nodes.get("addressDeleteRows");
        function select(index){
            const row=list.children[index],label=row.children.at(-1),checkbox=label.children[0];
            checkbox.checked=true;checkbox.events.change();
        }
        select(0);select(1);
        await h.action("Archive selected & delete (2)");
        assert.equal(h.archiveCalls(),1);
        assert.equal(h.f.calls.length,2);
        assert.deepEqual(Array.from(s.rows,r=>r.status),["deleted","deleted","waiting"]);
        assert.deepEqual(h.remote().templates,h.originalLibrary.templates);
        assert.ok(h.remote().properties.find(p=>p.address===h.stops[6].address).archived===false);
        assert.ok(h.remaining().some(r=>r.id==="gig"));
    }finally{h.restoreGlobal();}
});
test("guided cleanup cancellation, stale identity and protected references never dispatch an unapproved write",async()=>{
    const h=await guidedCleanupFixture({cancelArchive:true});
    try{
        h.open(["ready-a"]);await h.action("Cancel");assert.equal(h.f.calls.length,0);
        const s=h.open(["ready-a","archive-a","route"]);
        contract.writeStops(h.storage,h.remaining().map(x=>x.id==="ready-a"?{...x,notes:"changed"}:x));
        await h.action("Continue");
        assert.equal(s.rows[0].review.kind,"protected");assert.equal(h.f.calls.length,0);
        await h.action("Skip & Next");await h.action("Archive Property & Delete Address");
        assert.equal(h.archiveCalls(),0);assert.equal(h.f.calls.length,0);
        assert.equal(s.rows[1].status,"waiting");
        assert.equal(h.remaining().length,7);
    }finally{h.restoreGlobal();}
});
test("archive conflict or lost archive receipt halts cleanup without any address deletion",async()=>{
    for(const options of [{archiveFailure:true},{archiveConflict:true}]){
        const h=await guidedCleanupFixture(options);
        try{
            const s=h.open(["archive-a","archive-b"]);await h.action("Continue");await h.action("Archive Property & Delete Address");
            assert.equal(s.halted,true);assert.equal(s.rows[0].status,"unconfirmed");assert.equal(s.rows[1].status,"waiting");
            assert.equal(h.f.calls.length,0);assert.equal(h.remaining().length,7);
            assert.equal(s.rows[0].archived,0);
            assert.equal(h.library.readManualWork(h.storage).properties.find(p=>p.address===h.stops[2].address).archived,false);
        }finally{h.restoreGlobal();}
    }
});
test("lost deletion receipt stops later operations and does not report a projected deletion",async()=>{
    const h=await guidedCleanupFixture({lostDelete:true});
    try{
        const s=h.open(["ready-a","ready-b"]);await h.action("Continue");
        assert.equal(s.halted,true);assert.deepEqual(Array.from(s.rows,r=>r.status),["unconfirmed","waiting"]);
        assert.equal(h.f.calls.length,1);assert.equal(h.remaining().length,7);
        assert.equal(h.archiveCalls(),0);
    }finally{h.restoreGlobal();}
});
test("archive confirmed before uncertain deletion is reported separately and does not repeat or restore the archive",async()=>{
    const h=await guidedCleanupFixture({lostDelete:true});
    try{
        const s=h.open(["archive-a","archive-b"]);await h.action("Continue");await h.action("Archive Property & Delete Address");
        assert.equal(s.halted,true);assert.equal(s.rows[0].status,"unconfirmed");assert.equal(s.rows[0].archived,1);
        assert.equal(s.rows[1].status,"waiting");assert.equal(h.archiveCalls(),1);assert.equal(h.f.calls.length,1);
        assert.ok(h.library.readManualWork(h.storage).properties.find(p=>p.address===h.stops[2].address).archived);
        assert.equal(h.remaining().length,7);
    }finally{h.restoreGlobal();}
});

test("actual Saved Addresses cleanup checkboxes and Select All never change the saved route selection",()=>{
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const jobs=[stop("a","1 Test Address"),stop("b","2 Test Address")],routeIds=["b"],writes=[];
    class Element{
        constructor(tag){this.tagName=tag;this.children=[];this.style={};this.events={};this.checked=false;this.hidden=false;}
        set innerHTML(v){this.children=[];}
        appendChild(el){this.children.push(el);el.parentNode=this;return el;}
        insertBefore(el,before){this.children.splice(this.children.indexOf(before),0,el);el.parentNode=this;}
        addEventListener(k,f){this.events[k]=f;}
        setAttribute(k,v){this[k]=v;}
    }
    const parent=new Element("section"),list=parent.appendChild(new Element("ul")),status=parent.appendChild(new Element("p"));status.id="addressCleanupStatus";
    function find(node,id){return node.id===id?node:node.children.map(n=>find(n,id)).find(Boolean);}
    const doc={createElement:t=>new Element(t),createTextNode:t=>({textContent:t,children:[]}),getElementById:id=>find(parent,id)||null};
    const context={document:doc,jobs,routeIds,sharedAddressController:{},els:{jobList:list},
        FMRAddressFilters:require("../address-filters.js"),getFilteredJobs:()=>jobs,
        getFilteredAddressRows:()=>jobs.map(s=>({stop:s,sources:["Unassigned"],needsPinReview:false})),
        formatJobLine:s=>s.address,appendStreetConflictWarning(){},persistActiveRoute:x=>writes.push(x),
        markRouteManuallyChanged:()=>"manually_changed",renderRouteList(){},clearRouteSelection(){writes.push("clear-route");},deleteAllAddresses(){assert.fail("Unexpected Delete All");}};
    const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
    vm.runInNewContext(slice("function deleteSelectedJobs()","// ============================================================================\n// SECTION 8")+
        "\n"+slice("function renderJobsList()","\nfunction renderRouteList()")+
        "\nglobalThis.cleanupSelection=()=>[...addressCleanupSelected];",context);
    context.ensureSelectionControls();context.renderJobsList();
    const wrap=doc.getElementById("fmrSelectionControls");
    const checkbox=i=>list.children[i].children.find(el=>el.type==="checkbox");
    assert.equal(checkbox(0).checked,false);assert.equal(checkbox(1).checked,true);
    doc.getElementById("addressCleanupToggle").events.click();
    assert.equal(checkbox(0).checked,false);assert.equal(checkbox(1).checked,false);
    checkbox(0).checked=true;checkbox(0).events.change();
    assert.deepEqual(Array.from(context.cleanupSelection()),["a"]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    wrap.children.find(b=>b.textContent==="Select All").events.click();
    assert.deepEqual(Array.from(context.cleanupSelection()),["a","b"]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    doc.getElementById("addressSelectionClear").events.click();
    assert.deepEqual(Array.from(context.cleanupSelection()),[]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    doc.getElementById("addressCleanupToggle").events.click();
    assert.equal(checkbox(1).checked,true);assert.equal(checkbox(0).checked,false);
    assert.deepEqual(writes,[]);
    checkbox(0).checked=true;checkbox(0).events.change();
    assert.deepEqual(routeIds,["b","a"]);assert.deepEqual(writes,["manually_changed"]);
});

test("shared deletion review refuses offline entry, leaving all addresses and archive rows untouched",async()=>{
    const h=await guidedCleanupFixture({offline:true});
    try{
        assert.equal(h.open(["ready-a","archive-a"]),null);
        assert.match(h.alerts.at(-1),/Connect and synchronize/);
        assert.equal(h.remaining().length,7);assert.equal(h.f.calls.length,0);assert.equal(h.archiveCalls(),0);
    }finally{h.restoreGlobal();}
});
