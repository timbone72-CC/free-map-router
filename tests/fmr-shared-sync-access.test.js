"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("../fmr-workspace-store.js");
const { createSharedSyncAccess } = require("../fmr-shared-sync-access.js");
const { createSharedSyncStorage } = require("../fmr-shared-sync-storage.js");
const { createActiveRouteAccess, createActiveRouteProof } = require("../fmr-active-route-access.js");
const { createActiveRouteStorage } = require("../fmr-active-route-storage.js");
const routeEngine = require("../fmr-active-route-sync.js");
const { createRecord } = require("../fmr-shared-sync.js");
const { FILE_KINDS } = require("../fmr-workspace-access.js");
const ROOT = "projects/free-map-router/databases/fmr-auth/documents";
const BASE = "https://firestore.googleapis.com/v1/" + ROOT;
const start = Date.parse("2026-12-01T12:00:00Z");
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const credential = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const userCredential = { deviceId: "00000000-0000-4000-8000-000000000002", secret: "b".repeat(43) };
const existingFileIds = Object.fromEntries(FILE_KINDS.map(k => [k, "file-" + k]));
const fileId = "new-shared", folderId = "folder";
const hash = value => createHash("sha256").update(value).digest("hex");
const failure = status => Object.assign(Error("private provider"), { response: { data: { error: { status } } } });
const claimName = ROOT + "/fmr_workspace_resource_claims/" + hash(fileId);
const stateName = ROOT + "/fmr_workspaces/candidate-first";
function fixture() {
    let now = start, serial = 0;
    const documents = new Map(), commits = [];
    let workspaceReads = 0, bindingReads = 0;
    const state = {
        workspace: { schemaVersion: 1, ...actor, ownerSubject: actor.subject, status: "active" },
        memberships: ["owner","user"].map(subject => ({ workspaceId: "first", subject, role: subject, status: "active" })),
        resources: { environment: "candidate", workspaceId: "first", grantSubject: "owner", folderId, fileIds: existingFileIds },
        permissions: [{ subject: "owner", grants: ["read:propertyNotes","write:propertyNotes","read:manualWork"], ceiling: [] }],
        devices: [[credential,"owner"],[userCredential,"user"]].map(([c, subject]) => ({ deviceId: c.deviceId, subject,
            label: subject, status: "approved", credentialHash: hash(c.secret), createdAt: start, changedAt: start })),
        entitlements: { schemaVersion: 1, status: "active", userAllowance: 2, deviceAllowance: 3,
            expiresAt: start + 1000000, features: ["permanentSync"] }
    };
    delete state.workspace.subject;
    function set(name, field, value) {
        documents.set(name, { name, updateTime: new Date(start + ++serial * 1000).toISOString(),
            fields: { [field]: { stringValue: JSON.stringify(value) } } });
    }
    set(stateName, "state", state);
    const request = async options => {
        if (options.method === "GET") {
            workspaceReads++;
            const doc = documents.get(options.url.slice("https://firestore.googleapis.com/v1/".length));
            if (!doc) throw failure("NOT_FOUND");
            return structuredClone(doc);
        }
        assert.equal(options.method, "POST");
        assert.equal(options.url, BASE + ":commit");
        const writes = options.data.writes;
        commits.push(writes);
        if (writes.some(w => w.currentDocument.exists === false ? documents.has(w.update.name) :
            documents.get(w.update.name)?.updateTime !== w.currentDocument.updateTime)) throw failure("FAILED_PRECONDITION");
        for (const w of writes) {
            const [field] = Object.keys(w.update.fields);
            set(w.update.name, field, JSON.parse(w.update.fields[field].stringValue));
        }
        return { commitTime: new Date(start + serial * 1000).toISOString(),
            writeResults: writes.map(w => ({ updateTime: documents.get(w.update.name).updateTime })) };
    };
    const store = createFirestoreWorkspaceStore({ environment: "candidate", request, clock: () => now, allowProvisioning: true });
    let generation = "g1", grantSubject = "owner", hook = null, grantCalls = 0;
    const grant = { currentBinding: async () => { bindingReads++; return { subject: grantSubject, generation }; },
        access: async binding => { grantCalls++; if (hook) await hook();
            return { subject: binding.subject, generation: binding.generation, accessToken: "fixture-token" }; } };
    const adapter = () => createSharedSyncAccess({ workspaceStore: store, grant, workspaceId: "first", subject: "owner",
        folderId, fileId, existingFileIds, clock: () => now });
    const input = () => ({ workspaceId: "first", ownerSubject: "owner", folderId, fileId,
        expectedVersion: documents.get(stateName).updateTime });
    const register = () => store.registerSharedSyncResource(input());
    const bind = () => adapter().bind({ actor, credential, sessionExpiresAt: start + 100000 });
    const mutate = fn => {
        const current = JSON.parse(documents.get(stateName).fields.state.stringValue);
        fn(current); set(stateName, "state", current);
    };
    return { documents, store, request, input, register, bind, adapter, mutate, commits, set, grant,
        advance: ms => { now += ms; }, generation: v => { generation = v; }, grantSubject: v => { grantSubject = v; },
        hook: fn => { hook = fn; }, grantCalls: () => grantCalls,
        workspaceReads: () => workspaceReads, bindingReads: () => bindingReads, now: () => now };
}
test("private resource registration atomically extends existing workspace without changing six file mappings", async () => {
    const f = fixture(), old = await f.store.authorizeBusiness(actor, credential, [{ action: "shared.read", category: "addresses" }], true);
    await assert.rejects(f.bind()({ action: "read" }), { code: "WORKSPACE_ACTION_DENIED" });
    await f.register();
    assert.equal(f.commits.length, 1);
    assert.deepEqual(f.commits[0].map(w => w.update.name), [stateName, claimName]);
    const decision = await f.store.authorizeSharedSync(actor, credential, "read");
    assert.equal(decision.sharedSyncFileId, fileId);
    assert.deepEqual(decision.fileIds, old.fileIds);
    const binding = await f.bind()({ action: "read" });
    assert.equal(binding.fileId, fileId);
    assert.equal(binding.fullOwnerScope, true);
    assert.equal(binding.accessToken, "fixture-token");
    assert.equal(binding.role, "owner");
    assert.equal(Object.hasOwn(binding, "observedBasesVerified"), false);
    await assert.rejects(f.register());
    await assert.rejects(f.bind()({ action: "write" }), { code: "SHARED_ACCESS_DENIED" });
});
test("stale, overlapping, and globally claimed resource registration do not alter workspace", async () => {
    for (const variant of ["stale","existing","claim","disabled"]) {
        const f = fixture(), input = f.input();
        let store = f.store;
        if (variant === "stale") input.expectedVersion = new Date(start).toISOString();
        if (variant === "existing") input.fileId = existingFileIds.backup;
        if (variant === "claim") f.set(claimName, "claim", { schemaVersion: 1, environment: "production", workspaceId: "other", resourceId: fileId });
        if (variant === "disabled") store = createFirestoreWorkspaceStore({ environment: "candidate", request: f.request });
        await assert.rejects(store.registerSharedSyncResource(input));
        assert.equal(Object.hasOwn(JSON.parse(f.documents.get(stateName).fields.state.stringValue), "sharedSyncFileId"), false);
    }
});
test("missing or mismatched exclusive resource claim blocks access before grant acquisition", async () => {
    const f = fixture(); await f.register();
    f.documents.delete(claimName);
    await assert.rejects(f.bind()({ action: "read" }));
    f.set(claimName, "claim", { schemaVersion: 1, environment: "candidate", workspaceId: "other", resourceId: fileId });
    await assert.rejects(f.bind()({ action: "read" }));
    assert.equal(f.grantCalls(), 0);
});
test("actual device, entitlement, and category policy denies revoked, unlicensed, or unauthorized access", async () => {
    for (const mutate of [s => { s.devices[0].status = "revoked"; },
        s => { s.entitlements.status = "suspended"; }, s => { s.entitlements.features = []; },
        s => { s.permissions[0].grants = []; }, s => { s.memberships[0].status = "revoked"; }]) {
        const f = fixture(); await f.register(); f.mutate(mutate);
        await assert.rejects(f.bind()({ action: "read" }));
        assert.equal(f.grantCalls(), 0);
    }
    const f = fixture(); await f.register();
    await assert.rejects(f.store.authorizeSharedSync({ ...actor, subject: "user" }, userCredential, "read"));
    await assert.rejects(f.store.authorizeSharedSync(actor, userCredential, "read"));
    await assert.rejects(f.store.authorizeSharedSync(actor, { ...credential, secret: "z".repeat(43) }, "read"));
    assert.throws(() => f.adapter().bind({ actor: { ...actor, subject: "user" }, credential: userCredential, sessionExpiresAt: start + 1000 }));
});
test("write and delete intent checks use actual owner write grants; adapter does not fabricate baseline proof", async () => {
    const f = fixture(); await f.register();
    assert.equal((await f.store.authorizeSharedSync(actor, credential, "write")).role, "owner");
    assert.equal((await f.store.authorizeSharedSync(actor, credential, "delete")).role, "owner");
    f.mutate(s => { s.permissions[0].grants = ["read:propertyNotes"]; });
    await f.bind()({ action: "read" });
    await assert.rejects(f.store.authorizeSharedSync(actor, credential, "write"));
    await assert.rejects(f.store.authorizeSharedSync(actor, credential, "delete"));
    await assert.rejects(f.bind()({ action: "write", operation: { observedBasesVerified: true } }));
});
test("session expiry and grant or policy changes during renewal deny access", async () => {
    for (const change of [f => f.advance(100001), f => f.generation("g2"), f => f.grantSubject("other"),
        f => f.mutate(s => { s.devices[0].status = "revoked"; }),
        f => f.mutate(s => { s.devices[0].label = "new"; })]) {
        const f = fixture(); await f.register(); f.hook(() => change(f));
        await assert.rejects(f.bind()({ action: "read" }));
    }
});
test("storage read uses actual workspace decision and scoped grant; revocation during provider read suppresses disclosure", async () => {
    const f = fixture(); await f.register();
    const record = createRecord({ workspaceId: "first", subject: "owner" });
    const contents = JSON.stringify(record), meta = { id: fileId, name: "Field Route Navigator Shared Data.json",
        mimeType: "application/json", parents: [folderId], trashed: false, version: "1", size: String(Buffer.byteLength(contents)) };
    let revoke = false;
    const storage = createSharedSyncStorage({ environment: "candidate", workspaceId: "first", subject: "owner",
        folderId, fileId, existingFileIds: Object.values(existingFileIds), exclusiveWriter: true,
        store: { read: async () => null, compareAndSet: async () => { throw Error("no writes"); } },
        fetchImpl: async (target, options) => {
            assert.equal(options.headers.authorization, "Bearer fixture-token");
            assert.equal(options.method, "GET");
            const u = new URL(target);
            if (u.pathname.endsWith("/" + folderId)) return Response.json({ id: folderId, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false });
            if (u.pathname === "/drive/v3/files") return Response.json({ files: [meta] });
            if (u.searchParams.get("alt") === "media") {
                if (revoke) f.mutate(s => { s.devices[0].status = "revoked"; });
                return new Response(contents);
            }
            return Response.json(meta);
        } });
    const result = await storage.read(f.bind());
    assert.equal(result.record.workspaceId, "first");
    assert.equal(Object.hasOwn(result.record, "receipts"), false);
    revoke = true;
    await assert.rejects(storage.read(f.bind()));
});

