"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {webcrypto,randomUUID}=require("node:crypto");
const {readFileSync}=require("node:fs");
const contract=require("../contract.js");
const {createRecord,applyOperation}=require("../fmr-shared-sync.js");
const {createSharedSyncProof}=require("../fmr-shared-sync-proof.js");
const {createController}=require("../fmr-shared-address-sync.js");
const routeHistory=require("../route-history.js");
const scope={environment:"candidate",workspaceId:"first",subject:"owner",deviceId:randomUUID()};
const proof=createSharedSyncProof({workspaceId:scope.workspaceId,subject:scope.subject,fileId:"file",key:"a".repeat(64),allowRemoval:true});
const stop=(id,address,extra={})=>contract.normalizeStop({id,address,...extra});
function fixture(){
    const rows=new Map(),calls=[],references={routeIds:["local-a"],orderIds:["order-1"],gigIds:["gig-1"]};
    const tails=new Map();
    let online=true,allowed=true,lose=false,failLocal=false,protect=false,failHome=false,failCommit=false,snapshotTransform=null,workbookEligible=false,rejectWorkbook=false;
    const projections=[];
    let baselineReads=0,baselineWrites=0,snapshotReads=0;
    let stops=[],home=null,preference=true,record=createRecord(scope);
    const clone=v=>structuredClone(v);
    const storage={async read(k){if(k.startsWith("address-baseline:"))baselineReads++;return clone(rows.get(k)??null);},
        async replace(k,v){if(k.startsWith("address-baseline:"))baselineWrites++;if(failCommit&&k.startsWith("address-baseline:")&&v.journal===null)throw Error("fixture interrupted commit");rows.set(k,clone(v));}};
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
        if(e===undefined){snapshotReads++;return snapshotTransform?snapshotTransform(snapshot()):snapshot();}
        if(e.workbookCheck)return {eligible:workbookEligible};
        calls.push(clone(e));const {workbook,...baselineProof}=e.proof;proof.verify(e.operation,baselineProof,scope.deviceId);
        let result;
        try{result=applyOperation(record,e.operation,{...scope,authorize:()=>true,canDelete:()=>true});}
        catch(e){e.statusCode=409;throw e;}
        if(workbook&&!result.replay&&(!workbookEligible||rejectWorkbook))
            throw Object.assign(Error("stale workbook"),{code:"WORKBOOK_FRESHNESS_REQUIRED",statusCode:409});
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
    function seedMany(list){
        const mapping={};
        for(let offset=0;offset<list.length;offset+=100){
            const chunk=list.slice(offset,offset+100);
            const operation={schemaVersion:1,epoch:record.epoch,operationId:randomUUID(),baseRevision:record.revision,
                changes:chunk.map(s=>({kind:"create",localId:s.id,identity:{address:s.address,addressAliases:s.addressAliases},
                    pin:{latitude:s.latitude,longitude:s.longitude,placeId:s.placeId,pinStatus:s.pinStatus},
                    label:s.label,source:s.source,notes:s.notes}))};
            const result=applyOperation(record,operation,{...scope,authorize:()=>true,canDelete:()=>true});
            record=result.record;Object.assign(mapping,result.receipt.idRemap);stops.push(...clone(chunk));
        }
        return mapping;
    }
    async function otherDevice(mapping){
        const otherScope={...scope,deviceId:randomUUID()},otherCalls=[];
        let ownStops=local.readStops().map(s=>({...clone(s),id:"other-"+s.id})),ownHome=local.readHome(),ownPreference=local.readPreference();
        const ownMapping=Object.fromEntries(Object.entries(mapping).map(([k,v])=>["other-"+k,v]));
        const ownSnapshot=()=>{const {receipts,...projection}=record;return {record:clone(projection),proofs:proof.issue(record,otherScope.deviceId)};};
        const ownLocal={readStops:()=>clone(ownStops),readHome:()=>clone(ownHome),readPreference:()=>ownPreference,
            writeStops(next){ownStops=clone(next);return true;},writeHome(next){ownHome=clone(next);return true;},
            writePreference(value){ownPreference=value;return true;},canProject:()=>true,canRemove:()=>true};
        const ownRequest=async(kind,e)=>{
            assert.equal(kind,"sharedSync");
            if(e===undefined)return ownSnapshot();
            otherCalls.push(clone(e));proof.verify(e.operation,e.proof,otherScope.deviceId);
            const result=applyOperation(record,e.operation,{...otherScope,authorize:()=>true,canDelete:()=>true});
            record=result.record;return {receipt:result.receipt,replay:result.replay};
        };
        const controller=createController({scope:otherScope,store:storage,locks,crypto:webcrypto,request:ownRequest,
            canUseLocal:()=>true,isConnected:()=>true,local:ownLocal});
        await controller.initialize(ownSnapshot(),ownMapping);
        return {controller,local:ownLocal,calls:otherCalls};
    }
    function remote(changes){
        const operation={schemaVersion:1,epoch:record.epoch,operationId:randomUUID(),baseRevision:record.revision,changes};
        const result=applyOperation(record,operation,{...scope,deviceId:randomUUID(),authorize:()=>true,canDelete:()=>true});
        record=result.record;return result.receipt;
    }
    return {controller,snapshot,seed,seedMany,otherDevice,local,calls,references,remote,projections,record:()=>record,rows,storage,locks,request,online:v=>{online=v;},
        snapshotTransform:v=>{snapshotTransform=v;},workbookEligible:v=>{workbookEligible=v;},rejectWorkbook:v=>{rejectWorkbook=v;},
        protect:v=>{protect=v;},failHome:v=>{failHome=v;},failCommit:v=>{failCommit=v;},
        allowed:v=>{allowed=v;},lose:v=>{lose=v;},failLocal:v=>{failLocal=v;},
        counts:()=>({baselineReads,baselineWrites,snapshotReads})};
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
    const start=source.indexOf("        canProject({ changedLocalIds, homeChanged, preferenceChanged, confirmedRemovedIds=[], metadataOnlyIds=[], verifiedPinOnlyIds=[], verifiedCorrectionIds=[], verifiedHomeChange=false, verifiedPreferenceChange=false })");
    const end=source.indexOf("\n    }),",start);
    assert.ok(start>=0&&end>start);
    const callback=source.slice(start,end);
    assert.match(callback,/currentProtectedRouteIds\(storedHistory\)/);
    const helper=source.slice(source.indexOf("function currentProtectedRouteIds("),source.indexOf("function clearEntireLocalRoutePlan("));
    assert.match(helper,/history\.activePlan\?\.days/);
    assert.match(helper,/history\.activePlan\?\.workItems/);
    assert.match(helper,/history\.pending/);
    assert.match(callback,/changedLocalIds\.filter\(id=>protectedIds\.has\(id\)&&!confirmed\.has\(id\)&&!displayOnly\.has\(id\)&&!pinOnly\.has\(id\)&&!correctionOnly\.has\(id\)\)/);
    assert.match(callback,/applyConfirmedRemovals:applyIncomingDeletionReferences/);
    assert.match(callback,/homeDraftChanged\(\)/);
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
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,workbookInboxApplying:false,
        FMRRouteConnection:{isConnected:()=>false},
        jobs:[],routeHistory:history.normalizeRouteHistory(null),routeIds:[],activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:()=>true,renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const boundaryKey="background-inbox-fence",notifications=[];
    const gate=require("../fmr-local-work-writer-gate.js").createWriterGate({
        storage:localStorage,boundaryKey,ownsStorage:()=>true,readPending:async()=>false});
    await gate.start();
    let connected=false,explicit=false;
    context.FMRRouteConnection.isConnected=()=>connected;
    context.FMRLocalWorkWriterGate=gate;
    context.FMRActiveRouteOwnerEvents={notify:async e=>{
        notifications.push(e);
        assert.deepEqual(await c.inspect(),[],"addresses acknowledged before publication");
        const b=gate.readBoundary();
        assert.equal(b.action,"workbook-pending");
        gate.clearBoundary(b);
        return {status:"synced"};
    }};
    const originalSet=localStorage.setItem;
    localStorage.setItem=(k,v)=>{
        if(k===history.STORAGE_KEY&&localStorage.getItem(k)!==String(v))
            assert.equal(gate.readBoundary()?.kind,explicit?"route-slot":"local-only","fence must precede changed history bytes");
        originalSet(k,v);
    };
    const original=f.local.writeStops;
    f.local.writeStops=next=>{const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const saveStart=source.indexOf("async function saveSharedStopList("),saveEnd=source.indexOf("\nfunction blockSharedAddressDeletion",saveStart);
    const importStart=source.indexOf("async function syncWorkbookInboxFrom("),importEnd=source.indexOf("\nasync function checkWorkbookRouteFromDrive",importStart);
    vm.runInNewContext(source.slice(saveStart,saveEnd)+"\n"+source.slice(importStart,importEnd),context);
    const sync=context.syncWorkbookInboxFrom;
    context.syncWorkbookInboxFrom=async(...args)=>{
        globalThis.FMRLocalWorkWriterGate=gate;
        try{return await sync(...args);}finally{delete globalThis.FMRLocalWorkWriterGate;}
    };
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-02T12:00:00.000Z",planningDate:"2026-12-03",addresses:[
            {address:"100 Example St, Elk City, OK 73644",source:"GIS",orderIds:["100001","100002"],expectedPay:0,expectedPayComplete:false}]};
    f.failLocal(true);
    await assert.rejects(context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)));
    assert.equal(context.routeHistory.pending,null);
    assert.equal(gate.readBoundary(),null);
    f.failLocal(false);await c.resume();
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"newer");
    assert.equal(gate.readBoundary().kind,"local-only");
    assert.deepEqual(notifications,[]);
    const stored=history.readRouteHistory(localStorage,new Set(context.jobs.map(s=>s.id)));
    assert.equal(stored.pending.planningDate,payload.planningDate);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[context.jobs[0].id]),["100001","100002"]);
    assert.equal(context.jobs[0].source,"GIS");
    f.online(true);connected=true;assert.equal((await c.resume()).pending,0);
    explicit=true;
    const next={...payload,updatedAt:"2026-12-02T13:00:00.000Z",addresses:[
        {...payload.addresses[0],source:"DCFS"},
        {address:"200 Example St, Elk City, OK 73644",source:"GIS",orderIds:["100003"]}]};
    // Exercise the real inbox owner rather than reordered helpers.
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(next),{
        allowStaleConfirmation:true,allowDeletedReaddConfirmation:true}),"newer");
    assert.equal(notifications.length,1);
    assert.equal(context.routeHistory.pending.routeIds.length,2);
    assert.equal(context.routeHistory.pending.sourceUpdatedAt,next.updatedAt);
    assert.deepEqual(await c.inspect(),[]);
    assert.equal(gate.readBoundary(),null);
});
test("explicit new workbook route restores a deleted address through its receipt and preserves exact work",async()=>{
    const f=fixture(),retired=stop("retired","100 Example St, Elk City, OK 73644"),
        kept=stop("kept","200 Example St, Elk City, OK 73644",{source:"GIS",latitude:35.4,longitude:-99.4,pinStatus:"manual"}),
        retiredServer=f.seed(retired),keptServer=f.seed(kept),c=f.controller();
    await c.initialize(f.snapshot(),{retired:retiredServer,kept:keptServer});
    await c.deleteStop(retired);assert.equal((await c.resume()).pending,0);
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    let approve=false,prompts=0,authoritativeInbox;
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,workbookInboxApplying:false,
        FMRRouteConnection:{isConnected:()=>true,request:async kind=>{
            assert.equal(kind,"workbookInbox");return authoritativeInbox;
        }},jobs:f.local.readStops(),routeHistory:history.normalizeRouteHistory(null),
        routeIds:[],activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:message=>{if(message.includes("previously deleted")){prompts++;assert.match(message,/100 Example St/);return approve;}return true;},
        renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const original=f.local.writeStops;
    f.local.writeStops=next=>{const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext(slice("async function saveSharedStopList(","\nfunction blockSharedAddressDeletion")+"\n"+
        slice("async function syncWorkbookInboxFrom(","\nasync function checkWorkbookRouteFromDrive"),context);
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:new Date().toISOString(),planningDate:"2026-12-06",addresses:[
            {address:retired.address,source:"GIS",orderIds:["100001","100002"],expectedPay:10,expectedPayComplete:true},
            {address:kept.address,source:"GIS",orderIds:["100003"]},
            {address:"300 Example St, Elk City, OK 73644",source:"DCFS",orderIds:["100004"]}]};
    authoritativeInbox=payload;
    const load=async()=>JSON.stringify(payload),before=f.calls.length;
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowStaleConfirmation:false}),"sync-review");
    assert.equal(prompts,0);assert.equal(f.calls.length,before);assert.equal(context.routeHistory.pending,null);
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"sync-review");
    assert.equal(prompts,1);assert.equal(f.calls.length,before);
    approve=true;
    // Confirmation for an obsolete artifact cannot authorize restoration.
    authoritativeInbox={...payload,updatedAt:new Date(Date.parse(payload.updatedAt)+1000).toISOString()};
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"sync-review");
    assert.equal(f.calls.length,before);
    assert.equal(f.record().stops[retiredServer],undefined);
    authoritativeInbox=payload;
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"newer");
    assert.equal(prompts,3);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().stops[retiredServer].generation,2);
    assert.equal(f.calls[before].operation.changes[0].kind,"readd");
    assert.equal(context.jobs.length,3);
    const restored=context.jobs.find(s=>s.address===retired.address);
    assert.notEqual(restored.id,retired.id);
    assert.deepEqual(context.jobs.find(s=>s.id===kept.id),kept);
    const stored=history.readRouteHistory(localStorage,new Set(context.jobs.map(s=>s.id)));
    assert.equal(stored.pending.planningDate,payload.planningDate);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[restored.id]),["100001","100002"]);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[kept.id]),["100003"]);
    const added=context.jobs.find(s=>s.address.startsWith("300 "));
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[added.id]),["100004"]);
    const after=f.calls.length;
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"pending");
    assert.equal(prompts,3);assert.equal(f.calls.length,after);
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
async function protectedHomeFixture({initialManual=true}={}){
    const f=fixture(),a=stop("local-a","1 Example St"),sid=f.seed(a);
    const home=contract.normalizeHome({address:"10 Example St",latitude:35,longitude:-99,pinStatus:initialManual?"manual":"geocoded"});
    const homeChange=(h,baseFieldRevision)=>({kind:"private",field:"home",baseFieldRevision,
        value:{identity:{address:h.address,addressAliases:h.addressAliases},
            pin:{latitude:h.latitude,longitude:h.longitude,placeId:h.placeId,pinStatus:h.pinStatus}}});
    f.remote([homeChange(home,0)]);f.local.writeHome(home);
    const c=f.controller();await c.initialize(f.snapshot(),{[a.id]:sid});
    f.online(false);
    const weak=contract.normalizeHome({...home,latitude:35.001,pinStatus:"geocoded"});
    await c.saveHome(weak,home);
    const added=stop("local-b","2 Example St");
    await c.saveStop(added,null);
    const pending=await c.inspect();
    f.online(true);
    return {f,c,a,home,weak,added,pending,homeChange};
}
test("protected Home recovery keeps the following address intent and recovers after a baseline write interruption",async()=>{
    const {f,c,home,weak,added,pending}=await protectedHomeFixture();
    assert.equal((await c.resume()).code,"MANUAL_PIN_PROTECTED");
    const review=await c.reviewPending();
    assert.equal(review.homePinResolution,true);
    assert.equal(review.resolvable,true);
    assert.deepEqual(await c.acceptSharedReview(review.entries[0].operationId),{rejected:true});
    const resolved=await c.inspect();
    assert.ok(resolved[0].resolution);
    assert.deepEqual(resolved[1],pending[1]);
    f.protect(true);
    assert.equal((await c.resume()).paused,true);
    assert.deepEqual(f.local.readHome(),weak);
    assert.deepEqual((await c.inspect())[1],pending[1]);
    f.protect(false);f.failCommit(true);
    assert.equal((await c.resume()).paused,true);
    assert.deepEqual(f.local.readHome(),home);
    assert.deepEqual((await c.inspect())[1],pending[1]);
    f.failCommit(false);
    assert.equal((await f.controller().resume()).pending,0);
    assert.deepEqual(f.local.readHome(),home);
    assert.deepEqual(f.local.readStops().find(s=>s.id===added.id),added);
    assert.equal(Object.keys(f.record().stops).length,2);
    assert.equal(f.record().ownerPrivate.home.value.pin.pinStatus,"manual");
    assert.deepEqual(f.calls,[pending[0].envelope,pending[0].envelope,pending[1].envelope]);
    assert.deepEqual(await c.inspect(),[]);
});
test("protected Home review does not discard an already committed receipt when a manual pin is later saved",async()=>{
    const {f,c,weak,added,pending,homeChange}=await protectedHomeFixture({initialManual:false});
    f.lose(true);assert.equal((await c.resume()).paused,true);
    const protectedHome=contract.normalizeHome({...weak,latitude:35.002,pinStatus:"manual"});
    f.remote([homeChange(protectedHome,f.record().ownerPrivate.home.revision)]);
    f.lose(false);
    const review=await c.reviewPending();
    assert.equal(review.homePinResolution,true);
    assert.deepEqual(await c.acceptSharedReview(review.entries[0].operationId),{rejected:false});
    assert.ok((await c.inspect())[0].receipt);
    assert.deepEqual((await c.inspect())[1],pending[1]);
    assert.equal((await c.resume()).pending,0);
    assert.deepEqual(f.local.readHome(),protectedHome);
    assert.deepEqual(f.local.readStops().find(s=>s.id===added.id),added);
    assert.deepEqual(f.calls,[pending[0].envelope,pending[0].envelope,pending[1].envelope]);
});
test("protected Home review refuses changed shared data and keeps the queue intact",async()=>{
    const {f,c,home,weak,pending,homeChange}=await protectedHomeFixture();
    assert.equal((await c.resume()).code,"MANUAL_PIN_PROTECTED");
    const review=await c.reviewPending();
    f.remote([homeChange(contract.normalizeHome({...home,latitude:35.003}),f.record().ownerPrivate.home.revision)]);
    await assert.rejects(c.acceptSharedReview(review.entries[0].operationId),{code:"SYNC_REVIEW_CHANGED"});
    assert.deepEqual(await c.inspect(),pending);
    assert.deepEqual(f.local.readHome(),weak);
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
    const single=history.startPendingRoute(history.stageWorkbookRoute(history.normalizeRouteHistory(null),[a.id],payload.updatedAt,
        new Set([a.id]),{[a.id]:["100001"]},null,payload.planningDate).history,new Set([a.id]),{routeDate:"2026-12-03",departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"}).history;
    const days=require("../route-plan-days.js");
    const ctx=single.dayContext;
    const multi=days.planFromAssignments({plan:single.activePlan,dayContexts:days.buildDayContexts(ctx,2),assignmentByStopId:{[a.id]:"2026-12-04"},activeRouteDate:"2026-12-03",replaceIdentity:true,identitySeed:"sync-clear-multi",now:payload.updatedAt});
    const plan=history.normalizeRouteHistory({version:7,activePlan:multi,pending:null},new Set([a.id]));
    assert.equal(plan.activePlan.days.length,2);
    assert.ok(plan.activePlan.days[1].google.routeIds.includes(a.id));
    const context={...history,...inbox,...corrections,...contract,localStorage,
        FMRRouteConnection:{isConnected:()=>true},FMRRouteWorkClear:require("../route-work-clear.js"),
        FMRGigContract:require("../gig-contract.js"),clearNavigationPauseState(){},
        driveInboxSyncPromise:null,workbookInboxApplying:false,editingJobId:null,routeOrderSendPromise:null,
        googleInsertionBusy:false,pendingAssumedRouteLocation:null,pendingRemainingReplan:null,jobs:[a],routeHistory:plan,routeIds:plan.google?.routeIds.slice()||[],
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
    const independentStop=contract.normalizeStop({id:"independent-manual",address:"999 Independent Way, Elk City, OK 73644"});
    const addedIndependent=await controls.ensureLibraryStop(independentStop);
    assert.equal(addedIndependent.id,independentStop.id);
    assert.ok(context.jobs.some(job=>job.id===independentStop.id));
    assert.equal(context.pendingRemainingReplan.context.slot,"google");
    context.pendingRemainingReplan=null;
    assert.equal(controls.canAutoRefresh(),true);
    context.pendingRemainingReplan={context:{slot:"google"}};
    await assert.rejects(
        controls.ensureLibraryStop({...a,notes:"unrelated existing edit"}),
        /Finish the current edit and connect before adding work\./,
    );
    context.pendingRemainingReplan=null;
    let checks=0;
    f.local.canProject=args=>{
        checks++;
        // The read-only inbox request is active, but it must NOT block projection.
        assert.ok(context.driveInboxSyncPromise);
        assert.equal(context.workbookInboxApplying,false);
        return context.FMRSharedAddressControls.local.canProject(args);
    };
    f.remote([{kind:"edit",id:server,generation:f.record().stops[server].generation,
        fields:{notes:{baseFieldRevision:f.record().stops[server].notes.revision,value:"shared update"},
            source:{baseFieldRevision:f.record().stops[server].source.revision,value:"DCFS"}}}]);
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"sync-review");
    assert.equal(context.FMRSharedAddressControls.getProjectionBlock().canClearPlan,true);
    assert.equal(context.FMRSharedAddressControls.getProjectionBlock().addresses[0],a.address);
    assert.equal(context.jobs[0].notes,a.notes);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].operation.changes[0].localId,independentStop.id);
    assert.equal(context.FMRSharedAddressControls.clearEntireLocalPlan(),true);
    assert.equal(history.readRouteHistory(localStorage).activePlan.days.length,1);
    assert.equal(history.readRouteHistory(localStorage).activePlan.workItems.length,0);
    // Simulate an interrupted projection write: the next workbook preflight
    // must recover the durable journal before deriving the imported stops.
    f.failLocal(true);
    f.local.canProject=context.FMRSharedAddressControls.local.canProject;
    assert.equal((await c.resume()).paused,true);
    f.failLocal(false);
    const resent={...payload,updatedAt:"2026-12-02T13:00:00.000Z"};
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(resent)),"newer");
    assert.equal(context.jobs[0].notes,"shared update");
    assert.equal(context.jobs[0].id,a.id);
    assert.deepEqual(Array.from(context.routeHistory.pending.routeIds),[a.id]);
    assert.deepEqual(Array.from(context.routeHistory.pending.orderIdsByStopId[a.id]),["100001"]);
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

