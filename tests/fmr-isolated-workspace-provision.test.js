"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {run,main}=require("../fmr-shared-provision.js");
const {initialRecords}=require("../fmr-isolated-workspace-provision.js");
const {FILE_KINDS}=require("../fmr-workspace-access.js");
const {WORKBOOK_FOLDER_ID}=require("../google-drive.js");

const now=Date.parse("2026-12-09T18:00:00Z");
const ownerSubject="fixture-owner",email="owner@example.test",workspaceId="isolated-fixture";
const working={workspaceId:"working-fixture",folderId:"working-folder",
    fileIds:Object.fromEntries(FILE_KINDS.map(k=>[k,"working-"+k])),sharedFileId:"working-shared"};
const c={workspaceId,ownerSubject,working,entitlements:{schemaVersion:1,status:"active",
    userAllowance:1,deviceAllowance:2,expiresAt:now+86400000,features:["routing","permanentSync","workbook"]},
    ownerGrants:[],operatorId:"fixture-operator"};
const env={FMR_AUTH_MODE:"candidate",FMR_WORKSPACE_AUTH_MODE:"candidate",FMR_WORKSPACE_ADMIN_JOB:"confirmed",
    FMR_WORKSPACE_ID:workspaceId,FMR_WORKSPACE_BUSINESS_MODE:"disabled",FMR_WORKSPACE_ROUTING_UI:"disabled",
    FMR_WORKSPACE_SHARED_SYNC_MODE:"disabled",FMR_WORKSPACE_ACTIVE_ROUTE_MODE:"disabled",
    FMR_WORKSPACE_PROVISION_APPROVED:"confirmed",FMR_ADMIN_QUIESCENT:"confirmed",
    FMR_ALLOWED_EMAIL:email,FMR_ISOLATED_WORKSPACE_PROVISIONING:JSON.stringify(c)};
const ids=["new-folder",...FILE_KINDS.map(k=>"new-"+k)];
const pins=Object.fromEntries(FILE_KINDS.map((k,i)=>[k,ids[i+1]]));
const input={workspaceId,ownerSubject,folderId:ids[0],fileIds:pins};
const metadata={shared:false,trashed:false,owners:[{emailAddress:email}],
    permissions:[{type:"user",role:"owner",emailAddress:email}]};
