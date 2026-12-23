const test = require("node:test");
const assert = require("node:assert/strict");

const {
    readRouteHistory,
    remapRouteStopIds,
    replaceRoute,
    setRouteOptimizationStatus,
    stageWorkbookRoute,
    startPendingRoute,
    writeRouteHistory,
} = require("../route-history.js");

function memoryStorage() {
    const values = new Map();
    return {
        getItem(key) {
            return values.has(key) ? values.get(key) : null;
        },
        setItem(key, value) {
            values.set(key, String(value));
        },
    };
}

function namedRoutes() {
    return {
        google: {
            routeIds: ["g2", "g1"],
            sourceUpdatedAt: "2026-08-10T13:00:00.000Z",
            optimizationStatus: "google_optimized",
        },
        basic: {
            routeIds: ["b1", "b2"],
            sourceUpdatedAt: "2026-08-10T13:00:00.000Z",
            optimizationStatus: "basic_optimized",
        },
        pending: null,
    };
}

test("a newer workbook route waits as pending without replacing either saved route", () => {
    const next = stageWorkbookRoute(
        namedRoutes(),
        ["n1", "n2"],
        "2026-08-10T14:00:00.000Z",
    );

    assert.equal(next.result, "newer");
    assert.deepEqual(next.history.google.routeIds, ["g2", "g1"]);
    assert.equal(next.history.google.optimizationStatus, "google_optimized");
    assert.deepEqual(next.history.basic.routeIds, ["b1", "b2"]);
    assert.equal(next.history.basic.optimizationStatus, "basic_optimized");
    assert.deepEqual(next.history.pending.routeIds, ["n1", "n2"]);
    assert.equal(next.history.pending.optimizationStatus, "not_optimized");
});

test("Start New Route replaces both variants from pending and clears pending", () => {
    const staged = stageWorkbookRoute(
        namedRoutes(),
        ["n1", "n2"],
        "2026-08-10T14:00:00.000Z",
    ).history;
    const started = startPendingRoute(staged);

    assert.equal(started.result, "started");
    assert.deepEqual(started.history.google.routeIds, ["n1", "n2"]);
    assert.deepEqual(started.history.basic.routeIds, ["n1", "n2"]);
    assert.equal(started.history.google.optimizationStatus, "not_optimized");
    assert.equal(started.history.basic.optimizationStatus, "not_optimized");
    assert.equal(started.history.pending, null);
    assert.notEqual(started.history.google, started.history.basic);
});

test("workbook Order IDs stay with the pending route and both started variants", () => {
    const staged = stageWorkbookRoute(
        namedRoutes(),
        ["n1", "n2"],
        "2026-08-10T14:00:00.000Z",
        new Set(["n1", "n2", "g1", "g2", "b1", "b2"]),
        {
            n1: ["ORDER-1"],
            n2: ["ORDER-2", "ORDER-3"],
            missing: ["SHOULD-NOT-SAVE"],
        },
    ).history;

    assert.deepEqual(staged.pending.orderIdsByStopId, {
        n1: ["ORDER-1"],
        n2: ["ORDER-2", "ORDER-3"],
    });
    assert.deepEqual(staged.google.orderIdsByStopId, {});

    const started = startPendingRoute(staged);
    assert.deepEqual(started.history.google.orderIdsByStopId, {
        n1: ["ORDER-1"],
        n2: ["ORDER-2", "ORDER-3"],
    });
    assert.deepEqual(started.history.basic.orderIdsByStopId, {
        n1: ["ORDER-1"],
        n2: ["ORDER-2", "ORDER-3"],
    });

    const reordered = replaceRoute(started.history, "google", ["n2"]);
    assert.deepEqual(reordered.google.orderIdsByStopId, {
        n2: ["ORDER-2", "ORDER-3"],
    });
    assert.deepEqual(reordered.basic.orderIdsByStopId, {
        n1: ["ORDER-1"],
        n2: ["ORDER-2", "ORDER-3"],
    });
});

