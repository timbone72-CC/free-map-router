"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const history = require("../route-history.js");
const backup = require("../backup.js");
const routeOrder = require("../route-order.js");

const ids = new Set(["completed", "a", "b", "c", "later", "pending"]);
const stamp = "2026-12-03T14:00:00.000Z";
const context = routeDate => ({
    routeDate, departureTime: "08:00", preferredFinishTime: "15:00",
    homeByTime: "17:00", timeZone: "America/Chicago",
});
const snapshot = (routeIds, orders = {}, gigs = {}, extra = {}) => ({
    routeIds, sourceUpdatedAt: stamp, optimizationStatus: "not_optimized",
    orderIdsByStopId: orders, workbookPayByStopId: {},
    gigIdsByStopId: gigs, gigManagedStopIds: [], schedule: null, ...extra,
});
const schedule = routeIds => ({
    basisKey: "old-home-based-schedule",
    vehicleStartTime: "2026-12-03T14:00:00Z",
    vehicleEndTime: "2026-12-03T16:00:00Z",
    travelDurationSeconds: 3600, totalServiceDurationSeconds: 1200,
    waitDurationSeconds: 0,
    visits: routeIds.map((stopId, i) => ({
        stopId, startTime: "2026-12-03T14:" + String(10 + i * 10).padStart(2, "0") + ":00Z",
    })),
});
function setup() {
    let raw = null;
    let writes = 0;
    const storage = {
        getItem: key => key === history.STORAGE_KEY ? raw : null,
        setItem(key, value) {
            assert.equal(key, history.STORAGE_KEY);
            raw = String(value);
            writes++;
        },
        raw: () => raw,
        writes: () => writes,
    };
    const workItems = [
        { kind: "workbook", workItemId: "DONE-1", stopId: "completed" },
        { kind: "workbook", workItemId: "A-1", stopId: "a" },
        { kind: "workbook", workItemId: "A-2", stopId: "a" },
        { kind: "gig", workItemId: "G-A", stopId: "a" },
        { kind: "workbook", workItemId: "B-1", stopId: "b" },
        { kind: "workbook", workItemId: "LATER-1", stopId: "later" },
    ];
    const orderIds = { completed: ["DONE-1"], a: ["A-1", "A-2"], b: ["B-1"] };
    let h = history.writeRouteHistory(storage, {
        version: 7,
        activePlan: {
            schemaVersion: 1, planId: "plan-replan", revision: 1, updatedAt: stamp,
            activeDayId: "day-1", workItems,
            standaloneStops: [{ stopId: "c", assignedDate: "2026-12-03", lockedDay: true }],
            days: [{
                dayId: "day-1", revision: 1, updatedAt: stamp, dayContext: context("2026-12-03"),
                google: snapshot(["completed", "a", "b", "c"], orderIds, { a: ["G-A"] }, {
                    optimizationStatus: "google_optimized",
                    workbookPayByStopId: { a: { expectedPay: 25, expectedPayComplete: true } },
                }),
                basic: snapshot(["completed", "c", "b", "a"], orderIds, { a: ["G-A"] }),
            }, {
                dayId: "day-2", revision: 1, updatedAt: stamp, dayContext: context("2026-12-04"),
                google: snapshot(["later"], { later: ["LATER-1"] }),
                basic: snapshot(["later"], { later: ["LATER-1"] }),
            }],
        },
        pending: snapshot(["pending"], { pending: ["NEW-1"] }),
    }, ids);
    h = history.completeActivePlanStop(h, "completed", ids, "2026-12-03T14:10:00Z");
    history.writeRouteHistory(storage, h, ids);
    history.writeGoogleSchedule(storage, schedule(["a", "b", "c"]), "old-home-based-schedule", ["a", "b", "c"], ids);
    return { storage, read: () => history.readRouteHistory(storage, ids) };
}

test("preparing a remaining replan reads the exact active slot without writes", () => {
    const h = setup();
    const raw = h.storage.raw();
    const expected = history.prepareRemainingReplan(h.storage, "basic", ids);
    assert.deepEqual(expected.originalIds, ["c", "b", "a"]);
    assert.equal(expected.dayId, "day-1");
    assert.equal(expected.dayRevision, h.read().activePlan.days[0].revision);
    assert.equal(h.storage.raw(), raw);
});