function fixture(variant="") {
    const docs=new Map(),raw=new Map(),writes=[],reads=[],events=[];
    let registered=false,grantChecks=0,workingChecks=0,registrations=0;
    const reply=(v)=>new Response(JSON.stringify(v),{status:200});
    const grant={currentBinding:async()=>({subject:variant==="wrong-owner"?"wrong":ownerSubject,email,
        generation:variant==="grant-change"&&++grantChecks>1?"changed":"fixture-generation"}),
        access:async()=>({accessToken:"fixture-only"})};
    const store={
        async inspectSharedSyncProvisioning(w,shared){
            assert.deepEqual(w,{workspaceId:working.workspaceId,ownerSubject,folderId:working.folderId,fileIds:working.fileIds});
            assert.equal(shared,working.sharedFileId);
            workingChecks++;
            return {version:variant==="working-change"&&workingChecks>1?"changed":"working-version"};
        },
        async inspectCandidateProvisioning(scope){
            assert.deepEqual(scope,input);
            return registered||variant==="existing-workspace"?{exists:true,licensed:true,approvedDevices:0,pendingDevices:0}:{exists:false};
        },
        async createInitialOwnerWorkspace(scope,licence){
            assert.deepEqual(scope,input);
            assert.deepEqual(licence,{entitlements:c.entitlements,ownerGrants:c.ownerGrants,operatorId:c.operatorId});
            assert.equal(docs.size,7);
            assert.equal(raw.size,6);
            registrations++;events.push("register");
            if(variant==="commit-unknown")throw Error("private provider details");
            if(variant==="claim-collision")return false;
            registered=true;return true;
        }
    };
    const fetchImpl=async(url,opts={})=>{
        const u=new URL(url),method=opts.method??"GET";
        assert.equal(u.hostname,"www.googleapis.com");
        assert.ok(u.pathname.startsWith("/drive/v3/files")||u.pathname.startsWith("/upload/drive/v3/files"));
        if(method==="GET"){
            reads.push(u.pathname);
            if(u.pathname.endsWith("/generateIds"))return reply({ids:variant==="id-collision"?[working.folderId,...ids.slice(1)]:ids});
            if(u.pathname==="/drive/v3/files"){
                const q=u.searchParams.get("q");
                if(q.includes("appProperties")){
                    assert.ok(q.includes(workspaceId));
                    if(variant==="incomplete")return reply({files:[],nextPageToken:"another"});
                    if(variant==="existing-marker")return reply({files:[{id:"existing"}]});
                    return reply({files:[...docs.values()].map(f=>({id:f.id}))});
                }
                assert.ok(q.includes("'new-folder' in parents"));
                return reply({files:[...docs.values()].filter(f=>f.parents?.[0]===ids[0]).map(f=>({id:f.id}))});
            }
            const id=u.pathname.split("/").at(-1);
            assert.ok(ids.includes(id),"no working file read");
            if(u.searchParams.get("alt")==="media")
                return new Response(variant==="bad-bytes"?"{}":raw.get(id),{status:200});
            return reply(docs.get(id));
        }
        assert.equal(method,"POST","no overwrite/delete");
        let m,data;
        if(u.pathname==="/drive/v3/files")m=JSON.parse(opts.body);
        else {
            const parts=opts.body.split("\r\n");
            m=JSON.parse(parts[3]);
            const marker=parts[0];
            const last=parts.lastIndexOf(marker+"--");
            data=parts.slice(7,last).join("\r\n");
        }
        assert.ok(ids.includes(m.id));
        assert.ok(!docs.has(m.id),"never recreate");
        assert.equal(m.appProperties.workspace,workspaceId);
        writes.push(m.id);events.push("create");
        const file={...m,...metadata};
        if(data!==undefined){
            assert.deepEqual(m.parents,[ids[0]]);
            raw.set(m.id,data);
            if(variant==="partial"&&raw.size===2)throw Error("uncertain create");
            if(variant==="bad-permission")file.permissions=[...metadata.permissions,{type:"anyone",role:"reader"}];
        }else {
            for(const k of FILE_KINDS)assert.equal(m.appProperties["planned_"+k],pins[k]);
        }
        docs.set(m.id,file);return reply(file);
    };
    return {deps:{store,grant,fetchImpl,clock:()=>now},writes,reads,events,docs,raw,
        registrations:()=>registrations,registered:()=>registered};
}
test("fixed initial records contain no customer addresses, orders, gigs or existing backup",()=>{
    const raw=initialRecords(),inbox=JSON.parse(raw.workbookInbox),library=JSON.parse(raw.manualWork),backup=JSON.parse(raw.backup);
    assert.deepEqual(Object.keys(raw),FILE_KINDS);
    assert.deepEqual(inbox.addresses,[]);assert.equal(inbox.updatedAt,null);
    assert.deepEqual(library.properties,[]);assert.deepEqual(library.templates,[]);
    assert.deepEqual(backup.stops,[]);assert.deepEqual(backup.gigs,[]);assert.equal(backup.home,null);
    assert.deepEqual(JSON.parse(raw.routeOrder).stops[0].orderIds,[]);
});
test("private isolated command rejects unsafe scope before resource I/O",async()=>{
    const f=fixture();
    for(const e of [
        {...env,FMR_AUTH_MODE:"production"},
        {...env,FMR_WORKSPACE_BUSINESS_MODE:"owner-migration"},
        {...env,FMR_WORKSPACE_ACTIVE_ROUTE_MODE:"enabled"},
        {...env,FMR_WORKSPACE_PROVISION_APPROVED:"no"},
        {...env,FMR_ADMIN_QUIESCENT:"no"},
        {...env,FMR_ISOLATED_WORKSPACE_PROVISIONING:JSON.stringify({...c,working:{...working,workspaceId}})},
        {...env,FMR_ISOLATED_WORKSPACE_PROVISIONING:JSON.stringify({...c,working:{...working,folderId:WORKBOOK_FOLDER_ID}})}
    ])await assert.rejects(run(["create-isolated"],e,f.deps));
    assert.equal(f.reads.length,0);assert.equal(f.writes.length,0);
});
test("existing private job creates and rereads exactly seven new resources then atomically registers",async()=>{
    const f=fixture(),r=await run(["create-isolated"],env,f.deps);
    assert.deepEqual(r,{environment:"candidate",command:"create-isolated",created:true,registered:true,resourceCount:7,syncEnabled:false});
    assert.deepEqual(f.writes,ids);assert.equal(f.registrations(),1);assert.equal(f.events.at(-1),"register");
    assert.doesNotMatch(JSON.stringify(r),/fixture-owner|new-folder|fixture-only/);
    await assert.rejects(run(["create-isolated"],env,f.deps),/ISOLATED_TARGET_EXISTS_INSPECT/);
    assert.deepEqual(f.writes,ids);assert.equal(f.registrations(),1);
});
test("grant, current scope, duplicate, incomplete listing and ID conflicts stop before creation",async()=>{
    for(const variant of ["wrong-owner","grant-change","working-change","existing-marker","incomplete","id-collision","existing-workspace"]){
        const f=fixture(variant);await assert.rejects(run(["create-isolated"],env,f.deps));
        assert.equal(f.writes.length,0,variant);assert.equal(f.registrations(),0,variant);
    }
});
test("private ownership, content mismatch and uncertain partial creation stop before registration",async()=>{
    for(const variant of ["bad-permission","bad-bytes","partial"]){
        const f=fixture(variant);
        await assert.rejects(run(["create-isolated"],env,f.deps));
        assert.equal(f.registrations(),0);assert.ok(f.writes.length>=2);
        const count=f.writes.length;
        await assert.rejects(run(["create-isolated"],env,f.deps),/ISOLATED_TARGET_EXISTS_INSPECT/);
        assert.equal(f.writes.length,count);
    }
});
test("claim collision or uncertain commit is not retried or adopted",async()=>{
    for(const variant of ["claim-collision","commit-unknown"]){
        const f=fixture(variant);
        await assert.rejects(run(["create-isolated"],env,f.deps));
        assert.equal(f.registrations(),1);assert.equal(f.registered(),false);
        await assert.rejects(run(["create-isolated"],env,f.deps),/ISOLATED_TARGET_EXISTS_INSPECT/);
        assert.equal(f.registrations(),1);assert.deepEqual(f.writes,ids);
    }
});