test("merging an old corrected duplicate remaps every route and keeps workbook IDs", () => {
    const history = {
        google: {
            routeIds: ["corrected-manual", "workbook-rr", "next"],
            sourceUpdatedAt: "2026-08-11T16:00:00.000Z",
            optimizationStatus: "google_optimized",
            orderIdsByStopId: {
                "corrected-manual": ["OLDER-ID"],
                "workbook-rr": ["112310949"],
            },
        },
        basic: {
            routeIds: ["workbook-rr", "corrected-manual"],
            sourceUpdatedAt: "2026-08-11T16:00:00.000Z",
            optimizationStatus: "basic_optimized",
            orderIdsByStopId: {
                "workbook-rr": ["112310949"],
            },
        },
        pending: null,
    };

    const remapped = remapRouteStopIds(
        history,
        { "corrected-manual": "workbook-rr" },
        new Set(["workbook-rr", "next"]),
    );

    assert.deepEqual(remapped.google.routeIds, ["workbook-rr", "next"]);
    assert.deepEqual(remapped.basic.routeIds, ["workbook-rr"]);
    assert.deepEqual(remapped.google.orderIdsByStopId, {
        "workbook-rr": ["OLDER-ID", "112310949"],
    });
    assert.deepEqual(remapped.basic.orderIdsByStopId, {
        "workbook-rr": ["112310949"],
    });
    assert.equal(remapped.google.optimizationStatus, "google_optimized");
    assert.equal(
        remapped.google.sourceUpdatedAt,
        "2026-08-11T16:00:00.000Z",
    );
});

test("rechecking a pending workbook export preserves all three snapshots", () => {
    const staged = stageWorkbookRoute(
        namedRoutes(),
        ["n1", "n2"],
        "2026-08-10T14:00:00.000Z",
    ).history;
    const repeated = stageWorkbookRoute(
        staged,
        ["n2", "n1"],
        "2026-08-10T14:00:00.000Z",
    );

    assert.equal(repeated.result, "pending");
    assert.deepEqual(repeated.history.pending.routeIds, ["n1", "n2"]);
    assert.deepEqual(repeated.history.google.routeIds, ["g2", "g1"]);
    assert.deepEqual(repeated.history.basic.routeIds, ["b1", "b2"]);
});

test("an older workbook export never replaces or stages a route", () => {
    const older = stageWorkbookRoute(
        namedRoutes(),
        ["old"],
        "2026-08-10T12:00:00.000Z",
    );

    assert.equal(older.result, "older");
    assert.equal(older.history.pending, null);
    assert.deepEqual(older.history.google.routeIds, ["g2", "g1"]);
    assert.deepEqual(older.history.basic.routeIds, ["b1", "b2"]);
});

test("legacy Google Current and Basic Previous migrate into named slots", () => {
    const storage = memoryStorage();
    storage.setItem(
        "fmr_route_history_v1",
        JSON.stringify({
            current: {
                routeIds: ["g2", "g1"],
                optimizationStatus: "google_optimized",
            },
            previous: {
                routeIds: ["b1", "b2"],
                optimizationStatus: "basic_optimized",
            },
        }),
    );

    const restored = readRouteHistory(
        storage,
        new Set(["g1", "g2", "b1", "b2"]),
    );
    assert.deepEqual(restored.google.routeIds, ["g2", "g1"]);
    assert.equal(restored.google.optimizationStatus, "google_optimized");
    assert.deepEqual(restored.basic.routeIds, ["b1", "b2"]);
    assert.equal(restored.basic.optimizationStatus, "basic_optimized");
    assert.equal(restored.pending, null);
});

test("one legacy Current route is copied safely into both named slots", () => {
    const storage = memoryStorage();
    storage.setItem(
        "fmr_route_history_v1",
        JSON.stringify({ current: { routeIds: ["a", "b"] } }),
    );

    const restored = readRouteHistory(storage, new Set(["a", "b"]));
    assert.deepEqual(restored.google.routeIds, ["a", "b"]);
    assert.deepEqual(restored.basic.routeIds, ["a", "b"]);
    assert.equal(restored.google.optimizationStatus, "not_optimized");
    assert.equal(restored.basic.optimizationStatus, "not_optimized");
});