async function guidedCleanupFixture({lostDelete=false,archiveFailure=false,archiveConflict=false,cancelArchive=false,offline=false,many=false,fourGigs=false,receiptLinked=false,compatibilityOnly=false}={}){
    const f=fixture(),library=require("../manual-work-library.js"),filters=require("../address-filters.js");
    const stops=[
        stop("ready-a","101 Test Address, Example, OK"),
        stop("ready-b","401 Work Addr, Example, OK"),
        stop("archive-a","201 Test Address, Example, OK"),
        stop("archive-b","202 Test Address, Example, OK"),
        stop("gig","301 Work Address, Example, OK"),
        stop("route","401 Work Address, Example, OK"),
        stop("keep","501 Unselected Address, Example, OK",{latitude:35,longitude:-99,pinStatus:"manual"})
    ];
    if(many)for(let i=0;i<(typeof many==="number"?many:30);i++)stops.push(stop("extra-"+i,(1000+i)+" Disposable Test Street, Example, OK"));
    const mapping=f.seedMany(stops);
    const values=new Map(),storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),setItem:(k,v)=>values.set(k,String(v))};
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
    const gigContract=require("../gig-contract.js");
    const makeGig=(id,stopId,workOrderId,extra={})=>gigContract.createGig({
        id,stopId,source:"HNP",workOrderId,...extra
    },{now:new Date(1000),idFactory:()=>id});
    const gigs=[makeGig("gig1","gig","GRASS CUT"),
        makeGig("keep-gig","keep","WO-KEEP",{routeIncluded:true})];
    if(fourGigs)gigs.push(
        makeGig("grass-a","archive-a","GRASS CUT",{routeIncluded:true}),
        makeGig("grass-b","archive-b","GRASS CUT",{routeIncluded:true}),
        makeGig("winter-b","archive-b","WINTERIZATION",{completedDate:"2026-12-02"}),
        makeGig("winter-c","gig","WINTERIZATION",{dueDate:"2026-12-04"}),
        makeGig("secure-c","gig","SECURE LOCK"),
        makeGig("grass-d","route","GRASS CUT",{routeIncluded:true})
    );
    gigContract.writeGigs(storage,gigs);
    const history=require("../route-history.js");
    const selectedRoute=fourGigs?["archive-a","archive-b","gig","route","keep"]:["route","keep"];
    const gigIdsByStopId=Object.fromEntries(selectedRoute.map(id=>[id,gigs.filter(g=>g.stopId===id&&g.routeIncluded).map(g=>g.id)]).filter(([,ids])=>ids.length));
    const routeHistory=history.writeRouteHistory(storage,history.normalizeRouteHistory({
        version:5,google:{routeIds:selectedRoute,orderIdsByStopId:{route:["ORDER-REMOVE"],keep:["ORDER-KEEP"]},gigIdsByStopId},
        basic:{routeIds:selectedRoute.slice().reverse(),orderIdsByStopId:{route:["ORDER-REMOVE"],keep:["ORDER-KEEP"]},gigIdsByStopId}
    }));
    const routeIds=routeHistory.google.routeIds.slice();
    const context={...contract,...history,FMRRouteHistory:history,FMRWorkdayContext:require("../workday-context.js"),localStorage:storage,jobs:contract.readStops(storage).stops,home:contract.readHome(storage),homeDraftLatitude:null,homeDraftLongitude:null,homeDraftPinStatus:"unverified",routeIds,routeHistory,activeRouteSlot:"google",els:{},
        FMRRouteWorkClear:require("../route-work-clear.js"),
        FMRAddressFilters:filters,FMRManualWorkLibrary:library,FMRStartup:{},FMRPermanentRecords:api,
        navigator:{onLine:!offline},document:doc,alert:m=>alerts.push(m),confirm:m=>{confirms.push(m);return !cancelArchive;},
        ...gigContract,renderJobsList(){},renderAll(){},renderHome(){context.homeDraftLatitude=context.home?.latitude??null;context.homeDraftLongitude=context.home?.longitude??null;context.homeDraftPinStatus=context.home?.pinStatus??"unverified";if(context.els.homeAddress)context.els.homeAddress.value=context.home?.address??"";},renderRouteList(){},renderRouteChoice(){},renderNewRouteAvailable(){},refreshAddressSuggestions(){},
        routeOrderSendPromise:null,workbookInboxApplying:false,googleInsertionBusy:false,pendingAssumedRouteLocation:null,pendingRemainingReplan:null,editingJobId:null};
    context.root=context;
    const slice=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
    // Run the actual app review actions and projection guards, and the actual
    // Manual Work Library owner with real permanent-record delta planning.
    vm.runInNewContext(slice(source,"const ADDRESS_DELETE_LIMIT","function ensureSelectionControls()")+"\n"+
        slice(source,"let sharedAddressController = null;","\nasync function saveSharedAddress")+
        "\nglobalThis.cleanupState=()=>pendingAddressDeletion;globalThis.cleanupSelection=()=>[...addressCleanupSelected];",context);
    f.local.readStops=()=>contract.readStops(storage).stops;
    f.local.writeStops=context.FMRSharedAddressControls.local.writeStops;
    f.local.prepareTimingProjection=context.FMRSharedAddressControls.local.prepareTimingProjection;
    for(const k of ["readHome","writeHome","readPreference","writePreference"])f.local[k]=context.FMRSharedAddressControls.local[k];
    f.local.canRemove=context.FMRSharedAddressControls.local.canRemove;
    f.local.canProject=context.FMRSharedAddressControls.local.canProject;
    f.local.applyConfirmedRemovals=context.FMRSharedAddressControls.local.applyConfirmedRemovals;
    f.local.onProjection=context.FMRSharedAddressControls.local.onProjection;
    Object.assign(context,{readManualWork:library.readManualWork,parseManualWorkRecord:library.parseManualWorkRecord,
        setPropertyArchived:library.setPropertyArchived,propertyMatchesStop:library.propertyMatchesStop,
        manualWorkLibrary:library.readManualWork(storage),manualWorkSyncPromise:null,editingGigId:null,editingSchedulePropertyId:null,
        manualGigs:gigContract.readGigs(storage),gigMutationBusy:false,
        resetGigForm(){context.editingGigId=null;},renderManualGigsList(){context.gigRenderCount=(context.gigRenderCount||0)+1;},
        attachedGigCount:id=>gigs.filter(g=>g.stopId===id).length,
        persistManualWork(next){context.manualWorkLibrary=library.writeManualWork(storage,next);return context.manualWorkLibrary;},
        renderManualWorkList(){},renderHomeDueSummary(){}});
    // planDelta needs the actual stop contract in its module global.
    const previous=globalThis.FMRContract,previousGate=globalThis.FMRLocalWorkWriterGate;
    const restoreGlobal=()=>{globalThis.FMRContract=previous;globalThis.FMRLocalWorkWriterGate=previousGate;};
    globalThis.FMRContract=contract;
    try{
        vm.runInContext(slice(manual,"function verifyAddressDeletionGigs(","    root.FMRManualGigs = Object.freeze("),context);
        context.FMRManualGigs={canAutoRefresh:()=>!context.manualWorkSyncPromise,
            verifyAddressDeletionGigs:context.verifyAddressDeletionGigs,
            verifyIncomingAddressDeletionGigs:context.verifyIncomingAddressDeletionGigs,
            removeReviewedAddressGigs:context.removeReviewedAddressGigs};
        let gate=null;
        if(receiptLinked){
            const Module=require("node:module"),file=require.resolve("../fmr-local-work-writer-gate.js");
            const source=readFileSync(file,"utf8");
            const pattern=/const ORIGINATE_ADDRESS_DELETION=(?:true|false);/g;
            assert.equal([...source.matchAll(pattern)].length,1);
            const variant=new Module(file,module);
            variant._compile(source.replace(pattern,"const ORIGINATE_ADDRESS_DELETION="+!compatibilityOnly+";"),file);
            const api=variant.exports,keys=api.scopedKeys(scope);
            const planning=require("../work-item-planning.js"),work=require("../fmr-route-work-sync.js"),
                device=require("../fmr-device-route-sync.js");
            planning.writePlanningRecords(storage,[]);
            const history=JSON.parse(JSON.stringify(routeHistory)),bundle=work.capture(history,gigs,[]);
            const payload=device.toCanonicalWork(history,bundle,{workspaceEpoch:f.record().epoch,
                references:Object.entries(mapping).map(([localId,serverId])=>({localId,serverId,generation:1}))});
            payload.independentGigs=gigs.filter(g=>!bundle.gigs.some(row=>row.id===g.id))
                .map(g=>({gig:{...g,stopId:mapping[g.stopId]},generation:1,planning:null}));
            const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?
                Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
            const hash=v=>digest(JSON.stringify(stable(v)));
            await f.storage.replace(keys.device,{version:2,addressEpoch:f.record().epoch,pending:null,
                payload,payloadDigest:hash(payload),localDigest:hash({history,gigs,planning:[]})});
            gate=api.createWriterGate({storage,boundaryKey:keys.boundary,ownsStorage:()=>true,readPending:async()=>false});
            await gate.start();
            context.FMRLocalWorkWriterGate=globalThis.FMRLocalWorkWriterGate=gate;
            f.local.addressDeletionGate=context.FMRSharedAddressControls.local.addressDeletionGate;
            context.gigContract=gigContract;
            context.currentStopIds=()=>new Set(contract.readStops(storage).stops.map(s=>s.id));
            context.FMRManualGigs.readSyncGigs=context.readSyncGigs;
            context.FMRManualGigs.applySyncGigs=context.applySyncGigs;
            context.FMRManualGigs.canProjectSyncGigs=context.canProjectSyncGigs;
        }
        const c=f.controller();await c.initialize(f.snapshot(),mapping);
        context.FMRSharedAddressControls.bind(c);
        f.online(!offline);f.lose(lostDelete);
        const state=()=>context.cleanupState();
        const open=ids=>{context.openAddressDeletion(ids);return state();};
        const action=async label=>{
            const button=doc.getElementById("addressDeleteActions").children.find(x=>x.textContent===label);
            assert.ok(button,"Missing button: "+label);
            assert.equal(button.disabled,false,"Disabled button: "+label);
            button.events.click();
            // Actual click handlers deliberately do not return a promise.
            // Bound elapsed time, not event-loop turns: WebCrypto may finish on a later worker turn.
            const deadline=performance.now()+5000;
            while(state()?.running&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,1));
            assert.ok(!state()?.running,"Cleanup action did not finish");
        };
        return {f,c,context,stops,mapping,storage,library,originalLibrary,alerts,confirms,routeIds,routeHistory,gigs,open,state,action,
            gate,restoreGlobal,remaining:()=>contract.readStops(storage).stops,
            remote:()=>remote,archiveCalls:()=>archiveCalls,libraryReads:()=>libraryReads,nodes,
            savedGigs:()=>gigContract.readGigs(storage),
            editGigs:next=>{context.manualGigs=gigContract.writeGigs(storage,next);},makeGig,
            reviewIds:()=>[...filters.readPinReviewHistory(storage,contract.readStops(storage).stops).keys()]};
    }catch(error){restoreGlobal();throw error;}
}

test("PR354 compatibility build retains legacy deletion without originating new journal records",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true,compatibilityOnly:true});
    try{
        assert.equal(h.gate.prepareAddressDeletion,undefined);
        const state=h.open(["route"]);
        await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"deleted",state.message);
        assert.equal(h.gate.readBoundary(),null);
        assert.ok(!h.remaining().some(s=>s.id==="route"));
        assert.deepEqual(Array.from(h.context.routeIds),["keep"]);
        h.f.remote(remoteDeletionChanges(h,["gig"]));
        const result=await h.c.resume({incomingOnly:true});
        assert.equal(result.paused,false,JSON.stringify(result));
        assert.equal(h.gate.readBoundary(),null);
        assert.ok(!h.remaining().some(s=>s.id==="gig"));
        assert.deepEqual(h.savedGigs(),h.gigs.filter(g=>g.stopId==="keep"));
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
    }finally{h.restoreGlobal();}
});

test("PR354 actual confirmation keeps all reviewed work until the exact deletion receipt",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true,lostDelete:true,receiptLinked:true});
    try{
        const ids=["archive-a","archive-b","gig","route"],before=h.gate.readAddressDeletionWork();
        const state=h.open(ids);
        await h.action("Delete 4 addresses & 7 gigs");
        assert.ok(state.rows.every(r=>r.status==="unconfirmed"),state.message);
        assert.equal(state.routeRemoved,0);assert.equal(state.gigsRemoved,0);
        assert.equal(h.f.calls.length,1);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        const journal=h.gate.readBoundary();
        assert.equal(journal.event.operationId,h.f.calls[0].operation.operationId);
        assert.equal(h.remaining().length,7);
        h.f.lose(false);
        const result=await h.f.controller().resume({settleOnly:true});
        assert.equal(result.paused,false,JSON.stringify(result));assert.equal(result.pending,0);
        assert.equal(h.f.calls.length,2);
        assert.equal(h.f.calls[1].operation.operationId,journal.event.operationId);
        assert.equal(h.gate.boundaryState(journal),"committed");
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.deepEqual(Array.from(h.context.routeIds),["keep"]);
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-a","ready-b","keep"]);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.archiveCalls(),0);
    }finally{h.restoreGlobal();}
});

test("PR354 queue persistence failure leaves reviewed work intact and retires only undispatched evidence",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true});
    try{
        const before=h.gate.readAddressDeletionWork(),replace=h.f.storage.replace;
        h.f.storage.replace=async(k,v)=>{
            if(k===JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]))
                throw Error("fixture queue quota");
            return replace(k,v);
        };
        const state=h.open(["route"]);
        await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"unconfirmed",state.message);
        assert.equal(h.f.calls.length,0);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.equal(h.gate.readBoundary().kind,"compound-address-delete");
        h.f.storage.replace=replace;
        const recovered=await h.f.controller().resume({settleOnly:true});
        assert.equal(recovered.paused,false,JSON.stringify(recovered));assert.equal(recovered.pending,0);
        assert.equal(h.gate.readBoundary(),null);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.ok(h.remaining().some(s=>s.id==="route"));
    }finally{h.restoreGlobal();}
});

test("PR354 rejected reviewed deletion preserves work and releases only definitively rejected evidence",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true});
    try{
        const before=h.gate.readAddressDeletionWork(),state=h.open(["route"]);
        h.f.remote([remoteEdit(h.f.record(),h.mapping.route,"notes","new shared information")]);
        await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"unconfirmed",state.message);
        assert.equal(Object.keys(h.f.record().tombstones).length,0);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        const review=await h.c.reviewPending();
        assert.equal(review.staleDeletion,true);assert.equal(review.resolvable,true);
        assert.equal((await h.c.acceptSharedReview(review.entries[0].operationId)).rejected,true);
        const result=await h.c.resume({settleOnly:true});
        assert.equal(result.paused,false,JSON.stringify(result));assert.equal(result.pending,0);
        assert.equal(h.gate.readBoundary(),null);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.equal(h.remaining().find(s=>s.id==="route").notes,"new shared information");
    }finally{h.restoreGlobal();}
});

test("PR354 exact unused similar address deletion leaves routed record and work untouched",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true});
    try{
        const before=h.gate.readAddressDeletionWork(),state=h.open(["ready-b"]);
        assert.equal(state.rows[0].review.kind,"ready");
        await h.action("Delete 1 address");
        assert.equal(state.rows[0].status,"deleted",state.message);
        assert.ok(h.remaining().some(s=>s.id==="route"));
        assert.ok(!h.remaining().some(s=>s.id==="ready-b"));
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.deepEqual(h.f.calls[0].operation.changes.map(c=>c.id),[h.mapping["ready-b"]]);
        assert.equal(h.gate.readBoundary(),null);
        assert.equal(h.gate.canWrite(),true);
    }finally{h.restoreGlobal();}
});

test("PR354 confirmed routed deletion is independent of a concurrent unused address retirement",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true,lostDelete:true});
    try{
        const state=h.open(["route"]),before=h.gate.readAddressDeletionWork();
        await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"unconfirmed",state.message);
        const boundary=h.gate.readBoundary();
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        h.f.remote(remoteDeletionChanges(h,["ready-a"]));
        h.f.lose(false);
        const result=await h.f.controller().resume({incomingOnly:true,settleOnly:true});
        assert.equal(result.paused,false,JSON.stringify(result));
        assert.equal(result.pending,0);
        assert.deepEqual(h.gate.readBoundary(),boundary);
        assert.equal(h.gate.boundaryState(boundary),"committed");
        assert.ok(!h.remaining().some(s=>["ready-a","route"].includes(s.id)));
        assert.ok(h.remaining().some(s=>s.id==="keep"));
        assert.equal(h.f.calls.length,2);
        assert.equal(h.f.calls[0].operation.operationId,h.f.calls[1].operation.operationId);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
    }finally{h.restoreGlobal();}
});

test("PR354 unused deletion receipt resumes after overlapping incoming work removal",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true,lostDelete:true});
    try{
        const state=h.open(["ready-a"]),before=h.gate.readAddressDeletionWork();
        await h.action("Delete 1 address");
        assert.equal(state.rows[0].status,"unconfirmed",state.message);
        assert.equal(h.gate.readBoundary(),null);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        h.f.remote(remoteDeletionChanges(h,["gig"]));
        h.f.lose(false);
        // Interrupt after confirmed address/work projection, before the
        // original ordinary deletion receipt can leave the queue.
        const replace=h.f.storage.replace,queueKey=JSON.stringify(
            [scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        h.f.storage.replace=async(k,v)=>{
            if(k===queueKey&&v.entries.length===0)throw Error("fixture interrupted receipt retirement");
            return replace(k,v);
        };
        const interrupted=await h.c.resume({settleOnly:true});
        assert.equal(interrupted.paused,true,JSON.stringify(interrupted));
        const b=h.gate.readBoundary(),[entry]=await h.c.inspect();
        assert.ok(entry.receipt);
        assert.equal(b.event.operationId,null);
        assert.equal(h.gate.boundaryState(b),"committed");
        assert.ok(!h.remaining().some(s=>["ready-a","gig"].includes(s.id)));
        h.f.storage.replace=replace;
        const recovered=await h.f.controller().resume({incomingOnly:true,settleOnly:true});
        assert.equal(recovered.paused,false,JSON.stringify(recovered));
        assert.equal(recovered.pending,0,JSON.stringify(recovered));
        assert.deepEqual(await h.c.inspect(),[]);
        assert.deepEqual(h.gate.readBoundary(),b);
        assert.deepEqual(h.savedGigs(),h.gigs.filter(g=>g.stopId!=="gig"));
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.f.calls.length,2);
        assert.equal(h.f.calls[0].operation.operationId,h.f.calls[1].operation.operationId);
    }finally{h.restoreGlobal();}
});

test("PR354 concurrent unreviewed affected work is not added to the initiating deletion",async()=>{
    const h=await guidedCleanupFixture({receiptLinked:true,lostDelete:true});
    try{
        const state=h.open(["route"]),before=h.gate.readAddressDeletionWork();
        await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"unconfirmed",state.message);
        const boundary=h.gate.readBoundary();
        h.f.remote(remoteDeletionChanges(h,["gig"]));
        h.f.lose(false);
        const result=await h.f.controller().resume({settleOnly:true});
        assert.equal(result.paused,true);
        assert.equal(result.code,"SYNC_DELETION_REVIEW");
        assert.deepEqual(h.gate.readBoundary(),boundary);
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.ok(h.remaining().some(s=>s.id==="gig"));
        assert.equal((await h.c.inspect()).length,1);
        assert.ok((await h.c.inspect())[0].receipt);
    }finally{h.restoreGlobal();}
});

test("PR354 receiving deletion refuses unacknowledged changed work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true,receiptLinked:true});
    try{
        const changed=h.savedGigs().map(g=>g.id==="grass-a"?{...g,notes:"new local work"}:g);
        h.editGigs(changed);
        const before=h.gate.readAddressDeletionWork();
        h.f.remote(remoteDeletionChanges(h,["archive-a"]));
        const result=await h.c.resume({incomingOnly:true});
        assert.equal(result.paused,true);assert.equal(result.code,"SYNC_DELETION_REVIEW");
        assert.deepEqual(h.gate.readAddressDeletionWork(),before);
        assert.equal(h.gate.readBoundary(),null);
        assert.ok(h.remaining().some(s=>s.id==="archive-a"));
    }finally{h.restoreGlobal();}
});

