const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const manualGigSource = fs.readFileSync(
    path.join(root, "manual-gigs.js"),
    "utf8",
);
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");

function scriptIndex(filename) {
    return html.indexOf(`src="${filename}`);
}

test("manual gigs use the existing five-page navigation and Addresses page", () => {
    const pageOptions = Array.from(
        html.matchAll(/<option value="(home|addresses|import|route|settings)">/g),
    ).map((match) => match[1]);

    assert.deepEqual(pageOptions, [
        "home",
        "addresses",
        "import",
        "route",
        "settings",
    ]);
    assert.match(html, /<form id="gigForm">/);
    assert.match(html, /id="gigAddress"/);
    assert.match(html, /id="gigSource"/);
    assert.match(html, /id="gigWorkOrderId"/);
    assert.match(html, /id="gigExpectedPay"/);
    assert.match(html, /id="gigDueDate"/);
    assert.match(html, /id="gigCompletedDate"/);
    assert.doesNotMatch(html, /id="gigRouteIncluded"/);
    assert.match(html, /id="gigList"/);
});

test("manual gig list exposes visible Include in Route checkboxes", () => {
    assert.match(
        manualGigSource,
        /function setManualGigRouteIncluded\(gigId, included\)/,
    );
    assert.match(manualGigSource, /routeToggle\.type = "checkbox"/);
    assert.match(manualGigSource, /routeToggle\.checked = gig\.routeIncluded/);
    assert.match(manualGigSource, /Include in Route/);
    assert.match(
        manualGigSource,
        /changeGigRouteMembership\(nextGig, nextIncluded\)/,
    );
    assert.match(manualGigSource, /const previousHistory = routeHistory/);
    assert.match(manualGigSource, /persistManualGigs\(previousGigs\)/);
    assert.match(manualGigSource, /persistRouteHistory\(previousHistory\)/);
});

test("normal gig edits preserve route selection and new gigs start unchecked", () => {
    const start = manualGigSource.indexOf("async function submitManualGig");
    const end = manualGigSource.indexOf("function deriveStopRemap", start);
    assert.ok(start >= 0);
    assert.ok(end > start);

    const submit = manualGigSource.slice(start, end);
    assert.doesNotMatch(submit, /gigRouteIncluded/);
    assert.match(submit, /routeIncluded: previous\.routeIncluded/);
    assert.match(submit, /routeIncluded: false/);
});

test("manual gig dates stay in the existing form with one local Complete Today action", () => {
    assert.match(manualGigSource, /function completeGigToday\(gigId\)/);
    assert.match(manualGigSource, /localCalendarDate\(new Date\(\)\)/);
    assert.match(manualGigSource, /complete\.textContent = "Complete Today"/);
    assert.match(manualGigSource, /completedDate: localCalendarDate/);
    assert.doesNotMatch(manualGigSource, /setGigRouteMembership[\s\S]{0,250}completedDate/);
});

test("scheduled Add to Route copies the current due date before cadence advancement", () => {
    const addStart = manualGigSource.indexOf("async function addScheduledWorkToRoute");
    const advance = manualGigSource.indexOf("advanceTemplateDue(", addStart);
    const dueCopy = manualGigSource.indexOf("dueDate: template.nextDueDate", addStart);
    assert.ok(addStart >= 0);
    assert.ok(dueCopy > addStart);
    assert.ok(advance > dueCopy);
});

test("manual gig contracts load before the app and do not use a post-app UI rewrite", () => {
    assert.ok(scriptIndex("gig-contract.js") >= 0);
    assert.ok(scriptIndex("manual-gigs.js") >= 0);
    assert.ok(scriptIndex("app.js") >= 0);
    assert.ok(scriptIndex("gig-contract.js") < scriptIndex("manual-gigs.js"));
    assert.ok(scriptIndex("manual-gigs.js") < scriptIndex("app.js"));
    assert.doesNotMatch(manualGigSource, /MutationObserver/);
    assert.doesNotMatch(manualGigSource, /routeList\.innerHTML/);
    assert.doesNotMatch(manualGigSource, /jobList\.innerHTML/);
});