test("private shared provisioning inspection requires exact candidate pins, active licensed owner and no prior registration", async () => {
    const f = fixture();
    const input = {workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds};
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input)); // active non-owner
    f.mutate(s => { s.memberships[1].status = "revoked"; });
    assert.equal((await f.store.inspectSharedSyncProvisioning(input)).version, f.input().expectedVersion);
    await assert.rejects(f.store.inspectSharedSyncProvisioning({...input,folderId:"wrong"}));
    await assert.rejects(f.store.inspectSharedSyncProvisioning({...input,fileIds:{...existingFileIds,backup:"wrong"}}));
    const disabled = createFirestoreWorkspaceStore({environment:"candidate",request:f.request});
    await assert.rejects(disabled.inspectSharedSyncProvisioning(input));
    f.mutate(s => {s.entitlements.features = [];});
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input));
    f.mutate(s => {s.entitlements.features = ["permanentSync"];});
    await f.register();
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input));
});
test("private migration preflight verifies registered shared pin and exclusive claim without writes",async()=>{
    const f=fixture(),input={workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds};
    f.mutate(s=>{s.memberships[1].status="revoked";});
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input,fileId));
    await f.register();
    const count=f.commits.length;
    assert.equal((await f.store.inspectSharedSyncProvisioning(input,fileId)).version,f.input().expectedVersion);
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input,"wrong"));
    f.documents.delete(claimName);
    await assert.rejects(f.store.inspectSharedSyncProvisioning(input,fileId));
    assert.equal(f.commits.length,count);
});

