"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {run} = require("../fmr-shared-provision.js");
const {createRecord} = require("../fmr-shared-sync.js");
const {FILE_KINDS} = require("../fmr-workspace-access.js");
const {WORKBOOK_FOLDER_ID} = require("../google-drive.js");
const hash = v => createHash("sha256").update(v).digest("hex");
const owner = "owner", email="owner@example.com", workspaceId="candidate-first", folderId="private-folder", fileId="private-shared";
const name="Field Route Navigator Shared Data.json";
const fileIds=Object.fromEntries(FILE_KINDS.map(k=>[k,"private-"+k]));
const library='{"app":"free-map-router","manualWorkVersion":2,"properties":[],"templates":[]}';
const seed=createRecord({workspaceId,subject:owner});
seed.revision=1;
const v=value=>({value,revision:1});
seed.stops.stop1={id:"stop1",generation:1,identity:v({address:"100 Example St",addressAliases:[]}),
    pin:v({latitude:null,longitude:null,placeId:"",pinStatus:"unverified"}),source:v(""),label:v(""),notes:v("")};
seed.ownerPrivate.preferences.homeByEnabled=v(false);
const raw=JSON.stringify(seed,null,2);
const config={workspaceId,ownerSubject:owner,folderId,fileIds,seedDigest:hash(raw),libraryDigest:hash(library)};
const env={FMR_AUTH_MODE:"candidate",FMR_WORKSPACE_AUTH_MODE:"candidate",FMR_WORKSPACE_ADMIN_JOB:"confirmed",
    FMR_WORKSPACE_BUSINESS_MODE:"disabled",FMR_WORKSPACE_ROUTING_UI:"disabled",
    FMR_WORKSPACE_PROVISION_APPROVED:"confirmed",FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED:"confirmed",
    FMR_ADMIN_QUIESCENT:"confirmed",FMR_WORKSPACE_ID:workspaceId,FMR_ALLOWED_EMAIL:email,
    FMR_SHARED_PROVISIONING:JSON.stringify(config)};
