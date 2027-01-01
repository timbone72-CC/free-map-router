"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto, createHash } = require("node:crypto");
const { createConnection, createPermanentRecords } = require("../fmr-connection-ui.js");
const corrections = require("../address-corrections.js");
const library = require("../manual-work-library.js");
const date = new Date("2026-11-29T12:00:00Z");
const hash = s => createHash("sha256").update(s).digest("hex");
const csrf = "a".repeat(64);
const record = (address, alias) => corrections.createCorrectionRecord([{ id: "a", address, addressAliases: [alias] }], date);
function fixture() {
    let online = true, connected = true, failed = false;
    const files = {
        corrections: JSON.stringify(corrections.createCorrectionRecord([], date)),
        manualWork: JSON.stringify(library.emptyLibrary(date)),
    };
    const calls = [];
    let navigation = 0, pause = null;
    const controller = createConnection({
        online: () => online, navigate: () => { navigation++; }, render() {},
        request: async (url, options) => {
            calls.push({ url, options });
            assert.equal(options.credentials, "same-origin");
            assert.equal(options.redirect, "error");
            if (url === "/auth/status") return Response.json(connected
                ? { connected: true, email: "company@example.com", csrfToken: csrf } : { connected: false });
            const kind = url === "/api/drive/address-corrections" ? "corrections" :
                url === "/api/drive/manual-work" ? "manualWork" : null;
            assert.ok(kind, url);
            if (!connected) return Response.json({ code: "SESSION_REQUIRED" }, { status: 401 });
            if (options.method === "GET") return Response.json({ contents: files[kind] });
            assert.equal(options.headers["x-fmr-csrf"], csrf);
            const input = JSON.parse(options.body);
            if (pause) await pause(kind);
            if (failed || hash(files[kind]) !== input.expectedDigest) return Response.json({ code: "DRIVE_SAVE_STALE" }, { status: 409 });
            const merged = kind === "corrections"
                ? corrections.mergeCorrectionRecords(JSON.parse(files[kind]), input.record, date)
                : library.mergeManualWorkLibraries(JSON.parse(files[kind]), input.record, date);
            files[kind] = JSON.stringify(merged);
            return Response.json({ contents: files[kind], digest: hash(files[kind]) });
        },
    });
    const api = createPermanentRecords({ request: controller.permanentRequest, crypto: webcrypto });
    return { api, controller, files, calls, offline: () => { online = false; },
        disconnect: () => { connected = false; }, fail: () => { failed = true; },
        navigation: () => navigation, pause: fn => { pause = fn; } };
}
const legacy = () => { assert.fail("legacy browser Google authorization called"); };
function correctionOwner(f) {
    const source = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
    const start = source.indexOf("async function loadPermanentAddressCorrections()");
    const end = source.indexOf("async function sendDisplayedRouteOrderToWorkbook()", start);
    assert.ok(start >= 0 && end > start);
    const ctx = {
        FMRStartup: {}, FMRPermanentRecords: f.api, ...corrections,
        correctionObservedDigest: null, correctionWriteQueue: Promise.resolve(),
        streetCorrectionRecord: corrections.createCorrectionRecord([], date),
        currentDriveToken: legacy, requestDriveToken: legacy,
        loadAddressCorrectionsFromDrive: legacy, saveAddressCorrectionsToDrive: legacy,
        setAddressCorrectionStatus(message) { ctx.status = message; },
        plannerFocusedStopId: null, renderJobsList() {}, renderRouteList() {},
    };
    vm.runInNewContext(source.slice(start, end), ctx);
    return ctx;
}
test("existing correction owner uses one session, verifies saves, rejects stale edits without a fresh-digest resend", async () => {
    const f = fixture(), owner = correctionOwner(f);
    await owner.loadPermanentAddressCorrections();
    const first = await owner.commitCorrectionDelta(record("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
    assert.equal(first.corrections.length, 1);
    assert.equal(owner.correctionObservedDigest, hash(f.files.corrections));
    f.files.corrections = JSON.stringify(corrections.mergeCorrectionRecords(JSON.parse(f.files.corrections),
        record("200 Main St, Elk City, OK", "200 Mane St, Elk City, OK"), date));
    const prior = f.files.corrections;
    const failed = await owner.commitCorrectionDelta(record("100 Maine St, Elk City, OK", "100 Mane St, Elk City, OK"));
    assert.equal(failed, null);
    assert.match(owner.status, /Another device changed/);
    assert.equal(f.files.corrections, prior);
    assert.equal(f.calls.filter(c => c.url === "/auth/status").length, 1);
    assert.equal(f.calls.filter(c => c.options.method === "POST").length, 2);
    assert.equal(f.navigation(), 0);
});
test("unobserved conflicting correction stops before POST; offline and expired session never prompt", async () => {
    const f = fixture(), owner = correctionOwner(f);
    f.files.corrections = JSON.stringify(record("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
    assert.equal(await owner.commitCorrectionDelta(record("100 Maine St, Elk City, OK", "100 Mane St, Elk City, OK")), null);
    assert.match(owner.status, /different shared correction/);
    assert.equal(f.calls.filter(c => c.options.method === "POST").length, 0);
    f.disconnect();
    await assert.rejects(owner.loadPermanentAddressCorrections(), /Connect Google in Settings/);
    f.offline();
    const count = f.calls.length;
    assert.equal(await owner.commitCorrectionDelta(record("200 Main St, Elk City, OK", "200 Mane St, Elk City, OK")), null);
    assert.equal(f.calls.length, count);
    assert.equal(f.navigation(), 0);
});
function libraryOwner(f, local) {
    const source = fs.readFileSync(path.join(__dirname, "../manual-gigs.js"), "utf8");
    const start = source.indexOf("    async function syncSessionManualWorkLibrary(");
    const end = source.indexOf("    async function savePropertyPermanently(", start);
    assert.ok(start >= 0 && end > start);
    const map = new Map();
    const localStorage = { getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k, String(v)) };
    library.writeManualWork(localStorage, local);
    const ctx = {
        root: { FMRStartup: {}, FMRPermanentRecords: f.api }, ...library,
        localStorage, manualWorkLibrary: local, manualWorkSyncPromise: null, jobs: [],
        editingSchedulePropertyId:null,editingGigId:null,renderCount:0,persistCount:0,
        requestDriveToken: legacy, loadManualWorkFromDrive: legacy, saveManualWorkToDrive: legacy,
        persistManualWork(next) { ctx.persistCount++;ctx.manualWorkLibrary = library.writeManualWork(localStorage, next); },
        writeJobs(next) { ctx.jobs = next; },
        renderManualWorkList() {ctx.renderCount++;}, renderHomeDueSummary() {ctx.renderCount++;}, renderJobsList() {ctx.renderCount++;},
        setManualWorkStatus(message) { ctx.status = message; },
    };
    vm.runInNewContext(source.slice(start, end), ctx);
    return ctx;
}
test("existing library sync owner preserves an unsent schedule on failure and verifies it on explicit retry", async () => {
    const f = fixture();
    let local = library.upsertPropertyFromStop(library.emptyLibrary(date), { id: "a", address: "100 Main St, Elk City, OK" }, { now: date, idFactory: () => "property-1" });
    local = library.upsertRepeatTemplate(local, "property-1", { source: "HNP", expectedPay: "18", recurrenceCount: 30, recurrenceUnit: "days", nextDueDate: "2026-12-01" }, { now: date, idFactory: () => "template-1" });
    const owner = libraryOwner(f, local);
    f.fail();
    assert.equal((await owner.syncManualWorkLibrary("Saved")).saved, false);
    assert.equal(library.readManualWork(owner.localStorage).templates[0].nextDueDate, "2026-12-01");
    assert.equal(JSON.parse(f.files.manualWork).templates.length, 0);
    // New successful request uses the original local record, not the failed response.
    const retry = fixture();
    owner.root.FMRPermanentRecords = retry.api;
    assert.equal((await owner.syncManualWorkLibrary("Saved")).saved, true);
    assert.equal(JSON.parse(retry.files.manualWork).templates[0].nextDueDate, "2026-12-01");
    assert.equal(retry.navigation(), 0);
});
test("both permanent record actions serialize through the same session without competing sign-in prompts", async () => {
    const f = fixture();
    const [a,b] = await Promise.all([
        f.api.read("corrections", corrections.parseCorrectionRecord),
        f.api.read("manualWork", library.parseManualWorkRecord),
    ]);
    assert.equal(a.digest, hash(f.files.corrections));
    assert.equal(b.digest, hash(f.files.manualWork));
    assert.equal(f.calls.filter(c => c.url === "/auth/status").length, 1);
    assert.equal(f.navigation(), 0);
});
test("library delta refuses stale edits and does not resend unchanged remote rows",()=>{
    const f=fixture();
    const a=library.upsertPropertyFromStop(library.emptyLibrary(date),{id:"a",address:"100 Main St"},{now:date,idFactory:()=>"a"});
    const b=library.upsertPropertyFromStop(a,{id:"b",address:"200 Main St"},{now:date,idFactory:()=>"b"});
    const archived=library.setPropertyArchived(a,"a",true,new Date(date.getTime()+1000));
    const delta=f.api.planDelta("manualWork",a,b,archived);
    assert.equal(delta.changed,true);
    assert.deepEqual(delta.record.properties.map(p=>p.propertyId),["b"]);
    assert.equal(f.api.planDelta("manualWork",a,a,archived).changed,false);
    assert.throws(()=>f.api.planDelta("manualWork",null,a,archived),{code:"PERMANENT_DELTA_CONFLICT"});
});
test("approved correction intents survive offline restart and only retire after verified save",async()=>{
    const {createCorrectionQueue}=require("../fmr-connection-ui.js");
    const f=fixture(),rows=new Map(),storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)};
    const scope={environment:"candidate",workspaceId:"w",subject:"owner",deviceId:"d"};
    let online=false;
    const open=()=>createCorrectionQueue({storage,scope,api:f.api,parse:corrections.parseCorrectionRecord,
        canUseLocal:()=>true,isConnected:()=>online});
    const q=open(),change=record("100 Main St","100 Mane St");
    q.enqueue(change,null);
    assert.equal((await q.resume()).pending,1);
    online=true;assert.equal((await open().resume()).pending,0);
    assert.equal(JSON.parse(f.files.corrections).corrections.length,1);
    const current=await f.api.read("corrections",corrections.parseCorrectionRecord);
    const delta=record("100 New St","100 Mane St");
    open().enqueue(delta,current.record);
    f.files.corrections=JSON.stringify(record("100 Other St","100 Mane St"));
    await assert.rejects(open().resume(),{code:"PERMANENT_DELTA_CONFLICT"});
    assert.equal(open().count(),1);
});

test("quiet periodic library sync skips unchanged writes and renders and preserves an active editor",async()=>{
    const f=fixture(),owner=libraryOwner(f,library.emptyLibrary(date));
    const observed="fmr_manual_work_observed_v1";
    owner.localStorage.setItem(observed,f.files.manualWork);
    const first=await owner.syncManualWorkLibrary("Synced",{quiet:true});
    assert.equal(first.saved,true);assert.equal(owner.persistCount,0);assert.equal(owner.renderCount,0);
    assert.equal(f.calls.filter(c=>c.options.method==="POST").length,0);
    owner.editingSchedulePropertyId="draft";const before=f.calls.length;
    const deferred=await owner.syncManualWorkLibrary("Synced",{quiet:true});
    assert.equal(deferred.deferred,true);assert.equal(f.calls.length,before);
    owner.editingSchedulePropertyId=null;
    const original=owner.root.FMRPermanentRecords;
    owner.root.FMRPermanentRecords={...original,read:async(...args)=>{
        const remote=await original.read(...args);owner.editingSchedulePropertyId="new-draft";return remote;
    }};
    assert.equal((await owner.syncManualWorkLibrary("Synced",{quiet:true})).deferred,true);
    assert.equal(owner.persistCount,0);assert.equal(owner.renderCount,0);
    owner.editingSchedulePropertyId=null;owner.root.FMRPermanentRecords=original;
    const newer=library.emptyLibrary(new Date(date.getTime()+1000));
    f.files.manualWork=JSON.stringify(newer);
    assert.equal((await owner.syncManualWorkLibrary("Synced",{quiet:true})).saved,true);
    assert.equal(owner.persistCount,1);assert.equal(owner.renderCount,3);
});

test("quiet library checks never upload a local delta or hydrate an absent shared address",async()=>{
    const f=fixture();
    const local=library.upsertPropertyFromStop(library.emptyLibrary(date),{id:"a",address:"100 Main St"},{now:date,idFactory:()=>"a"});
    const dirty=libraryOwner(f,local);
    dirty.localStorage.setItem("fmr_manual_work_observed_v1",f.files.manualWork);
    assert.equal((await dirty.syncManualWorkLibrary("Synced",{quiet:true})).saved,false);
    assert.equal(f.calls.filter(c=>c.options.method==="POST").length,0);
    assert.equal(dirty.persistCount,0);
    const clean=libraryOwner(f,library.emptyLibrary(date));
    clean.localStorage.setItem("fmr_manual_work_observed_v1",f.files.manualWork);
    f.files.manualWork=JSON.stringify(local);
    const refreshed=await clean.syncManualWorkLibrary("Synced",{quiet:true});
    assert.equal(refreshed.saved,true);assert.equal(clean.jobs.length,0);assert.equal(clean.persistCount,1);
    assert.equal((await clean.syncManualWorkLibrary("Synced")).saved,true);
    assert.equal(clean.jobs.length,0);
    assert.equal(library.readManualWork(clean.localStorage).properties.length,1);
    assert.equal(f.calls.filter(c=>c.options.method==="POST").length,0);
});

test("exact unchanged nonempty library skips merge and delta work only after a fresh verified read",async()=>{
    const f=fixture(),key=library.MANUAL_WORK_STORAGE_KEY,observed="fmr_manual_work_observed_v1";
    let local=library.upsertPropertyFromStop(library.emptyLibrary(date),
        {id:"a",address:"100 Main St, Elk City, OK"},{now:date,idFactory:()=>"property-1"});
    local=library.upsertRepeatTemplate(local,"property-1",
        {source:"HNP",expectedPay:"18",recurrenceCount:30,recurrenceUnit:"days",nextDueDate:"2026-12-01"},
        {now:date,idFactory:()=>"template-1"});
    const exact=JSON.stringify(local);
    f.files.manualWork=exact;
    const owner=libraryOwner(f,local);
    owner.localStorage.setItem(observed,exact);
    let merges=0,deltas=0,reads=0,normalizations=0;
    owner.mergeManualWorkLibraries=(...args)=>{merges++;return library.mergeManualWorkLibraries(...args);};
    owner.readManualWork=(...args)=>{normalizations++;return library.readManualWork(...args);};
    owner.root.FMRPermanentRecords={...f.api,
        read:async(...args)=>{reads++;return f.api.read(...args);},
        planDelta:(...args)=>{deltas++;return f.api.planDelta(...args);}};
    assert.equal(JSON.stringify(owner.manualWorkLibrary),exact);
    assert.equal(owner.localStorage.getItem(key),exact);
    assert.deepEqual(JSON.parse(JSON.stringify(await owner.syncManualWorkLibrary("Synced",{quiet:true}))),
        {saved:true,restoredCount:0});
    assert.deepEqual({reads,merges,deltas,normalizations},{reads:1,merges:0,deltas:0,normalizations:0});
    assert.equal(owner.persistCount,0);assert.equal(owner.renderCount,0);
    // Any differing copy, even just formatting, must use the ordinary path.
    owner.localStorage.setItem(key,JSON.stringify(local,null,2));
    assert.equal((await owner.syncManualWorkLibrary("Synced",{quiet:true})).saved,true);
    assert.equal(merges,1);assert.equal(deltas,1);assert.ok(normalizations>0);
    owner.localStorage.setItem(key,exact);
    owner.localStorage.setItem(observed,JSON.stringify(local,null,2));
    assert.equal((await owner.syncManualWorkLibrary("Synced",{quiet:true})).saved,true);
    assert.equal(merges,2);assert.equal(deltas,2);
    owner.localStorage.setItem(observed,exact);
    // Manual refresh is never swallowed by the quiet optimization.
    assert.equal((await owner.syncManualWorkLibrary("Synced")).saved,true);
    assert.equal(merges,3);assert.equal(deltas,3);
    // Newer verified remote content still reaches the local owner.
    const changed=library.setPropertyArchived(local,"property-1",true,new Date(date.getTime()+1000));
    f.files.manualWork=JSON.stringify(changed);
    assert.equal((await owner.syncManualWorkLibrary("Synced",{quiet:true})).saved,true);
    assert.equal(merges,4);assert.equal(deltas,4);
    assert.equal(library.readManualWork(owner.localStorage).properties[0].archived,true);
    assert.equal(f.calls.filter(c=>c.options.method==="POST").length,0);
});
