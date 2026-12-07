"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createSharedSyncStorage } = require("../fmr-shared-sync-storage.js");
const { createRecord } = require("../fmr-shared-sync.js");
const { createFirestoreDriveSaveStore } = require("../fmr-drive-records.js");
const { WORKBOOK_FOLDER_ID } = require("../google-drive.js");

const folderId = "isolated-folder", fileId = "shared-record", workspaceId = "workspace-a", subject = "owner-a";
const existingFileIds = ["corrections", "manual", "inbox", "route", "gig", "backup"];
const name = "Field Route Navigator Shared Data.json";
const config = { environment: "candidate", workspaceId, subject, folderId, fileId, existingFileIds, exclusiveWriter: true };
const decision = { environment: "candidate", workspaceId, subject, role: "owner", folderId, fileId,
    grantSubject: subject, deviceId: "device-a", policyVersion: "v1", grantGeneration: "g1",
    accessToken: "fixture-token", fullOwnerScope: true, observedBasesVerified: true,
    protectedReferencesClear: true, recoveryAuthorized: true };
const auth = async () => ({ ...decision });
const create = { kind: "create", localId: "local-a", identity: { address: "1 Example St", addressAliases: [] },
    pin: { latitude: null, longitude: null, placeId: "", pinStatus: "unverified" }, label: "", notes: "", source: "" };
const op = (record, changes = [create]) => ({ schemaVersion: 1, epoch: record.epoch,
    operationId: randomUUID(), baseRevision: record.revision, changes });
function fixture() {
    const initial = createRecord({ workspaceId, subject });
    let contents = JSON.stringify(initial), version = 1, row = null, rowVersion = 0, writes = 0;
    let failure = "", list = "normal", duringPatch = null, afterReserve = null;
    const store = {
        async read(k) { assert.equal(k, "sharedSync"); return structuredClone(row); },
        async compareAndSet(k, expected, pending, fence=undefined) {
            assert.equal(k, "sharedSync");
            if ((row?.version ?? null) !== expected) return false;
            row = { version: String(++rowVersion), pending: structuredClone(pending),
                ...(fence===undefined?(row?.workbookFence?{workbookFence:structuredClone(row.workbookFence)}:{}):
                    {workbookFence:structuredClone(fence)}) };
            if (pending && afterReserve) await afterReserve();
            return true;
        }
    };
    const meta = () => ({ id: fileId, name, mimeType: "application/json", parents: [folderId], trashed: false,
        version: String(version), size: String(Buffer.byteLength(contents)) });
    const fetchImpl = async (target, options) => {
        const u = new URL(target);
        assert.equal(u.origin, "https://www.googleapis.com");
        assert.equal(options.headers.authorization, "Bearer fixture-token");
        assert.equal(options.redirect, "error");
        if (options.method === "PATCH") {
            assert.equal(u.pathname, "/upload/drive/v3/files/" + fileId);
            assert.equal(u.searchParams.get("uploadType"), "media");
            writes++;
            if (duringPatch) await duringPatch();
            if (failure === "before") throw Error("response unavailable");
            contents = options.body; version++;
            if (["after","after-unverified"].includes(failure)) throw Error("response lost");
            if (failure === "metadata-lag") return Response.json({...meta(),version:String(version-1)});
            return Response.json(meta());
        }
        assert.equal(options.method, "GET");
        if (failure === "after-unverified" && writes > 0) throw Error("readback unavailable");
        if (u.pathname === "/drive/v3/files/" + folderId) return Response.json({ id: folderId, name: "Free Map Router",
            mimeType: "application/vnd.google-apps.folder", trashed: false });
        if (u.pathname === "/drive/v3/files") {
            assert.equal(u.searchParams.get("q"), "name = '" + name + "' and '" + folderId + "' in parents and trashed = false");
            return Response.json({ files: list === "missing" ? [] : list === "wrong" ? [{ ...meta(), id: "wrong" }] :
                list === "duplicate" ? [meta(), { ...meta(), id: "duplicate" }] : [meta()] });
        }
        assert.equal(u.pathname, "/drive/v3/files/" + fileId);
        return u.searchParams.get("alt") === "media" ? new Response(contents) : Response.json(meta());
    };
    return { initial, store, fetchImpl, storage: (overrides = {}) => createSharedSyncStorage({ ...config, store, fetchImpl, ...overrides }),
        writes: () => writes, row: () => structuredClone(row), record: () => JSON.parse(contents),
        fail: v => { failure = v; }, list: v => { list = v; }, pause: v => { duringPatch = v; },
        reserve: v => { afterReserve = v; },
        external: r => { contents = JSON.stringify(r); version++; } };
}

