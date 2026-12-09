const test = require("node:test");
const assert = require("node:assert/strict");

const { createGig } = require("../gig-contract.js");
const { setGigRouteMembership } = require("../route-history.js");
const {
    advanceTemplateDue,
    normalizeLibrary,
    templateForProperty,
    upsertRepeatTemplate,
} = require("../manual-work-library.js");

function scheduledLibrary() {
    const base = normalizeLibrary({
        properties: [{
            propertyId: "property-one",
            address: "123 Anywhere Dr, Elk City, OK 73644",
            archived: false,
            updatedAt: "2026-08-22T12:00:00Z",
        }],
        templates: [],
    });
    return upsertRepeatTemplate(
        base,
        "property-one",
        {
            source: "HNP",
            expectedPay: 18,
            notes: "Repeat exterior check",
            recurrenceCount: 30,
            recurrenceUnit: "days",
            nextDueDate: "2026-09-18",
        },
        {
            now: new Date("2026-08-22T12:10:00Z"),
            idFactory: () => "template-one",
        },
    );
}

test("materializing scheduled work creates a distinct gig and one physical stop in both routes", () => {
    const template = templateForProperty(scheduledLibrary(), "property-one");
    const validStopIds = new Set(["manual-stop", "ade-stop"]);
    const gig = createGig(
        {
            stopId: "manual-stop",
            source: template.source,
            workOrderId: "",
            expectedPay: template.expectedPay,
            notes: template.notes,
            routeIncluded: true,
            dueDate: template.nextDueDate,
        },
        {
            validStopIds,
            now: "2026-09-14T12:00:00Z",
            idFactory: () => "gig-scheduled-one",
        },
    );

    const history = setGigRouteMembership(
        {
            google: {
                routeIds: ["ade-stop", "manual-stop"],
                orderIdsByStopId: { "ade-stop": ["ADE-1"] },
                optimizationStatus: "google_optimized",
            },
            basic: {
                routeIds: ["ade-stop"],
                orderIdsByStopId: { "ade-stop": ["ADE-1"] },
                optimizationStatus: "basic_optimized",
            },
            pending: {
                routeIds: ["ade-stop"],
                orderIdsByStopId: { "ade-stop": ["ADE-NEW"] },
                sourceUpdatedAt: "2026-09-14T10:00:00Z",
            },
        },
        gig,
        true,
        validStopIds,
    );

    assert.equal(gig.id, "gig-scheduled-one");
    assert.equal(gig.workOrderId, "");
    assert.equal(gig.source, "HNP");
    assert.equal(gig.expectedPay, 18);
    assert.equal(gig.routeIncluded, true);
    assert.equal(gig.dueDate, "2026-09-18");
    assert.deepEqual(history.google.routeIds, ["ade-stop", "manual-stop"]);
    assert.deepEqual(history.basic.routeIds, ["ade-stop", "manual-stop"]);
    assert.equal(history.google.routeIds.filter((id) => id === "manual-stop").length, 1);
    assert.equal(history.basic.routeIds.filter((id) => id === "manual-stop").length, 1);
    assert.deepEqual(history.google.orderIdsByStopId, { "ade-stop": ["ADE-1"] });
    assert.deepEqual(history.basic.orderIdsByStopId, { "ade-stop": ["ADE-1"] });
    assert.deepEqual(history.pending.orderIdsByStopId, { "ade-stop": ["ADE-NEW"] });
    assert.deepEqual(history.pending.routeIds, ["ade-stop"]);
});

test("materializing a due cycle advances the template from the scheduled date", () => {
    const library = scheduledLibrary();
    const advanced = advanceTemplateDue(library, "template-one", "2026-09-14");

    assert.equal(
        templateForProperty(advanced, "property-one").nextDueDate,
        "2026-10-18",
    );
    assert.equal(library.templates[0].nextDueDate, "2026-09-18");
});