test("one confirmation deletes selected addresses, attached gigs and route references; preserves unrelated work and active library",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const state=h.open(["ready-a","archive-a","gig","route"]);
        assert.deepEqual(Array.from(state.rows,r=>r.review.kind),["ready","ready","ready","route"]);
        assert.match(state.rows[2].review.reason,/GRASS CUT/);
        assert.match(state.rows[3].review.reason,/route selection/);
        await h.action("Delete 4 addresses & 1 gig");
        assert.deepEqual(Array.from(state.rows,r=>r.status),["deleted","deleted","deleted","deleted"],state.message);
        assert.equal(h.f.calls.length,1);
        assert.deepEqual(h.f.calls[0].operation.changes.map(x=>x.id),[h.mapping["ready-a"],h.mapping["archive-a"],h.mapping.gig,h.mapping.route]);
        for(const id of ["ready-a","archive-a","gig","route"])assert.ok(h.f.record().tombstones[h.mapping[id]+":1"]);
        assert.equal(h.archiveCalls(),0);assert.equal(h.libraryReads(),0);
        assert.deepEqual(h.remote(),h.originalLibrary);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-b","archive-b","keep"]);
        assert.deepEqual(h.reviewIds(),["ready-b","archive-b"]);
        assert.deepEqual(Array.from(h.context.routeIds),["keep"]);
        assert.deepEqual(h.context.routeHistory.basic.routeIds,["keep"]);
        assert.deepEqual(h.context.routeHistory.activePlan.workItems.map(w=>w.workItemId).sort(),["ORDER-KEEP","keep-gig"]);
        assert.equal(state.routeRemoved,1);
        assert.equal(state.gigsRemoved,1);
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.equal(h.context.gigRenderCount,1);
        await h.action("Done");assert.equal(h.state(),null);
    }finally{h.restoreGlobal();}
});
test("30 disposable addresses delete together with one shared operation and no library access",async()=>{
    const h=await guidedCleanupFixture({many:true});
    try{
        const ids=Array.from({length:30},(_,i)=>"extra-"+i);
        const state=h.open(ids);await h.action("Delete 30 addresses");
        assert.equal(state.rows.filter(r=>r.status==="deleted").length,30,state.message);
        assert.equal(h.f.calls.length,1);
        assert.equal(h.f.calls[0].operation.changes.length,30);
        assert.equal(h.remaining().length,7);
        assert.equal(h.archiveCalls(),0);assert.equal(h.libraryReads(),0);
        for(const id of ids)assert.ok(h.f.record().tombstones[h.mapping[id]+":1"]);
        await h.c.resume();assert.equal(h.remaining().length,7);
    }finally{h.restoreGlobal();}
});
test("cancel and a changed route during review do not detach work or block unrelated eligible address",async()=>{
    const h=await guidedCleanupFixture();
    try{
        h.open(["route"]);await h.action("Cancel");assert.equal(h.f.calls.length,0);
        const state=h.open(["ready-a","route"]);
        const history=require("../route-history.js");
        h.context.routeHistory=history.writeRouteHistory(h.storage,history.replaceRoute(h.context.routeHistory,"google",["keep","route"]));
        h.context.routeIds=h.context.routeHistory.google.routeIds.slice();
        await h.action("Delete 2 addresses & remove route references");
        assert.equal(state.rows[0].status,"deleted",state.message);
        assert.equal(state.rows[1].status,"skipped");
        assert.equal(h.archiveCalls(),0);
        assert.equal(h.f.calls.length,1);
        assert.deepEqual(h.f.calls[0].operation.changes.map(c=>c.id),[h.mapping["ready-a"]]);
        assert.deepEqual(h.context.routeIds,["keep","route"]);
    }finally{h.restoreGlobal();}
});
test("unused differently spelled copy deletes by exact ID without changing routed address or route history",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=JSON.stringify(h.context.routeHistory),state=h.open(["ready-b"]);
        assert.equal(state.rows[0].review.kind,"ready");
        await h.action("Delete 1 address");
        assert.equal(state.rows[0].status,"deleted",state.message);
        assert.equal(JSON.stringify(h.context.routeHistory),before);
        assert.ok(h.remaining().some(s=>s.id==="route"));
        assert.equal(h.f.record().stops[h.mapping.route].identity.value.address,h.stops[5].address);
        assert.equal(h.f.calls[0].operation.changes[0].id,h.mapping["ready-b"]);
    }finally{h.restoreGlobal();}
});
test("explicit due-work address add reuses the authorized tombstone path while preserving recurrence",async()=>{
    const h=await guidedCleanupFixture();
    try{
        h.open(["archive-a"]);await h.action("Delete 1 address");
        assert.ok(!h.remaining().some(s=>s.id==="archive-a"));
        await h.c.resume();
        assert.ok(!h.remaining().some(s=>s.address===h.stops[2].address));
        const restored=await h.context.FMRSharedAddressControls.ensureLibraryStop(h.stops[2]);
        assert.equal(restored.address,h.stops[2].address);
        assert.equal(h.f.record().stops[h.mapping["archive-a"]].generation,2);
        assert.equal(h.f.calls.at(-1).operation.changes[0].kind,"readd");
        assert.deepEqual(h.remote(),h.originalLibrary);
    }finally{h.restoreGlobal();}
});
test("lost batch receipt stops further operations without claiming deletion or altering recurrence",async()=>{
    const h=await guidedCleanupFixture({lostDelete:true});
    try{
        const state=h.open(["ready-a","archive-a"]);await h.action("Delete 2 addresses");
        assert.equal(state.halted,true);assert.deepEqual(Array.from(state.rows,r=>r.status),["unconfirmed","unconfirmed"]);
        assert.equal(h.f.calls.length,1);assert.equal(h.f.calls[0].operation.changes.length,2);
        assert.equal(h.remaining().length,7);assert.equal(h.archiveCalls(),0);
        assert.deepEqual(h.remote(),h.originalLibrary);
        h.f.lose(false);
        const result=await h.c.resume();assert.equal(result.pending,0);
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-b","archive-b","gig","route","keep"]);
    }finally{h.restoreGlobal();}
});
test("actual Saved Addresses pin-filter rows identify route inclusion and cleanup selection explicitly",()=>{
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
        getFilteredAddressRows:()=>context.FMRAddressFilters.filterRows(context.FMRAddressFilters.describeStops(jobs),{pin:"Needs pin"}),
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
    assert.equal(checkbox(0)["aria-label"],"Include in route: "+jobs[0].address);
    assert.ok(list.children[0].children.some(el=>el.textContent==="Include in route"));
    assert.equal(doc.getElementById("addressSelectionAll").textContent,"Add all shown to route");
    doc.getElementById("addressCleanupToggle").events.click();
    assert.equal(checkbox(0).checked,false);assert.equal(checkbox(1).checked,false);
    checkbox(0).checked=true;checkbox(0).events.change();
    assert.deepEqual(Array.from(context.cleanupSelection()),["a"]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    assert.equal(checkbox(0)["aria-label"],"Select for deletion: "+jobs[0].address);
    assert.ok(list.children[0].children.some(el=>el.textContent==="Select for deletion"));
    assert.equal(doc.getElementById("addressSelectionAll").textContent,"Select all shown for deletion");
    doc.getElementById("addressSelectionAll").events.click();
    assert.deepEqual(Array.from(context.cleanupSelection()),["a","b"]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    doc.getElementById("addressSelectionClear").events.click();
    assert.deepEqual(Array.from(context.cleanupSelection()),[]);
    assert.deepEqual(routeIds,["b"]);assert.deepEqual(writes,[]);
    doc.getElementById("addressCleanupToggle").events.click();
    assert.equal(checkbox(1).checked,true);assert.equal(checkbox(0).checked,false);
    assert.equal(doc.getElementById("addressSelectionAll").textContent,"Add all shown to route");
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


test("definitively stale deletion can be reviewed, canceled and followed by a fresh unrelated deletion",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St"),ma=f.seed(a),mb=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:ma,[b.id]:mb});
    await c.deleteStops([a,b]);
    f.remote([remoteEdit(f.record(),ma,"notes","new shared information")]);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const review=await c.reviewPending();
    assert.equal(review.staleDeletion,true);assert.equal(review.resolvable,true);
    assert.equal((await c.acceptSharedReview(review.entries[0].operationId)).rejected,true);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.local.readStops().find(s=>s.id===a.id).notes,"new shared information");
    assert.equal(Object.keys(f.record().tombstones).length,0);
    await c.deleteStop(b);assert.equal((await c.resume()).pending,0);
    assert.deepEqual(f.local.readStops().map(s=>s.id),[a.id]);
});
test("reviewed deletion with a lost successful receipt keeps the original tombstones, not a cancellation",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St"),ma=f.seed(a),mb=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:ma,[b.id]:mb});
    await c.deleteStops([a,b]);f.lose(true);assert.equal((await c.resume()).paused,true);
    f.lose(false);const review=await c.reviewPending();
    assert.equal(review.staleDeletion,true);
    assert.equal((await c.acceptSharedReview(review.entries[0].operationId)).rejected,false);
    assert.equal((await c.resume()).pending,0);
    assert.deepEqual(f.local.readStops(),[]);
    assert.equal(Object.keys(f.record().tombstones).length,2);
    assert.deepEqual(f.calls[0],f.calls[1]);
});

test("incoming deletion batch projects on a different device without library archive or route modification",async()=>{
    const h=await guidedCleanupFixture({many:true});
    try{
        const ids=["archive-a",...Array.from({length:30},(_,i)=>"extra-"+i)];
        const before=JSON.stringify(h.context.routeHistory);
        h.f.remote(ids.map(id=>{
            const row=h.f.record().stops[h.mapping[id]];
            return {kind:"delete",id:row.id,generation:row.generation,
                baseRecordRevision:Math.max(...["identity","pin","label","source","notes"].map(k=>row[k].revision))};
        }));
        const result=await h.c.resume();assert.equal(result.paused,false);
        assert.ok(h.remaining().every(s=>!ids.includes(s.id)));
        assert.equal(JSON.stringify(h.context.routeHistory),before);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.archiveCalls(),0);assert.equal(h.libraryReads(),0);
    }finally{h.restoreGlobal();}
});
test("selection larger than a shared batch completes without another confirmation",async()=>{
    const h=await guidedCleanupFixture({many:101});
    try{
        const ids=["route",...Array.from({length:101},(_,i)=>"extra-"+i)];
        const state=h.open(ids);
        await h.action("Delete 102 addresses & remove route references");
        assert.equal(state.rows.filter(r=>r.status==="deleted").length,102,state.message);
        assert.deepEqual(h.f.calls.map(c=>c.operation.changes.length),[100,2]);
        assert.deepEqual(h.context.routeIds,["keep"]);
        assert.equal(h.remaining().length,6);
        assert.equal(h.archiveCalls(),0);
    }finally{h.restoreGlobal();}
});
test("a confirmed local route detachment is reported when shared deletion loses its receipt",async()=>{
    const h=await guidedCleanupFixture({lostDelete:true});
    try{
        const state=h.open(["route"]);await h.action("Delete 1 address & remove route references");
        assert.equal(state.rows[0].status,"unconfirmed");
        assert.equal(state.routeRemoved,1);assert.match(state.message,/1 selected addresses were detached/);
        assert.deepEqual(h.context.routeIds,["keep"]);
        assert.ok(h.remaining().some(s=>s.id==="route"));
        h.f.lose(false);await h.c.resume();
        assert.ok(!h.remaining().some(s=>s.id==="route"));
        assert.deepEqual(h.context.routeIds,["keep"]);
    }finally{h.restoreGlobal();}
});

test("four selected routed addresses and seven attached manual gigs delete together after one confirmation",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const ids=["archive-a","archive-b","gig","route"];
        const state=h.open(ids);
        assert.equal(state.rows.reduce((n,r)=>n+r.review.gigs.length,0),7);
        assert.ok(state.rows.every(r=>r.review.kind==="route"));
        assert.match(state.rows[1].review.reason,/WINTERIZATION.*completed 2026-12-02/);
        assert.match(state.rows[2].review.reason,/SECURE LOCK/);
        await h.action("Delete 4 addresses & 7 gigs");
        assert.ok(state.rows.every(r=>r.status==="deleted"),state.message);
        assert.equal(state.gigsRemoved,7);assert.equal(state.routeRemoved,4);
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.deepEqual(h.context.manualGigs,h.savedGigs());
        assert.deepEqual(Array.from(h.context.routeIds),["keep"]);
        assert.deepEqual(h.context.routeHistory.basic.routeIds,["keep"]);
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-a","ready-b","keep"]);
        assert.deepEqual(h.remote(),h.originalLibrary);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.libraryReads(),0);assert.equal(h.archiveCalls(),0);
        assert.equal(h.f.calls.length,1);assert.equal(h.f.calls[0].operation.changes.length,4);
        assert.match(state.message,/7 attached manual gigs deleted/);
    }finally{h.restoreGlobal();}
});
test("cancel deletes nothing; a changed or newly attached gig is kept without blocking unrelated rows",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const before=h.savedGigs(),history=JSON.stringify(h.context.routeHistory);
        h.open(["archive-a","archive-b","gig","route"]);
        await h.action("Cancel");
        assert.deepEqual(h.savedGigs(),before);assert.equal(JSON.stringify(h.context.routeHistory),history);
        assert.equal(h.f.calls.length,0);
        const state=h.open(["ready-a","ready-b","archive-a","archive-b"]);
        h.editGigs([...before.map(g=>g.id==="grass-a"?{...g,notes:"new information"}:g),
            h.makeGig("new-gig","ready-b","NEW GIG")]);
        await h.action("Delete 4 addresses & 3 gigs");
        assert.deepEqual(Array.from(state.rows,r=>r.status),["deleted","skipped","skipped","deleted"],state.message);
        assert.equal(state.gigsRemoved,2);
        assert.ok(h.savedGigs().some(g=>g.id==="grass-a"&&g.notes==="new information"));
        assert.ok(h.savedGigs().some(g=>g.id==="new-gig"));
        assert.ok(h.savedGigs().every(g=>g.stopId!=="archive-b"));
        assert.deepEqual(h.f.calls[0].operation.changes.map(c=>c.id),[h.mapping["ready-a"],h.mapping["archive-b"]]);
    }finally{h.restoreGlobal();}
});
test("an actual in-flight manual gig save defers only affected rows, leaving ordinary cleanup available",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const state=h.open(["ready-a","gig"]);
        h.context.gigMutationBusy=true;
        await h.action("Delete 2 addresses & 1 gig");
        assert.deepEqual(Array.from(state.rows,r=>r.status),["deleted","skipped"],state.message);
        assert.equal(state.gigsRemoved,0);assert.equal(h.savedGigs().length,2);
        assert.match(state.rows[1].review.reason,/Finish the current manual gig save/);
    }finally{h.restoreGlobal();}
});
test("gig owner refuses a changed stored snapshot without altering unrelated records",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const gig=h.savedGigs().find(g=>g.id==="gig1"),before=h.savedGigs();
        assert.throws(()=>h.context.removeReviewedAddressGigs([{stopId:"gig",gigs:[{...gig,notes:"wrong"}]}]),/Attached gigs changed/);
        assert.deepEqual(h.savedGigs(),before);
        require("../gig-contract.js").writeGigs(h.storage,before.map(g=>g.id==="gig1"?{...g,notes:"changed in storage"}:g));
        assert.throws(()=>h.context.removeReviewedAddressGigs([{stopId:"gig",gigs:[gig]}]),/Manual gigs changed/);
        assert.ok(h.savedGigs().some(g=>g.notes==="changed in storage"));
    }finally{h.restoreGlobal();}
});
test("lost shared deletion receipt reports seven confirmed local gig removals and retries without recreating gigs",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true,lostDelete:true});
    try{
        const state=h.open(["archive-a","archive-b","gig","route"]);
        await h.action("Delete 4 addresses & 7 gigs");
        assert.ok(state.rows.every(r=>r.status==="unconfirmed"),state.message);
        assert.equal(state.gigsRemoved,7);assert.equal(state.routeRemoved,4);
        assert.match(state.message,/7 attached manual gigs deleted on this device/);
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.equal(h.remaining().length,7);assert.equal(h.f.calls.length,1);
        assert.deepEqual(h.remote(),h.originalLibrary);
        h.f.lose(false);assert.equal((await h.c.resume()).pending,0);
        assert.deepEqual(h.remaining().map(s=>s.id),["ready-a","ready-b","keep"]);
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.equal(h.f.calls.length,2);
    }finally{h.restoreGlobal();}
});

function remoteDeletionChanges(h,ids){
    return ids.map(id=>{
        const row=h.f.record().stops[h.mapping[id]];
        return {kind:"delete",id:row.id,generation:row.generation,
            baseRecordRevision:Math.max(...["identity","pin","label","source","notes"].map(k=>row[k].revision))};
    });
}
test("two actual approved controllers converge from 512 to 389 addresses despite receiving-device route and gig references",async()=>{
    const h=await guidedCleanupFixture({many:505,fourGigs:true,receiptLinked:true});
    try{
        const laptop=await h.f.otherDevice(h.mapping);
        const ids=["archive-a","archive-b","gig","route",...Array.from({length:119},(_,i)=>"extra-"+i)];
        assert.equal(ids.length,123);assert.equal(h.remaining().length,512);
        assert.equal(laptop.local.readStops().length,512);
        for(const chunk of [ids.slice(0,100),ids.slice(100)]){
            const set=new Set(chunk.map(id=>"other-"+id));
            await laptop.controller.deleteStops(laptop.local.readStops().filter(s=>set.has(s.id)));
            assert.equal((await laptop.controller.resume()).pending,0);
        }
        assert.equal(laptop.local.readStops().length,389);
        const result=await h.c.resume({incomingOnly:true});
        assert.equal(result.paused,false,result.code);
        assert.equal(result.deleted,123);
        assert.equal(h.remaining().length,389);
        assert.deepEqual(h.remaining().map(s=>s.address).sort(),laptop.local.readStops().map(s=>s.address).sort());
        assert.deepEqual(Array.from(h.context.routeIds),["keep"]);
        assert.deepEqual(h.context.routeHistory.basic.routeIds,["keep"]);
        assert.deepEqual(h.context.routeHistory.activePlan.workItems.map(w=>w.workItemId).sort(),["ORDER-KEEP","keep-gig"]);
        assert.deepEqual(h.savedGigs(),[h.gigs.find(g=>g.id==="keep-gig")]);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(laptop.calls.length,2);assert.equal(h.f.calls.length,0);
        assert.equal(h.libraryReads(),0);assert.equal(h.archiveCalls(),0);assert.equal(h.confirms.length,0);
        const review=await h.c.reviewPending();assert.equal(review.localCount,389);assert.equal(review.sharedCount,389);
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.remaining().length,389);
    }finally{h.restoreGlobal();}
});
test("confirmed deletions apply before an unrelated protected route edit without modifying that work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        h.f.remote(remoteDeletionChanges(h,["archive-a","gig","route"]));
        h.f.remote([{...remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note"),
            fields:{...remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note").fields,
                ...remoteEdit(h.f.record(),h.mapping.keep,"source","DCFS").fields}}]);
        const result=await h.c.resume();
        assert.equal(result.code,"SYNC_ROUTE_REVIEW");
        assert.equal(h.remaining().length,4);
        assert.ok(h.remaining().every(s=>!["archive-a","gig","route"].includes(s.id)));
        assert.deepEqual(Array.from(h.context.routeIds),["archive-b","keep"]);
        assert.equal(h.remaining().find(s=>s.id==="keep").notes,"");
        assert.ok(h.savedGigs().every(g=>!["archive-a","gig","route"].includes(g.stopId)));
        assert.deepEqual(h.context.FMRSharedAddressControls.getProjectionBlock().addresses,[h.stops[6].address]);
        assert.equal(h.f.calls.length,0);
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.equal(h.remaining().length,4);
    }finally{h.restoreGlobal();}
});
test("active manual gig edit defers incoming cleanup and resumes without another confirmation",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const old=h.savedGigs(),history=JSON.stringify(h.context.routeHistory);
        h.context.editingGigId="grass-a";
        h.f.remote(remoteDeletionChanges(h,["archive-a"]));
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.equal(h.remaining().length,7);assert.deepEqual(h.savedGigs(),old);
        assert.equal(JSON.stringify(h.context.routeHistory),history);
        assert.equal(h.context.FMRSharedAddressControls.getProjectionBlock().canClearPlan,false);
        h.context.editingGigId=null;
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        assert.equal(h.remaining().length,6);
        assert.ok(h.savedGigs().every(g=>g.stopId!=="archive-a"));
        assert.equal(h.confirms.length,0);
    }finally{h.restoreGlobal();}
});
test("interrupted incoming deletion after local reference removal resumes its journal idempotently",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        h.f.remote(remoteDeletionChanges(h,["archive-a","gig","route"]));
        const write=h.f.local.writeStops;h.f.local.writeStops=()=>false;
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
        assert.equal(h.remaining().length,7);
        const [key,state]=[...h.f.rows].find(([k])=>k.startsWith("address-baseline:"));
        assert.equal(state.journal.deletionsOnly,true);
        const afterRefs=h.savedGigs(),history=JSON.stringify(h.context.routeHistory);
        h.f.local.writeStops=write;
        const restarted=h.f.controller();
        assert.equal((await restarted.resume()).paused,false);
        assert.equal(h.remaining().length,4);
        assert.deepEqual(h.savedGigs(),afterRefs);assert.equal(JSON.stringify(h.context.routeHistory),history);
        assert.equal(h.f.rows.get(key).journal,null);
        assert.equal(h.f.calls.length,0);
    }finally{h.restoreGlobal();}
});
test("incoming deletion refuses missing tombstones, revoked authorization and untracked local edits",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const before=h.savedGigs(),history=JSON.stringify(h.context.routeHistory);
        h.f.remote(remoteDeletionChanges(h,["archive-a"]));
        h.f.snapshotTransform(snapshot=>{
            const key=h.mapping["archive-a"]+":1";
            delete snapshot.record.tombstones[key];delete snapshot.proofs.removals.readds[key];return snapshot;
        });
        assert.equal((await h.c.resume()).code,"SYNC_DELETION_REVIEW");
        h.f.snapshotTransform(null);h.f.allowed(false);
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_DENIED");
        h.f.allowed(true);
        contract.writeStops(h.storage,h.remaining().map(s=>s.id==="archive-a"?{...s,notes:"untracked local edit"}:s));
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_CONFLICT");
        assert.equal(h.remaining().length,7);assert.deepEqual(h.savedGigs(),before);
        assert.equal(JSON.stringify(h.context.routeHistory),history);
        assert.equal(h.f.calls.length,0);
    }finally{h.restoreGlobal();}
});
test("a confirmed outgoing deletion receipt retires even when a different incoming route update needs review",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const state=h.open(["ready-a"]);
        h.f.remote([{...remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note"),
            fields:{...remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note").fields,
                ...remoteEdit(h.f.record(),h.mapping.keep,"source","DCFS").fields}}]);
        await h.action("Delete 1 address");
        assert.equal(state.rows[0].status,"deleted",state.message);
        assert.equal((await h.c.inspect()).length,0);
        assert.equal(h.remaining().length,6);
        assert.equal(h.remaining().find(s=>s.id==="keep").notes,"");
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
    }finally{h.restoreGlobal();}
});