function fixture(variant="") {
    const calls=[],writes=[],privateFields={shared:false,trashed:false,owners:[{emailAddress:email}],
        permissions:[{type:"user",role:"owner",emailAddress:email}]};
    const data={...privateFields,id:fileId,name,mimeType:"application/json",parents:[folderId],version:"1",size:String(Buffer.byteLength(raw))};
    let created=false, registered=false, inspections=0, bindings=0;
    const store={
        async inspectSharedSyncProvisioning(input){
            assert.deepEqual(input,{workspaceId,ownerSubject:owner,folderId,fileIds});
            inspections++;
            if(variant==="registered"||registered)throw Error("already registered");
            return {version:variant==="stale"&&inspections>1?"v2":"v1"};
        },
        async registerSharedSyncResource(input){
            writes.push(input); assert.deepEqual(input,{workspaceId,ownerSubject:owner,folderId,fileId,expectedVersion:"v1"});
            if(variant==="commitFailure")throw Error("uncertain");
            registered=true;return {version:"v2"};
        }
    };
    const reply=v=>new Response(typeof v==="string"?v:JSON.stringify(v));
    const fetchImpl=async (url,options)=>{
        const u=new URL(url);calls.push({url,method:options.method??"GET"});
        if(u.pathname==="/upload/drive/v3/files"){
            assert.equal(options.method,"POST");assert.ok(options.body.includes(raw));assert.equal(created,false);
            created=true;return reply(data);
        }
        if(u.pathname.endsWith("/generateIds"))return reply({ids:[variant==="collision"?fileIds.backup:fileId]});
        if(u.pathname.endsWith("/"+folderId))return reply({...privateFields,id:folderId,name:"Free Map Router",
            mimeType:"application/vnd.google-apps.folder",shared:variant==="sharedFolder"});
        if(u.pathname.endsWith("/"+fileId)){
            assert.ok(created);
            if(u.searchParams.get("alt")==="media")return reply(variant==="badReadback"?raw+" ":raw);
            return reply(data);
        }
        if(u.pathname==="/drive/v3/files"){
            return reply({files:created?[data]:variant==="duplicate"?[{id:"existing",name}]:[],
                incompleteSearch:variant==="incomplete"});
        }
        const id=u.pathname.split("/").at(-1);
        assert.ok(Object.values(fileIds).includes(id));
        if(u.searchParams.get("alt")==="media"){assert.equal(id,fileIds.manualWork);return reply(variant==="libraryChanged"?library+" ":library);}
        return reply({...privateFields,id,mimeType:"application/json",parents:[folderId],
            shared:variant==="sharedResource"&&id===fileIds.backup});
    };
    const deps={readSeed:()=>raw,store,saves:{read:async()=>variant==="pending"?{pending:{}}:null},
        grant:{currentBinding:async()=>({subject:variant==="wrongOwner"?"other":owner,email,generation:variant==="grantChanged"&&++bindings>1?"g2":"g1"}),
            access:async()=>({accessToken:"fixture"})},fetchImpl};
    return {deps,calls,writes,created:()=>created,registered:()=>registered};
}
test("private job creates exactly one validated owner file and pins it after readback; leaves six records unchanged",async()=>{
    const f=fixture();
    const result=await run(["provision"],env,f.deps);
    assert.equal(result.registered,true);assert.equal(result.addressCount,1);assert.equal(result.syncEnabled,false);
    assert.equal(f.writes.length,1);
    assert.equal(f.calls.filter(c=>c.method==="POST").length,1);
    assert.equal(f.calls.filter(c=>c.method==="PATCH"||c.method==="DELETE").length,0);
    await assert.rejects(run(["provision"],env,f.deps));
    assert.equal(f.calls.filter(c=>c.method==="POST").length,1);
});
test("invalid seed, live mode, live folder and missing approval stop before provider access",async()=>{
    for(const overrides of [{FMR_AUTH_MODE:"production"},{FMR_WORKSPACE_PROVISION_APPROVED:"no"},
        {FMR_WORKSPACE_SHARED_SYNC_MODE:"owner-sync"},{FMR_SHARED_PROVISIONING:JSON.stringify({...config,folderId:WORKBOOK_FOLDER_ID})},
        {FMR_SHARED_PROVISIONING:JSON.stringify({...config,seedDigest:"a".repeat(64)})}]){
        const f=fixture();await assert.rejects(run(["provision"],{...env,...overrides},f.deps));
        assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
    }
});
test("stale workspace/library, existing resource, wrong owner, pending write and nonprivate files prevent creation",async()=>{
    for(const variant of ["registered","pending","wrongOwner","sharedFolder","sharedResource","libraryChanged","duplicate","incomplete","collision","stale","grantChanged"]){
        const f=fixture(variant);await assert.rejects(run(["provision"],env,f.deps),undefined,variant);
        assert.equal(f.created(),false,variant);assert.equal(f.writes.length,0,variant);
    }
});
test("unverified readback never registers; ambiguous claim never retries or removes file",async()=>{
    for(const variant of ["badReadback","commitFailure"]){
        const f=fixture(variant);await assert.rejects(run(["provision"],env,f.deps));
        assert.equal(f.created(),true);assert.equal(f.registered(),false);
        assert.equal(f.writes.length,variant==="commitFailure"?1:0);
        await assert.rejects(run(["provision"],env,f.deps));
        assert.equal(f.calls.filter(c=>c.method==="POST").length,1);
    }
});

