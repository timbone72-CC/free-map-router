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

async function editorDeleteFixture({shared=true,managed=false,route=false,gig=false,property=false,approve=true,offline=false,lost=false,stale=false,unrelated=false}={}){
    const f=fixture(),a=stop("local-a","101 Test Address, Example, OK"),b=stop("local-b","202 Real Address, Example, OK",{latitude:35,longitude:-99,pinStatus:"manual"});
    const sa=f.seed(a),sb=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sa,[b.id]:sb});
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const filters=require("../address-filters.js"),values=new Map(),alerts=[],confirmations=[],renders=[];
    const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    contract.writeStops(storage,[a,b]);filters.savePinReviewHistory(storage,[a,b],[a]);
    const node=()=>({hidden:true,disabled:false,textContent:"",value:"",events:{},addEventListener(k,fn){this.events[k]=fn;},focus(){},removeAttribute(){}});
    const cancel=node(),del=node(),savedView={checked:false},address=node(),save=node();
    const els={address,deleteEditedAddress:del,cancelAddressEdit:cancel,addressDeleteStatus:node(),locationMap:node(),
        jobForm:{elements:[address,save,cancel,del],reset(){address.value="";renders.push("reset");}}};
    const context={...contract,localStorage:storage,els,jobs:contract.readStops(storage).stops,
        routeIds:[],routeHistory:route?{activePlan:{days:[{basic:{routeIds:[a.id]}}]}}:{},
        FMRAddressFilters:filters,FMRStartup:managed?{}:undefined,FMRManualWorkLibrary:{
            readManualWork:()=>({properties:property?[{address:a.address,archived:false}]:[]}),
            propertyMatchesStop:(p,s)=>p.address===s.address},
        readGigs:()=>gig?[{stopId:a.id}]:[],
        readRouteHistory:()=>context.routeHistory,
        writeJobs(next){context.jobs=contract.writeStops(storage,next);return context.jobs;},
        refreshAddressSuggestions(){},renderAll(){renders.push("all");},renderJobsList(){renders.push("jobs");},
        renderHome(){},alert:m=>alerts.push(m),confirm:m=>{
            confirmations.push(m);
            if(stale)contract.writeStops(storage,[{...a,notes:"new change"},b]);
            return approve;
        },document:{getElementById:id=>id==="addressViewSaved"?savedView:null},
        routeOrderSendPromise:null,workbookInboxApplying:false,googleInsertionBusy:false,
        pendingAssumedRouteLocation:null,pendingRemainingReplan:null};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext('let editingJobId=null,routeEditReturnStopId=null,formPinStatus="unverified";\n'+
        slice("function resetForm()","\nfunction updateLocationPreview")+"\n"+
        slice("let sharedAddressController = null;","\nif (els.homeForm) {")+
        "\nglobalThis.editForTest=startEditJob;globalThis.deleteForTest=deleteEditedAddress;globalThis.editing=()=>editingJobId;",context);
    const controls=context.FMRSharedAddressControls;
    let allowChecks=0;
    if(shared){
        context.FMRSharedAddressControls.bind(c);
        f.local.readStops=()=>contract.readStops(storage).stops;
        f.local.writeStops=controls.local.writeStops;
        f.local.canRemove=controls.local.canRemove;
        f.local.canProject=args=>{
            const result=controls.local.canProject(args);
            if(result&&args.changedLocalIds.includes(a.id)){
                allowChecks++;
                assert.equal(controls.canAutoRefresh(),false);
                assert.equal(controls.local.canProject({changedLocalIds:[b.id],homeChanged:false,preferenceChanged:false}),false);
                assert.equal(controls.local.canProject({changedLocalIds:[a.id,b.id],homeChanged:false,preferenceChanged:false}),false);
                assert.equal(controls.local.canProject({changedLocalIds:[a.id],homeChanged:true,preferenceChanged:false}),false);
                assert.equal(controls.local.canProject({changedLocalIds:[a.id],homeChanged:false,preferenceChanged:true}),false);
            }
            return result;
        };
        f.local.onProjection=controls.local.onProjection;
    }
    if(unrelated)f.remote([{kind:"edit",id:sb,generation:f.record().stops[sb].generation,
        fields:{notes:{baseFieldRevision:f.record().stops[sb].notes.revision,value:"other device edit"}}}]);
    f.online(!offline);f.lose(lost);
    assert.equal(del.hidden,true);assert.equal(cancel.hidden,true);
    context.editForTest(a.id);
    assert.equal(del.hidden,false);assert.equal(cancel.hidden,false);
    address.value="Unsaved draft text";
    return {f,a,b,sa,sb,c,controls,context,alerts,confirmations,renders,storage,del,cancel,save,address,savedView,checks:()=>allowChecks,
        remaining:()=>contract.readStops(storage).stops,reviews:()=>[...filters.readPinReviewHistory(storage,contract.readStops(storage).stops).keys()]};
}