test("incoming confirmed deletion of an unattached address is not blocked by an unrelated gig save",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const before=h.savedGigs(),history=JSON.stringify(h.context.routeHistory);
        h.context.gigMutationBusy=true;
        h.f.remote(remoteDeletionChanges(h,["ready-a"]));
        const result=await h.c.resume({incomingOnly:true});
        assert.equal(result.paused,false,result.code);
        assert.equal(h.remaining().length,6);
        assert.ok(h.remaining().every(s=>s.id!=="ready-a"));
        assert.deepEqual(h.savedGigs(),before);
        assert.equal(JSON.stringify(h.context.routeHistory),history);
        assert.equal(h.f.calls.length,0);
        h.f.remote(remoteDeletionChanges(h,["archive-a"]));
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.ok(h.remaining().some(s=>s.id==="archive-a"));
        assert.deepEqual(h.savedGigs(),before);
        h.context.gigMutationBusy=false;
        assert.equal((await h.c.resume()).paused,false);
        assert.ok(h.remaining().every(s=>s.id!=="archive-a"));
        assert.ok(h.savedGigs().every(g=>g.stopId!=="archive-a"));
    }finally{h.restoreGlobal();}
});
test("incoming empty-membership exception refuses an attached occurrence in either stored or in-memory data",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=h.savedGigs();
        h.context.gigMutationBusy=true;
        assert.throws(()=>h.context.verifyIncomingAddressDeletionGigs([{stopId:"gig",gigs:[]}]),/Attached gigs changed/);
        const gig=h.makeGig("new-local-gig","ready-a","NEW WORK");
        h.context.manualGigs=[...before,gig];
        assert.throws(()=>h.context.verifyIncomingAddressDeletionGigs([{stopId:"ready-a",gigs:[]}]),/Attached gigs changed/);
        assert.deepEqual(h.savedGigs(),before);
        assert.equal(h.remaining().length,7);
    }finally{h.restoreGlobal();}
});

test("cloud route verifier maps only referenced identities across devices and ignores unrelated pending or newer shared records",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const sa=f.seed(a),sb=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sa,[b.id]:sb});
    const home=contract.normalizeHome({address:"Home"});
    await c.saveHome(home,null);await c.resume();
    const other=await f.otherDevice({[a.id]:sa,[b.id]:sb});
    const before=other.local.readStops();
    const source=stop("source-a",a.address,{latitude:35,longitude:-99,pinStatus:"manual"});
    f.remote([remoteEdit(f.record(),sb,"notes","changed")]);
    const result=await other.controller.verifyRouteRestore([source,stop("unused","99 Old St")],home,["source-a"]);
    assert.deepEqual({...result.remap},{"source-a":"other-local-a"});
    assert.deepEqual(other.local.readStops(),before);
    assert.equal(other.calls.length,0);
    await assert.rejects(other.controller.verifyRouteRestore([source,stop("unused","99 Old St")],home,["unused"]),{code:"SYNC_RESTORE_IDENTITY"});
    f.online(false);
    await c.saveStop(stop(b.id,b.address,{notes:"pending unrelated"}),b);
    f.online(true);
    const queued=await c.inspect();
    assert.equal(queued.length,1);
    assert.deepEqual({...((await c.verifyRouteRestore([source],home,["source-a"])).remap)},{"source-a":a.id});
    assert.deepEqual(await c.inspect(),queued);
    assert.equal(f.local.readStops().find(s=>s.id===b.id).notes,"pending unrelated");
});
test("legacy route restore accepts verified correction history without accepting unrelated aliases",async()=>{
    const f=fixture(),a=stop("local-a","1 Corrected St",{addressAliases:["1 Old St","1 Prior St"]}),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid});
    const home=contract.normalizeHome({address:"Home"});await c.saveHome(home,null);await c.resume();
    const other=await f.otherDevice({[a.id]:sid}),before=other.local.readStops();
    const source=stop("source-a","1 Old St",{addressAliases:["1 Prior St"]});
    const result=await other.controller.verifyRouteRestore([source],home,[source.id]);
    assert.deepEqual({...result.remap},{[source.id]:"other-local-a"});
    assert.equal(result.invalidateTiming,true);
    await assert.rejects(other.controller.verifyRouteRestore([stop(source.id,source.address,{addressAliases:["Unrelated address"]})],home,[source.id]),{code:"SYNC_RESTORE_IDENTITY"});
    assert.deepEqual(other.local.readStops(),before);assert.equal(other.calls.length,0);
});

test("cloud route verifier refuses referenced pending changes, deleted and re-added identities",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    const home=contract.normalizeHome({address:"Home"});
    await c.saveHome(home,null);await c.resume();
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),a);
    f.online(true);
    await assert.rejects(c.verifyRouteRestore([a],home),{code:"SYNC_RESTORE_PENDING_ADDRESS"});
    await c.resume();
    await c.deleteStop(f.local.readStops()[0]);await c.resume();
    await assert.rejects(c.verifyRouteRestore([a],home),{code:"SYNC_RESTORE_IDENTITY"});
    await c.readdStop(stop("new-local-a",a.address));await c.resume();
    assert.equal(f.record().stops[server].generation,2);
    await assert.rejects(c.verifyRouteRestore([a],home),{code:"SYNC_RESTORE_DELETED"});
});

test("captured generation-2 provenance restores workbook and manual route work across devices",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    await c.deleteStop(a);await c.resume();
    await c.readdStop(stop("readded-a",a.address));await c.resume();
    assert.equal(f.record().stops[server].generation,2);
    const readded=f.local.readStops()[0];
    const history=routeHistory.replaceRoute(routeHistory.normalizeRouteHistory(null),"google",[readded.id],new Set([readded.id]));
    const provenance=await c.captureRouteIdentity([readded],history,[]);
    const other=await f.otherDevice({[readded.id]:server});
    const home=contract.normalizeHome({address:"Home"});
    await other.controller.saveHome(home,null);await other.controller.resume();
    const source=stop(readded.id,a.address);
    const result=await other.controller.verifyRouteRestore([source],home,[readded.id],provenance);
    assert.equal(result.remap[readded.id],"other-"+readded.id);
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[readded.id],{
        ...provenance, references:[{...provenance.references[0],generation:1}],
    }),{code:"SYNC_RESTORE_DELETED"});
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[readded.id],{
        ...provenance, references:[],
    }),{code:"SYNC_RESTORE_DELETED"});
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[readded.id],{
        ...provenance, references:[{...provenance.references[0],serverId:"forged-server"}],
    }),{code:"SYNC_RESTORE_DELETED"});
});

test("actual shared restore startup applies both routes despite unrelated pending and newer shared data",async()=>{
    const recovery=require("../fmr-device-recovery.js"),rolling=require("../fmr-rolling-backup-ui.js"),
        history=require("../route-history.js"),backup=require("../backup.js"),ui=require("../fmr-shared-sync-ui.js"),
        startup=require("../fmr-startup.js"),{createHash}=require("node:crypto");
    const f=fixture(),a=stop("local-a","1 Example St",{addressAliases:["1 Former St"]}),b=stop("local-b","2 Example St"),d=stop("local-d","4 Example St");
    const mapping=f.seedMany([a,b,d]),c=f.controller();await c.initialize(f.snapshot(),mapping);
    const home=contract.normalizeHome({address:"Current Home"});
    await c.saveHome(home,null);await c.resume();
    f.online(false);await c.saveStop(stop(b.id,b.address,{notes:"keep pending edit"}),b);f.online(true);
    f.remote([remoteEdit(f.record(),mapping[a.id],"pin",{latitude:35,longitude:-99,placeId:"",pinStatus:"manual"}),remoteEdit(f.record(),mapping[d.id],"notes","new server value")]);
    const queued=await c.inspect(),beforeRows=structuredClone(f.rows),writes=f.calls.length;
    const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
    const storage=mem(),sessionStorage=mem();
    contract.writeStops(storage,f.local.readStops());contract.writeHome(storage,home);
    recovery.markSharedManaged(storage);storage.setItem("fmr_shared_sync_scope_v1",JSON.stringify(scope));storage.setItem("fmr_home_by_enabled","false");
    const originalStops=storage.getItem(contract.STOPS_STORAGE_KEY),originalHome=storage.getItem(contract.HOME_STORAGE_KEY);
    const source=stop("source-a","1 Former St"),unused=stop("unused-old","99 Old St");
    const record=backup.createBackup({home:contract.normalizeHome({address:"Old Home"}),stops:[source,unused],gigs:[],planning:[],
        routes:history.normalizeRouteHistory({version:6,google:{routeIds:[source.id],orderIdsByStopId:{[source.id]:["ORDER-1"]}},basic:{routeIds:[source.id]}})});
    const contents=JSON.stringify(record,null,2),snapshot={contents,revision:3,deviceLabel:"Laptop",updatedAt:record.createdAt,
        digest:createHash("sha256").update(contents).digest("hex")};
    let staged=false,reloaded=false;
    const driver=rolling.createController({storage,sessionStorage,crypto:webcrypto,online:()=>true,
        connection:()=>({read:async()=>snapshot}),capture:()=>record,clearLocal:()=>assert.fail("clear"),
        confirm:()=>true,prompt:()=>null,stageReload:()=>{staged=true;},status:()=>{}});
    assert.equal(await driver.restore(),true);assert.equal(staged,true);
    const element=()=>({hidden:false,inert:false,style:{removeProperty(k){delete this[k];}}});
    const nodes=Object.fromEntries(["fmrStartupPanel","fmrStartupStatus","fmrStartupRetry"].map(k=>[k,element()]));
    const main=element(),header=element(),loaded=[];
    const root={FMRDeviceRecovery:recovery,FMRRollingBackupUI:rolling,FMRSharedSyncUI:ui,
        FMRSharedAddressSync:{createController},FMRContract:contract,FMRSharedSyncQueue:{createIndexedDBStore:()=>f.storage},
        FMRWorkspaceRouting:{prepare:async()=>true},FMRRouteConnection:{sharedScope:()=>scope,canUseLocal:()=>true,isConnected:()=>true,
            request:(kind,input)=>kind==="backupRead"?Promise.resolve(snapshot):f.request(kind,input)},
        localStorage:storage,sessionStorage,crypto:webcrypto,indexedDB:{},navigator:{locks:{request:(name,opts,fn)=>f.locks.request(name,opts,()=>fn({name}))},onLine:true},
        location:{hash:"#shared-backup-restore",pathname:"/app",search:"",reload(){reloaded=true;}},
        history:{replaceState(){}},addEventListener(){},removeEventListener(){},
        document:{getElementById:k=>nodes[k],querySelector:k=>k==="main"?main:header,
            querySelectorAll:()=>[...startup.DEPENDENCIES,"backup.js","fmr-rolling-backup-ui.js","fmr-shared-sync-queue.js","fmr-shared-address-sync.js","fmr-shared-sync-ui.js","app.js"].map(name=>({dataset:{fmrSrc:name+"?v=1"}})),
            createElement:element,head:{appendChild(script){loaded.push(script.src);script.onload();}}}};
    startup.mount(root);
    for(let i=0;i<100&&!reloaded&&!nodes.fmrStartupRetry.onclick;i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(reloaded,true,nodes.fmrStartupStatus.textContent);
    assert.ok(loaded.includes("fmr-shared-sync-ui.js?v=1"));assert.ok(!loaded.includes("app.js?v=1"));
    const restored=history.readRouteHistory(storage,new Set([a.id,b.id,d.id]));
    assert.deepEqual(restored.google.routeIds,[a.id]);assert.deepEqual(restored.basic.routeIds,[a.id]);
    assert.deepEqual(restored.google.orderIdsByStopId,{[a.id]:["ORDER-1"]});
    assert.equal(storage.getItem(contract.STOPS_STORAGE_KEY),originalStops);
    assert.equal(storage.getItem(contract.HOME_STORAGE_KEY),originalHome);
    assert.equal(storage.getItem("fmr_home_by_enabled"),"false");
    assert.equal(storage.getItem(recovery.MARKER),null);
    assert.equal(sessionStorage.getItem(rolling.STAGE),null);
    assert.deepEqual(await c.inspect(),queued);assert.deepEqual(f.rows,beforeRows);assert.equal(f.calls.length,writes);
});

test("reviewed route restore does not revive a remotely deleted stop still cached locally",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid});
    const home=contract.normalizeHome({address:"Home"});await c.saveHome(home,null);await c.resume();
    const other=await f.otherDevice({[a.id]:sid});
    await c.deleteStop(a);await c.resume();
    const before=other.local.readStops();
    assert.equal(before.length,1);
    await assert.rejects(other.controller.verifyRouteRestore([a],home,[a.id]),{code:"SYNC_RESTORE_DELETED"});
    assert.deepEqual(other.local.readStops(),before);
    assert.equal(other.calls.length,0);
});

test("one-time reviewed legacy recovery binds only a verified current generation without permanent writes",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid});
    const home=contract.normalizeHome({address:"Home"});await c.saveHome(home,null);await c.resume();
    const stale=await f.otherDevice({[a.id]:sid});
    await c.deleteStop(a);await c.resume();
    await c.readdStop(stop("replacement",a.address));await c.resume();
    const current=f.local.readStops()[0],other=await f.otherDevice({[current.id]:sid});
    const source=stop("backup-local",a.address),before=structuredClone(f.rows),remote=structuredClone(f.record());
    const never=()=>assert.fail("unverified review must not be offered");
    await assert.rejects(stale.controller.verifyRouteRestore([source],home,[source.id],null,never),{code:"SYNC_RESTORE_DELETED"});
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[source.id]),{code:"SYNC_RESTORE_DELETED"});
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[source.id],null,()=>false),{code:"SYNC_RESTORE_REVIEW_CANCELLED"});
    let approvals=0;
    const result=await other.controller.verifyRouteRestore([source],home,[source.id],null,entries=>{
        approvals++;assert.deepEqual(entries,[{localId:source.id,serverId:sid,generation:2,address:a.address}]);return true;
    });
    assert.equal(approvals,1);assert.equal(result.remap[source.id],"other-"+current.id);
    assert.equal(result.invalidateTiming,true);assert.equal(result.reviewedLegacy,true);
    assert.deepEqual(f.rows,before);assert.deepEqual(f.record(),remote);assert.equal(other.calls.length,0);
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[source.id]),{code:"SYNC_RESTORE_DELETED"});
    await assert.rejects(other.controller.verifyRouteRestore([source],home,[source.id],null,()=>{
        f.remote([remoteEdit(f.record(),sid,"notes","changed during review")]);return true;
    }),{code:"SYNC_RESTORE_REVIEW_CHANGED"});
    assert.equal(other.calls.length,0);
});

test("actual startup reviewed legacy recovery restores both routes with current generation",async()=>{
    const recovery=require("../fmr-device-recovery.js"),rolling=require("../fmr-rolling-backup-ui.js"),
        history=require("../route-history.js"),backup=require("../backup.js"),ui=require("../fmr-shared-sync-ui.js"),
        startup=require("../fmr-startup.js"),{createHash}=require("node:crypto");
    const f=fixture();let a=stop("local-a","1 Example St");const b=stop("local-b","2 Example St"),d=stop("local-d","4 Example St");
    const extra=Array.from({length:20},(_,i)=>stop("extra-"+i,(100+i)+" Synthetic Ave"));
    const mapping=f.seedMany([a,b,d,...extra]),c=f.controller();await c.initialize(f.snapshot(),mapping);
    const home=contract.normalizeHome({address:"Current Home"});
    await c.saveHome(home,null);await c.resume();
    await c.deleteStop(a);await c.resume();
    await c.readdStop(stop("replacement",a.address));await c.resume();
    a=f.local.readStops().find(s=>s.address==="1 Example St");
    assert.equal(f.record().stops[mapping["local-a"]].generation,2);
    const queued=await c.inspect(),beforeRows=structuredClone(f.rows),writes=f.calls.length;
    const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
    const storage=mem(),sessionStorage=mem();
    contract.writeStops(storage,f.local.readStops());contract.writeHome(storage,home);
    recovery.markSharedManaged(storage);storage.setItem("fmr_shared_sync_scope_v1",JSON.stringify(scope));storage.setItem("fmr_home_by_enabled","false");
    const originalStops=storage.getItem(contract.STOPS_STORAGE_KEY),originalHome=storage.getItem(contract.HOME_STORAGE_KEY);
    const source=stop("source-a","1 Example St"),unused=stop("unused-old","99 Old St");
    const sourceExtras=extra.map((s,i)=>stop("backup-extra-"+i,s.address));
    const sourceIds=[source.id,...sourceExtras.map(s=>s.id)];
    const orders=Object.fromEntries(sourceIds.map((id,i)=>[id,["ORDER-"+(i+1)]]));
    const record=backup.createBackup({home:contract.normalizeHome({address:"Old Home"}),stops:[source,unused,...sourceExtras],gigs:[],planning:[],
        routes:history.normalizeRouteHistory({version:6,google:{routeIds:sourceIds,orderIdsByStopId:orders},basic:{routeIds:sourceIds.slice().reverse(),orderIdsByStopId:orders}})});
    const contents=JSON.stringify(record,null,2),snapshot={contents,revision:3,deviceLabel:"Laptop",updatedAt:record.createdAt,
        digest:createHash("sha256").update(contents).digest("hex")};
    let staged=false,reloaded=false,approvals=0;
    const driver=rolling.createController({storage,sessionStorage,crypto:webcrypto,online:()=>true,
        connection:()=>({read:async()=>snapshot}),capture:()=>record,clearLocal:()=>assert.fail("clear"),
        confirm:()=>true,prompt:()=>null,stageReload:()=>{staged=true;},status:()=>{}});
    assert.equal(await driver.restore(),true);assert.equal(staged,true);
    const element=()=>({hidden:false,inert:false,style:{removeProperty(k){delete this[k];}}});
    const nodes=Object.fromEntries(["fmrStartupPanel","fmrStartupStatus","fmrStartupRetry"].map(k=>[k,element()]));
    const main=element(),header=element(),loaded=[];
    const root={FMRDeviceRecovery:recovery,FMRRollingBackupUI:rolling,FMRSharedSyncUI:ui,
        FMRSharedAddressSync:{createController},FMRContract:contract,FMRSharedSyncQueue:{createIndexedDBStore:()=>f.storage},
        FMRWorkspaceRouting:{prepare:async()=>true},FMRRouteConnection:{sharedScope:()=>scope,canUseLocal:()=>true,isConnected:()=>true,
            request:(kind,input)=>kind==="backupRead"?Promise.resolve(snapshot):f.request(kind,input)},
        confirm(message){approvals++;assert.match(message,/1 Example St/);assert.match(message,/current generation 2/);return true;},
        localStorage:storage,sessionStorage,crypto:webcrypto,indexedDB:{},navigator:{locks:{request:(name,opts,fn)=>f.locks.request(name,opts,()=>fn({name}))},onLine:true},
        location:{hash:"#shared-backup-restore",pathname:"/app",search:"",reload(){reloaded=true;}},
        history:{replaceState(){}},addEventListener(){},removeEventListener(){},
        document:{getElementById:k=>nodes[k],querySelector:k=>k==="main"?main:header,
            querySelectorAll:()=>[...startup.DEPENDENCIES,"backup.js","fmr-rolling-backup-ui.js","fmr-shared-sync-queue.js","fmr-shared-address-sync.js","fmr-shared-sync-ui.js","app.js"].map(name=>({dataset:{fmrSrc:name+"?v=1"}})),
            createElement:element,head:{appendChild(script){loaded.push(script.src);script.onload();}}}};
    startup.mount(root);
    for(let i=0;i<100&&!reloaded&&!nodes.fmrStartupRetry.onclick;i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(reloaded,true,nodes.fmrStartupStatus.textContent);assert.equal(approvals,1);
    assert.ok(loaded.includes("fmr-shared-sync-ui.js?v=1"));assert.ok(!loaded.includes("app.js?v=1"));
    const restored=history.readRouteHistory(storage,new Set([a.id,b.id,d.id,...extra.map(s=>s.id)]));
    const expected=[a.id,...extra.map(s=>s.id)];
    assert.deepEqual(restored.google.routeIds,expected);assert.deepEqual(restored.basic.routeIds,expected.slice().reverse());
    assert.deepEqual(restored.google.orderIdsByStopId,Object.fromEntries(expected.map((id,i)=>[id,["ORDER-"+(i+1)]])));
    assert.deepEqual(restored.basic.orderIdsByStopId,restored.google.orderIdsByStopId);
    assert.equal(storage.getItem(contract.STOPS_STORAGE_KEY),originalStops);
    assert.equal(storage.getItem(contract.HOME_STORAGE_KEY),originalHome);
    assert.equal(storage.getItem("fmr_home_by_enabled"),"false");
    assert.equal(storage.getItem(recovery.MARKER),null);
    assert.equal(sessionStorage.getItem(rolling.STAGE),null);
    assert.deepEqual(await c.inspect(),queued);assert.deepEqual(f.rows,beforeRows);assert.equal(f.calls.length,writes);
});

test("same-owner phone note and label sync to a routed address without clearing either order or work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const phone=await h.f.otherDevice(h.mapping),a16=await h.f.otherDevice(h.mapping);
        const before=h.storage.getItem(routeHistory.STORAGE_KEY),gigs=h.savedGigs();
        const remote=phone.local.readStops().find(s=>s.id==="other-keep");
        await phone.controller.saveStop(stop(remote.id,remote.address,{...remote,notes:"phone note",label:"field label"}),remote);
        assert.equal((await phone.controller.resume()).pending,0);
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        assert.equal((await a16.controller.resume({incomingOnly:true})).paused,false);
        assert.equal(h.remaining().find(s=>s.id==="keep").notes,"phone note");
        assert.equal(h.remaining().find(s=>s.id==="keep").label,"field label");
        assert.equal(a16.local.readStops().find(s=>s.id==="other-keep").notes,"phone note");
        assert.equal(a16.local.readStops().find(s=>s.id==="other-keep").label,"field label");
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        assert.deepEqual(h.savedGigs(),gigs);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.f.calls.length,0);assert.equal(h.confirms.length,0);
    }finally{h.restoreGlobal();}
});
test("routed metadata sync still respects open edits and recovers interrupted projection without losing route",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=h.storage.getItem(routeHistory.STORAGE_KEY);
        h.context.editingJobId="keep";
        h.f.remote([remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note")]);
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.equal(h.remaining().find(s=>s.id==="keep").notes,"");
        h.context.editingJobId=null;
        const write=h.f.local.writeStops;h.f.local.writeStops=()=>false;
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
        h.f.local.writeStops=write;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.remaining().find(s=>s.id==="keep").notes,"shared note");
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        assert.equal(h.confirms.length,0);
    }finally{h.restoreGlobal();}
});
test("a routed metadata edit cannot disguise a source change or an identity correction accompanied by a source change",async()=>{
    for(const [field,value] of [
        ["identity",{address:"501 Corrected Address, Example, OK",addressAliases:["501 Unselected Address, Example, OK"]}],
        ["source","DCFS"]
    ]){
        const h=await guidedCleanupFixture();
        try{
            const before=h.storage.getItem(routeHistory.STORAGE_KEY),saved=h.remaining();
            const edit=remoteEdit(h.f.record(),h.mapping.keep,field,value);
            edit.fields.notes=remoteEdit(h.f.record(),h.mapping.keep,"notes","shared note").fields.notes;
            if(field==="identity")edit.fields.source=remoteEdit(h.f.record(),h.mapping.keep,"source","DCFS").fields.source;
            h.f.remote([edit]);
            assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW",field);
            assert.deepEqual(h.remaining(),saved);
            assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
            assert.equal(h.confirms.length,0);
        }finally{h.restoreGlobal();}
    }
});