test("pinned owner record read and verified save; replay never writes twice or exposes receipt ledger", async () => {
    const f = fixture(), service = f.storage(), request = op(f.initial);
    const read = await service.read(auth);
    assert.equal(read.record.revision, 0);
    assert.equal(Object.hasOwn(read.record, "receipts"), false);
    const result = await service.save(auth, request);
    assert.equal(result.receipt.revision, 1);
    assert.equal(result.replay, false);
    assert.equal(f.row().pending, null);
    assert.equal(f.writes(), 1);
    assert.equal(f.record().revision, 1);
    assert.equal(Object.keys(f.record().receipts).length, 1);
    const retry = await f.storage().save(auth, request);
    assert.equal(retry.replay, true);
    assert.deepEqual(retry.receipt, result.receipt);
    assert.equal(f.writes(), 1);
    assert.equal((await service.read(auth)).record.stops[result.receipt.idRemap["local-a"]].identity.value.address, "1 Example St");
});

test("scope, grant, observed baseline and protected reference checks fail closed", async () => {
    const f = fixture(), service = f.storage();
    for (const override of [{ subject: "other" }, { workspaceId: "other" }, { role: "admin" },
        { fullOwnerScope: false }, { grantSubject: "other" }, { fileId: "other" }, { folderId: "other" }]) {
        await assert.rejects(service.read(async () => ({ ...decision, ...override })), { code: "SHARED_ACCESS_DENIED" });
    }
    await assert.rejects(service.save(async () => ({ ...decision, observedBasesVerified: false }), op(f.initial)), { code: "SHARED_ACCESS_DENIED" });
    assert.equal(f.writes(), 0);
    const result = await service.save(auth, op(f.initial));
    const id = result.receipt.idRemap["local-a"];
    await assert.rejects(service.save(async () => ({ ...decision, protectedReferencesClear: false }),
        op(f.record(), [{ kind: "delete", id, generation: 1, baseRecordRevision: 1 }])), { code: "SHARED_ACCESS_DENIED" });
    assert.equal(f.writes(), 1);
});

test("wrong file identity, duplicate or missing file and wrong record owner never write", async () => {
    const f = fixture(), service = f.storage();
    for (const [mode, code] of [["missing","DRIVE_ACCESS_REQUIRED"],["wrong","DRIVE_RECORD_INVALID"],["duplicate","DRIVE_RECORD_DUPLICATE"]]) {
        f.list(mode);
        await assert.rejects(service.save(auth, op(f.initial)), { code });
    }
    f.list("normal");
    f.external({ ...f.initial, ownerPrivate: { ...f.initial.ownerPrivate, subject: "other" } });
    await assert.rejects(service.read(auth), { code: "DRIVE_RECORD_INVALID" });
    assert.equal(f.writes(), 0);
    for (const override of [{ environment: "production" }, { exclusiveWriter: false }, { folderId: WORKBOOK_FOLDER_ID },
        { fileId: "backup" }, { existingFileIds: ["a"] }]) assert.throws(() => f.storage(override));
});

test("authorization changes before dispatch abort without writing and release the reservation", async () => {
    const f = fixture();
    let calls = 0;
    await assert.rejects(f.storage().save(async () => ({ ...decision, policyVersion: ++calls === 1 ? "v1" : "v2" }), op(f.initial)),
        { code: "SHARED_ACCESS_DENIED" });
    assert.equal(f.writes(), 0);
    assert.equal(f.row().pending, null);
});

test("changed Drive base after reservation rejects stale write without patch", async () => {
    const f = fixture();
    f.reserve(() => f.external(f.initial));
    await assert.rejects(f.storage().save(auth, op(f.initial)), { code: "SHARED_RECORD_CHANGED" });
    assert.equal(f.writes(), 0);
    assert.equal(f.row().pending, null);
});