test("inactive route resource claims are create-only, licensed and globally unique",async()=>{
    const f=fixture();
    f.mutate(s=>{s.memberships[1].status="revoked";s.entitlements.features.push("routing");});
    await f.register();
    const scope={workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds,sharedFileId:fileId};
    const pin="active-route";
    const before=await f.store.inspectActiveRouteProvisioning(scope);
    const reg={...scope,fileId:pin,expectedVersion:before.version};
    await assert.rejects(f.store.registerActiveRouteResource({...reg,fileId:existingFileIds.backup}));
    await assert.rejects(f.store.registerActiveRouteResource({...reg,fileId:fileId}));
    await f.store.registerActiveRouteResource(reg);
    const d=await f.store.authorizeActiveRoute(actor,credential,"write");
    assert.equal(d.activeRouteFileId,pin);assert.equal(d.sharedSyncFileId,fileId);
    assert.deepEqual(d.fileIds,existingFileIds);
    const routeClaim=ROOT+"/fmr_workspace_resource_claims/"+hash(pin);
    assert.deepEqual(f.commits.at(-1).map(w=>w.update.name),[stateName,routeClaim]);
    await assert.rejects(f.store.registerActiveRouteResource(reg));
    await assert.rejects(f.store.authorizeActiveRoute(actor,userCredential,"read"));
    f.documents.delete(routeClaim);
    await assert.rejects(f.store.authorizeActiveRoute(actor,credential,"read"));
    f.set(routeClaim,"claim",{schemaVersion:1,environment:"candidate",workspaceId:"other",resourceId:pin});
    await assert.rejects(f.store.authorizeActiveRoute(actor,credential,"read"));
    f.set(routeClaim,"claim",{schemaVersion:1,environment:"candidate",workspaceId:"first",resourceId:pin});
    f.documents.delete(claimName);
    await assert.rejects(f.store.authorizeActiveRoute(actor,credential,"read"));
});