function setPinTestOptimized(h){
    const history=routeHistory.readRouteHistory(h.storage);
    const google=routeHistory.setRouteOptimizationStatus(history,"google","google_optimized");
    const both=routeHistory.setRouteOptimizationStatus(google,"basic","basic_optimized");
    h.context.routeHistory=routeHistory.writeRouteHistory(h.storage,both);
    return h.context.routeHistory;
}
test("canonical phone pin update invalidates only derived route facts and preserves orders and work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const before=setPinTestOptimized(h),gigs=h.savedGigs();
        const phone=await h.f.otherDevice(h.mapping);
        const old=phone.local.readStops().find(s=>s.id==="other-keep");
        await phone.controller.saveStop(stop(old.id,old.address,{...old,latitude:35.1,longitude:-99.1,pinStatus:"manual"}),old);
        assert.equal((await phone.controller.resume()).pending,0);
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35.1);
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
        assert.deepEqual(after.activePlan.workItems,before.activePlan.workItems);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.equal(after.basic.optimizationStatus,"not_optimized");
        assert.equal(after.google.schedule,null);
        assert.deepEqual(h.savedGigs(),gigs);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.confirms.length,0);
        const persisted=h.storage.getItem(routeHistory.STORAGE_KEY);
        assert.equal((await h.c.resume()).paused,false);
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),persisted);
    }finally{h.restoreGlobal();}
});
test("PR354 verified multi-input projection retains one exact boundary across interrupted address apply",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    const previous=globalThis.FMRLocalWorkWriterGate;
    try{
        const before=setPinTestOptimized(h),raw=h.storage.getItem(routeHistory.STORAGE_KEY);
        const gate=require("../fmr-local-work-writer-gate.js").createWriterGate({
            storage:h.storage,boundaryKey:"fixture-address-timing",ownsStorage:()=>true,readPending:async()=>false});
        await gate.start();globalThis.FMRLocalWorkWriterGate=gate;
        h.f.remote([remoteEdit(h.f.record(),h.mapping.keep,"pin",{latitude:35.1,longitude:-99.1,placeId:"",pinStatus:"manual"})]);
        h.f.remote([{kind:"private",field:"homeByEnabled",baseFieldRevision:h.f.record().ownerPrivate.preferences.homeByEnabled?.revision??0,value:false}]);
        // Interrupt before history commits: the unchanged baseline writer
        // must be able to read the exact ordinary route-slot record.
        const originalSet=h.storage.setItem;
        h.storage.setItem=(key,value)=>{
            if(key===routeHistory.STORAGE_KEY)throw Error("fixture interrupted history");
            originalSet(key,value);
        };
        assert.equal((await h.c.resume({incomingOnly:true})).paused,true);
        const prepared=gate.readBoundary();
        assert.deepEqual(Object.keys(prepared).sort(),["afterHistory","before","kind","version"]);
        assert.equal(gate.boundaryState(prepared),"prepared");
        assert.equal(routeHistory.isTimingInvalidationBoundary(prepared),true);
        const unrelated=JSON.parse(JSON.stringify(prepared));
        const changed=JSON.parse(unrelated.afterHistory);
        changed.activePlan.workItems[0].workItemId+="changed";
        unrelated.afterHistory=JSON.stringify(changed);
        assert.equal(routeHistory.isTimingInvalidationBoundary(unrelated),false);
        h.storage.setItem=originalSet;
        const original=h.f.local.writeStops;
        h.f.local.writeStops=()=>false;
        assert.equal((await h.f.controller().resume({incomingOnly:true,settleOnly:true})).code,"SYNC_LOCAL_APPLY_REQUIRED");
        const boundary=gate.readBoundary();
        assert.equal(boundary.kind,"route-slot");
        assert.equal(Object.hasOwn(boundary,"action"),false);
        assert.equal(routeHistory.isTimingInvalidationBoundary(boundary),true);
        assert.equal(boundary.before.history,raw);
        assert.equal(gate.boundaryState(boundary),"committed");
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35);
        h.f.local.writeStops=original;
        const reads=h.f.counts().snapshotReads;
        const restarted=h.f.controller();
        const result=await restarted.resume({incomingOnly:true,settleOnly:true});
        assert.equal(result.paused,false,JSON.stringify(result));
        assert.equal(h.f.counts().snapshotReads,reads,"settle must not pull another target");
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35.1);
        assert.equal(h.f.local.readPreference(),false);
        assert.deepEqual(gate.readBoundary(),boundary);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.equal(after.activePlan.revision,before.activePlan.revision+1);
        assert.deepEqual(after.activePlan.workItems,before.activePlan.workItems);
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(h.savedGigs(),h.gigs);
    }finally{globalThis.FMRLocalWorkWriterGate=previous;h.restoreGlobal();}
});
test("pin write cannot proceed when affected route invalidation cannot be persisted",async()=>{
    const h=await guidedCleanupFixture();
    try{
        setPinTestOptimized(h);
        const before=h.remaining(),original=h.storage.setItem;
        h.storage.setItem=(key,value)=>{
            if(key===routeHistory.STORAGE_KEY)throw Error("route write interrupted");
            original(key,value);
        };
        h.f.remote([remoteEdit(h.f.record(),h.mapping.keep,"pin",{latitude:35.1,longitude:-99.1,placeId:"",pinStatus:"manual"})]);
        assert.equal((await h.c.resume()).paused,true);
        assert.deepEqual(h.remaining(),before);
        h.storage.setItem=original;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35.1);
        assert.equal(routeHistory.readRouteHistory(h.storage).google.optimizationStatus,"not_optimized");
    }finally{h.restoreGlobal();}
});
test("local pin intent invalidates timing before an offline save, and an unrelated pin preserves route bytes",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h),raw=h.storage.getItem(routeHistory.STORAGE_KEY);
        const old=h.remaining().find(s=>s.id==="ready-a");
        h.f.online(false);
        await h.c.saveStop(stop(old.id,old.address,{...old,latitude:35.2,longitude:-99.2,pinStatus:"manual"}),old);
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),raw);
        const routed=h.remaining().find(s=>s.id==="keep");
        await h.c.saveStop(stop(routed.id,routed.address,{...routed,latitude:35.3,longitude:-99.3,pinStatus:"manual"}),routed);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
        assert.equal((await h.c.inspect()).length,2);
        h.f.online(true);assert.equal((await h.c.resume()).pending,0);
    }finally{h.restoreGlobal();}
});

test("unresolved competing pin edits retain the pending local intent and do not overwrite it",async()=>{
    const h=await guidedCleanupFixture();
    try{
        setPinTestOptimized(h);
        const old=h.remaining().find(s=>s.id==="keep");
        h.f.online(false);
        const local=stop(old.id,old.address,{...old,latitude:35.3,longitude:-99.3,pinStatus:"manual"});
        await h.c.saveStop(local,old);
        const queued=await h.c.inspect();
        h.f.remote([remoteEdit(h.f.record(),h.mapping.keep,"pin",{latitude:35.4,longitude:-99.4,placeId:"",pinStatus:"manual"})]);
        h.f.online(true);
        assert.equal((await h.c.resume()).code,"FIELD_CONFLICT");
        assert.deepEqual(h.remaining().find(s=>s.id==="keep"),local);
        assert.deepEqual(await h.c.inspect(),queued);
        assert.equal(h.f.record().stops[h.mapping.keep].pin.value.latitude,35.4);
        assert.equal(routeHistory.readRouteHistory(h.storage).google.optimizationStatus,"not_optimized");
    }finally{h.restoreGlobal();}
});
test("an incoming pin clear on a routed stop still requires review",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const id=h.mapping.route;
        h.f.remote([remoteEdit(h.f.record(),id,"pin",{latitude:35,longitude:-99,placeId:"",pinStatus:"geocoded"})]);
        assert.equal((await h.c.resume()).paused,false);
        const before=setPinTestOptimized(h),stops=h.remaining();
        h.f.remote([remoteEdit(h.f.record(),id,"pin",{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"})]);
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.deepEqual(h.remaining(),stops);
        assert.deepEqual(routeHistory.readRouteHistory(h.storage),before);
    }finally{h.restoreGlobal();}
});
test("an interrupted pin write after timing invalidation resumes without further route changes",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h),original=h.storage.setItem;
        h.storage.setItem=(key,value)=>{
            if(key===contract.STOPS_STORAGE_KEY)throw Error("pin write interrupted");
            original(key,value);
        };
        h.f.remote([remoteEdit(h.f.record(),h.mapping.keep,"pin",{latitude:35.1,longitude:-99.1,placeId:"",pinStatus:"manual"})]);
        assert.equal((await h.c.resume()).paused,true);
        const cleared=routeHistory.readRouteHistory(h.storage);
        assert.equal(cleared.google.optimizationStatus,"not_optimized");
        assert.deepEqual(cleared.google.routeIds,before.google.routeIds);
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35);
        h.storage.setItem=original;
        const raw=h.storage.getItem(routeHistory.STORAGE_KEY);
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.remaining().find(s=>s.id==="keep").latitude,35.1);
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),raw);
    }finally{h.restoreGlobal();}
});

test("combined verified correction, Home and Home By sync retains routed work and both orders",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const before=setPinTestOptimized(h),gigs=h.savedGigs(),phone=await h.f.otherDevice(h.mapping);
        const old=phone.local.readStops().find(s=>s.id==="other-keep");
        const corrected=contract.applyStopEdit([old],old.id,{...old,address:"501 Corrected Address, Example, OK"}).stops[0];
        await phone.controller.saveStop(corrected,old);
        const home=contract.normalizeHome({address:"1 Home Rd, Example, OK",latitude:35,longitude:-99,pinStatus:"manual"});
        await phone.controller.saveHome(home,null);
        await phone.controller.savePreference(false,true);
        assert.equal((await phone.controller.resume()).pending,0);
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        const after=routeHistory.readRouteHistory(h.storage),actual=h.remaining().find(s=>s.id==="keep");
        assert.equal(actual.address,corrected.address);
        assert.ok(actual.addressAliases.includes(old.address));
        assert.equal(actual.pinStatus,"manual");assert.equal(actual.latitude,old.latitude);
        assert.equal(actual.source,old.source);
        assert.deepEqual(h.f.local.readHome(),home);
        assert.equal(h.f.local.readPreference(),false);
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
        assert.deepEqual(after.activePlan.workItems,before.activePlan.workItems);
        assert.deepEqual(after.dayContext,before.dayContext);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.equal(after.basic.optimizationStatus,"not_optimized");
        assert.deepEqual(h.savedGigs(),gigs);assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.confirms.length,0);assert.equal(h.f.calls.length,0);
        const saved=h.storage.getItem(routeHistory.STORAGE_KEY);
        assert.equal((await h.c.resume()).paused,false);assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),saved);
    }finally{h.restoreGlobal();}
});

test("different geocoded Home replaces previous manual Home across approved devices without clearing active work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const originalHome=contract.normalizeHome({address:"10 Example St",latitude:35,longitude:-99,pinStatus:"manual"});
        await h.c.saveHome(originalHome,null);
        assert.equal((await h.c.resume()).pending,0);
        const before=setPinTestOptimized(h),gigs=h.savedGigs(),stops=h.remaining();
        const phone=await h.f.otherDevice(h.mapping),other=await h.f.otherDevice(h.mapping);
        const next=contract.normalizeHome({address:"20 Example St",latitude:35.001,longitude:-99.001,pinStatus:"geocoded"});
        // An existing durable request can retry without discarding its intent.
        await phone.controller.saveHome(next,originalHome);
        const queued=await phone.controller.inspect();
        assert.equal(queued.length,1);
        assert.equal(queued[0].envelope.operation.changes[0].value.pin.pinStatus,"geocoded");
        assert.equal((await phone.controller.resume()).pending,0);
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        assert.equal((await other.controller.resume({incomingOnly:true})).paused,false);
        assert.deepEqual(h.f.local.readHome(),next);
        assert.deepEqual(phone.local.readHome(),next);
        assert.deepEqual(other.local.readHome(),next);
        assert.deepEqual(h.remaining(),stops);
        assert.deepEqual(await h.c.inspect(),[]);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
        assert.deepEqual(after.activePlan.workItems,before.activePlan.workItems);
        assert.deepEqual(after.pending,before.pending);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.equal(after.basic.optimizationStatus,"not_optimized");
        assert.deepEqual(h.savedGigs(),gigs);
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.confirms.length,0);
        const saved=h.storage.getItem(routeHistory.STORAGE_KEY);
        assert.equal((await h.c.resume()).paused,false);
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),saved);
    }finally{h.restoreGlobal();}
});

test("Home By offline local intent invalidates Google only; Home write fails closed before persistence",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h);
        h.f.online(false);await h.c.savePreference(false,true);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.deepEqual(after.basic,before.basic);
        assert.deepEqual(after.dayContext,before.dayContext);
        assert.equal(h.f.local.readPreference(),false);
        h.f.online(true);assert.equal((await h.c.resume()).pending,0);
        setPinTestOptimized(h);
        const phone=await h.f.otherDevice(h.mapping);
        const home=contract.normalizeHome({address:"1 Home Rd"});
        await phone.controller.saveHome(home,null);assert.equal((await phone.controller.resume()).pending,0);
        const oldSet=h.storage.setItem;
        h.storage.setItem=(k,v)=>{if(k===routeHistory.STORAGE_KEY)throw Error("timing write interrupted");oldSet(k,v);};
        assert.equal((await h.c.resume()).paused,true);
        assert.equal(h.f.local.readHome(),null);
        h.storage.setItem=oldSet;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.deepEqual(h.f.local.readHome(),home);
        assert.equal(routeHistory.readRouteHistory(h.storage).basic.optimizationStatus,"not_optimized");
    }finally{h.restoreGlobal();}
});

test("dirty Home draft and pending route preview defer verified private sync until safe retry",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h);
        const phone=await h.f.otherDevice(h.mapping),home=contract.normalizeHome({address:"1 Home Rd"});
        await phone.controller.saveHome(home,null);
        await phone.controller.savePreference(false,true);
        assert.equal((await phone.controller.resume()).pending,0);
        h.context.els.homeAddress={value:"unsaved draft"};
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.equal(h.context.FMRSharedAddressControls.getProjectionBlock().canClearPlan,false);
        assert.equal(h.context.els.homeAddress.value,"unsaved draft");
        assert.equal(h.f.local.readHome(),null);assert.equal(h.f.local.readPreference(),true);
        assert.deepEqual(routeHistory.readRouteHistory(h.storage),before);
        h.context.els.homeAddress.value="";
        h.context.pendingRemainingReplan={};
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        h.context.pendingRemainingReplan=null;
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        assert.equal(h.context.els.homeAddress.value,home.address);
        assert.equal(h.f.local.readPreference(),false);
        assert.equal(h.confirms.length,0);
    }finally{h.restoreGlobal();}
});

test("competing offline Home edit preserves original durable intent and blocks incoming replacement",async()=>{
    const h=await guidedCleanupFixture();
    try{
        setPinTestOptimized(h);
        const phone=await h.f.otherDevice(h.mapping);
        const localHome=contract.normalizeHome({address:"1 Local Home"});
        const remoteHome=contract.normalizeHome({address:"2 Shared Home"});
        h.f.online(false);await h.c.saveHome(localHome,null);
        const pending=await h.c.inspect();
        await phone.controller.saveHome(remoteHome,null);assert.equal((await phone.controller.resume()).pending,0);
        h.f.online(true);
        assert.equal((await h.c.resume()).code,"FIELD_CONFLICT");
        assert.deepEqual(h.f.local.readHome(),localHome);
        assert.deepEqual(await h.c.inspect(),pending);
    }finally{h.restoreGlobal();}
});

test("interrupted Home/preference projection retains committed Home and recovers remaining setting",async()=>{
    const h=await guidedCleanupFixture();
    try{
        setPinTestOptimized(h);
        h.context.els.homeAddress={value:""};
        const phone=await h.f.otherDevice(h.mapping),home=contract.normalizeHome({address:"1 Home Rd"});
        await phone.controller.saveHome(home,null);await phone.controller.savePreference(false,true);
        assert.equal((await phone.controller.resume()).pending,0);
        const write=h.f.local.writePreference;h.f.local.writePreference=()=>false;
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
        assert.deepEqual(h.f.local.readHome(),home);assert.equal(h.context.els.homeAddress.value,home.address);
        assert.equal(h.f.local.readPreference(),true);
        h.f.local.writePreference=write;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.f.local.readPreference(),false);
        assert.equal(routeHistory.readRouteHistory(h.storage).google.optimizationStatus,"not_optimized");
    }finally{h.restoreGlobal();}
});

test("same-generation correction with missing prior alias is not automatically projected even if snapshot is otherwise normalized",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h),old=h.remaining().find(s=>s.id==="keep"),server=h.mapping.keep;
        h.f.remote([remoteEdit(h.f.record(),server,"identity",{address:"501 Corrected Address, Example, OK",addressAliases:[old.address]})]);
        // Simulate a normalized but incompatible remote identity. Existing
        // progress checks and correction classification must not treat it as
        // proof that the routed address can be silently replaced.
        h.f.snapshotTransform(s=>{s.record.stops[server].identity.value.addressAliases=[];return s;});
        assert.equal((await h.c.resume()).code,"SYNC_ROUTE_REVIEW");
        assert.deepEqual(h.remaining().find(s=>s.id==="keep"),old);
        assert.deepEqual(routeHistory.readRouteHistory(h.storage),before);
        h.f.snapshotTransform(null);
        assert.equal((await h.c.resume()).paused,false);
        assert.equal(h.remaining().find(s=>s.id==="keep").address,"501 Corrected Address, Example, OK");
    }finally{h.restoreGlobal();}
});

test("local corrected address uses original ID and invalidates route timing before offline persistence",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const before=setPinTestOptimized(h),old=h.remaining().find(s=>s.id==="keep"),gigs=h.savedGigs();
        const edited=contract.applyStopEdit([old],old.id,{...old,address:"501 Corrected Address, Example, OK"}).stops[0];
        h.f.online(false);
        const write=h.storage.setItem;
        h.storage.setItem=(k,v)=>{if(k===routeHistory.STORAGE_KEY)throw Error("timing unavailable");write(k,v);};
        await assert.rejects(h.c.saveStop(edited,old));
        assert.deepEqual(h.remaining().find(s=>s.id==="keep"),old);
        h.storage.setItem=write;
        // The durable queue, not a second edit, owns the retry.
        h.f.online(true);assert.equal((await h.f.controller().resume()).pending,0);
        const after=routeHistory.readRouteHistory(h.storage);
        assert.equal(h.remaining().find(s=>s.id==="keep").address,edited.address);
        assert.deepEqual(after.google.routeIds,before.google.routeIds);
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
        assert.deepEqual(after.activePlan.workItems,before.activePlan.workItems);
        assert.deepEqual(h.savedGigs(),gigs);
        assert.equal(after.google.optimizationStatus,"not_optimized");
        assert.equal(after.basic.optimizationStatus,"not_optimized");
    }finally{h.restoreGlobal();}
});

test("device skipping canonical delete and re-add retires only old routed generation and installs fresh local ID",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const old=h.remaining().find(s=>s.id==="route"),sid=h.mapping.route;
        const previous=h.savedGigs(),before=routeHistory.readRouteHistory(h.storage);
        const other=await h.f.otherDevice(h.mapping);
        const oldOther=other.local.readStops().find(s=>s.id==="other-route");
        await other.controller.deleteStop(oldOther);assert.equal((await other.controller.resume()).pending,0);
        await other.controller.readdStop(stop("new-route",old.address,{source:"DCFS",notes:"new generation"}));
        assert.equal((await other.controller.resume()).pending,0);
        assert.equal(h.f.record().stops[sid].generation,2);
        const result=await h.c.resume({incomingOnly:true});
        assert.equal(result.paused,false,result.code);
        const fresh=h.remaining().find(s=>s.address===old.address),after=routeHistory.readRouteHistory(h.storage);
        assert.notEqual(fresh.id,old.id);assert.equal(fresh.notes,"new generation");
        assert.equal(fresh.source,"DCFS");
        assert.equal(fresh.latitude,null);
        assert.ok(!h.remaining().some(s=>s.id===old.id));
        assert.deepEqual(after.google.routeIds,before.google.routeIds.filter(id=>id!==old.id));
        assert.deepEqual(after.basic.routeIds,before.basic.routeIds.filter(id=>id!==old.id));
        assert.ok(!after.activePlan.workItems.some(w=>w.stopId===old.id||w.stopId===fresh.id));
        assert.deepEqual(h.savedGigs(),previous.filter(g=>g.stopId!==old.id));
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
        assert.equal(h.confirms.length,0);assert.equal(h.f.calls.length,0);
        const id=fresh.id;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.equal(h.remaining().find(s=>s.address===old.address).id,id);
    }finally{h.restoreGlobal();}
});