for (const slot of ["basic", "google"]) {
    test(slot + " replan writes once and preserves exact work, completed work, locked assignments, other day, other slot and pending inbox", () => {
        const h = setup();
        const before = h.read();
        const writes = h.storage.writes();
        const expected = history.prepareRemainingReplan(h.storage, slot, ids);
        const result = history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], ids);
        assert.equal(h.storage.writes(), writes + 1);
        assert.equal(result.activePlan.revision, before.activePlan.revision + 1);
        assert.equal(result.activePlan.days[0].revision, before.activePlan.days[0].revision + 1);
        assert.deepEqual(result[slot].routeIds, ["b", "a", "c"]);
        assert.equal(result[slot].schedule, null);
        assert.equal(result[slot].optimizationStatus, slot + "_optimized");
        assert.deepEqual(result[slot].orderIdsByStopId, before[slot].orderIdsByStopId);
        assert.deepEqual(result[slot].gigIdsByStopId, before[slot].gigIdsByStopId);
        assert.deepEqual(result[slot].workbookPayByStopId, before[slot].workbookPayByStopId);
        assert.deepEqual(result.activePlan.workItems, before.activePlan.workItems);
        assert.deepEqual(result.activePlan.standaloneStops, before.activePlan.standaloneStops);
        assert.deepEqual(result.activePlan.days[0].completedWorkItems, before.activePlan.days[0].completedWorkItems);
        assert.deepEqual(result.activePlan.days[0].dayContext, before.activePlan.days[0].dayContext);
        assert.deepEqual(result.activePlan.days[1], before.activePlan.days[1]);
        assert.deepEqual(result[slot === "google" ? "basic" : "google"], before[slot === "google" ? "basic" : "google"]);
        assert.deepEqual(result.pending, before.pending);
        assert.deepEqual(h.read(), result);
    });
}

test("even unchanged Google stop order invalidates the former Home-based schedule", () => {
    const h = setup();
    assert.ok(h.read().google.schedule);
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const written = history.commitRemainingReplan(h.storage, expected, expected.originalIds, ids);
    assert.equal(written.google.schedule, null);
    assert.equal(h.read().google.schedule, null);
});

test("missing, extra, completed, other-day, and duplicated stops fail before any write", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const before = h.storage.raw();
    for (const proposed of [["a", "b"], ["a", "b", "completed"], ["a", "b", "later"], ["a", "a", "c"], ["a", "b", "c", "pending"], null]) {
        assert.throws(() => history.commitRemainingReplan(h.storage, expected, proposed, ids), /every remaining stop exactly once/);
        assert.equal(h.storage.raw(), before);
    }
});

test("completion, changed plan revision, active Day switch, and missing addresses reject stale proposals", () => {
    for (const edit of [
        h => history.writeRouteHistory(h.storage, history.completeActivePlanStop(h.read(), "a", ids), ids),
        h => history.writeRouteHistory(h.storage, history.replaceRoute(h.read(), "basic", ["a", "b", "c"], ids), ids),
        h => {
            const current = h.read();
            history.writeRouteHistory(h.storage, {
                ...current, activePlan: { ...current.activePlan, revision: current.activePlan.revision + 1, activeDayId: "day-2" },
            }, ids);
        },
    ]) {
        const h = setup();
        const expected = history.prepareRemainingReplan(h.storage, "google", ids);
        edit(h);
        const raw = h.storage.raw();
        assert.throws(() => history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], ids), /changed during replanning/);
        assert.equal(h.storage.raw(), raw);
    }
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const missing = new Set([...ids].filter(id => id !== "a"));
    const raw = h.storage.raw();
    assert.throws(() => history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], missing), /address is missing/);
    assert.equal(h.storage.raw(), raw);
});

test("same-revision replacement is refused even if the selected route IDs match", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const altered = JSON.parse(h.storage.raw());
    altered.activePlan.days[1].dayContext.homeByTime = "18:00";
    h.storage.setItem(history.STORAGE_KEY, JSON.stringify(altered));
    const raw = h.storage.raw();
    assert.throws(() => history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], ids), /changed during replanning/);
    assert.equal(h.storage.raw(), raw);
});

test("a newer staged workbook export is preserved rather than replacing the active plan", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const pending = history.stageWorkbookRoute(h.read(), ["pending"], "2026-12-03T20:00:00Z", ids, { pending: ["NEW-2"] });
    history.writeRouteHistory(h.storage, pending.history, ids);
    // The existing inbox writer advances the plan revision. A stale preview
    // must be rejected, then a fresh preview can apply while retaining the inbox.
    const raw = h.storage.raw();
    assert.throws(() => history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], ids), /changed during replanning/);
    assert.equal(h.storage.raw(), raw);
    assert.deepEqual(h.read().pending.orderIdsByStopId.pending, ["NEW-2"]);
    const refreshed = history.prepareRemainingReplan(h.storage, "google", ids);
    const result = history.commitRemainingReplan(h.storage, refreshed, ["b", "a", "c"], ids);
    assert.deepEqual(result.pending.orderIdsByStopId.pending, ["NEW-2"]);
    assert.deepEqual(result.google.routeIds, ["b", "a", "c"]);
});