test("inactive route claim rejects stale, collision, multi-user and revoked device conditions",async()=>{
    const f=fixture();await f.register();
    const scope={workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds,sharedFileId:fileId};
    await assert.rejects(f.store.inspectActiveRouteProvisioning(scope));
    f.mutate(s=>{s.memberships[1].status="revoked";s.entitlements.features.push("routing");});
    const before=await f.store.inspectActiveRouteProvisioning(scope);
    const reg={...scope,fileId:"active-route",expectedVersion:before.version};
    await assert.rejects(f.store.registerActiveRouteResource({...reg,expectedVersion:new Date(start).toISOString()}));
    const collision=ROOT+"/fmr_workspace_resource_claims/"+hash(reg.fileId);
    f.set(collision,"claim",{schemaVersion:1,environment:"production",workspaceId:"other",resourceId:reg.fileId});
    await assert.rejects(f.store.registerActiveRouteResource(reg));
    assert.equal(Object.hasOwn(JSON.parse(f.documents.get(stateName).fields.state.stringValue),"activeRouteFileId"),false);
    f.documents.delete(collision);
    await f.store.registerActiveRouteResource(reg);
    f.mutate(s=>{s.devices[0].status="revoked";});
    await assert.rejects(f.store.authorizeActiveRoute(actor,credential,"read"));
    f.mutate(s=>{s.devices[0].status="approved";s.entitlements.features=["permanentSync"];});
    await assert.rejects(f.store.authorizeActiveRoute(actor,credential,"read"));
});