test("manual gig integration remaps attached gigs after governed stop edits", () => {
    assert.match(manualGigSource, /beforeAddressSubmitJobs/);
    assert.match(manualGigSource, /deriveStopRemap/);
    assert.match(manualGigSource, /remapGigStopIds\(/);
    assert.match(manualGigSource, /addressAliases/);
    assert.match(manualGigSource, /currentStopIds\(\)/);
});

test("manual gigs are reapplied after Start New Route without changing pending inbox logic", () => {
    assert.match(manualGigSource, /pendingStartWasAvailable/);
    assert.match(manualGigSource, /reapplyIncludedGigsAfterWorkbookStart/);
    assert.match(manualGigSource, /setGigRouteMembership\(/);
    assert.match(manualGigSource, /if \(routeHistory\.pending\?\.routeIds\.length\) return/);
    assert.doesNotMatch(manualGigSource, /stageWorkbookRoute\(/);

    const start = appSource.indexOf("if (els.startNewRoute) {");
    const end = appSource.indexOf("function openGoogleInsertionCityPicker", start);
    assert.ok(start >= 0 && end > start);
    const handler = appSource.slice(start, end);
    assert.match(handler, /const started = startPendingRoute\(\s*routeHistory,\s*savedJobIds\(\),\s*globalThis\.FMRWorkdayContext\.defaultDayContext\(\),\s*globalThis\.FMRLocalWorkWriterGate\s*\?\s*globalThis\.FMRManualGigs\.readSyncGigs\(\)\s*:\s*\[\],\s*\)/);
    assert.match(handler, /routeHistory = writeRouteHistory\(\s*localStorage,\s*started\.history,\s*savedJobIds\(\),\s*\{ownerAction:"workbook-start"\},\s*\)/);
    assert.equal([...handler.matchAll(/writeRouteHistory\(/g)].length, 1);
    assert.doesNotMatch(handler, /stageWorkbookRoute\(|setGigRouteMembership\(/);
    const owner = fs.readFileSync(path.join(root, "route-history.js"), "utf8");
    const from = owner.indexOf("function startPendingRoute(");
    const to = owner.indexOf("function completeActivePlanStop(", from);
    assert.ok(from >= 0 && to > from);
    const replacement = owner.slice(from, to);
    assert.match(replacement, /for \(const gig of selectedGigs\)\s*\{\s*if \(gig\.routeIncluded\)\s*fresh = setGigRouteMembership\(fresh, gig, true, validIds\)/);
    assert.match(replacement, /history: markDayContextReplacement\(attachCompatibility\(\{\s*activePlan: fresh\.activePlan,\s*pending: fresh\.pending,\s*\}\)\)/);
});

test("address deletion is blocked before it can orphan manual gigs", () => {
    assert.match(manualGigSource, /guardIndividualAddressDelete/);
    assert.match(manualGigSource, /guardSelectionDelete/);
    assert.match(manualGigSource, /stopImmediatePropagation\(\)/);
    assert.match(manualGigSource, /Delete the manual gig/);
    assert.match(manualGigSource, /Delete All Addresses/);
});

test("existing backup restore path consumes parsed gig data only when restoreRoutes runs", () => {
    assert.match(manualGigSource, /installBackupRestoreHook/);
    assert.match(manualGigSource, /const originalRestoreRoutes = restoreRoutes/);
    assert.match(manualGigSource, /backupContract\.takeParsedGigsForRestore\(\)/);
    assert.match(manualGigSource, /persistManualGigs\(restoredGigs\)/);
});

test("workbook start notifies only after included gigs are reapplied", () => {
    const vm = require("node:vm");
    const events = [];
    const source = manualGigSource.slice(
        manualGigSource.indexOf(
            "    function reapplyIncludedGigsAfterWorkbookStart()"
        ),
        manualGigSource.indexOf(
            "    function installBackupRestoreHook()"
        )
    );
    const context = {
        pendingStartWasAvailable: true,
        routeHistory: { pending: null },
        manualGigs: [
            { id: "included", routeIncluded: true },
            { id: "excluded", routeIncluded: false }
        ],
        currentStopIds: () => [],
        setGigRouteMembership(history, gig) {
            events.push("include:" + gig.id);
            return history;
        },
        persistRouteHistory() {
            events.push("persist");
        },
        root: {
            FMRActiveRouteOwnerEvents: {
                notify(event) {
                    events.push(event.action);
                }
            }
        }
    };

    vm.createContext(context);
    vm.runInContext(source, context);
    vm.runInContext(
        "reapplyIncludedGigsAfterWorkbookStart()", context
    );

    assert.deepEqual(events, [
        "include:included",
        "persist",
        "workbook-start"
    ]);

    events.length = 0;
    context.pendingStartWasAvailable = true;
    context.routeHistory.pending = { routeIds: ["a"] };

    vm.runInContext(
        "reapplyIncludedGigsAfterWorkbookStart()", context
    );
    assert.deepEqual(events, []);
});

test("actual retained-selection owners edit, uncheck and delete an unrouted gig without route writes",async()=>{
    const vm=require("node:vm"),routes=require("../route-history.js"),gigs=require("../gig-contract.js"),
        refs=require("../fmr-route-work-sync.js"),{createWriterGate}=require("../fmr-local-work-writer-gate.js");
    const ids=new Set(["a","b"]),stamp="2026-12-09T12:00:00.000Z";
    const gig=gigs.createGig({id:"retained",stopId:"a",source:"HNP",expectedPay:18,notes:"before",
        routeIncluded:true},{now:stamp});
    const unrelated=gigs.createGig({id:"other",stopId:"b",routeIncluded:false},{now:stamp});
    const prior=routes.startPendingRoute(routes.stageWorkbookRoute(routes.normalizeRouteHistory(null),
        ["a"],stamp,ids,{a:["WO-A"]}).history,ids).history;
    for(const action of ["unselect","delete","move"]){
        const values=new Map(),notices=[],alerts=[];
        const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
        routes.writeRouteHistory(storage,prior,ids);
        gigs.writeGigs(storage,[gig,unrelated],ids);
        const historyBytes=storage.getItem(routes.STORAGE_KEY);
        const gate=createWriterGate({storage,boundaryKey:"fixture",ownsStorage:()=>true,readPending:async()=>false});
        await gate.start();
        const fields={gigAddress:"new address",gigSource:"HNP",gigExpectedPay:"18",gigNotes:"new notes"};
        const context={root:{FMRLocalWorkWriterGate:gate,FMRRouteWorkSync:refs,
            FMRActiveRouteOwnerEvents:{notify:e=>notices.push(JSON.parse(JSON.stringify(e)))}},
            routeHistoryContract:routes,localStorage:storage,routeHistory:routes.readRouteHistory(storage),
            manualGigs:gigs.readGigs(storage),editingGigId:gig.id,gigMutationBusy:false,
            currentStopIds:()=>ids,...gigs,normalizeAddress:v=>v,
            document:{getElementById:id=>({value:fields[id]??""})},confirm:()=>true,alert:m=>alerts.push(m),
            findOrCreateStop:async()=>({id:"b"}),stopForGig:()=>({id:"b"}),savePropertyPermanently:async()=>{},
            resetGigForm(){},renderManualGigsList(){},renderManualWorkList(){},renderHomeDueSummary(){},
            renderJobsList(){},renderRouteList(){},
            commitCompoundGig:()=>assert.fail("retained selection is not routed"),
            changeGigRouteMembership:()=>assert.fail("must not change route"),
            persistRouteHistory:()=>assert.fail("must not write route")};
        context.persistManualGigs=(rows,event)=>{
            context.manualGigs=gigs.writeGigs(storage,rows,ids,{ownerEvent:event});
            return context.manualGigs;
        };
        const start=manualGigSource.indexOf("    function notifyGigCommit("),
            end=manualGigSource.indexOf("    function renderManualGigsList(",start);
        const submit=manualGigSource.indexOf("    async function submitManualGig("),
            submitEnd=manualGigSource.indexOf("    function deriveStopRemap(",submit);
        assert.ok(start>=0&&end>start&&submit>=0&&submitEnd>submit);
        vm.runInNewContext(manualGigSource.slice(start,end)+manualGigSource.slice(submit,submitEnd),context);
        globalThis.FMRLocalWorkWriterGate=gate;
        try{
            if(action==="unselect")context.setManualGigRouteIncluded(gig.id,false);
            else if(action==="delete")context.deleteManualGig(gig.id);
            else await context.submitManualGig({preventDefault(){}});
            assert.deepEqual(alerts,[]);
            assert.equal(storage.getItem(routes.STORAGE_KEY),historyBytes);
            const b=gate.readBoundary();
            assert.equal(b.kind,"work-row");assert.equal(b.field,"gigs");
            assert.equal(gate.boundaryState(b),"committed");
            assert.equal(notices.length,1);assert.deepEqual(notices[0],b.event);
            const rows=gigs.readGigs(storage),changed=rows.find(g=>g.id===gig.id);
            assert.deepEqual(rows.find(g=>g.id===unrelated.id),unrelated);
            if(action==="delete")assert.equal(changed,undefined);
            else{
                assert.equal(changed.id,gig.id);assert.equal(changed.createdAt,gig.createdAt);
                assert.equal(changed.routeIncluded,action==="move");
                assert.equal(changed.stopId,action==="move"?"b":"a");
            }
        }finally{delete globalThis.FMRLocalWorkWriterGate;}
    }
});
