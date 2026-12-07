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