test("skipped generation refuses missing tombstone and recovers interrupted retirement before new identity",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const old=h.remaining().find(s=>s.id==="route"),sid=h.mapping.route;
        const previous=h.savedGigs(),before=h.storage.getItem(routeHistory.STORAGE_KEY);
        h.f.remote(remoteDeletionChanges(h,[old.id]));
        const tomb=h.f.record().tombstones[sid+":1"],replacement=stop("new-route",old.address,{source:"DCFS"});
        h.f.remote([{kind:"readd",id:sid,generation:1,deletedRevision:tomb.deletedRevision,
            identity:{address:replacement.address,addressAliases:replacement.addressAliases},
            pin:{latitude:replacement.latitude,longitude:replacement.longitude,placeId:replacement.placeId,pinStatus:replacement.pinStatus},
            label:replacement.label,source:replacement.source,notes:replacement.notes}]);
        h.f.snapshotTransform(s=>{delete s.record.tombstones[sid+":1"];delete s.proofs.removals.readds[sid+":1"];return s;});
        assert.equal((await h.c.resume()).code,"SYNC_DELETION_REVIEW");
        assert.deepEqual(h.savedGigs(),previous);assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        h.f.snapshotTransform(null);
        const write=h.f.local.writeStops;h.f.local.writeStops=()=>false;
        assert.equal((await h.c.resume()).code,"SYNC_LOCAL_APPLY_REQUIRED");
        assert.ok(h.remaining().some(s=>s.id===old.id));
        const [key,state]=[...h.f.rows].find(([k])=>k.startsWith("address-baseline:"));
        assert.equal(state.journal.deletionsOnly,true);
        h.f.local.writeStops=write;
        assert.equal((await h.f.controller().resume()).paused,false);
        assert.notEqual(h.remaining().find(s=>s.address===old.address).id,old.id);
        assert.ok(!h.savedGigs().some(g=>g.stopId===old.id));
        assert.equal(h.f.rows.get(key).journal,null);
        assert.equal(h.confirms.length,0);
    }finally{h.restoreGlobal();}
});

test("stale queued generation edit cannot apply to the re-added identity",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const old=h.remaining().find(s=>s.id==="keep"),sid=h.mapping.keep;
        h.f.online(false);
        await h.c.saveStop(stop(old.id,old.address,{...old,notes:"stale intent"}),old);
        const pending=await h.c.inspect();
        h.f.remote(remoteDeletionChanges(h,[old.id]));
        const tomb=h.f.record().tombstones[sid+":1"];
        h.f.remote([{kind:"readd",id:sid,generation:1,deletedRevision:tomb.deletedRevision,
            identity:{address:old.address,addressAliases:old.addressAliases},
            pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},
            label:"",source:"GIS",notes:"fresh"}]);
        h.f.online(true);
        const result=await h.c.resume();
        assert.equal(result.code,"STALE_GENERATION");
        assert.deepEqual(await h.c.inspect(),pending);
        assert.equal(h.f.record().stops[sid].notes.value,"fresh");
        assert.equal(h.remaining().find(s=>s.id===old.id).notes,"stale intent");
    }finally{h.restoreGlobal();}
});

test("unrelated queued field conflict permits only read-only verified workbook staging with exact orders",async()=>{
    const f=fixture(),a=stop("local-a","100 Example St, Elk City, OK 73644",{source:"GIS",latitude:35.4,longitude:-99.4,pinStatus:"manual"}),
        b=stop("local-b","200 Example St, Elk City, OK 73644",{source:"DCFS"});
    const mapping=f.seedMany([a,b]),c=f.controller();await c.initialize(f.snapshot(),mapping);
    f.online(false);await c.saveStop(stop(b.id,b.address,{...b,notes:"local pending"}),b);
    const pending=await c.inspect();
    f.remote([remoteEdit(f.record(),mapping[b.id],"notes","other device")]);f.online(true);
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8"),
        history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    const oldTime="2026-12-01T12:00:00.000Z",newTime="2026-12-02T12:00:00.000Z";
    const active=history.startPendingRoute(history.stageWorkbookRoute(history.normalizeRouteHistory(null),
        [b.id],oldTime,new Set([a.id,b.id]),{[b.id]:["OLD-1"]},null,"2026-12-01").history,
        new Set([a.id,b.id]),{routeDate:"2026-12-01",departureTime:"08:00",preferredFinishTime:"15:00",
            homeByTime:"17:00",timeZone:"America/Chicago"}).history;
    const savedActive=history.writeRouteHistory(localStorage,active,new Set([a.id,b.id]));
    let authoritativeInbox,replaceAfterRead=null;
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,
        workbookInboxApplying:false,FMRRouteConnection:{isConnected:()=>true,request:async kind=>{
            assert.equal(kind,"workbookInbox");const result=authoritativeInbox;
            if(replaceAfterRead){authoritativeInbox=replaceAfterRead;replaceAfterRead=null;}
            return result;
        }},jobs:f.local.readStops(),routeHistory:active,
        routeIds:active.google?.routeIds.slice()||[],activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},
        routeProjectionBusyReason:()=>null,FMRRouteHistory:history,renderNewRouteAvailable(){},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:()=>true,renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const boundaryKey="background-inbox-fence",notifications=[];
    const gate=require("../fmr-local-work-writer-gate.js").createWriterGate({
        storage:localStorage,boundaryKey,ownsStorage:()=>true,readPending:async()=>false});
    await gate.start();
    context.FMRActiveRouteOwnerEvents={notify:e=>notifications.push(e)};
    const originalSet=localStorage.setItem;
    localStorage.setItem=(k,v)=>{
        if(k===history.STORAGE_KEY&&localStorage.getItem(k)!==String(v))
            assert.equal(gate.readBoundary()?.kind,"local-only","fence must precede changed history bytes");
        originalSet(k,v);
    };
    const original=f.local.writeStops;
    let localWrites=0;f.local.writeStops=next=>{localWrites++;const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext(slice("async function saveSharedStopList(","\nfunction blockSharedAddressDeletion")+"\n"+
        slice("async function syncWorkbookInboxFrom(","\nasync function checkWorkbookRouteFromDrive"),context);
    const sync=context.syncWorkbookInboxFrom;
    context.syncWorkbookInboxFrom=async(...args)=>{
        globalThis.FMRLocalWorkWriterGate=gate;
        try{return await sync(...args);}finally{delete globalThis.FMRLocalWorkWriterGate;}
    };
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",updatedAt:newTime,
        planningDate:"2026-12-03",addresses:[{address:a.address,source:"GIS",orderIds:["NEW-1","NEW-2"]}]};
    authoritativeInbox=payload;
    const originalRoute=localStorage.getItem(history.STORAGE_KEY);
    replaceAfterRead={...payload,updatedAt:"2026-12-02T12:30:00.000Z"};
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),originalRoute);
    assert.equal(gate.readBoundary(),null);
    assert.equal(localWrites,0);assert.deepEqual(await c.inspect(),pending);
    authoritativeInbox=payload;
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(payload)),"newer");
    assert.equal(localWrites,0);
    assert.equal(gate.readBoundary().kind,"local-only");
    assert.deepEqual(notifications,[]);
    const after=history.readRouteHistory(localStorage);
    assert.deepEqual(after.activePlan,savedActive.activePlan);
    assert.deepEqual(Array.from(after.pending.routeIds),[a.id]);
    assert.deepEqual(Array.from(after.pending.orderIdsByStopId[a.id]),["NEW-1","NEW-2"]);
    assert.equal(after.pending.planningDate,"2026-12-03");
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.local.readStops().find(s=>s.id===b.id).notes,"local pending");
    assert.match(context.els.googleDriveInboxStatus.textContent,/still needs review/);
    const saved=localStorage.getItem(history.STORAGE_KEY);
    const next={...payload,updatedAt:"2026-12-02T13:00:00.000Z"};
    // Overlapping pending work cannot be staged even if address text matches.
    for(const addresses of [[{address:b.address,source:"DCFS",orderIds:["Y"]}],
        [{address:a.address,source:"GIS"}],
        [{address:a.address,source:"GIS",orderIds:["DUP"]},{address:b.address,source:"DCFS",orderIds:["DUP"]}]]){
        authoritativeInbox={...next,addresses};
        assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(authoritativeInbox)),"sync-review");
        assert.equal(localStorage.getItem(history.STORAGE_KEY),saved);
    }
    // A newer-looking cached artifact must not bypass a different current
    // governed export. This is independent of the pending field conflict.
    authoritativeInbox={...next,updatedAt:"2026-12-02T14:00:00.000Z"};
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(next)),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),saved);
    authoritativeInbox=next;
    f.remote([remoteEdit(f.record(),mapping[a.id],"pin",{latitude:35.5,longitude:-99.5,pinStatus:"manual",placeId:""})]);
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(next)),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),saved);
    assert.equal(localWrites,0);
    assert.deepEqual(await c.inspect(),pending);
    // A disjoint new address uses the durable queue/receipt owner even
    // while the original note conflict is retained.
    authoritativeInbox={...next,updatedAt:"2026-12-02T15:00:00.000Z",
        addresses:[{address:"300 Brand New St",source:"GIS",orderIds:["NEW-3"]}]};
    const oldExport=authoritativeInbox;
    replaceAfterRead={...oldExport,updatedAt:"2026-12-02T16:00:00.000Z",
        addresses:[{address:"400 Later Job St",source:"GIS",orderIds:["NEW-4"]}]};
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(oldExport)),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),saved);
    assert.deepEqual(await c.inspect(),pending);
    // The previously acknowledged permanent address remains saved; only
    // the route from the now-superseded export was refused.
    authoritativeInbox=oldExport;
    assert.equal(await context.syncWorkbookInboxFrom(async()=>JSON.stringify(oldExport)),"newer");
    const added=f.local.readStops().find(s=>s.address==="300 Brand New St");
    assert.ok(added);assert.equal(f.record().stops[Object.keys(f.record().stops).find(k=>f.record().stops[k].identity.value.address===added.address)].source.value,"GIS");
    assert.deepEqual(history.readRouteHistory(localStorage).pending.orderIdsByStopId[added.id],["NEW-3"]);
    assert.deepEqual(history.readRouteHistory(localStorage).activePlan,savedActive.activePlan);
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.local.readStops().find(s=>s.id===b.id).notes,"local pending");
});

test("multiple skipped generations require a contiguous overlapping tombstone chain",async()=>{
    const h=await guidedCleanupFixture();
    try{
        const old=h.remaining().find(s=>s.id==="route"),sid=h.mapping.route;
        const replacement=stop("fresh",old.address,{source:"DCFS"});
        function readd(generation){
            const tomb=h.f.record().tombstones[sid+":"+generation];
            h.f.remote([{kind:"readd",id:sid,generation,deletedRevision:tomb.deletedRevision,
                identity:{address:replacement.address,addressAliases:replacement.addressAliases},
                pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},
                label:"",source:"DCFS",notes:"fresh"}]);
        }
        h.f.remote(remoteDeletionChanges(h,[old.id]));readd(1);
        h.f.remote(remoteDeletionChanges(h,[old.id]));readd(2);
        const before=h.storage.getItem(routeHistory.STORAGE_KEY);
        h.f.snapshotTransform(s=>{delete s.record.tombstones[sid+":2"];delete s.proofs.removals.readds[sid+":2"];return s;});
        assert.equal((await h.c.resume()).code,"SYNC_DELETION_REVIEW");
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        h.f.snapshotTransform(s=>{s.record.tombstones[sid+":2"].addressKeys=["unrelated identity"];return s;});
        assert.equal((await h.c.resume()).code,"SYNC_DELETION_REVIEW");
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        h.f.snapshotTransform(null);
        assert.equal((await h.c.resume()).paused,false);
        assert.notEqual(h.remaining().find(s=>s.address===old.address).id,old.id);
        assert.equal(h.f.record().stops[sid].generation,3);
    }finally{h.restoreGlobal();}
});

test("interrupted independent workbook create before local intent retains its durable ID on retry",async()=>{
    const f=fixture(),a=stop("a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{a:sid});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),a);
    const head=(await c.inspect())[0];
    f.remote([remoteEdit(f.record(),sid,"notes","competing")]);f.online(true);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const before=f.local.readStops(),added=stop("original-import-id","300 Brand New St",{source:"GIS"});
    f.failLocal(true);
    await assert.rejects(c.withVerifiedWorkbookWrites(before,[...before,added],[added.id],()=>{throw Error("must not stage");}));
    const pending=await c.inspect();assert.equal(pending.length,2);assert.equal(pending[1].intentApplied,false);
    assert.deepEqual(pending[0],head);assert.deepEqual(f.local.readStops(),before);
    f.failLocal(false);
    const retried=stop("newly-generated-import-id",added.address,{source:"GIS"});
    const actual=await c.withVerifiedWorkbookWrites(before,[...before,retried],[retried.id],s=>s);
    assert.equal(actual.find(s=>s.address===added.address).id,added.id);
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal(actual.find(s=>s.id===a.id).notes,"pending");
    assert.equal(Object.keys(f.record().stops).length,2);
});

test("independent workbook write with a lost response replays the exact durable operation",async()=>{
    const f=fixture(),a=stop("a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{a:sid});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),a);
    const head=(await c.inspect())[0];
    f.remote([remoteEdit(f.record(),sid,"notes","competing")]);f.online(true);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const before=f.local.readStops(),added=stop("import-id","300 Brand New St",{source:"GIS"});
    f.lose(true);
    await assert.rejects(c.withVerifiedWorkbookWrites(before,[...before,added],[added.id],()=>{throw Error("must not stage");}));
    const pending=await c.inspect();assert.equal(pending.length,2);assert.equal(pending[1].receipt,null);
    assert.deepEqual(pending[0],head);assert.equal(Object.keys(f.record().stops).length,2);
    f.lose(false);
    const current=f.local.readStops();
    const actual=await f.controller().withVerifiedWorkbookWrites(current,current,[added.id],s=>s);
    assert.equal(actual.find(s=>s.address===added.address).id,added.id);
    assert.deepEqual(await c.inspect(),[head]);assert.equal(Object.keys(f.record().stops).length,2);
    const operationId=pending[1].envelope.operation.operationId;
    assert.equal(f.calls.filter(e=>e.operation.operationId===operationId).length,2);
});

test("ordinary Sync recovers the independent workbook tail without loading any later inbox",async()=>{
    const f=fixture(),a=stop("a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{a:sid});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),a);
    const head=(await c.inspect())[0];
    f.remote([remoteEdit(f.record(),sid,"notes","competing")]);f.online(true);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const before=f.local.readStops(),added=stop("import-id","300 Brand New St",{source:"GIS"});
    f.lose(true);
    await assert.rejects(c.withVerifiedWorkbookWrites(before,[...before,added],[added.id],()=>{throw Error("must not stage");}));
    const pending=await c.inspect();
    assert.equal(pending.length,2);assert.equal(pending[1].independentWorkbook,true);
    assert.deepEqual(pending[0],head);
    f.lose(false);
    const recovered=await f.controller().resume();
    assert.deepEqual(recovered,{pending:1,paused:true,code:"FIELD_CONFLICT"});
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal(f.local.readStops().find(s=>s.address===added.address).id,added.id);
    assert.equal(Object.keys(f.record().stops).length,2);
    assert.equal(f.calls.filter(e=>e.operation.operationId===pending[1].envelope.operation.operationId).length,2);
    const review=await c.reviewPending();assert.equal(review.resolvable,true);
    assert.deepEqual(await c.acceptSharedReview(review.entries[0].operationId),{rejected:true});
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.local.readStops().find(s=>s.id===a.id).notes,"competing");
    assert.equal(f.local.readStops().find(s=>s.address===added.address).id,added.id);
});

test("ordinary Sync recovers independent pre-intent failure without a current export",async()=>{
    const f=fixture(),a=stop("a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{a:sid});
    f.online(false);await c.saveStop(stop(a.id,a.address,{notes:"pending"}),a);
    const head=(await c.inspect())[0];
    f.remote([remoteEdit(f.record(),sid,"notes","competing")]);f.online(true);
    const before=f.local.readStops(),added=stop("durable-import-id","300 Brand New St",{source:"GIS"});
    f.failLocal(true);
    await assert.rejects(c.withVerifiedWorkbookWrites(before,[...before,added],[added.id],()=>{throw Error("must not stage");}));
    assert.equal((await c.inspect())[1].intentApplied,false);
    f.failLocal(false);
    const recovered=await f.controller().resume();
    assert.equal(recovered.pending,1);assert.equal(recovered.code,"FIELD_CONFLICT");
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal(f.local.readStops().find(s=>s.address===added.address).id,added.id);
    assert.equal((await c.reviewPending()).resolvable,true);
});

test("explicit workbook readd carries exact server proof and does not create a local row before acknowledgement",async()=>{
    const f=fixture(),a=stop("local-a","100 Example St",{source:"GIS"}),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid});await c.deleteStop(a);await c.resume();
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-06T13:00:00.000Z",addresses:[{address:a.address,source:"GIS",orderIds:["WO-1"]}]};
    const next=stop("new-a",a.address,{source:"GIS"}),raw=JSON.stringify(payload);
    assert.equal(await c.readdWorkbookStop(next,raw,payload.updatedAt,["WO-1"]),false);
    assert.equal((await c.inspect()).length,0);
    f.workbookEligible(true);
    assert.equal(await c.readdWorkbookStop(next,raw,payload.updatedAt,["WO-1"]),true);
    assert.equal(f.local.readStops().length,0);
    const [entry]=await c.inspect();
    assert.equal(entry.envelope.proof.workbook.digest,require("../fmr-workbook-readd-proof.js").digest(payload));
    assert.deepEqual(entry.envelope.proof.workbook.orderIds,["WO-1"]);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().stops[sid].generation,2);
    assert.notEqual(f.local.readStops()[0].id,a.id);
});

test("actual Check Workbook Route automatically restores a server-verified new assignment without an extra confirmation",async()=>{
    const f=fixture(),retired=stop("retired","100 Example St, Elk City, OK 73644"),
        kept=stop("kept","200 Example St, Elk City, OK 73644",{source:"GIS",latitude:35.4,longitude:-99.4,pinStatus:"manual"}),
        retiredServer=f.seed(retired),keptServer=f.seed(kept),c=f.controller();
    await c.initialize(f.snapshot(),{retired:retiredServer,kept:keptServer});
    await c.deleteStop(retired);assert.equal((await c.resume()).pending,0);
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8");
    const history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    let approve=false,prompts=0,authoritativeInbox;
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,workbookInboxApplying:false,
        FMRRouteConnection:{isConnected:()=>true,request:async kind=>{
            assert.equal(kind,"workbookInbox");return authoritativeInbox;
        }},jobs:f.local.readStops(),routeHistory:history.normalizeRouteHistory(null),
        routeIds:[],activeRouteSlot:"google",els:{googleDriveInboxStatus:{}},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:message=>{if(message.includes("previously deleted")){prompts++;assert.match(message,/100 Example St/);return approve;}return true;},
        renderAll(){},savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const original=f.local.writeStops;
    f.local.writeStops=next=>{const ok=original(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext(slice("async function saveSharedStopList(","\nfunction blockSharedAddressDeletion")+"\n"+
        slice("async function syncWorkbookInboxFrom(","\nasync function checkWorkbookRouteFromDrive"),context);
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:new Date().toISOString(),planningDate:"2026-12-06",addresses:[
            {address:retired.address,source:"GIS",orderIds:["100001","100002"],expectedPay:10,expectedPayComplete:true},
            {address:kept.address,source:"GIS",orderIds:["100003"]},
            {address:"300 Example St, Elk City, OK 73644",source:"DCFS",orderIds:["100004"]}]};
    payload.addresses[0].assignmentEvidence=payload.addresses[0].orderIds.map(orderId=>({
        orderId,importedAt:new Date(Date.parse(payload.updatedAt)-60000).toISOString(),
        acceptedAt:new Date(Date.parse(payload.updatedAt)-30000).toISOString()
    }));
    authoritativeInbox=payload;f.workbookEligible(true);
    const load=async()=>JSON.stringify(payload),before=f.calls.length;
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowStaleConfirmation:false}),"sync-review");
    assert.equal(prompts,0);assert.equal(f.calls.length,before);assert.equal(context.routeHistory.pending,null);
    // Background refresh still cannot re-add. The explicit check needs
    // no additional confirmation after exact server proof.
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"newer");
    assert.equal(prompts,0);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().stops[retiredServer].generation,2);
    assert.equal(f.calls[before].operation.changes[0].kind,"readd");
    assert.deepEqual(f.calls[before].proof.workbook.orderIds,["100001","100002"]);
    assert.equal(context.jobs.length,3);
    const restored=context.jobs.find(s=>s.address===retired.address);
    assert.notEqual(restored.id,retired.id);
    assert.deepEqual(context.jobs.find(s=>s.id===kept.id),kept);
    const stored=history.readRouteHistory(localStorage,new Set(context.jobs.map(s=>s.id)));
    assert.equal(stored.pending.planningDate,payload.planningDate);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[restored.id]),["100001","100002"]);
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[kept.id]),["100003"]);
    const added=context.jobs.find(s=>s.address.startsWith("300 "));
    assert.deepEqual(Array.from(stored.pending.orderIdsByStopId[added.id]),["100004"]);
    const after=f.calls.length;
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"pending");
    assert.equal(prompts,0);assert.equal(f.calls.length,after);
});