test("private recovery inspection checks registered route and shared claims without granting provisioning",async()=>{
    const f=fixture();
    f.mutate(s=>{s.memberships[1].status="revoked";s.entitlements.features.push("routing");});
    await f.register();
    const scope={workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds,sharedFileId:fileId};
    const before=await f.store.inspectActiveRouteProvisioning(scope);
    const pin="active-route";
    await f.store.registerActiveRouteResource({...scope,fileId:pin,expectedVersion:before.version});
    const count=f.commits.length;
    assert.ok((await f.store.inspectActiveRouteProvisioning(scope,pin)).version);
    await assert.rejects(f.store.inspectActiveRouteProvisioning(scope,"wrong-pin"));
    await assert.rejects(f.store.inspectActiveRouteProvisioning(scope));
    f.documents.delete(ROOT+"/fmr_workspace_resource_claims/"+hash(pin));
    await assert.rejects(f.store.inspectActiveRouteProvisioning(scope,pin));
    assert.equal(f.commits.length,count);
});

async function terminalReadFixture(kind, afterProviderRead = null) {
    const f = fixture();
    f.mutate(s => { s.memberships[1].status = "revoked"; s.entitlements.features.push("routing"); });
    await f.register();
    const routeId = "active-route";
    const routeScope = {workspaceId:"first",ownerSubject:"owner",folderId,fileIds:existingFileIds,sharedFileId:fileId};
    if (kind === "route") {
        const {version} = await f.store.inspectActiveRouteProvisioning(routeScope);
        await f.store.registerActiveRouteResource({...routeScope,fileId:routeId,expectedVersion:version});
    }
    const address = createRecord({workspaceId:"first",subject:"owner"});
    const files = {[fileId]:{name:"Field Route Navigator Shared Data.json",raw:JSON.stringify(address)}};
    if (kind === "route") files[routeId] = {name:"Field Route Navigator Active Route.json",
        raw:JSON.stringify(routeEngine.createRecord({workspaceId:"first",subject:"owner",addressEpoch:address.epoch}))};
    const meta = id => ({id,name:files[id].name,mimeType:"application/json",parents:[folderId],
        trashed:false,version:"1",size:String(Buffer.byteLength(files[id].raw))});
    let providerReads=0, reservationReads=0, sessionReads=0, validSession=true, changed=false;
    const control = {f,routeId,session:()=>{validSession=false;}};
    const fetchImpl = async (target, options) => {
        providerReads++;
        assert.equal(options.method,"GET");
        assert.equal(options.headers.authorization,"Bearer fixture-token");
        const u=new URL(target);
        if (u.pathname.endsWith("/"+folderId)) return Response.json({
            id:folderId,name:"Free Map Router",mimeType:"application/vnd.google-apps.folder",trashed:false});
        if (u.pathname==="/drive/v3/files") {
            const ids=Object.keys(files).filter(id=>u.searchParams.get("q").includes("name = '"+files[id].name+"'"));
            assert.ok(ids.length);
            return Response.json({files:ids.map(meta)});
        }
        const id=u.pathname.split("/").at(-1);
        assert.ok(files[id]);
        if (u.searchParams.get("alt")==="media") {
            if (!changed) { changed=true; afterProviderRead?.(control); }
            return new Response(files[id].raw);
        }
        return Response.json(meta(id));
    };
    const store={read:async()=>{reservationReads++;return null;},
        compareAndSet:async()=>{throw Error("Read cannot write");}};
    const context={actor,credential,sessionExpiresAt:start+100000,
        revalidateSession:async()=>{sessionReads++;return validSession;}};
    const common={workspaceId:"first",subject:"owner",folderId,clock:f.now};
    const storageConfig={...common,environment:"candidate",exclusiveWriter:true,
        existingFileIds:Object.values(existingFileIds),store,fetchImpl};
    let storage,bound;
    if (kind==="route") {
        const scope={...common,fileId:routeId,sharedFileId:fileId};
        const proofs=createActiveRouteProof({...scope,key:"a".repeat(64)});
        bound=createActiveRouteAccess({...scope,proofs,workspaceStore:f.store,grant:f.grant,existingFileIds}).bind(context);
        storage=createActiveRouteStorage({...storageConfig,fileId:routeId,sharedFileId:fileId});
    } else {
        bound=f.adapter().bind(context);
        storage=createSharedSyncStorage({...storageConfig,fileId});
    }
    const startReads=f.workspaceReads();
    return {f,bound,storage,counts:()=>({
        workspace:f.workspaceReads()-startReads,binding:f.bindingReads(),access:f.grantCalls(),
        provider:providerReads,reservation:reservationReads,session:sessionReads})};
}