test("route storage filters invalid and duplicate stop IDs in every slot", () => {
    const storage = memoryStorage();
    const validIds = new Set(["a", "b"]);
    writeRouteHistory(
        storage,
        {
            google: { routeIds: ["a", "missing", "a", "b"] },
            basic: { routeIds: ["b", "missing"] },
            pending: {
                routeIds: ["missing", "a"],
                sourceUpdatedAt: "2026-08-11T12:00:00.000Z",
            },
        },
        validIds,
    );

    const restored = readRouteHistory(storage, validIds);
    assert.deepEqual(restored.google.routeIds, ["a", "b"]);
    assert.deepEqual(restored.basic.routeIds, ["b"]);
    assert.deepEqual(restored.pending.routeIds, ["a"]);
});

test("a damaged pending snapshot with no saved jobs cannot block a later inbox", () => {
    const storage = memoryStorage();
    writeRouteHistory(
        storage,
        {
            google: { routeIds: ["a"] },
            pending: {
                routeIds: ["missing"],
                sourceUpdatedAt: "2026-08-11T13:00:00.000Z",
            },
        },
        new Set(["a"]),
    );

    const restored = readRouteHistory(storage, new Set(["a"]));
    assert.equal(restored.pending, null);
    const next = stageWorkbookRoute(
        restored,
        ["a"],
        "2026-08-11T13:00:00.000Z",
        new Set(["a"]),
    );
    assert.equal(next.result, "newer");
    assert.deepEqual(next.history.pending.routeIds, ["a"]);
});

test("optimizer and manual status changes affect only the named route", () => {
    const initial = {
        google: { routeIds: ["a", "b"] },
        basic: { routeIds: ["a", "b"] },
        pending: null,
    };
    const googleOptimized = setRouteOptimizationStatus(
        initial,
        "google",
        "google_optimized",
    );
    const basicOptimized = setRouteOptimizationStatus(
        googleOptimized,
        "basic",
        "basic_optimized",
    );
    const changed = replaceRoute(basicOptimized, "google", ["b", "a"]);
    const marked = setRouteOptimizationStatus(
        changed,
        "google",
        "manually_changed",
    );

    assert.deepEqual(marked.google.routeIds, ["b", "a"]);
    assert.equal(marked.google.optimizationStatus, "manually_changed");
    assert.deepEqual(marked.basic.routeIds, ["a", "b"]);
    assert.equal(marked.basic.optimizationStatus, "basic_optimized");
});

test("an empty route cannot retain a stale optimizer label", () => {
    const initial = setRouteOptimizationStatus(
        { google: { routeIds: ["a"] } },
        "google",
        "google_optimized",
    );
    const cleared = replaceRoute(initial, "google", []);

    assert.equal(cleared.google, null);
});