async function independentReturningFixture(){
    const f=fixture(),a=stop("blocked","1 Example St",{source:"DCFS"}),
        retired=stop("retired","100 Example St",{source:"GIS",latitude:35,longitude:-99,pinStatus:"manual",notes:"old"}),
        mapping=f.seedMany([a,retired]),c=f.controller();
    await c.initialize(f.snapshot(),mapping);
    await c.deleteStop(retired);assert.equal((await c.resume()).pending,0);
    f.online(false);await c.saveStop(stop(a.id,a.address,{...a,notes:"pending"}),a);
    f.remote([remoteEdit(f.record(),mapping.blocked,"notes","competing")]);f.online(true);
    const head=(await c.inspect())[0];
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-06T13:00:00.000Z",addresses:[{address:retired.address,source:"GIS",orderIds:["WO-1"],
            assignmentEvidence:[{orderId:"WO-1",importedAt:"2026-12-06T12:30:00.000Z",acceptedAt:"2026-12-06T12:40:00.000Z"}]}]};
    f.workbookEligible(true);
    const next=stop("import-id",retired.address,{source:"GIS"});
    const invoke=()=>c.readdWorkbookStop(next,JSON.stringify(payload),payload.updatedAt,["WO-1"],{independent:true});
    return {f,c,a,retired,mapping,head,payload,next,invoke};
}
test("independent verified readd recovers exact lost response even if the workbook later changes",async()=>{
    const {f,c,a,retired,mapping,head,invoke}=await independentReturningFixture();
    f.lose(true);
    await assert.rejects(invoke());
    const queue=await c.inspect();assert.equal(queue.length,2);
    assert.equal(queue[1].independentWorkbook,true);assert.equal(queue[1].receipt,null);
    assert.deepEqual(queue[0],head);
    assert.equal(f.record().stops[mapping.retired].generation,2);
    assert.equal(f.local.readStops().some(s=>s.address===retired.address),false);
    f.lose(false);f.workbookEligible(false);
    assert.deepEqual(await f.controller().resume(),{pending:1,paused:true,code:"FIELD_CONFLICT"});
    const restored=f.local.readStops().find(s=>s.address===retired.address);
    assert.equal(restored.id,"job_"+queue[1].envelope.operation.operationId);
    assert.equal(restored.latitude,null);assert.equal(restored.notes,"");
    assert.equal(f.local.readStops().find(s=>s.id===a.id).notes,"pending");
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal(f.calls.filter(e=>e.operation.operationId===queue[1].envelope.operation.operationId).length,2);
    const review=await c.reviewPending();assert.equal(review.resolvable,true);
    await c.acceptSharedReview(review.entries[0].operationId);
    assert.equal((await c.resume()).pending,0);
    assert.equal(f.local.readStops().find(s=>s.id===a.id).notes,"competing");
    assert.equal(f.local.readStops().find(s=>s.address===retired.address).id,restored.id);
});
test("independent readd receipt recovers after local write but before durable baseline commit",async()=>{
    const {f,c,retired,mapping,head,invoke}=await independentReturningFixture();
    f.failCommit(true);
    await assert.rejects(invoke());
    const queue=await c.inspect();assert.equal(queue.length,2);assert.ok(queue[1].receipt);
    const row=f.local.readStops().find(s=>s.address===retired.address);
    assert.equal(row.id,"job_"+queue[1].envelope.operation.operationId);
    f.failCommit(false);
    assert.deepEqual(await f.controller().resume(),{pending:1,paused:true,code:"FIELD_CONFLICT"});
    assert.deepEqual(await c.inspect(),[head]);
    assert.deepEqual(f.local.readStops().filter(s=>s.address===retired.address),[row]);
    assert.equal(f.record().stops[mapping.retired].generation,2);
    assert.equal(f.calls.filter(e=>e.operation.operationId===queue[1].envelope.operation.operationId).length,1);
});
test("definitive freshness rejection retires only the independent non-mutating readd intent",async()=>{
    const {f,c,retired,mapping,head,invoke}=await independentReturningFixture();
    const before=f.local.readStops();
    f.rejectWorkbook(true);
    assert.equal(await invoke(),false);
    assert.deepEqual(f.local.readStops(),before);
    assert.equal(f.record().stops[mapping.retired],undefined);
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal((await c.reviewPending()).resolvable,true);
    assert.ok(!f.local.readStops().some(s=>s.address===retired.address));
});
test("independent readd refuses overlapping pending identity and unknown local projection",async()=>{
    const {f,c,a,retired,head,invoke}=await independentReturningFixture();
    // A pending local identity may claim the same exact alias; do not
    // restore merely because the original queued head is a field edit.
    f.local.writeStops([stop(a.id,a.address,{...a,notes:"pending",addressAliases:[retired.address]})]);
    const before=f.calls.length;
    await assert.rejects(invoke());
    assert.equal(f.calls.length,before);
    assert.deepEqual(await c.inspect(),[head]);
    f.local.writeStops([stop(a.id,a.address,{...a,notes:"pending"})]);
    f.protect(true);
    await assert.rejects(invoke());
    assert.deepEqual(await c.inspect(),[head]);
    assert.equal(f.calls.length,before);
});
test("actual explicit workbook check stages a verified returning address and new address during a disjoint conflict",async()=>{
    const {f,c,a,retired,mapping,head,payload}=await independentReturningFixture();
    const keep=stop("keep","200 Example St",{source:"GIS",latitude:35.4,longitude:-99.4,pinStatus:"manual"});
    // Add a canonical live reference through the normal independent create
    // path first, with the rejected note still awaiting review.
    const before=f.local.readStops();
    await c.withVerifiedWorkbookWrites(before,[...before,keep],[keep.id],()=>true);
    const vm=require("node:vm"),source=readFileSync(require.resolve("../app.js"),"utf8"),
        history=require("../route-history.js"),inbox=require("../inbox.js"),corrections=require("../address-corrections.js");
    const values=new Map(),localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v))};
    const ids=new Set([a.id,keep.id]),oldTime="2026-12-01T12:00:00.000Z";
    const active=history.startPendingRoute(history.stageWorkbookRoute(history.normalizeRouteHistory(null),
        [keep.id],oldTime,ids,{[keep.id]:["OLD-1"]},null,"2026-12-01").history,ids,
        {routeDate:"2026-12-01",departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"}).history;
    const saved=history.writeRouteHistory(localStorage,active,ids),rawBefore=localStorage.getItem(history.STORAGE_KEY);
    let authoritativeInbox={...payload,planningDate:"2026-12-06",addresses:[...payload.addresses,
        {address:keep.address,source:"GIS",orderIds:["WO-2"]},{address:"300 New St",source:"DCFS",orderIds:["WO-3"]}]};
    const context={...history,...inbox,...corrections,localStorage,sharedAddressController:c,driveInboxSyncPromise:null,
        // Model the fixed export day with the real date gate; CI may run on a later day or in another time zone.
        isAddressInboxExportedToday:value=>inbox.isAddressInboxExportedToday(value,new Date(payload.updatedAt)),
        workbookInboxApplying:false,FMRRouteConnection:{isConnected:()=>true,request:async kind=>{
            assert.equal(kind,"workbookInbox");return authoritativeInbox;
        }},jobs:f.local.readStops(),routeHistory:saved,routeIds:saved.google?.routeIds.slice()||[],activeRouteSlot:"google",
        els:{googleDriveInboxStatus:{}},routeProjectionBusyReason:()=>null,FMRRouteHistory:history,renderNewRouteAvailable(){},
        loadPermanentAddressCorrections:async()=>corrections.createCorrectionRecord([],new Date(0)),
        confirm:msg=>{assert.ok(!msg.includes("previously deleted"));return true;},renderAll(){},
        savedJobIds:()=>new Set(context.jobs.map(s=>s.id)),streetCorrectionRecord:null};
    const write=f.local.writeStops;
    f.local.writeStops=next=>{const ok=write(next);if(ok)context.jobs=f.local.readStops();return ok;};
    const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    vm.runInNewContext(slice("async function saveSharedStopList(","\nfunction blockSharedAddressDeletion")+"\n"+
        slice("async function syncWorkbookInboxFrom(","\nasync function checkWorkbookRouteFromDrive"),context);
    const load=async()=>JSON.stringify(authoritativeInbox);
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowStaleConfirmation:false}),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),rawBefore);
    assert.equal(f.record().stops[mapping.retired],undefined);
    f.workbookEligible(false);
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"sync-review");
    assert.equal(localStorage.getItem(history.STORAGE_KEY),rawBefore);
    f.workbookEligible(true);
    assert.equal(await context.syncWorkbookInboxFrom(load,{allowDeletedReaddConfirmation:true}),"newer");
    const restored=context.jobs.find(s=>s.address===retired.address),added=context.jobs.find(s=>s.address==="300 New St");
    assert.notEqual(restored.id,retired.id);assert.equal(restored.notes,"");assert.equal(restored.latitude,null);
    assert.equal(f.record().stops[mapping.retired].generation,2);
    assert.deepEqual(context.jobs.find(s=>s.id===keep.id),keep);
    assert.deepEqual(await c.inspect(),[head]);
    const after=history.readRouteHistory(localStorage);
    assert.deepEqual(after.activePlan,saved.activePlan);
    assert.deepEqual(after.pending.routeIds,[restored.id,keep.id,added.id]);
    assert.deepEqual(after.pending.orderIdsByStopId,{[restored.id]:["WO-1"],[keep.id]:["WO-2"],[added.id]:["WO-3"]});
    assert.equal(after.pending.planningDate,"2026-12-06");
    assert.equal(f.local.readStops().find(s=>s.id===a.id).notes,"pending");
});

test("independent proof-bearing readd refuses unverified receipt generation and preserves both durable operations",async()=>{
    const {f,c,retired,mapping,head,invoke}=await independentReturningFixture();
    f.lose(true);await assert.rejects(invoke());f.lose(false);
    const pending=await c.inspect(),before=f.local.readStops();
    // Target changed after canonical readd. A later generation may not
    // be silently substituted for the exact receipt.
    f.remote([{kind:"delete",id:mapping.retired,generation:2,
        baseRecordRevision:f.record().revision}]);
    const result=await f.controller().resume();
    assert.equal(result.paused,true);
    assert.deepEqual(f.local.readStops(),before);
    assert.deepEqual(await c.inspect(),pending);
    assert.deepEqual(pending[0],head);
    assert.ok(!f.local.readStops().some(s=>s.address===retired.address));
});

test("route mapping reuses approved generations; pending edits and remote removal block mapping",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":sid});
    const read=online=>c.withVerifiedRouteMapping({online},v=>v);
    const m=await read(true);
    assert.deepEqual(m,{workspaceEpoch:f.record().epoch,references:[{localId:a.id,serverId:sid,generation:1}]});
    f.online(false);
    assert.deepEqual(await read(false),m);
    await assert.rejects(read(true),{code:"SYNC_ROUTE_REVIEW"});
    await c.saveStop(stop(a.id,a.address,{notes:"offline work"}),a);
    await assert.rejects(read(false),{code:"SYNC_PENDING_REVIEW"});
    f.online(true);await c.resume();
    assert.deepEqual(await read(true),m);
    f.remote([{kind:"delete",id:sid,generation:1,baseRecordRevision:f.record().revision}]);
    await assert.rejects(read(true));
    assert.equal(f.local.readStops()[0].id,a.id);
});
test("offline route capture maps only exact queued same-generation location corrections",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const sid=f.seed(a),bid=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid,[b.id]:bid});
    const mapping=await c.withVerifiedRouteMapping({online:true},v=>v);
    f.online(false);
    const corrected=stop(a.id,a.address,{latitude:35.1,longitude:-99.1,pinStatus:"manual"});
    await c.saveStop(corrected,a);
    const pending=await c.inspect();
    const read=()=>c.withVerifiedRouteMapping({online:false,allowLocationPending:true},v=>v);
    await assert.rejects(c.withVerifiedRouteMapping({online:false},v=>v),{code:"SYNC_PENDING_REVIEW"});
    assert.deepEqual(await read(),mapping);
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.calls.length,0);
    f.local.writeStops([stop(a.id,a.address,{...corrected,latitude:36}),b]);
    await assert.rejects(read(),{code:"SYNC_ROUTE_REVIEW"});
    f.local.writeStops([corrected,b]);
    f.online(true);
    assert.equal((await c.resume()).pending,0);
    assert.deepEqual(await c.withVerifiedRouteMapping({online:true},v=>v),mapping);
    assert.equal(f.local.readStops()[0].latitude,35.1);
});
test("unified route mapping isolates exact pending display-only edit without touching its queue",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const sid=f.seed(a),bid=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid,[b.id]:bid});
    f.online(false);
    await c.saveStop(stop(a.id,a.address,{notes:"local note"}),a);
    const pending=await c.inspect();
    f.remote([remoteEdit(f.record(),sid,"notes","remote note")]);
    f.online(true);
    assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const calls=f.calls.length;
    await assert.rejects(c.withVerifiedRouteMapping({online:true},v=>v),{code:"SYNC_PENDING_REVIEW"});
    const mapping=await c.withVerifiedRouteMapping({online:true,allowDisplayPending:true},v=>v);
    assert.equal(mapping.references.length,2);
    assert.ok(mapping.references.some(r=>r.localId===b.id&&r.serverId===bid));
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.calls.length,calls);
    assert.equal(f.local.readStops()[0].notes,"local note");
    // A route-sensitive remote change still stops mapping.
    f.remote([remoteEdit(f.record(),bid,"source","GIS")]);
    await assert.rejects(c.withVerifiedRouteMapping({online:true,allowDisplayPending:true},v=>v),{code:"SYNC_ROUTE_REVIEW"});
    assert.deepEqual(await c.inspect(),pending);
    // The unified subset excludes the disputed route-sensitive row. A
    // consumer must still prove EVERY referenced stop in its own payload.
    const subset=await c.withVerifiedRouteMapping({
        online:true,allowDisplayPending:true,allowUnrelated:true
    },(mapping,evidence)=>({mapping,evidence}));
    assert.deepEqual(subset.mapping.references,[{localId:a.id,serverId:sid,generation:1}]);
    assert.deepEqual(subset.evidence.retired,[]);
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.calls.length,calls);
});

test("isolated route mapping excludes a verified skipped generation without retiring or remapping local work",async()=>{
    const h=await guidedCleanupFixture({fourGigs:true});
    try{
        const old=h.remaining().find(s=>s.id==="route"),sid=h.mapping.route;
        const keep=h.remaining().find(s=>s.id==="keep"),kid=h.mapping.keep;
        const before=h.storage.getItem(routeHistory.STORAGE_KEY),previous=h.savedGigs(),local=h.remaining();
        const other=await h.f.otherDevice(h.mapping);
        await other.controller.deleteStop(other.local.readStops().find(s=>s.id==="other-route"));
        assert.equal((await other.controller.resume()).pending,0);
        await other.controller.readdStop(stop("new-route",old.address,{source:"DCFS",notes:"new generation"}));
        assert.equal((await other.controller.resume()).pending,0);
        h.f.remote([remoteEdit(h.f.record(),kid,"notes","remote display only")]);
        const pending=await h.c.inspect(),calls=h.f.calls.length;
        const read=()=>h.c.withVerifiedRouteMapping({online:true,allowUnrelated:true},(mapping,evidence)=>({mapping,evidence}));
        await assert.rejects(h.c.withVerifiedRouteMapping({online:true},v=>v),{code:"SYNC_DELETION_REVIEW"});
        const isolated=await read();
        assert.ok(isolated.mapping.references.some(r=>r.localId===keep.id&&r.serverId===kid));
        assert.ok(!isolated.mapping.references.some(r=>r.serverId===sid));
        assert.ok(isolated.evidence.retired.some(t=>t.serverId===sid&&t.generation===1));
        assert.deepEqual(h.remaining(),local);
        assert.deepEqual(h.savedGigs(),previous);
        assert.equal(h.storage.getItem(routeHistory.STORAGE_KEY),before);
        assert.deepEqual(await h.c.inspect(),pending);
        assert.equal(h.f.calls.length,calls);
        h.f.snapshotTransform(s=>{delete s.record.tombstones[sid+":1"];delete s.proofs.removals.readds[sid+":1"];return s;});
        await assert.rejects(read(),{code:"SYNC_DELETION_REVIEW"});
        h.f.snapshotTransform(null);
        assert.equal((await h.c.resume({incomingOnly:true})).paused,false);
        const fresh=h.remaining().find(s=>s.address===old.address);
        assert.notEqual(fresh.id,old.id);
        const after=await read();
        assert.ok(after.mapping.references.some(r=>r.localId===fresh.id&&r.serverId===sid&&r.generation===2));
        assert.ok(!after.mapping.references.some(r=>r.localId===old.id));
        assert.ok(!h.savedGigs().some(g=>g.stopId===old.id||g.stopId===fresh.id));
        assert.deepEqual(h.library.readManualWork(h.storage),h.originalLibrary);
    }finally{h.restoreGlobal();}
});

test("isolated route mapping permits only a confirmed unrelated pin or identity field conflict",async()=>{
    for(const field of ["pin","identity"]){
        const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
        const aid=f.seed(a),bid=f.seed(b),c=f.controller();
        await c.initialize(f.snapshot(),{[a.id]:aid,[b.id]:bid});
        const localEdit=field==="pin"?stop(a.id,a.address,{latitude:35.1,longitude:-99.1,pinStatus:"manual"}):
            stop(a.id,"3 Example St",{addressAliases:[a.address,"4 Example St"]});
        const sharedValue=field==="pin"?{latitude:35.2,longitude:-99.2,placeId:"",pinStatus:"manual"}:
            {address:"4 Example St",addressAliases:[a.address]};
        const read=(controller=c,options={online:true,allowDisplayPending:true,allowUnrelated:true})=>
            controller.withVerifiedRouteMapping(options,m=>m);
        f.online(false);await c.saveStop(localEdit,a);
        const pending=await c.inspect(),local=f.local.readStops();
        f.remote([remoteEdit(f.record(),aid,field,sharedValue)]);
        f.online(true);
        // A pending row with no receipt is not proof of rejection.
        await assert.rejects(read(),{code:"SYNC_PENDING_REVIEW"});
        assert.equal((await c.resume()).code,"FIELD_CONFLICT");
        const calls=f.calls.length,record=f.record(),rows=structuredClone([...f.rows]);
        await assert.rejects(read(c,{online:true,allowDisplayPending:true}),{code:"SYNC_PENDING_REVIEW"});
        const map=await read();
        assert.deepEqual(map.references,[{localId:b.id,serverId:bid,generation:1}]);
        const device=require("../fmr-device-route-sync.js");
        const history=id=>routeHistory.stageWorkbookRoute(routeHistory.normalizeRouteHistory(null),[id],
            "2026-12-09T12:00:00Z",new Set([a.id,b.id]),{[id]:["WO-"+id]},null,"2026-12-09").history;
        const target=device.toCanonical(history(b.id),map);
        assert.deepEqual(target.history.pending.routeIds,[bid]);
        assert.deepEqual(target.history.pending.orderIdsByStopId,{[bid]:["WO-"+b.id]});
        assert.throws(()=>device.toCanonical(history(a.id),map),{code:"ROUTE_DEVICE_MAPPING"});
        const gig=id=>require("../gig-contract.js").normalizeGig({id:"gig-1",stopId:id},
            {now:"2026-12-09T12:00:00.000Z"});
        const intent=id=>({kind:"create",id:"gig-1",before:null,after:{gig:gig(id),generation:1},observedRevision:0});
        assert.equal(device.toCanonicalGigIntent(intent(b.id),map).after.gig.stopId,bid);
        assert.throws(()=>device.toCanonicalGigIntent(intent(a.id),map),{code:"ROUTE_DEVICE_GENERATION"});
        assert.deepEqual(await c.inspect(),pending);
        assert.deepEqual(f.local.readStops(),local);
        assert.deepEqual(f.record(),record);assert.deepEqual([...f.rows],rows);assert.equal(f.calls.length,calls);
        await assert.rejects(read(f.controller()),{code:"SYNC_PENDING_REVIEW"});
        f.online(false);await assert.rejects(read(c,{online:false,allowDisplayPending:true,allowUnrelated:true}),{code:"SYNC_PENDING_REVIEW"});
        f.online(true);
        f.local.writeStops([localEdit,stop(b.id,b.address,{notes:"unexpected local change"})]);
        await assert.rejects(read(),{code:"SYNC_ROUTE_REVIEW"});
        f.local.writeStops(local);
        f.snapshotTransform(s=>{f.local.writeStops([localEdit,stop(b.id,b.address,{label:"during read"})]);return s;});
        await assert.rejects(read(),{code:"SYNC_ROUTE_REVIEW"});
        f.snapshotTransform(null);f.local.writeStops(local);
        const baselineKey=[...f.rows.keys()].find(k=>k.startsWith("address-baseline:"));
        const baseline=structuredClone(f.rows.get(baselineKey));
        f.rows.set(baselineKey,{...baseline,journal:{interrupted:true}});
        await assert.rejects(read(),{code:"SYNC_ROUTE_REVIEW"});
        f.rows.set(baselineKey,baseline);
        f.remote([remoteHome(f.record(),"Remote Home")]);
        await assert.rejects(read(),{code:"SYNC_ROUTE_REVIEW"});
        assert.deepEqual(await c.inspect(),pending);assert.equal(f.calls.length,calls);
    }
});

