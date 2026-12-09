"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash,randomUUID}=require("node:crypto");
const {run}=require("../fmr-active-route-private.js");
const shared=require("../fmr-shared-sync.js");
const engine=require("../fmr-active-route-sync.js");
const {FILE_KINDS}=require("../fmr-workspace-access.js");
const hash=raw=>createHash("sha256").update(raw).digest("hex");
const workspaceId="fixture",ownerSubject="owner",email="owner@example.com",folderId="folder",sharedFileId="shared",activeRouteFileId="active";
const fileIds=Object.fromEntries(FILE_KINDS.map(k=>[k,"file-"+k]));
const scope={workspaceId,ownerSubject,folderId,fileIds,sharedFileId};
const raw=JSON.stringify(shared.createRecord({workspaceId,subject:ownerSubject}));
const cfg={...scope,sharedDigest:hash(raw)};
const env={FMR_AUTH_MODE:"candidate",FMR_WORKSPACE_AUTH_MODE:"candidate",FMR_WORKSPACE_ADMIN_JOB:"confirmed",
    FMR_WORKSPACE_BUSINESS_MODE:"disabled",FMR_WORKSPACE_ROUTING_UI:"disabled",FMR_WORKSPACE_PROVISION_APPROVED:"confirmed",
    FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED:"confirmed",FMR_ADMIN_QUIESCENT:"confirmed",FMR_WORKSPACE_ID:workspaceId,
    FMR_ALLOWED_EMAIL:email,FMR_ACTIVE_ROUTE_PRIVATE_CONFIG:JSON.stringify(cfg)};