test("reviewed library migration preserves original rows, exact addresses and manual pins",()=>{
    const {validateLibraryMigration}=require("../fmr-shared-provision.js");
    const {normalizeLibrary}=require("../manual-work-library.js");
    const existing=normalizeLibrary({properties:[{propertyId:"p",address:"100 Example St"}]});
    const target=structuredClone(existing);
    assert.doesNotThrow(()=>validateLibraryMigration(existing,target,seed));
    assert.throws(()=>validateLibraryMigration(existing,{...target,properties:[]},seed),/EXISTING_LIBRARY_ROW_CHANGED/);
    const changed=structuredClone(target);changed.properties[0].archived=true;
    assert.throws(()=>validateLibraryMigration(existing,changed,seed),/EXISTING_LIBRARY_ROW_CHANGED/);
    const missing=normalizeLibrary({properties:[{propertyId:"p",address:"999 Unknown St"}]});
    assert.throws(()=>validateLibraryMigration(normalizeLibrary({}),missing,seed),/LIBRARY_ADDRESS_UNMATCHED/);
    const manual=normalizeLibrary({properties:[{propertyId:"p",address:"100 Example St",latitude:35,longitude:-99,pinStatus:"manual"}]});
    assert.throws(()=>validateLibraryMigration(normalizeLibrary({}),manual,seed),/LIBRARY_MANUAL_PIN_CONFLICT/);
});
test("migration uses actual governed writer, preserves existing file and refuses stale targets",async()=>{
    const {normalizeLibrary}=require("../manual-work-library.js");
    const {DRIVE_MANUAL_WORK_NAME}=require("../manual-work-drive.js");
    const original=normalizeLibrary({properties:[]});
    const target=normalizeLibrary({properties:[{propertyId:"p",address:"100 Example St"}]});
    const targetRaw=JSON.stringify(target);
    const originalRaw=JSON.stringify(original);
    for(const variant of ["valid","stale","changedSeed","badTarget","pending","claimChanged","writeFailure"]){
        const f=fixture(), calls=[], commits=[];
        let version=1,content=originalRaw,reservation=null,serial=0,inspections=0;
        const m=()=>({id:fileIds.manualWork,name:DRIVE_MANUAL_WORK_NAME,mimeType:"application/json",parents:[folderId],
            shared:false,trashed:false,version:String(version),size:String(Buffer.byteLength(content)),owners:[{emailAddress:email}],
            permissions:[{type:"user",role:"owner",emailAddress:email}]});
        const sf={id:fileId,name,mimeType:"application/json",parents:[folderId],shared:false,trashed:false,version:"1",
            size:String(Buffer.byteLength(raw)),owners:[{emailAddress:email}],permissions:[{type:"user",role:"owner",emailAddress:email}]};
        const reply=x=>new Response(typeof x==="string"?x:JSON.stringify(x));
        const deps={...f.deps,readReviewedLibrary:()=>targetRaw,
            store:{inspectSharedSyncProvisioning:async(input,id)=>{
                assert.equal(id,fileId);inspections++;return {version:variant==="claimChanged"&&inspections>2?"v2":"v1"};
            }},
            saves:{read:async k=>k==="manualWork"?(variant==="pending"?{pending:{}}:reservation):null,
                compareAndSet:async(k,v,p)=>{assert.equal(k,"manualWork");assert.equal(v,reservation?.version??null);
                    reservation={version:String(++serial),pending:p};commits.push(p);return true;}},
            fetchImpl:async(url,options)=>{
                const u=new URL(url), method=options.method??"GET";calls.push({url,method});
                if(method==="PATCH"){
                    assert.equal(u.pathname.split("/").at(-1),fileIds.manualWork);
                    assert.ok(reservation?.pending);
                    if(variant==="writeFailure")return new Response("failure",{status:503});
                    content=options.body;version++;return reply(m());
                }
                if(u.pathname==="/drive/v3/files"){
                    const q=u.searchParams.get("q");return reply({files:q.includes(DRIVE_MANUAL_WORK_NAME)?[m()]:[sf]});
                }
                if(u.pathname.endsWith("/"+fileIds.manualWork))return reply(u.searchParams.get("alt")==="media"?content:m());
                if(u.pathname.endsWith("/"+fileId))return reply(u.searchParams.get("alt")==="media"?(variant==="changedSeed"?raw+" ":raw):sf);
                return f.deps.fetchImpl(url,options);
            }};
        const settings={...env,FMR_SHARED_FILE_ID:fileId,FMR_SHARED_LIBRARY_TARGET_DIGEST:variant==="badTarget"?"a".repeat(64):hash(targetRaw),
            FMR_SHARED_PROVISIONING:JSON.stringify({...config,libraryDigest:variant==="stale"?"a".repeat(64):hash(originalRaw)})};
        if(variant==="valid"){
            const result=await run(["migrate-library"],settings,deps);
            assert.equal(result.migrated,true);assert.equal(result.properties,1);
            assert.equal(result.libraryDigest,hash(content));assert.equal(reservation.pending,null);
            assert.deepEqual(JSON.parse(content).properties,target.properties);
        }else{
            await assert.rejects(run(["migrate-library"],settings,deps),undefined,variant);
            assert.equal(content,originalRaw);
            if(variant==="writeFailure")assert.ok(reservation.pending);
        }
        assert.equal(calls.filter(c=>c.method==="POST"||c.method==="DELETE").length,0);
        assert.equal(calls.filter(c=>c.method==="PATCH").length,["valid","writeFailure"].includes(variant)?1:0,variant);
    }
});