test("canonical backup and active-day workbook return retain exact reordered identities", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const written = history.commitRemainingReplan(h.storage, expected, ["b", "a", "c"], ids);
    const stops = [...ids].map(id => ({ id, address: id + " Main St" }));
    const saved = backup.createBackup({ home: { address: "Home" }, stops, gigs: [], planning: [], routes: written });
    const restored = backup.parseBackup(JSON.stringify(saved));
    assert.deepEqual(restored.routes.activePlan, written.activePlan);
    const artifact = routeOrder.buildActiveDayWorkbookRouteOrder({
        routeSlot: "google", routeHistory: written,
        routeStops: written.google.routeIds.map(id => stops.find(s => s.id === id)),
        now: "2026-12-03T20:00:00Z",
    });
    assert.deepEqual(artifact.stops.map(s => s.orderIds), [["B-1"], ["A-1", "A-2"], []]);
    assert.deepEqual(artifact.stops[1].gigIds, ["G-A"]);
});

test("the final storage guard refuses a replacement between preview validation and writing", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const replacement = JSON.parse(h.storage.raw());
    replacement.activePlan.planId = "replacement-plan";
    const replacementRaw = JSON.stringify(replacement);
    let reads = 0;
    const racingStorage = {
        getItem(key) {
            reads++;
            // Two basis reads and one commit-context read precede the writer's
            // own stored-plan verification.
            return reads >= 4 ? replacementRaw : h.storage.getItem(key);
        },
        setItem() { assert.fail("stale replan must not write"); },
    };
    assert.throws(() => history.commitRemainingReplan(racingStorage, expected, ["b", "a", "c"], ids), /changed before saving/);
    assert.equal(reads, 4);
});

test("final write preserves a newer pending inbox even without a plan revision change", () => {
    const h = setup();
    const expected = history.prepareRemainingReplan(h.storage, "google", ids);
    const pendingOnly = JSON.parse(h.storage.raw());
    pendingOnly.pending.sourceUpdatedAt = "2026-12-03T20:00:00.000Z";
    pendingOnly.pending.orderIdsByStopId.pending = ["NEW-3"];
    let reads = 0;
    const storage = {
        getItem(key) {
            reads++;
            return reads >= 4 ? JSON.stringify(pendingOnly) : h.storage.getItem(key);
        },
        setItem(key, value) { h.storage.setItem(key, value); },
    };
    const written = history.commitRemainingReplan(storage, expected, ["b", "a", "c"], ids);
    assert.deepEqual(written.pending.orderIdsByStopId.pending, ["NEW-3"]);
    assert.deepEqual(h.read().pending, written.pending);
});