test("concurrent instances cannot dispatch another save or expose unverified state", async () => {
    const f = fixture();
    let enter, resume;
    const entered = new Promise(r => { enter = r; });
    f.pause(() => { enter(); return new Promise(r => { resume = r; }); });
    const first = f.storage().save(auth, op(f.initial));
    await entered;
    try {
        await assert.rejects(f.storage().save(auth, op(f.initial)), { code: "SHARED_RECOVERY_REQUIRED" });
        await assert.rejects(f.storage().read(auth), { code: "SHARED_RECOVERY_REQUIRED" });
        assert.equal(f.writes(), 1);
    } finally { resume(); }
    await first;
    assert.equal(f.row().pending, null);
});

test("lost response or stale update metadata can be confirmed by one pinned exact-target read without a second PATCH", async () => {
    for (const mode of ["after","metadata-lag"]) {
        const f = fixture(), service = f.storage(), request = op(f.initial);
        f.fail(mode);
        const saved = await service.save(auth,request);
        assert.equal(saved.receipt.revision,1);
        assert.equal(f.row().pending,null);
        assert.equal(f.writes(),1);
        assert.equal((await service.save(auth,request)).replay,true);
        assert.equal(f.writes(),1);
    }
});
test("lost response and unavailable readback retain reservation; authorized quiescent reconciliation permits receipt replay", async () => {
    const f = fixture(), service = f.storage(), request = op(f.initial);
    f.fail("after-unverified");
    await assert.rejects(service.save(auth, request), { code: "SHARED_RECOVERY_REQUIRED" });
    const operationId = f.row().pending.id;
    await assert.rejects(service.save(auth, request), { code: "SHARED_RECOVERY_REQUIRED" });
    await assert.rejects(service.reconcile(auth, { operationId }), { code: "SHARED_RECOVERY_REQUIRED" });
    await assert.rejects(service.reconcile(async () => ({ ...decision, recoveryAuthorized: false }),
        { operationId, confirmedQuiescent: true }), { code: "SHARED_ACCESS_DENIED" });
    f.fail("");
    assert.deepEqual(await service.reconcile(auth, { operationId, confirmedQuiescent: true }), { saved: true });
    assert.equal((await service.save(auth, request)).replay, true);
    assert.equal(f.writes(), 1);
});

test("reconcile unchanged base permits retry; unexpected content keeps reservation", async () => {
    const f = fixture(), service = f.storage(), request = op(f.initial);
    f.fail("before");
    await assert.rejects(service.save(auth, request), { code: "SHARED_RECOVERY_REQUIRED" });
    assert.deepEqual(await service.reconcile(auth, { operationId: f.row().pending.id, confirmedQuiescent: true }), { saved: false });
    f.fail("before");
    await assert.rejects(service.save(auth, request), { code: "SHARED_RECOVERY_REQUIRED" });
    f.external(f.initial); // same digest, different provider version
    await assert.rejects(service.reconcile(auth, { operationId: f.row().pending.id, confirmedQuiescent: true }), { code: "SHARED_RECOVERY_REQUIRED" });
    assert.ok(f.row().pending);
});

test("post-dispatch policy change denies receipt without undoing verified write", async () => {
    const f = fixture(), service = f.storage(), request = op(f.initial);
    let revoked = false;
    f.pause(() => { revoked = true; });
    await assert.rejects(service.save(async () => ({ ...decision, fullOwnerScope: !revoked }), request), { code: "SHARED_ACCESS_DENIED" });
    assert.equal(f.record().revision, 1);
    assert.equal(f.row().pending, null);
    assert.equal((await service.save(auth, request)).replay, true);
    assert.equal(f.writes(), 1);
});

test("Firestore shared reservation is candidate workspace scoped and stores metadata only", async () => {
    const calls = [];
    const request = async options => {
        calls.push(options);
        if (options.method === "GET") throw { response: { data: { error: { status: "NOT_FOUND" } } } };
        return {};
    };
    const first = createFirestoreDriveSaveStore({ environment: "candidate", workspaceId: "first", request });
    const second = createFirestoreDriveSaveStore({ environment: "candidate", workspaceId: "second", request });
    assert.equal(await first.read("sharedSync"), null);
    assert.equal(await second.read("sharedSync"), null);
    assert.notEqual(calls[0].url, calls[1].url);
    assert.ok(calls.every(c => c.url.endsWith("-sharedSync")));
    await assert.rejects(createFirestoreDriveSaveStore({ environment: "production", request }).read("sharedSync"));
    assert.equal(await first.compareAndSet("sharedSync", null, { id: randomUUID(), fileId,
        baseVersion: "1", baseDigest: "a".repeat(64), targetDigest: "b".repeat(64), startedAt: 1 }), true);
    assert.ok(calls.at(-1).url.includes("currentDocument.exists=false"));
    assert.deepEqual(Object.keys(calls.at(-1).data.fields), ["pending"]);
});