test("editor Delete Address uses the real shared queue and tombstone, prunes review and leaves other records untouched",async()=>{
    const h=await editorDeleteFixture();
    assert.equal(h.controls.canAutoRefresh(),false);
    await h.context.deleteForTest();
    assert.equal(h.confirmations.length,1);
    assert.match(h.confirmations[0],/101 Test Address/);
    assert.doesNotMatch(h.confirmations[0],/Unsaved draft/);
    assert.deepEqual(h.remaining(),[h.b]);
    assert.equal(h.f.calls.length,1);
    assert.equal(h.f.calls[0].operation.changes[0].kind,"delete");
    assert.equal(h.f.calls[0].operation.changes[0].id,h.sa);
    assert.ok(h.f.record().tombstones[h.sa+":1"]);
    assert.equal(h.f.record().stops[h.sb].identity.value.address,h.b.address);
    assert.deepEqual(h.reviews(),[]);
    assert.equal(h.context.editing(),null);
    assert.equal(h.del.hidden,true);assert.equal(h.savedView.checked,true);
    assert.equal(h.save.disabled,false);
    assert.equal(h.controls.canAutoRefresh(),true);
    assert.ok(h.checks()>0);
    assert.match(h.alerts.at(-1),/Saved address deleted/);
});
test("editor Delete protects route/Day references, gigs, active properties, and unavailable shared startup",async()=>{
    for(const opts of [{route:true},{gig:true},{property:true},{shared:false,managed:true}]){
        const h=await editorDeleteFixture(opts);
        await h.context.deleteForTest();
        assert.equal(h.confirmations.length,0);
        assert.deepEqual(h.remaining(),[h.a,h.b]);assert.deepEqual(h.reviews(),[h.a.id]);
        assert.equal(h.f.calls.length,0);assert.equal(h.context.editing(),h.a.id);
        assert.equal(h.address.value,"Unsaved draft text");assert.equal(h.save.disabled,false);
        assert.match(h.alerts.at(-1),/saved route|manual gigs|Manual Work Library|synchronization is not ready/);
    }
});
test("editor cancellation, offline refusal and stale saved identity keep draft and make no deletion",async()=>{
    for(const opts of [{approve:false},{offline:true},{stale:true}]){
        const h=await editorDeleteFixture(opts);
        await h.context.deleteForTest();
        assert.equal(h.f.calls.length,0);assert.equal(h.remaining().length,2);
        assert.deepEqual(h.reviews(),[h.a.id]);assert.equal(h.context.editing(),h.a.id);
        assert.equal(h.address.value,"Unsaved draft text");assert.equal(h.save.disabled,false);
        assert.equal(h.savedView.checked,false);
        assert.equal(h.alerts.some(s=>/Saved address deleted/.test(s)),false);
    }
    const h=await editorDeleteFixture();h.cancel.events.click();
    assert.equal(h.context.editing(),null);assert.equal(h.savedView.checked,true);
    assert.deepEqual(h.remaining(),[h.a,h.b]);assert.deepEqual(h.reviews(),[h.a.id]);
    assert.equal(h.f.calls.length,0);
});
test("queued deletion with lost receipt or unrelated incoming edit reports pending, never forces local removal",async()=>{
    for(const opts of [{lost:true},{unrelated:true}]){
        const h=await editorDeleteFixture(opts);
        await h.context.deleteForTest();
        assert.equal(h.f.calls.length,1);assert.ok(h.f.record().tombstones[h.sa+":1"]);
        assert.deepEqual(h.remaining(),[h.a,h.b]);assert.deepEqual(h.reviews(),[h.a.id]);
        assert.equal(h.context.editing(),null);assert.equal(h.savedView.checked,true);
        assert.match(h.alerts.at(-1),/pending synchronization|not confirmed/);
        assert.equal(h.alerts.some(s=>/Saved address deleted/.test(s)),false);
        h.f.lose(false);
        // The window is closed: a later ordinary sync can project the confirmed deletion.
        // Do not require editor-only checks during the ordinary follow-up.
        h.f.local.canProject=h.controls.local.canProject;
        const result=await h.c.resume();
        assert.equal(result.paused,false);
        assert.equal(h.remaining().some(s=>s.id===h.a.id),false);
        assert.deepEqual(h.reviews(),[]);
    }
});
test("legacy editor removes just one unreferenced address and prunes review without shared calls",async()=>{
    const h=await editorDeleteFixture({shared:false});
    await h.context.deleteForTest();
    assert.deepEqual(h.remaining(),[h.b]);assert.deepEqual(h.reviews(),[]);
    assert.equal(h.f.calls.length,0);assert.equal(h.context.editing(),null);
    assert.equal(h.del.hidden,true);assert.equal(h.savedView.checked,true);
    assert.match(h.alerts.at(-1),/Saved address deleted/);
});