function emptyVersion(h, slot) {
    return history.writeRouteHistory(h.storage, history.replaceRoute(h.read(), slot, [], ids), ids);
}
for (const source of ["basic", "google"]) {
    const target = source === "basic" ? "google" : "basic";
    test("initialize " + target + " from exact remaining " + source + " snapshot", () => {
        const h = setup();
        if (source === "basic") {
            const expected = history.prepareRemainingReplan(h.storage, source, ids);
            history.commitRemainingReplan(h.storage, expected, expected.originalIds, ids);
        }
        const before = emptyVersion(h, target);
        const writes = h.storage.writes();
        const result = history.initializeEmptyRouteVersion(h.storage, source, target, JSON.stringify(before.activePlan), ids);
        assert.equal(h.storage.writes(), writes + 1);
        const expected = history.normalizeRouteSnapshot({
            ...before[source], fieldStart: false, schedule: null, optimizationStatus: "not_optimized",
        }, ids, target === "google");
        assert.deepEqual(result[target], expected);
        assert.deepEqual(result[source], before[source]);
        assert.deepEqual(result.activePlan.workItems, before.activePlan.workItems);
        assert.deepEqual(result.activePlan.standaloneStops, before.activePlan.standaloneStops);
        assert.deepEqual(result.activePlan.days[0].completedWorkItems, before.activePlan.days[0].completedWorkItems);
        assert.deepEqual(result.activePlan.days[0].dayContext, before.activePlan.days[0].dayContext);
        assert.deepEqual(result.activePlan.days[1], before.activePlan.days[1]);
        assert.deepEqual(result.pending, before.pending);
        assert.equal(result.activePlan.revision, before.activePlan.revision + 1);
        assert.equal(result.activePlan.days[0].revision, before.activePlan.days[0].revision + 1);
        assert.ok(!result[target].routeIds.includes("completed"));
        assert.deepEqual(h.read(), result);
    });
}
test("empty version refuses overwrite, stale basis, missing address, invalid pair and empty source", () => {
    const h = setup();
    const both = h.read();
    const raw = h.storage.raw();
    assert.throws(() => history.initializeEmptyRouteVersion(h.storage, "basic", "google", JSON.stringify(both.activePlan), ids), /already contains work/);
    assert.equal(h.storage.raw(), raw);
    const one = emptyVersion(h, "google");
    const oneRaw = h.storage.raw();
    assert.throws(() => history.initializeEmptyRouteVersion(h.storage, "basic", "google", JSON.stringify(both.activePlan), ids), /changed/);
    assert.throws(() => history.initializeEmptyRouteVersion(h.storage, "basic", "google", JSON.stringify(one.activePlan), new Set([...ids].filter(id=>id!=="a"))), /missing/);
    assert.throws(() => history.initializeEmptyRouteVersion(h.storage, "basic", "basic", JSON.stringify(one.activePlan), ids), /other route version/);
    assert.equal(h.storage.raw(), oneRaw);
    const none = emptyVersion(h, "basic");
    const noneRaw = h.storage.raw();
    assert.throws(() => history.initializeEmptyRouteVersion(h.storage, "basic", "google", JSON.stringify(none.activePlan), ids), /no remaining stops/i);
    assert.equal(h.storage.raw(), noneRaw);
});
test("actual selector creates missing counterpart, preserves source origin, and ordinary switch makes no write", () => {
    const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
    const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
    const replan = require("../remaining-replan.js");
    const h = setup();
    const basis = history.prepareRemainingReplan(h.storage, "basic", ids);
    history.commitRemainingReplan(h.storage, basis, basis.originalIds, ids);
    const before = emptyVersion(h, "google");
    const jobs = [...ids].map(id=>({id,address:id,latitude:35,longitude:-99,pinStatus:"manual"}));
    const home = {address:"home",latitude:35,longitude:-99};
    const sourceStops = before.basic.routeIds.map(id=>jobs.find(j=>j.id===id));
    const origin = {currentLocation:true,label:"Current location"};
    const options = {google:{},basic:{}};
    const events = {};
    const alerts = [];
    const sandbox = {
        els:{routeChoice:{value:"basic",querySelector:q=>options[q.includes("google")?"google":"basic"],
            addEventListener:(name,fn)=>events[name]=fn},routePage:{dataset:{}},routeStatus:{},workbookRouteOrderStatus:{}},
        routeHistory:before,activeRouteSlot:"basic",routeIds:before.basic.routeIds.slice(),optimizerFeedbackByRoute:{},
        jobs,home,localStorage:h.storage,readStops:()=>({stops:jobs}),readRouteHistory:history.readRouteHistory,
        routeProjectionBusyReason:()=>null,pendingAddressDeletion:null,confirmRouteSwitchIfNeeded:()=>true,
        routeChoiceName:slot=>slot==="google"?"Google Route":"Basic Route",
        routeChoiceStatusLabel:slot=>sandbox.routeHistory[slot]?.optimizationStatus||"Not Optimized",
        renderJobsList(){},renderRouteList(){},alert:m=>alerts.push(m),
        appliedReplanOrigin:{origin,basis:replan.mapBasis(before,"basic",home,sourceStops)},
        FMRRouteHistory:history,FMRRemainingReplan:replan,
        activateRouteSlot(slot){sandbox.activeRouteSlot=slot;sandbox.routeIds=sandbox.routeHistory[slot]?.routeIds.slice()||[];sandbox.renderRouteChoice();},
    };
    const start=app.indexOf("function renderRouteChoice() {");
    const end=app.indexOf("function renderNewRouteAvailable()",start);
    const selectStart=app.indexOf("function selectRequestedRouteVersion(");
    const selectEnd=app.indexOf("els.reverseRoute?.addEventListener",selectStart);
    assert.ok(start>=0&&end>start&&selectStart>=0&&selectEnd>selectStart);
    vm.runInNewContext(app.slice(start,end)+app.slice(selectStart,selectEnd)+"\nrenderRouteChoice();",sandbox);
    assert.equal(options.google.disabled,false);
    assert.match(options.google.textContent,/Create from Basic/);
    const writes=h.storage.writes();
    sandbox.els.routeChoice.value="google";events.change();
    assert.deepEqual(alerts,[]);
    assert.equal(sandbox.activeRouteSlot,"google");
    assert.equal(h.storage.writes(),writes+1);
    assert.deepEqual(h.read().basic,before.basic);
    assert.deepEqual(h.read().google.routeIds,before.basic.routeIds);
    assert.equal(h.read().google.optimizationStatus,"not_optimized");
    assert.equal(sandbox.appliedReplanOrigin.basis,replan.mapBasis(h.read(),"basic",home,sourceStops));
    sandbox.els.routeChoice.value="basic";events.change();
    assert.equal(sandbox.activeRouteSlot,"basic");
    assert.deepEqual(sandbox.routeIds,before.basic.routeIds);
    assert.equal(h.storage.writes(),writes+1);
});