const { createSharedSyncService } = require("../fmr-shared-sync-http.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const { createWorkspaceBusiness } = require("../fmr-workspace-business.js");
const { createWorkspaceAuthHttpHandler } = require("../fmr-workspace-auth-http.js");
const { ORIGINS } = require("../fmr-google-authorization.js");
const { Readable } = require("node:stream");

function httpFixture() {
    const f = fixture(), origin = ORIGINS.candidate;
    const actor = { environment: "candidate", workspaceId, subject };
    const credential = { deviceId: randomUUID(), secret: "a".repeat(43) };
    const csrf = "b".repeat(64), now = 1800000000000;
    const pins = Object.fromEntries(FILE_KINDS.map((k,i) => [k,existingFileIds[i]]));
    let connected = true, writable = true;
    const workspaceStore = {
        async authorizeBusiness() { throw Error("Unexpected legacy operation"); },
        async authorizeSharedSync(who, device, action) {
            assert.deepEqual(who,actor);
            if (!connected || (action === "write" && !writable)) throw Object.assign(Error("Denied"),{code:"WORKSPACE_ACTION_DENIED"});
            return { ...actor, role:"owner", deviceId:device.deviceId, grantSubject:subject, folderId,
                sharedSyncFileId:fileId,fileIds:pins,version:"v1" };
        }
    };
    const grant = { currentBinding:async()=>({subject,generation:"g1"}),
        access:async b=>({...b,accessToken:"fixture-token"}) };
    const sharedSync = createSharedSyncService({ workspaceId,subject,folderId,fileId,existingFileIds:pins,
        key:"a".repeat(64),workspaceStore,grant,fetchImpl:f.fetchImpl,store:f.store,clock:()=>now });
    const business = createWorkspaceBusiness({workspaceId,workspaceStore,operations:{},sharedSync});
    const handler = createWorkspaceAuthHttpHandler({environment:"candidate",business,sourceKey:async()=>"c".repeat(64),
        rateLimiter:{consumeSource:async()=>{},consumeActor:async()=>{}},
        identity:{begin(){},finish(){},verifyIdentity(){},clearProofCookie(){}},
        sessions:{issue(){},revoke(){},async authenticate(_token,device){
            return connected ? {...actor,deviceId:device.deviceId,csrfToken:csrf,expiresAt:now+100000} : null;
        }}});
    async function send(method,input,headers={}) {
        const req = Readable.from([JSON.stringify(input ?? {})]);
        Object.assign(req,{method,url:"/workspace-auth/business/shared-sync",headers:{
            host:new URL(origin).host,origin,"content-type":"application/json",
            "x-fmr-device-id":credential.deviceId,"x-fmr-device-secret":credential.secret,
            cookie:"__Host-fmr-workspace-session="+"s".repeat(43),"x-fmr-csrf":csrf,...headers}});
        const result={};
        await handler(req,{writeHead(status,headers){Object.assign(result,{status,headers});},
            end(raw){result.body=JSON.parse(raw);}});
        return result;
    }
    return { ...f, send, connected:v=>{connected=v;}, writable:v=>{writable=v;} };
}
const envelope = (snapshot, changes, fieldProofs) => ({operation:op(snapshot.record,changes),
    proof:{root:snapshot.proofs.root,changes:fieldProofs}});

test("shared sync HTTP issues proofs, applies guarded additions and edits and replays confirmed receipts",async()=>{
    const f=httpFixture(), first=await f.send("GET");
    assert.equal(first.status,200);
    assert.equal(first.headers["cache-control"],"no-store");
    assert.equal(Object.hasOwn(first.body.record,"receipts"),false);
    const request=envelope(first.body,[create],[{}]);
    const saved=await f.send("POST",request);
    assert.equal(saved.status,200);
    const id=saved.body.receipt.idRemap["local-a"];
    assert.equal((await f.send("POST",request)).body.replay,true);
    assert.equal(f.writes(),1);
    const a=(await f.send("GET")).body;
    const edit={kind:"edit",id,generation:1,fields:{notes:{baseFieldRevision:1,value:"note"}}};
    assert.equal((await f.send("POST",envelope(a,[edit],[{notes:a.proofs.stops[id].label}]))).body.code,"BASELINE_INVALID");
    assert.equal((await f.send("POST",envelope(a,[edit],[{notes:a.proofs.stops[id].notes}]))).status,200);
    const conflicting={...edit,fields:{notes:{baseFieldRevision:1,value:"other"}}};
    assert.equal((await f.send("POST",envelope(a,[conflicting],[{notes:a.proofs.stops[id].notes}]))).body.code,"FIELD_CONFLICT");
    assert.equal(f.record().stops[id].notes.value,"note");
    assert.equal(f.writes(),2);
});
test("shared sync HTTP rejects missing session, CSRF, wrong origin and write permission",async()=>{
    const f=httpFixture(), a=(await f.send("GET")).body;
    const request=envelope(a,[create],[{}]);
    assert.equal((await f.send("POST",request,{cookie:""})).status,401);
    assert.equal((await f.send("POST",request,{"x-fmr-csrf":"invalid"})).status,403);
    assert.equal((await f.send("POST",request,{origin:"https://wrong.example"})).status,403);
    f.writable(false);
    assert.equal((await f.send("POST",request)).status,403);
    assert.equal(f.writes(),0);
});
test("shared sync HTTP denies deletion before reference checks and retains receipt on session loss",async()=>{
    const f=httpFixture(), a=(await f.send("GET")).body, request=envelope(a,[create],[{}]);
    f.pause(()=>f.connected(false));
    assert.equal((await f.send("POST",request)).status,403);
    assert.equal(f.writes(),1);
    f.connected(true);
    const retry=await f.send("POST",request);
    assert.equal(retry.body.replay,true);
    const id=retry.body.receipt.idRemap["local-a"], b=(await f.send("GET")).body;
    const del={kind:"delete",id,generation:1,baseRecordRevision:1};
    assert.equal((await f.send("POST",envelope(b,[del],[{}]))).body.code,"SHARED_REFERENCE_CHECK_REQUIRED");
    assert.equal(f.writes(),1);
});

test("confirmed deletion captures a bounded post-deletion inbox fence; only a fresh exact export may automatically re-add",async()=>{
    const f=fixture(),{digest}=require("../fmr-workbook-readd-proof.js");
    let now=Date.parse("2026-12-06T12:00:00Z"),version="7";
    const payload={app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",
        updatedAt:"2026-12-06T11:00:00.000Z",addresses:[{address:create.identity.address,source:"GIS",orderIds:["ORDER-1","ORDER-2"],
            assignmentEvidence:["ORDER-1","ORDER-2"].map(orderId=>({orderId,importedAt:"2026-12-06T10:00:00.000Z",acceptedAt:"2026-12-06T10:30:00.000Z"}))}]};
    let inbox=structuredClone(payload);
    const corrections=JSON.stringify(require("../address-corrections.js").createCorrectionRecord([],new Date(0)));
    const service=f.storage({protectedCheck:async()=>true,clock:()=>now,
        workbookRead:async()=>({file:{id:"inbox",version},contents:JSON.stringify(inbox)}),
        workbookCorrections:async()=>({contents:corrections})});
    const first=await service.save(auth,op(f.initial)),id=first.receipt.idRemap["local-a"];
    await service.save(auth,op(f.record(),[{kind:"delete",id,generation:1,baseRecordRevision:1}]));
    const fence=f.row().workbookFence;
    assert.equal(fence.revision,2);assert.equal(fence.inboxVersion,"7");assert.equal(fence.observedAt,now);
    assert.deepEqual(Object.keys(fence).sort(),["epoch","exportTime","fileId","inboxVersion","observedAt","revision"]);
    const change={kind:"readd",id,generation:1,deletedRevision:2,
        ...Object.fromEntries(["identity","pin","label","notes","source"].map(k=>[k,create[k]])),source:"GIS"};
    const request=op(f.record(),[change]),intent=()=>({digest:digest(inbox),updatedAt:inbox.updatedAt,orderIds:["ORDER-1","ORDER-2"]});
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:false});
    version="8"; // metadata/content replay alone is not a new send
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:false});
    now+=60000;inbox.updatedAt=new Date(now-1).toISOString();
    // A later send of an old assignment, including a legacy artifact,
    // cannot establish new assignment acceptance.
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:false});
    const oldEvidence=inbox.addresses[0].assignmentEvidence;
    delete inbox.addresses[0].assignmentEvidence;
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:false});
    inbox.addresses[0].assignmentEvidence=oldEvidence.map(e=>({...e,
        importedAt:new Date(now-30000).toISOString(),acceptedAt:new Date(now-10000).toISOString()}));
    // Mixed old/new evidence is not an automatic restore.
    const freshEvidence=structuredClone(inbox.addresses[0].assignmentEvidence);
    inbox.addresses[0].assignmentEvidence[1]=oldEvidence[1];
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:false});
    inbox.addresses[0].assignmentEvidence=freshEvidence;
    assert.deepEqual(await service.checkWorkbook(auth,request,{...intent(),orderIds:["WRONG"]}),{eligible:false});
    assert.deepEqual(await service.checkWorkbook(auth,request,{...intent(),digest:"a".repeat(64)}),{eligible:false});
    assert.deepEqual(await service.checkWorkbook(auth,request,intent()),{eligible:true});
    const prior=intent();version="9";inbox={...inbox,updatedAt:new Date(now).toISOString()};
    await assert.rejects(service.save(auth,request,prior),{code:"WORKBOOK_FRESHNESS_REQUIRED"});
    assert.equal(f.record().stops[id],undefined);assert.equal(f.row().pending,null);
    const accepted=await service.save(auth,request,intent());
    assert.equal(f.record().stops[id].generation,2);
    assert.equal(f.record().stops[id].source.value,"GIS");
    assert.deepEqual(f.row().workbookFence,fence);
    // Exact receipt replay is safe after a later export; no second write.
    const writes=f.writes();version="10";inbox={...payload};
    assert.deepEqual((await service.save(auth,request,prior)).receipt,accepted.receipt);
    assert.equal(f.writes(),writes);
    await service.save(auth,op(f.record(),[{kind:"delete",id,generation:2,baseRecordRevision:3}]));
    assert.equal(f.row().workbookFence.revision,4);
    assert.equal(f.record().stops[id],undefined);
    const next=op(f.record(),[{...change,generation:2,deletedRevision:4}]);
    assert.deepEqual(await service.checkWorkbook(auth,next,prior),{eligible:false});
});

