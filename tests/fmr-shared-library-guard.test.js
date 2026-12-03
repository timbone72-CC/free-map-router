"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createSharedLibraryGuard}=require("../fmr-shared-library-guard.js");
const {createSharedSyncStorage}=require("../fmr-shared-sync-storage.js");
const {createRecord}=require("../fmr-shared-sync.js");
const {createGovernedDriveWriter}=require("../fmr-drive-records.js");
const {DRIVE_CORRECTIONS_NAME}=require("../google-drive.js");
const {DRIVE_MANUAL_WORK_NAME}=require("../manual-work-drive.js");
const {emptyLibrary,upsertPropertyFromStop,setPropertyArchived}=require("../manual-work-library.js");
const {createCorrectionRecord}=require("../address-corrections.js");
const folderId="isolated-folder",fileId="shared-file",workspaceId="workspace",subject="owner";
const pins={corrections:"correction-file",manualWork:"library-file",workbookInbox:"inbox-file",routeOrder:"route-file",gigHandoff:"gig-file",backup:"backup-file"};
const now=new Date("2026-12-02T12:00:00Z");
const hash=s=>createHash("sha256").update(s).digest("hex");
const address="1 Example St";
const fields={identity:{address,addressAliases:[]},pin:{latitude:null,longitude:null,placeId:"",pinStatus:"unverified"},label:"",source:"",notes:""};
function fixture(){
    const lib=upsertPropertyFromStop(emptyLibrary(now),{id:"a",address},{now,idFactory:()=>"prop-1"});
    const files={
        shared:{id:fileId,name:"Field Route Navigator Shared Data.json",contents:JSON.stringify(createRecord({workspaceId,subject})),version:1},
        library:{id:pins.manualWork,name:DRIVE_MANUAL_WORK_NAME,contents:JSON.stringify(lib),version:1},
        corrections:{id:pins.corrections,name:DRIVE_CORRECTIONS_NAME,contents:JSON.stringify(createCorrectionRecord([],now)),version:1}
    };
    const rows=new Map();let rev=0,writes=0,hold=null;
    const reservations={
        async read(k){return structuredClone(rows.get(k)??null);},
        async compareAndSet(k,expected,pending){
            if((rows.get(k)?.version??null)!==expected)return false;
            rows.set(k,{version:String(++rev),pending:structuredClone(pending)});return true;
        }
    };
    const meta=f=>({id:f.id,name:f.name,mimeType:"application/json",parents:[folderId],trashed:false,version:String(f.version),size:String(Buffer.byteLength(f.contents))});
    const fetchImpl=async(target,options)=>{
        const u=new URL(target);
        assert.equal(options.headers.authorization,"Bearer token");
        if(u.pathname==="/drive/v3/files/"+folderId)return Response.json({id:folderId,name:"Free Map Router",mimeType:"application/vnd.google-apps.folder",trashed:false});
        if(u.pathname==="/drive/v3/files")return Response.json({files:Object.values(files).filter(f=>u.searchParams.get("q").includes("name = '"+f.name+"'")).map(meta)});
        const f=Object.values(files).find(f=>u.pathname.endsWith("/"+f.id));assert.ok(f,u.pathname);
        if(options.method==="PATCH"){
            writes++;if(hold)await hold(f);
            f.contents=options.body;f.version++;return Response.json(meta(f));
        }
        return u.searchParams.get("alt")==="media"?new Response(f.contents):Response.json(meta(f));
    };
    const guard=createSharedLibraryGuard({workspaceId,subject,folderId,fileId,existingFileIds:pins,fetchImpl,reservations});
    const storage=createSharedSyncStorage({environment:"candidate",workspaceId,subject,folderId,fileId,existingFileIds:Object.values(pins),exclusiveWriter:true,fetchImpl,store:guard.store,protectedCheck:guard.protectedCheck});
    const writer=createGovernedDriveWriter({fetchImpl,store:guard.store,fileIds:{corrections:pins.corrections,manualWork:pins.manualWork},folderId,validateTarget:guard.validateTarget,clock:()=>now.getTime()+3000});
    const auth=async()=>({environment:"candidate",workspaceId,subject,role:"owner",folderId,fileId,grantSubject:subject,deviceId:"device-a",policyVersion:"v1",grantGeneration:"g1",accessToken:"token",fullOwnerScope:true,observedBasesVerified:true,recoveryAuthorized:true});
    const record=()=>JSON.parse(files.shared.contents);
    const save=changes=>storage.save(auth,{schemaVersion:1,epoch:record().epoch,operationId:randomUUID(),baseRevision:record().revision,changes});
    const saveLibrary=record=>writer.manualWork("token",{expectedDigest:hash(files.library.contents),record});
    return {lib,save,saveLibrary,record,guard,reservations,libraryRecord:()=>JSON.parse(files.library.contents),writes:()=>writes,pause:fn=>{hold=fn;}};
}
test("governed writers preserve recurring library independently of saved address deletion and re-add",async()=>{
    const f=fixture();
    const id=(await f.save([{kind:"create",localId:"local",...fields}])).receipt.idRemap.local;
    const del=()=>({kind:"delete",id,generation:1,baseRecordRevision:1});
    const archived=setPropertyArchived(f.lib,"prop-1",true,new Date(now.getTime()+1000));
    let entered,release;
    const waiting=new Promise(r=>{entered=r;});
    f.pause(()=>{entered();return new Promise(r=>{release=r;});});
    const pending=f.saveLibrary(archived);await waiting;
    assert.deepEqual(await f.guard.store.read("sharedSync"),await f.reservations.read("manualWork"));
    await assert.rejects(f.save([del()]));
    release();await pending;f.pause(null);
    const reactivated=setPropertyArchived(archived,"prop-1",false,new Date(now.getTime()+2000));
    await f.saveLibrary(reactivated);
    await f.save([del()]);
    assert.ok(f.record().tombstones[id+":1"]);
    assert.equal(f.record().stops[id],undefined);
    // Active library properties are valid while the saved stop is absent.
    const updated=setPropertyArchived(reactivated,"prop-1",false,new Date(now.getTime()+2500));
    const result=await f.saveLibrary(updated);
    assert.ok(!JSON.parse(result.contents).properties[0].archived);
    await f.save([{kind:"readd",id,generation:1,deletedRevision:f.record().tombstones[id+":1"].deletedRevision,...fields}]);
    assert.equal(f.record().stops[id].generation,2);
    assert.equal((await f.reservations.read("manualWork")).pending,null);
});

test("governed storage deletes thirty distinct exact records in one verified write without modifying the active library",async()=>{
    const f=fixture();
    const created=await f.save(Array.from({length:30},(_,i)=>({
        kind:"create",localId:"test-"+i,...fields,
        identity:{address:i===0?address:(i+1)+" Example St",addressAliases:[]}
    })));
    const ids=Object.values(created.receipt.idRemap);
    const before=f.libraryRecord();
    const changes=ids.map(id=>({kind:"delete",id,generation:1,baseRecordRevision:1}));
    await f.save(changes);
    assert.equal(f.writes(),2);
    assert.equal(Object.keys(f.record().stops).length,0);
    assert.equal(Object.keys(f.record().tombstones).length,30);
    assert.deepEqual(f.libraryRecord(),before);
    assert.equal((await f.reservations.read("manualWork")).pending,null);
});