function fixture(variant="",recovery=false){
    const fields={shared:false,trashed:false,owners:[{emailAddress:email}],permissions:[{type:"user",role:"owner",emailAddress:email}]};
    let routeRaw=recovery?JSON.stringify(engine.createRecord({workspaceId,subject:ownerSubject,addressEpoch:JSON.parse(raw).epoch})):"",
        created=recovery,registered=recovery,calls=[],claims=[],inspections=0,serial=0;
    const operationId=randomUUID();
    let row=recovery?{version:"v1",pending:{id:operationId,fileId:activeRouteFileId,baseVersion:"1",
        baseDigest:hash(routeRaw),targetDigest:"b".repeat(64),startedAt:0}}:null;
    const meta=(id)=>({...fields,id,mimeType:"application/json",parents:[folderId],version:"1",
        ...(id===sharedFileId?{name:"Field Route Navigator Shared Data.json",size:String(Buffer.byteLength(raw))}:
            id===activeRouteFileId?{name:"Field Route Navigator Active Route.json",size:String(Buffer.byteLength(routeRaw))}:{}),
        shared:variant==="nonprivate"&&id===sharedFileId});
    const reply=v=>new Response(typeof v==="string"?v:JSON.stringify(v));
    const fetchImpl=async(url,opts)=>{
        const u=new URL(url),id=u.pathname.split("/").at(-1);
        calls.push(opts.method??"GET");
        if(u.pathname==="/upload/drive/v3/files"){
            assert.equal(opts.method,"POST");assert.equal(created,false);
            routeRaw=opts.body.split("\r\n").find(x=>x.startsWith('{"schemaVersion":1,"workspaceId"'));
            engine.validateRecord(JSON.parse(routeRaw));created=true;return reply(meta(activeRouteFileId));
        }
        if(id==="generateIds")return reply({ids:[variant==="collision"?fileIds.backup:activeRouteFileId]});
        if(id===folderId)return reply({...fields,id:folderId,name:"Free Map Router",mimeType:"application/vnd.google-apps.folder"});
        if(u.pathname==="/drive/v3/files"){
            const q=u.searchParams.get("q");
            return reply({files:q.includes("Shared Data")?[meta(sharedFileId)]:
                created?[meta(activeRouteFileId)]:variant==="duplicate"?[{id:"existing"}]:[]});
        }
        if(id===sharedFileId)return reply(u.searchParams.get("alt")==="media"?(variant==="changed"?raw+" ":raw):meta(id));
        if(id===activeRouteFileId){assert.ok(created);return reply(u.searchParams.get("alt")==="media"?(variant==="badReadback"?routeRaw+" ":routeRaw):meta(id));}
        assert.ok(Object.values(fileIds).includes(id));return reply(meta(id));
    };
    const store={
        async inspectActiveRouteProvisioning(input,pin=null){
            assert.deepEqual(input,scope);assert.equal(pin,recovery?activeRouteFileId:null);
            inspections++;
            if((registered&&!recovery)||variant==="claimMissing")throw Error("claim");
            return {version:variant==="stale"&&inspections>1?"v2":"v1"};
        },
        async registerActiveRouteResource(input){
            claims.push(input);assert.deepEqual(input,{...scope,fileId:activeRouteFileId,expectedVersion:"v1"});
            if(variant==="claimFailure")throw Error("uncertain");registered=true;return {version:"v2"};
        }
    };
    const saves={read:async k=>variant==="pending"?{pending:{}}:k==="manualWork"?structuredClone(row):null,
        compareAndSet:async(k,v,p)=>{assert.equal(k,"manualWork");assert.equal(v,row?.version??null);row={version:"new"+(++serial),pending:p};return true;}};
    const grant={currentBinding:async()=>({subject:variant==="wrongOwner"?"other":ownerSubject,email,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-token"})};
    const recoveryEnv={...env,FMR_ACTIVE_ROUTE_RECOVERY_APPROVED:"confirmed",
        FMR_ACTIVE_ROUTE_PRIVATE_CONFIG:JSON.stringify({...scope,activeRouteFileId,operationId})};
    return {deps:{store,saves,grant,fetchImpl},calls,claims,created:()=>created,registered:()=>registered,row:()=>row,recoveryEnv};
}
test("private create-only route provisioning verifies empty seed, exact readback and claim",async()=>{
    const f=fixture(),r=await run(["provision"],env,f.deps);
    assert.equal(r.registered,true);assert.equal(r.syncEnabled,false);
    assert.equal(f.calls.filter(x=>x==="POST").length,1);
    assert.equal(f.claims.length,1);
    await assert.rejects(run(["provision"],env,f.deps));
    assert.equal(f.calls.filter(x=>x==="POST").length,1);
    assert.equal(f.calls.filter(x=>["PATCH","DELETE"].includes(x)).length,0);
});
test("private provisioning rejects missing approval, wrong scope, pending, collision, duplicate and stale source",async()=>{
    for(const variant of ["wrongOwner","nonprivate","pending","changed","duplicate","collision","stale","claimMissing"]){
        const f=fixture(variant);
        await assert.rejects(run(["provision"],env,f.deps),undefined,variant);
        assert.equal(f.created(),false,variant);assert.equal(f.claims.length,0,variant);
    }
    const f=fixture();
    await assert.rejects(run(["provision"],{...env,FMR_ADMIN_QUIESCENT:"no"},f.deps));
    await assert.rejects(run(["provision"],{...env,FMR_WORKSPACE_BUSINESS_MODE:"enabled"},f.deps));
    assert.equal(f.calls.length,0);
});
test("unconfirmed create/readback or claim cannot trigger duplicate or deletion",async()=>{
    for(const variant of ["badReadback","claimFailure"]){
        const f=fixture(variant);
        await assert.rejects(run(["provision"],env,f.deps));
        assert.equal(f.created(),true);assert.equal(f.registered(),false);
        await assert.rejects(run(["provision"],env,f.deps));
        assert.equal(f.calls.filter(x=>x==="POST").length,1);
        assert.equal(f.calls.filter(x=>["PATCH","DELETE"].includes(x)).length,0);
    }
});
test("private recovery binds exact claim and grant and releases only verified unchanged route reservation",async()=>{
    const f=fixture("",true),result=await run(["reconcile"],f.recoveryEnv,f.deps);
    assert.deepEqual(result,{environment:"candidate",reconciled:true,saved:false,syncEnabled:false});
    assert.equal(f.row().pending,null);
    assert.ok(f.calls.every(x=>x==="GET"));
    const rejected=fixture("claimMissing",true);
    await assert.rejects(run(["reconcile"],rejected.recoveryEnv,rejected.deps));
    assert.ok(rejected.row().pending);
    const wrong=fixture("",true);
    await assert.rejects(run(["reconcile"],{...wrong.recoveryEnv,FMR_ACTIVE_ROUTE_RECOVERY_APPROVED:"no"},wrong.deps));
    assert.ok(wrong.row().pending);
});