test("existing candidate reservation persists only a bounded fence and preserves it during library writes",async()=>{
    let doc=null,rev=0;
    const store=createFirestoreDriveSaveStore({environment:"candidate",workspaceId:"scope",request:async options=>{
        const url=new URL(options.url);
        assert.ok(url.pathname.endsWith("-manualWork"));
        if(options.method==="GET"){
            if(!doc)throw {response:{data:{error:{status:"NOT_FOUND"}}}};
            return structuredClone(doc);
        }
        const condition=doc?url.searchParams.get("currentDocument.updateTime"):url.searchParams.get("currentDocument.exists");
        assert.equal(condition,doc?doc.updateTime:"false");
        const mask=url.searchParams.getAll("updateMask.fieldPaths");
        assert.ok(mask.includes("pending"));
        const fields={...(doc?.fields||{})};
        for(const key of mask)fields[key]=structuredClone(options.data.fields[key]);
        doc={fields,updateTime:String(++rev)};return structuredClone(doc);
    }});
    const pending={id:randomUUID(),fileId:"shared-record",baseVersion:"1",baseDigest:"a".repeat(64),
        targetDigest:"b".repeat(64),startedAt:1};
    const fence={epoch:randomUUID(),revision:2,fileId:"inbox",inboxVersion:"7",
        exportTime:"2026-12-06T11:00:00.000Z",observedAt:Date.parse("2026-12-06T12:00:00Z")};
    assert.equal(await store.compareAndSet("manualWork",null,pending),true);
    await assert.rejects(store.compareAndSet("manualWork","1",pending,fence));
    assert.equal(await store.compareAndSet("manualWork","1",null,fence),true);
    assert.deepEqual((await store.read("manualWork")).workbookFence,fence);
    assert.equal(await store.compareAndSet("manualWork","2",{...pending,id:randomUUID(),fileId:"manual"}),true);
    assert.equal(await store.compareAndSet("manualWork","3",null),true);
    assert.deepEqual(await store.read("manualWork"),{version:"4",pending:null,workbookFence:fence});
    assert.deepEqual(Object.keys(doc.fields).sort(),["pending","workbookFence"]);
});