// Execute the actual scheduled UI owner with real storage contracts and gate,
// interrupt each durable write, then reopen the actual local recovery owner.
test("scheduled Add to Route recovers the exact gig, route and template across each interrupted write",async()=>{
    const vm=require("node:vm"),fs=require("node:fs"),routes=require("../route-history.js"),
        gigs=require("../gig-contract.js"),lib=require("../manual-work-library.js"),stops=require("../contract.js");
    const {createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const source=fs.readFileSync(require.resolve("../manual-gigs.js"),"utf8");
    const part=source.slice(source.indexOf("    function verifyScheduledLocal("),
        source.indexOf("    async function setArchived("));
    const job=stops.normalizeStop({id:"manual-stop",address:"123 Anywhere Dr, Elk City, OK 73644"});
    const ade=stops.normalizeStop({id:"ade-stop",address:"456 Fixture Rd, Elk City, OK 73644"});
    const ids=new Set([job.id,ade.id]);
    const due=gigs.localCalendarDate(new Date());
    const original=lib.upsertRepeatTemplate(scheduledLibrary(),"property-one",
        {...scheduledLibrary().templates[0],nextDueDate:due});
    const prior=routes.normalizeRouteHistory({google:{routeIds:[ade.id],orderIdsByStopId:{[ade.id]:["OLD"]}},
        basic:{routeIds:[ade.id],orderIdsByStopId:{[ade.id]:["OLD"]}},
        pending:{routeIds:[ade.id],orderIdsByStopId:{[ade.id]:["NEXT"]},sourceUpdatedAt:"2026-01-01T00:00:00Z"}});
    for(const failure of [gigs.GIGS_STORAGE_KEY,routes.STORAGE_KEY,lib.MANUAL_WORK_STORAGE_KEY,"fixture-boundary",null]){
        for(const localOnly of [false,true]){
            const values=new Map(),notices=[],alerts=[];let fail=null,remoteCalls=0;
            const storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),
                setItem:(k,v)=>{if(k===fail){fail=null;throw Error("fixture interrupted "+k);}values.set(k,String(v));}};
            routes.writeRouteHistory(storage,prior,ids);
            lib.writeManualWork(storage,original);gigs.writeGigs(storage,[],ids);
            const gate=()=>createWriterGate({storage,boundaryKey:"fixture-boundary",ownsStorage:()=>true,readPending:async()=>false});
            let writer=gate();await writer.start();
            if(localOnly)writer.markLocalOnly();
            const context={root:{FMRLocalWorkWriterGate:writer,FMRActiveRouteOwnerEvents:{notify:e=>notices.push(e)}},
                manualWorkLibrary:lib.readManualWork(storage),manualGigs:gigs.readGigs(storage),
                routeHistory:routes.readRouteHistory(storage),jobs:[job,ade],gigMutationBusy:false,manualWorkSyncPromise:null,
                localStorage:storage,gigContract:gigs,routeHistoryContract:routes,...lib,...gigs,
                setGigRouteMembership:routes.setGigRouteMembership,writeRouteHistory:routes.writeRouteHistory,
                currentStopIds:()=>ids,readSyncGigs:()=>gigs.readGigs(storage),alert:m=>alerts.push(m),
                renderManualGigsList(){},renderManualWorkList(){},renderHomeDueSummary(){},renderJobsList(){},
                renderRouteList(){},refreshActiveRouteFromHistory(){},setManualWorkStatus(){},
                syncManualWorkLibrary:async()=>{remoteCalls++;return {saved:true};}};
            context.persistManualGigs=rows=>{context.manualGigs=gigs.writeGigs(storage,rows,ids);return context.manualGigs;};
            context.persistManualWork=next=>{context.manualWorkLibrary=lib.writeManualWork(storage,next);return context.manualWorkLibrary;};
            vm.runInNewContext(part,context);
            globalThis.FMRLocalWorkWriterGate=writer;
            try{
                fail=failure;
                await context.addScheduledWorkToRoute("template-one");
                if(failure==="fixture-boundary"){
                    assert.equal(gigs.readGigs(storage).length,0);
                    assert.deepEqual(routes.readRouteHistory(storage),prior);
                    assert.deepEqual(lib.readManualWork(storage),original);
                    assert.equal(writer.readBoundary()?.kind??null,localOnly?"local-only":null);
                    assert.deepEqual(notices,[]);assert.equal(remoteCalls,0);
                    continue;
                }
                if(failure){
                    const b=writer.readBoundary(),raw=storage.getItem("fixture-boundary");
                    assert.equal(b.kind,"compound-scheduled");
                    assert.equal(b.localOnly,localOnly);
                    assert.equal(writer.boundaryState(b),failure===gigs.GIGS_STORAGE_KEY?"prepared":"partial");
                    assert.equal(lib.readManualWork(storage).templates[0].nextDueDate,due);
                    assert.deepEqual(notices,[]);assert.equal(remoteCalls,0);
                    // No library write or second click may supersede the journal.
                    assert.throws(()=>lib.writeManualWork(storage,original),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
                    assert.throws(()=>writer.clearBoundary(b),{code:"LOCAL_WRITER_BOUNDARY_CHANGED"});
                    await assert.rejects(writer.runProjection(()=>assert.fail("must not project over partial work")),
                        {code:"LOCAL_WRITER_RECOVERY_REQUIRED"});
                    await context.addScheduledWorkToRoute("template-one");
                    assert.equal(storage.getItem("fixture-boundary"),raw);
                    writer=gate();await writer.start();context.root.FMRLocalWorkWriterGate=writer;
                    globalThis.FMRLocalWorkWriterGate=writer;
                    context.manualGigs=gigs.readGigs(storage);
                    context.manualWorkLibrary=lib.readManualWork(storage);
                    context.routeHistory=routes.readRouteHistory(storage);
                    context.finishScheduledLocal(writer.readBoundary());
                    assert.equal(gigs.readGigs(storage)[0].id,b.event.gigId);
                    assert.equal(storage.getItem(lib.MANUAL_WORK_STORAGE_KEY),b.libraryAfter);
                    if(!localOnly){
                        assert.equal(writer.boundaryState(b),"committed");
                        // Repeated recovery is idempotent while capture is pending.
                        context.finishScheduledLocal(b);
                        assert.equal(gigs.readGigs(storage).length,1);
                    }
                }
                const all=gigs.readGigs(storage),after=routes.readRouteHistory(storage),advanced=lib.readManualWork(storage);
                assert.equal(all.length,1,JSON.stringify(alerts));
                assert.equal(all[0].dueDate,due);assert.equal(all[0].workOrderId,"");
                assert.equal(all[0].expectedPay,18);
                assert.ok(advanced.templates[0].nextDueDate>due);
                assert.deepEqual(advanced.properties,original.properties);
                assert.deepEqual(after.pending,prior.pending);
                for(const slot of ["google","basic"]){
                    assert.deepEqual(after[slot].orderIdsByStopId,prior[slot].orderIdsByStopId);
                    assert.deepEqual(after[slot].gigIdsByStopId[job.id],[all[0].id]);
                    assert.equal(after[slot].routeIds.filter(id=>id===job.id).length,1);
                }
                assert.equal(writer.readBoundary().kind,localOnly?"local-only":"compound-scheduled");
                if(localOnly)assert.deepEqual(notices,[]);
                else if(!failure)assert.equal(notices.length,1);
            }finally{delete globalThis.FMRLocalWorkWriterGate;}
        }
    }
});