test("isolated route mapping refuses uncertain pin dispatch and overlapping queued work",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const aid=f.seed(a),bid=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:aid,[b.id]:bid});
    const pin=stop(a.id,a.address,{latitude:35.1,longitude:-99.1,pinStatus:"manual"});
    await c.saveStop(pin,a);
    f.lose(true);assert.equal((await c.resume()).code,"SYNC_UNCONFIRMED");
    f.lose(false);
    const pending=await c.inspect(),calls=f.calls.length;
    const read=()=>c.withVerifiedRouteMapping({online:true,allowDisplayPending:true,allowUnrelated:true},
        ()=>assert.fail("unconfirmed mapping"));
    await assert.rejects(read(),{code:"SYNC_PENDING_REVIEW"});
    assert.deepEqual(await c.inspect(),pending);assert.equal(f.calls.length,calls);
    await c.resume();
    f.online(false);
    const edited=stop(a.id,a.address,{...pin,latitude:35.2});
    await c.saveStop(edited,pin);
    await c.saveStop(stop(b.id,b.address,{notes:"queued other edit"}),b);
    f.remote([remoteEdit(f.record(),aid,"pin",{latitude:35.3,longitude:-99.1,placeId:"",pinStatus:"manual"})]);
    f.online(true);assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    await assert.rejects(read(),{code:"SYNC_PENDING_REVIEW"});
    assert.equal((await c.inspect()).length,2);
});

test("confirmed route isolation refuses overlapping aliases and a retired disputed generation",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St"),d=stop("local-d","5 Example St");
    const aid=f.seed(a),bid=f.seed(b),did=f.seed(d),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:aid,[b.id]:bid,[d.id]:did});
    const localEdit=stop(a.id,a.address,{addressAliases:["3 Example St"],latitude:35.1,longitude:-99.1,pinStatus:"manual"});
    f.online(false);await c.saveStop(localEdit,a);
    f.remote([remoteEdit(f.record(),bid,"identity",{address:"3 Example St",addressAliases:[b.address]})]);
    f.remote([remoteEdit(f.record(),aid,"pin",{latitude:35.2,longitude:-99.2,placeId:"",pinStatus:"manual"})]);
    f.online(true);assert.equal((await c.resume()).code,"FIELD_CONFLICT");
    const pending=await c.inspect(),calls=f.calls.length,local=f.local.readStops();
    const read=()=>c.withVerifiedRouteMapping({online:true,allowDisplayPending:true,allowUnrelated:true},m=>m);
    assert.deepEqual((await read()).references,[{localId:d.id,serverId:did,generation:1}]);
    const device=require("../fmr-device-route-sync.js");
    const empty={history:routeHistory.normalizeRouteHistory(null),generations:{},work:{gigs:[],planning:[]}};
    const gig=require("../gig-contract.js").normalizeGig({id:"independent",stopId:aid},{now:"2026-12-09T12:00:00.000Z"});
    const map=await read();
    assert.throws(()=>device.toLocalState({...empty,independentGigs:[{gig,generation:1}]},map),
        {code:"ROUTE_DEVICE_GENERATION"});
    f.remote([{kind:"delete",id:aid,generation:1,baseRecordRevision:f.record().revision}]);
    await assert.rejects(read());
    assert.deepEqual(await c.inspect(),pending);assert.deepEqual(f.local.readStops(),local);
    assert.equal(f.calls.length,calls);
});

test("confirmed ordinary address receipt releases route mapping after an interrupted read without projecting or reposting",async()=>{
    const f=fixture(),c=f.controller();
    const stops=Array.from({length:17},(_,i)=>stop("stop-"+i,(100+i)+" Example St"));
    const mapping=f.seedMany(stops);
    await c.initialize(f.snapshot(),mapping);
    const changed=stops.slice(0,4).map((s,i)=>({...s,addressAliases:[(200+i)+" Alias St"]}));
    await c.saveStops([...changed,...stops.slice(4)],stops);
    f.snapshotTransform(()=>{throw Object.assign(Error("read busy"),{code:"SHARED_RECORD_CHANGED",statusCode:409});});
    assert.equal((await c.resume()).paused,true);
    const pending=await c.inspect();
    assert.equal(pending.length,1);assert.ok(pending[0].receipt);
    assert.equal(f.calls.length,1);
    f.snapshotTransform(null);
    await assert.rejects(c.withVerifiedRouteMapping({online:true,allowDisplayPending:true,allowUnrelated:true},()=>assert.fail("blocked mapping")),{code:"SYNC_PENDING_REVIEW"});
    const original=f.local.readStops(),refs=structuredClone(f.references),remote=structuredClone(f.record());
    f.protect(true);
    const result=await c.reconcileConfirmedAddressReceipt();
    assert.equal(result.applied,true);assert.equal(result.pending,0);
    assert.deepEqual(await c.inspect(),[]);
    assert.deepEqual(f.local.readStops(),original);assert.deepEqual(f.references,refs);
    assert.deepEqual(f.record(),remote);assert.equal(f.calls.length,1);assert.equal(f.projections.length,0);
    await c.withVerifiedRouteMapping({online:true,allowDisplayPending:true,allowUnrelated:true},m=>{
        assert.equal(m.references.length,17);
        assert.deepEqual(new Set(m.references.map(r=>r.localId)),new Set(stops.map(s=>s.id)));
    });
});

async function equivalentMixedFixture(){
    const f=fixture(),c=f.controller();
    const original=Array.from({length:9},(_,i)=>stop("old-"+i,(100+i)+" Example St"));
    const mapping=f.seedMany(original);
    await c.initialize(f.snapshot(),mapping);
    const edited=original.map((s,i)=>i<7?stop(s.id,s.address,{addressAliases:[(200+i)+" Alias St"]}):s);
    const added=Array.from({length:8},(_,i)=>stop("new-"+i,(300+i)+" Example St"));
    const intended=[...edited,...added];
    await c.saveStops(intended,original);
    const [pending]=await c.inspect();
    assert.equal(pending.receipt,null);
    assert.equal(pending.envelope.operation.changes.filter(c=>c.kind==="edit").length,7);
    assert.equal(pending.envelope.operation.changes.filter(c=>c.kind==="create").length,8);
    return {f,c,original,intended,pending};
}
test("PR354 equivalent mixed workbook address operation obtains its own receipt behind route fence",async()=>{
    const {f,c,intended,pending}=await equivalentMixedFixture();
    f.remote(pending.envelope.operation.changes.map(c=>structuredClone(c)));
    const revision=f.record().revision,remoteStops=structuredClone(f.record().stops);
    f.protect(true);
    await assert.rejects(c.withVerifiedRouteMapping({online:true,allowUnrelated:true,allowDisplayPending:true},()=>assert.fail("pending mapping")),{code:"SYNC_PENDING_REVIEW"});
    const recovered=await f.controller().reconcileConfirmedAddressReceipt();
    assert.equal(recovered.applied,true,JSON.stringify(recovered));
    assert.equal(recovered.pending,0);
    assert.deepEqual(f.calls,[pending.envelope]);
    assert.equal(f.record().revision,revision);
    assert.deepEqual(f.record().stops,remoteStops);
    assert.deepEqual(f.local.readStops(),intended);
    assert.equal(f.projections.length,0);
    assert.deepEqual(await c.inspect(),[]);
    const verified=await c.withVerifiedRouteMapping({online:true,allowUnrelated:true,allowDisplayPending:true},m=>m);
    assert.equal(verified.references.length,intended.length);
    assert.equal(new Set(verified.references.map(r=>r.serverId)).size,intended.length);
});

test("PR354 equivalent mixed receipt does not depend on unrelated shared address or Home changes",async()=>{
    const {f,c,pending,intended}=await equivalentMixedFixture();
    f.remote(structuredClone(pending.envelope.operation.changes));
    const unrelated=Object.values(f.record().stops).find(r=>r.identity.value.address==="108 Example St");
    f.remote([remoteEdit(f.record(),unrelated.id,"pin",{latitude:35.2,longitude:-99.3,
        placeId:"",pinStatus:"manual"})]);
    f.remote([{kind:"create",localId:"unrelated-new",identity:{address:"900 Other Example St",addressAliases:[]},
        pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"",notes:""}]);
    const home={identity:{address:"Other Home",addressAliases:[]},
        pin:{latitude:35.3,longitude:-99.4,placeId:"",pinStatus:"manual"}};
    f.remote([{kind:"private",field:"home",baseFieldRevision:f.record().ownerPrivate.home.revision,value:home}]);
    const remote=structuredClone(f.record()),local=f.local.readStops();
    f.protect(true);
    const result=await c.reconcileConfirmedAddressReceipt();
    assert.equal(result.applied,true,JSON.stringify(result));
    assert.equal(result.pending,0);
    assert.deepEqual(f.calls,[pending.envelope]);
    assert.deepEqual(f.local.readStops(),local);
    assert.deepEqual(f.record().stops,remote.stops);
    assert.equal(f.record().revision,remote.revision);
    assert.equal(f.projections.length,0);assert.equal(f.local.readHome(),null);
    const mapping=await c.withVerifiedRouteMapping({online:true,allowUnrelated:true,allowDisplayPending:true},m=>m);
    assert.equal(mapping.references.length,intended.length-1);
    assert.ok(!mapping.references.some(r=>r.serverId===unrelated.id));
    f.protect(false);
    assert.equal((await c.resume()).paused,false);
    assert.equal(f.local.readStops().length,intended.length+1);
    assert.equal(f.local.readHome().address,"Other Home");
    assert.equal(f.local.readStops().find(s=>s.address==="108 Example St").pinStatus,"manual");
});

test("PR354 mixed receipt recovery refuses missing rows, unequal pins, local drift and retired generations",async()=>{
    for(const mode of ["missing","pin","local","generation"]){
        const {f,c,pending,intended}=await equivalentMixedFixture();
        const changes=structuredClone(pending.envelope.operation.changes);
        const create=changes.find(c=>c.kind==="create");
        if(mode==="pin")create.pin={latitude:35.2,longitude:-99.2,placeId:"",pinStatus:"manual"};
        f.remote(mode==="missing"?changes.filter(c=>c!==create):changes);
        if(mode==="local")f.local.writeStops(intended.map((s,i)=>i===0?{...s,notes:"new local work"}:s));
        if(mode==="generation"){
            const row=Object.values(f.record().stops).find(r=>r.identity.value.address===create.identity.address);
            f.remote([{kind:"delete",id:row.id,generation:1,baseRecordRevision:Math.max(
                ...["identity","pin","label","source","notes"].map(k=>row[k].revision))}]);
            const tomb=f.record().tombstones[row.id+":1"];
            f.remote([{kind:"readd",id:row.id,generation:1,deletedRevision:tomb.deletedRevision,
                ...Object.fromEntries(["identity","pin","label","source","notes"].map(k=>[k,create[k]]))}]);
        }
        f.protect(true);
        const local=f.local.readStops(),before=structuredClone(f.record());
        const result=await c.reconcileConfirmedAddressReceipt();
        assert.equal(result.applied,false,mode);
        assert.deepEqual(await c.inspect(),[pending],mode);
        assert.deepEqual(f.local.readStops(),local,mode);
        assert.deepEqual(f.record(),before,mode);
        assert.equal(f.calls.length,0,mode);
    }
});

test("PR354 equivalent mixed operation retains exact intent after lost replay receipt",async()=>{
    const {f,c,pending,intended}=await equivalentMixedFixture();
    f.remote(structuredClone(pending.envelope.operation.changes));
    f.protect(true);f.lose(true);
    assert.equal((await c.reconcileConfirmedAddressReceipt()).paused,true);
    assert.deepEqual(await c.inspect(),[pending]);
    f.lose(false);
    const result=await f.controller().reconcileConfirmedAddressReceipt();
    assert.equal(result.applied,true,JSON.stringify(result));
    assert.deepEqual(f.calls,[pending.envelope,pending.envelope]);
    assert.deepEqual(f.local.readStops(),intended);
    assert.deepEqual(await c.inspect(),[]);
});

test("quiet unchanged address pass reuses one recovered baseline and performs no projection or writes",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),b=stop("local-b","2 Example St");
    const mapping={"local-a":f.seed(a),"local-b":f.seed(b)},c=f.controller();
    await c.initialize(f.snapshot(),mapping);
    const counts=f.counts(),before=f.local.readStops();
    assert.deepEqual(await c.resume({incomingOnly:true}),{pending:0,paused:false,projected:false});
    assert.deepEqual(f.counts(),{baselineReads:counts.baselineReads+1,
        baselineWrites:counts.baselineWrites,snapshotReads:counts.snapshotReads+1});
    assert.deepEqual(f.local.readStops(),before);
    assert.deepEqual(f.projections,[]);
    assert.deepEqual(f.calls,[]);
    // A normal sending pass must still refresh after queue processing.
    const later=f.counts();
    await c.resume();
    assert.ok(f.counts().baselineReads>=later.baselineReads+2);
});

test("quiet unchanged revision still rejects altered remote bytes and unexpected local edits",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.snapshotTransform(s=>{s.record.stops[server].notes.value="different bytes";return s;});
    assert.equal((await c.resume({incomingOnly:true})).code,"SYNC_SNAPSHOT_CONFLICT");
    f.snapshotTransform(null);
    f.local.writeStops([stop("local-a","1 Example St",{notes:"unsaved"})]);
    assert.equal((await c.resume({incomingOnly:true})).code,"SYNC_LOCAL_CONFLICT");
    assert.equal(f.local.readStops()[0].notes,"unsaved");
    assert.deepEqual(f.calls,[]);
});

test("quiet same-revision pass still projects a locally incomplete acknowledged snapshot",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    f.remote([remoteEdit(f.record(),server,"notes","received")]);
    const key=[...f.rows.keys()].find(k=>k.startsWith("address-baseline:"));
    const row=f.rows.get(key);
    // A stored receipt can advance the snapshot before unrelated remote
    // fields have been applied. The fast path must not hide that work.
    f.rows.set(key,{...row,snapshot:f.snapshot()});
    assert.equal((await c.resume({incomingOnly:true})).projected,true);
    assert.equal(f.local.readStops()[0].notes,"received");
    assert.equal(f.projections.length,1);
    assert.deepEqual(f.calls,[]);
});

test("quiet unchanged record retains new proof bytes without rewriting local addresses",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    const counts=f.counts();
    f.snapshotTransform(s=>{s.proofs.root="b".repeat(64);return s;});
    assert.equal((await c.resume({incomingOnly:true})).projected,false);
    const key=[...f.rows.keys()].find(k=>k.startsWith("address-baseline:"));
    assert.equal(f.rows.get(key).snapshot.proofs.root,"b".repeat(64));
    assert.equal(f.counts().baselineWrites,counts.baselineWrites+1);
    assert.equal(f.projections.length,0);
});

test("paired mapping uses fresh read only for empty online queue; pending and offline retain original paths",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St"),server=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{"local-a":server});
    let paired=0;
    const options={online:true,allowUnrelated:true,allowDisplayPending:true,readFresh:async()=>{paired++;return f.snapshot();}};
    const before=f.counts().snapshotReads;
    const m=await c.withVerifiedRouteMapping(options,m=>m);
    assert.deepEqual(m.references,[{localId:"local-a",serverId:server,generation:1}]);
    assert.equal(paired,1);assert.equal(f.counts().snapshotReads,before);
    await c.saveStop(stop(a.id,a.address,{notes:"pending local note"}),a);
    const previous=f.counts().snapshotReads;
    await c.withVerifiedRouteMapping(options,m=>m);
    assert.equal(paired,1);assert.equal(f.counts().snapshotReads,previous+1);
    await c.resume();
    const reads=f.counts().snapshotReads;
    f.online(false);
    await c.withVerifiedRouteMapping({...options,online:false},m=>m);
    assert.equal(paired,1);assert.equal(f.counts().snapshotReads,reads);
});


test("incoming route recovery pulls new addresses without publishing pending work or changing protected inputs",async()=>{
    const f=fixture(),a=stop("local-a","1 Example St",{latitude:35,longitude:-99,pinStatus:"manual"});
    const sid=f.seed(a),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid});
    const pull=()=>c.resume({incomingOnly:true,recoveryPrerequisitesOnly:true});
    const baseline=()=>[...f.rows].find(([key])=>key.startsWith("address-baseline:"))[1];
    const original=f.local.readStops();
    const remoteNew={kind:"create",localId:"new-remote",identity:{address:"2 Example St",addressAliases:[]},
        pin:{latitude:35.1,longitude:-99.1,placeId:"",pinStatus:"manual"},label:"",source:"GIS",notes:""};
    f.remote([remoteNew]);
    // A normal address projection is permitted to invalidate protected
    // timing. A fenced recovery pull may not use that allowance.
    f.remote([remoteEdit(f.record(),sid,"pin",{latitude:35.2,longitude:-99.2,placeId:"",pinStatus:"manual"})]);
    f.local.canProject=projection=>
        !projection.changedLocalIds.includes(a.id)||
        (projection.verifiedPinOnlyIds??[]).includes(a.id);
    const blocked=await pull();
    assert.equal(blocked.code,"SYNC_ROUTE_REVIEW");
    assert.equal(blocked.paused,true);
    assert.deepEqual(f.local.readStops(),original);
    assert.equal(baseline().journal,null);
    assert.equal(f.calls.length,0);

    // Once the protected input is independently safe, ordinary verified
    // address projection supplies the missing route identity.
    f.local.canProject=()=>true;
    f.failCommit(true);
    const interrupted=await pull();
    assert.equal(interrupted.paused,true);
    assert.ok(baseline().journal);
    f.failCommit(false);
    const recovered=await pull();
    assert.equal(recovered.paused,false);
    assert.equal(baseline().journal,null);
    assert.equal(f.local.readStops().length,2);
    const created=f.local.readStops().find(v=>v.address==="2 Example St");
    assert.equal(created.pinStatus,"manual");
    assert.equal(created.latitude,35.1);
    assert.equal(f.calls.length,0);

    // The new mode is receiving only, even when the device has a queue.
    f.online(false);
    const current=f.local.readStops().find(v=>v.id===a.id);
    await c.saveStop(stop(a.id,a.address,{...current,notes:"pending note"}),current);
    const pending=await c.inspect();
    f.online(true);
    assert.equal((await pull()).pending,1);
    assert.deepEqual(await c.inspect(),pending);
    assert.equal(f.calls.length,0);
});

test("incoming route recovery accepts verified retirement or private Home change",async()=>{
    for(const mode of ["retirement","home"]){
        const f=fixture(),a=stop("local-a","1 Example St"),sid=f.seed(a),c=f.controller();
        await c.initialize(f.snapshot(),{[a.id]:sid});
        if(mode==="retirement")f.remote([{kind:"delete",id:sid,generation:1,baseRecordRevision:f.record().revision}]);
        else f.remote([{kind:"private",field:"home",baseFieldRevision:f.record().ownerPrivate.home.revision,
            value:{identity:{address:"New Home",addressAliases:[]},
                pin:{latitude:35,longitude:-99,pinStatus:"manual",placeId:""}}}]);
        const result=await c.resume({incomingOnly:true,recoveryPrerequisitesOnly:true});
        assert.equal(result.paused,false,mode);
        assert.equal(f.local.readStops().length,mode==="retirement"?0:1);
        assert.equal(Boolean(f.local.readHome()),mode==="home");
        assert.equal([...f.rows].find(([key])=>key.startsWith("address-baseline:"))[1].journal,null);
        assert.equal(f.calls.length,0);
    }
});

test("deleted duplicate aliases do not strand a surviving property's mixed workbook address batch",async()=>{
    const f=fixture(),raw="10 SWH Ave, Test, OK 00000",alt="10 S WH Ave, Test, OK 00000";
    const a=stop("survivor","10 SW H Ave, Test, OK 00000",{latitude:35.1,longitude:-99.1,pinStatus:"manual"});
    const retired=stop("retired","10 S W H Ave, Test, OK 00000",{addressAliases:[raw,alt]});
    const b=stop("second","20 S ADDLE ROCK DR, Test, OK 00000");
    const sid=f.seed(a),rid=f.seed(retired),bid=f.seed(b),c=f.controller();
    await c.initialize(f.snapshot(),{[a.id]:sid,[retired.id]:rid,[b.id]:bid});
    await c.deleteStop(retired);assert.equal((await c.resume()).pending,0);
    const other=await f.otherDevice({[a.id]:sid,[b.id]:bid});
    const next=stop(a.id,a.address,{...a,addressAliases:[raw,alt]});
    const second=stop(b.id,b.address,{...b,addressAliases:["20 SADDLE ROCK DR, Test, OK 00000"]});
    const added=[11,12,13].map(n=>stop("local-"+n,n+" Example St"));
    const before=f.local.readStops();
    f.online(false);await c.saveStops([next,second,...added],before);f.online(true);
    const settled=await c.resume();
    assert.equal(settled.pending,0);
    assert.deepEqual(f.record().stops[sid].identity.value.addressAliases,[raw,alt]);
    assert.equal(f.record().stops[sid].pin.value.pinStatus,"manual");
    assert.ok(f.record().tombstones[rid+":1"]);
    assert.equal(Object.keys(f.record().stops).length,5);
    assert.deepEqual(f.record().stops[bid].identity.value.addressAliases,second.addressAliases);
    assert.equal(await c.withVerifiedWorkbookReferences(f.local.readStops(),[next.id,second.id,...added.map(s=>s.id)],()=>true),true);
    await other.controller.resume();
    assert.equal(other.local.readStops().length,5);
    assert.deepEqual(other.local.readStops().find(s=>s.id==="other-"+a.id).addressAliases,[raw,alt]);
    // Retaining both historical records must not make the survivor's next
    // intentional deletion/re-add ambiguous, nor revive the former duplicate.
    await c.deleteStop(next);assert.equal((await c.resume()).pending,0);
    const replacement=stop("replacement",a.address,{addressAliases:[raw,alt]});
    assert.equal(await c.wasDeleted(replacement),true);
    await c.readdStop(replacement);assert.equal((await c.resume()).pending,0);
    assert.equal(f.record().stops[sid].generation,2);
    assert.ok(f.record().tombstones[rid+":1"]);
    assert.ok(f.record().tombstones[sid+":1"]);
    const current=f.local.readStops().find(s=>s.address===a.address);
    assert.ok(current);
    assert.equal(await c.withVerifiedWorkbookReferences(f.local.readStops(),[current.id],()=>true,{currentReaddIds:[current.id]}),true);
});