for (const kind of ["shared","route"]) {
    test(kind+" terminal read confirms policy and grant without acquiring an unused bearer",async()=>{
        const x=await terminalReadFixture(kind);
        const record=await x.storage.read(x.bound);
        assert.equal(record.record.workspaceId,"first");
        assert.deepEqual(x.counts(),{workspace:kind==="shared"?9:12,binding:3,access:1,
            provider:kind==="shared"?4:7,reservation:2,session:4});
    });
    test(kind+" terminal confirmation cannot authorize a write or start without a prior read",async()=>{
        const x=await terminalReadFixture(kind);
        await assert.rejects(x.bound({action:"read",confirmOnly:true}));
        await assert.rejects(x.bound({action:"write",confirmOnly:true}));
        assert.equal(x.counts().access,0);
        const first=await x.bound({action:"read"});
        assert.equal(first.accessToken,"fixture-token");
        const last=await x.bound({action:"read",confirmOnly:true});
        assert.equal(Object.hasOwn(last,"accessToken"),false);
        assert.equal(last.policyVersion,first.policyVersion);
        assert.equal(last.grantGeneration,first.grantGeneration);
        await assert.rejects(x.bound({action:"write",confirmOnly:true}));
        assert.equal(x.counts().access,1);
    });
    test(kind+" terminal read refuses changed authority during provider I/O",async()=>{
        for (const change of [
            ({f})=>f.mutate(s=>{s.devices[0].status="revoked";}),
            ({f})=>f.mutate(s=>{s.entitlements.status="suspended";}),
            ({f})=>f.mutate(s=>{s.devices[0].label="new";}),
            ({f,routeId})=>f.documents.delete(kind==="route"
                ? ROOT+"/fmr_workspace_resource_claims/"+hash(routeId):claimName),
            ({f})=>f.generation("g2"),
            ({f})=>f.grantSubject("other"),
            ({f})=>f.advance(100001),
            ({session})=>session()
        ]) {
            const x=await terminalReadFixture(kind,change);
            await assert.rejects(x.storage.read(x.bound));
            assert.equal(x.counts().access,1);
        }
    });
}