test("pin timing invalidation targets affected slots and days, preserving exact completion and pending work",()=>{
    const api=require("../route-history.js"),storage=memoryStorage();
    const time="2026-12-06T14:00:00Z";
    const schedule=ids=>({basisKey:"saved-basis",vehicleStartTime:time,vehicleEndTime:"2026-12-06T20:00:00Z",
        travelDurationSeconds:60,totalServiceDurationSeconds:120,waitDurationSeconds:0,visits:ids.map(stopId=>({stopId,startTime:time}))});
    const g=ids=>({routeIds:ids,optimizationStatus:"google_optimized",schedule:schedule(ids)});
    const b=ids=>({routeIds:ids,optimizationStatus:"basic_optimized"});
    const day=(dayId,ids,date)=>({dayId,revision:1,updatedAt:time,dayContext:{routeDate:date,departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"},google:g(ids),basic:b(ids)});
    const before=api.writeRouteHistory(storage,api.normalizeRouteHistory({version:7,
        activePlan:{planId:"pin-plan",revision:1,updatedAt:time,activeDayId:"d1",workItems:[],
            standaloneStops:[{stopId:"a",assignedDate:"2026-12-06"},{stopId:"done",assignedDate:"2026-12-06"},{stopId:"b",assignedDate:"2026-12-07"}],
            days:[{...day("d1",["a"],"2026-12-06"),completedStandaloneStops:[{stopId:"done",completedAt:time}]},day("d2",["b"],"2026-12-07")]},
        pending:{routeIds:["pending"],sourceUpdatedAt:time}}));
    assert.ok(before.google.schedule);
    const after=api.invalidateStopPinTiming(storage,["a"]);
    assert.equal(after.google.schedule,null);
    assert.equal(after.google.optimizationStatus,"not_optimized");
    assert.equal(after.basic.optimizationStatus,"not_optimized");
    assert.deepEqual(after.google.routeIds,before.google.routeIds);
    assert.deepEqual(after.basic.routeIds,before.basic.routeIds);
    assert.deepEqual(after.activePlan.days[0].completedStandaloneStops,before.activePlan.days[0].completedStandaloneStops);
    assert.deepEqual(after.activePlan.days[1],before.activePlan.days[1]);
    assert.deepEqual(after.activePlan.standaloneStops,before.activePlan.standaloneStops);
    assert.deepEqual(after.pending,before.pending);
    const saved=storage.getItem(api.STORAGE_KEY);
    api.invalidateStopPinTiming(storage,["a","unrelated"]);
    assert.equal(storage.getItem(api.STORAGE_KEY),saved);
});

test("shared Home and Home By changes invalidate only relevant derived facts across Days",()=>{
    const api=require("../route-history.js"),storage=memoryStorage(),time="2026-12-06T14:00:00Z";
    const day=(dayId,stopId,date)=>({dayId,revision:1,updatedAt:time,
        dayContext:{routeDate:date,departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"},
        google:{routeIds:[stopId],optimizationStatus:"google_optimized"},basic:{routeIds:[stopId],optimizationStatus:"basic_optimized"}});
    const before=api.writeRouteHistory(storage,api.normalizeRouteHistory({version:7,activePlan:{planId:"home-plan",revision:1,updatedAt:time,
        activeDayId:"d1",workItems:[],standaloneStops:[{stopId:"a",assignedDate:"2026-12-06"},{stopId:"b",assignedDate:"2026-12-07"}],
        days:[day("d1","a","2026-12-06"),day("d2","b","2026-12-07")]},pending:{routeIds:["pending"],sourceUpdatedAt:time}}));
    const preference=api.invalidateSharedTiming(storage,{preferenceChanged:true});
    for(const [i,d] of preference.activePlan.days.entries()){
        assert.equal(d.google.optimizationStatus,"not_optimized");
        assert.deepEqual(d.basic,before.activePlan.days[i].basic);
        assert.deepEqual(d.dayContext,before.activePlan.days[i].dayContext);
        assert.deepEqual(d.google.routeIds,before.activePlan.days[i].google.routeIds);
    }
    const home=api.invalidateSharedTiming(storage,{homeChanged:true});
    for(const [i,d] of home.activePlan.days.entries()){
        assert.equal(d.basic.optimizationStatus,"not_optimized");assert.equal(d.google.optimizationStatus,"not_optimized");
        assert.deepEqual(d.basic.routeIds,before.activePlan.days[i].basic.routeIds);
        assert.deepEqual(d.dayContext,before.activePlan.days[i].dayContext);
    }
    assert.deepEqual(home.activePlan.standaloneStops,before.activePlan.standaloneStops);
    assert.deepEqual(home.pending,before.pending);
    const raw=storage.getItem(api.STORAGE_KEY);api.invalidateSharedTiming(storage,{homeChanged:true,preferenceChanged:true});
    assert.equal(storage.getItem(api.STORAGE_KEY),raw);
});

test("older workbook export is rejected against every Day, not just the selected Day",()=>{
    const api=require("../route-history.js"),storage=memoryStorage(),older="2026-12-05T14:00:00Z",newer="2026-12-06T14:00:00Z";
    const day=(dayId,stopId,date,time)=>({dayId,revision:1,updatedAt:time,
        dayContext:{routeDate:date,departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"},
        google:{routeIds:[stopId],sourceUpdatedAt:time},basic:{routeIds:[stopId],sourceUpdatedAt:time}});
    const before=api.writeRouteHistory(storage,api.normalizeRouteHistory({version:7,activePlan:{planId:"inbox-plan",revision:1,updatedAt:newer,
        activeDayId:"d1",workItems:[],standaloneStops:[{stopId:"a",assignedDate:"2026-12-05"},{stopId:"b",assignedDate:"2026-12-06"}],
        days:[day("d1","a","2026-12-05",older),day("d2","b","2026-12-06",newer)]},pending:null}));
    const ids=new Set(["a","b"]),raw=storage.getItem(api.STORAGE_KEY);
    assert.equal(api.workbookRouteRelation(before,"2026-12-05T20:00:00Z"),"older");
    assert.equal(api.writeVerifiedPendingWorkbookRoute(storage,["a"],"2026-12-05T20:00:00Z",ids,{a:["STALE"]},null).result,"older");
    assert.equal(storage.getItem(api.STORAGE_KEY),raw);
    const accepted=api.writeVerifiedPendingWorkbookRoute(storage,["a"],"2026-12-07T14:00:00Z",ids,{a:["NEW"]},null);
    assert.equal(accepted.result,"newer");
    assert.deepEqual(accepted.history.activePlan,before.activePlan);
    assert.deepEqual(accepted.history.pending.orderIdsByStopId,{a:["NEW"]});
});

test("workbook additions use exact pending work in the existing Google insertion owner", () => {
    const api = require("../route-history.js");
    const storage = memoryStorage();
    const base = "2026-12-21T12:00:00.000Z";
    const addedAt = "2026-12-21T13:00:00.000Z";
    const valid = new Set(["done", "a", "b", "new"]);
    const started = api.startPendingRoute(api.stageWorkbookRoute(null, ["done", "a", "b"], base, valid,
        { done: ["DONE"], a: ["A"], b: ["B"] }, {
            done: { expectedPay: 10, expectedPayComplete: true },
            a: { expectedPay: 20, expectedPayComplete: true },
            b: { expectedPay: 15, expectedPayComplete: true },
        }).history, valid).history;
    const completed = api.completeActivePlanStop(started, "done", valid, "2026-12-21T12:05:00.000Z");
    api.writeRouteHistory(storage, completed, valid);
    const staged = api.stageWorkbookRoute(completed, ["new", "a"], addedAt, valid,
        { new: ["NEW"], a: ["NEW-A"] }, {
            new: { expectedPay: 30, expectedPayComplete: true },
            a: { expectedPay: 12, expectedPayComplete: true },
        }, null, base).history;
    assert.deepEqual(staged.activePlan, completed.activePlan);
    assert.throws(() => api.startPendingRoute(staged), /Use Find Best Position/);
    api.writeRouteHistory(storage, staged, valid);
    const before = api.readRouteHistory(storage, valid);
    assert.deepEqual(before.activePlan, completed.activePlan);
    assert.equal(before.pending.routeAddition, base);
    const preview = api.googleInsertionWorkbookSnapshot(before, "new");
    assert.deepEqual(preview.orderIdsByStopId.new, ["NEW"]);
    assert.equal(preview.workbookPayByStopId.new.expectedPay, 30);
    const insert = (current, id, order) => api.commitGoogleInsertion(storage, {
        planId: current.activePlan.planId, planRevision: current.activePlan.revision,
        dayId: current.activePlan.activeDayId, originalIds: current.google.routeIds,
        newStopId: id, orderedIds: order,
    }, valid);
    assert.throws(() => insert(before, "new", ["b", "new", "a"]), /changed existing stop order/);
    assert.deepEqual(api.readRouteHistory(storage, valid), before);
    const inserted = insert(before, "new", ["a", "new", "b"]);
    assert.deepEqual(inserted.google.routeIds, ["a", "new", "b"]);
    assert.deepEqual(inserted.google.orderIdsByStopId, { a: ["A"], b: ["B"], new: ["NEW"] });
    assert.deepEqual(inserted.basic.routeIds, completed.basic.routeIds);
    assert.deepEqual(inserted.activePlan.days[0].completedWorkItems, completed.activePlan.days[0].completedWorkItems);
    assert.equal(inserted.google.sourceUpdatedAt, addedAt);
    assert.equal(inserted.basic.sourceUpdatedAt, addedAt);
    assert.deepEqual(inserted.pending.routeIds, ["a"]);
    assert.throws(() => insert(inserted, "a", ["new", "b", "a"]), /changed existing stop order/);
    const attached = insert(inserted, "a", ["a", "new", "b"]);
    assert.deepEqual(attached.google.routeIds, inserted.google.routeIds);
    assert.deepEqual(attached.google.orderIdsByStopId.a, ["A", "NEW-A"]);
    assert.deepEqual(attached.google.workbookPayByStopId.a, { expectedPay: 32, expectedPayComplete: true });
    assert.equal(attached.pending, null);
    assert.equal(api.workbookRouteRelation(attached, addedAt), "same");
    assert.deepEqual(attached.activePlan.days[0].completedWorkItems, completed.activePlan.days[0].completedWorkItems);
    assert.equal(attached.activePlan.planId, completed.activePlan.planId);
});

test("addition targeting a completed physical stop is not eligible for insertion", () => {
    const api = require("../route-history.js");
    const base = "2026-12-21T12:00:00.000Z";
    const valid = new Set(["done", "a"]);
    const started = api.startPendingRoute(api.stageWorkbookRoute(null, ["done", "a"], base, valid,
        { done: ["DONE"], a: ["A"] }).history, valid).history;
    const completed = api.completeActivePlanStop(started, "done", valid, "2026-12-21T12:05:00.000Z");
    const staged = api.stageWorkbookRoute(completed, ["done"], "2026-12-21T13:00:00.000Z", valid,
        { done: ["NEW"] }, null, null, base).history;
    assert.equal(api.canInsertSavedStop(staged, "done"), false);
    assert.deepEqual(staged.activePlan, completed.activePlan);
});

test("acknowledge an already assigned workbook resend without changing route content", () => {
    const source = "2026-08-10T13:00:00.000Z";
    const updated = "2026-08-10T14:00:00.000Z";
    const before = readRouteHistory(memoryStorage());
    const active = startPendingRoute(stageWorkbookRoute(before, ["a", "b"], source,
        null, {a:["A"], b:["B"]}).history).history;
    const result = stageWorkbookRoute(active, [], updated, null, {}, {}, null, source);
    assert.equal(result.result, "newer");
    assert.equal(result.history.pending, null);
    for (const slot of ["google", "basic"]) {
        assert.deepEqual(result.history[slot], {...active[slot], sourceUpdatedAt: updated});
    }
    assert.deepEqual(result.history.activePlan.workItems, active.activePlan.workItems);
    assert.equal(result.history.activePlan.planId, active.activePlan.planId);
    assert.equal(stageWorkbookRoute(result.history, [], updated, null, {}, {}, null, updated).result, "same");
});

test("verified same-export addition corrects a replacement preview without reviving removed work", () => {
    const api = require("../route-history.js");
    const { parseAddressInbox, selectWorkbookAddition } = require("../inbox.js");
    const base = "2026-12-21T12:00:00.000Z";
    const first = "2026-12-21T13:00:00.000Z";
    const now = "2026-12-21T14:00:00.000Z";
    const ids = ["done", "a", "b", "removed", "resend"];
    const valid = new Set(ids);
    const orders = Object.fromEntries(ids.map(id => [id, [id.toUpperCase()]]));
    const rows = ids.map((id, index) => ({
        address: (100 + index) + " Example St, Clinton, OK 73601", orderIds: orders[id],
        expectedPay: 10, expectedPayComplete: true,
    }));
    const raw = JSON.stringify({ app: "free-map-router", inboxVersion: 1,
        source: "InspectorADE Repeat Job Predictor - LIVE", updatedAt: now, addresses: rows,
        routeAddition: { baseUpdatedAt: base, batches: [
            { sourceUpdatedAt: first, orderIds: ["RESEND"] },
            { sourceUpdatedAt: now, orderIds: ["RESEND"], resendAddresses: [rows[4]] },
        ] },
    });
    const started = api.startPendingRoute(api.stageWorkbookRoute(null, ["done", "a", "b"], first,
        valid, orders).history, valid).history;
    const active = api.completeActivePlanStop(started, "done", valid, "2026-12-21T13:05:00Z");
    const wrong = api.stageWorkbookRoute(active, ids, now, valid, orders).history;
    const inbox = parseAddressInbox(raw);
    const source = api.activeWorkbookSource(wrong);
    const selected = selectWorkbookAddition(raw, inbox, source, [], active.activePlan.workItems.map(w => w.workItemId));
    assert.deepEqual(selected.addresses.flatMap(row => row.orderIds), ["RESEND"]);
    assert.equal(api.workbookRouteRelation(wrong, now), "pending");
    assert.equal(api.workbookRouteRelation(wrong, now, base), "pending");
    assert.equal(api.workbookRouteRelation(wrong, now, source), "newer");
    const storage = memoryStorage();
    api.writeRouteHistory(storage, wrong, valid);
    const corrected = api.writeVerifiedPendingWorkbookRoute(storage, ["resend"], now, valid,
        { resend: ["RESEND"] }, { resend: { expectedPay: 10, expectedPayComplete: true } }, null, {}, source);
    assert.equal(corrected.result, "newer");
    assert.deepEqual(corrected.history.pending.routeIds, ["resend"]);
    assert.equal(corrected.history.pending.routeAddition, first);
    assert.deepEqual(corrected.history.activePlan, active.activePlan);
    assert.deepEqual(api.readRouteHistory(storage, valid), corrected.history);
    assert.throws(() => api.startPendingRoute(corrected.history), /Use Find Best Position/);
    assert.equal(api.stageWorkbookRoute(corrected.history, ["resend"], now, valid,
        orders, null, null, source).result, "pending");
    assert.equal(api.stageWorkbookRoute(corrected.history, ["removed"], first, valid,
        orders, null, null, source).result, "older");
});

test("bulk workbook insertion commits new stops and same-address jobs together without reviving completed work", () => {
    const api = require("../route-history.js");
    const storage = memoryStorage();
    const valid = new Set(["done", "a", "b", "new", "new2"]);
    const base = "2026-12-21T12:00:00.000Z", addedAt = "2026-12-21T13:00:00.000Z";
    const started = api.startPendingRoute(api.stageWorkbookRoute(null, ["done", "a", "b"], base, valid,
        { done: ["DONE"], a: ["A"], b: ["B"] }, { a: { expectedPay: 20, expectedPayComplete: true } }).history, valid).history;
    const completed = api.completeActivePlanStop(started, "done", valid, "2026-12-21T12:05:00Z");
    api.writeRouteHistory(storage, completed, valid);
    const added = ["new", "a", "new2"];
    const stage = api.stageWorkbookRoute(completed, added, addedAt, valid,
        { new: ["N1"], a: ["N-A"], new2: ["N2"] },
        { a: { expectedPay: 12, expectedPayComplete: true }, new: { expectedPay: 30, expectedPayComplete: true } }, null, base).history;
    api.writeRouteHistory(storage, stage, valid);
    const before = api.readRouteHistory(storage, valid);
    const raw = storage.getItem(api.STORAGE_KEY);
    const input = { planId: before.activePlan.planId, planRevision: before.activePlan.revision, dayId: before.activePlan.activeDayId,
        originalIds: before.google.routeIds, newStopId: added, orderedIds: ["new2", "a", "new", "b"] };
    const projection = api.googleInsertionWorkbookSnapshot(before, added);
    assert.deepEqual(projection.orderIdsByStopId, { a: ["A", "N-A"], b: ["B"], new: ["N1"], new2: ["N2"] });
    assert.equal(projection.workbookPayByStopId.a.expectedPay, 32);
    for (const changes of [
        { orderedIds: ["b", "new", "a", "new2"] },
        { orderedIds: ["new2", "a", "new2", "b"] },
        { newStopId: ["new", "a", "done"] },
        { newStopId: ["a", "new", "new"] },
    ]) {
        assert.throws(() => api.commitGoogleInsertion(storage, { ...input, ...changes }, valid));
        assert.equal(storage.getItem(api.STORAGE_KEY), raw);
    }
    let writes = 0;
    const set = storage.setItem;
    storage.setItem = (...args) => { writes++; set(...args); };
    const result = api.commitGoogleInsertion(storage, input, valid);
    assert.equal(writes, 1);
    assert.deepEqual(result.google.routeIds, input.orderedIds);
    assert.deepEqual(result.google.orderIdsByStopId, projection.orderIdsByStopId);
    assert.deepEqual(result.basic.routeIds, completed.basic.routeIds);
    assert.deepEqual(result.activePlan.days[0].completedWorkItems, completed.activePlan.days[0].completedWorkItems);
    assert.equal(result.activePlan.planId, completed.activePlan.planId);
    assert.equal(result.pending, null);
    assert.equal(result.google.sourceUpdatedAt, addedAt);
    assert.throws(() => api.commitGoogleInsertion(storage, input, valid), /changed during calculation/);
    assert.equal(writes, 1);
});
