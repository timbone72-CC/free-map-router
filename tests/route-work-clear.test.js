const test = require("node:test");
const assert = require("node:assert/strict");

const {
    clearInspectorAdeRouteWork,
    clearManualGigRouteWork,
} = require("../route-work-clear.js");
const { normalizeRouteHistory } = require("../route-history.js");

const validIds = new Set(["ade", "gig", "shared", "manual", "pending"]);

function mixedHistory() {
    return {
        version: 5,
        google: {
            routeIds: ["ade", "gig", "shared", "manual"],
            sourceUpdatedAt: "2026-08-22T12:00:00.000Z",
            optimizationStatus: "google_optimized",
            orderIdsByStopId: {
                ade: ["ADE-1"],
                shared: ["ADE-2"],
            },
            workbookPayByStopId: {
                ade: { expectedPay: 18, expectedPayComplete: true },
                shared: { expectedPay: 9, expectedPayComplete: false },
            },
            gigIdsByStopId: {
                gig: ["gig_1"],
                shared: ["gig_2"],
            },
            gigManagedStopIds: ["gig"],
        },
        basic: {
            routeIds: ["manual", "shared", "gig", "ade"],
            sourceUpdatedAt: "2026-08-22T12:00:00.000Z",
            optimizationStatus: "not_optimized",
            orderIdsByStopId: {
                ade: ["ADE-1"],
                shared: ["ADE-2"],
            },
            workbookPayByStopId: {
                ade: { expectedPay: 18, expectedPayComplete: true },
                shared: { expectedPay: 9, expectedPayComplete: false },
            },
            gigIdsByStopId: {
                gig: ["gig_1"],
                shared: ["gig_2"],
            },
            gigManagedStopIds: ["gig"],
        },
        pending: {
            routeIds: ["pending"],
            sourceUpdatedAt: "2026-08-22T13:00:00.000Z",
            optimizationStatus: "not_optimized",
            orderIdsByStopId: { pending: ["ADE-P"] },
            workbookPayByStopId: {
                pending: { expectedPay: 21, expectedPayComplete: true },
            },
        },
    };
}

test("Clear InspectorADE Jobs removes ADE-only stops but keeps gig and app-only work", () => {
    const before = normalizeRouteHistory(mixedHistory(), validIds);
    const result = clearInspectorAdeRouteWork(before, validIds);

    assert.deepEqual(result.history.google.routeIds, ["gig", "shared", "manual"]);
    assert.deepEqual(result.history.basic.routeIds, ["manual", "shared", "gig"]);
    assert.deepEqual(result.history.google.orderIdsByStopId, {});
    assert.deepEqual(result.history.basic.orderIdsByStopId, {});
    assert.deepEqual(result.history.google.workbookPayByStopId, {});
    assert.deepEqual(result.history.basic.workbookPayByStopId, {});
    assert.deepEqual(result.history.google.gigIdsByStopId, {
        gig: ["gig_1"],
        shared: ["gig_2"],
    });
    assert.deepEqual(result.history.google.gigManagedStopIds, ["gig"]);
    assert.equal(result.history.google.optimizationStatus, "manually_changed");
    assert.equal(result.history.basic.optimizationStatus, "not_optimized");
    assert.deepEqual(result.history.pending, before.pending);
    assert.equal(result.removedOrderIdCount, 4);
    assert.equal(result.removedStopCount, 2);
});

test("Clear InspectorADE Jobs preserves optimizer status when shared stops stay visible", () => {
    const history = {
        version: 5,
        google: {
            routeIds: ["shared"],
            sourceUpdatedAt: "2026-08-22T12:00:00.000Z",
            optimizationStatus: "google_optimized",
            orderIdsByStopId: { shared: ["ADE-2"] },
            workbookPayByStopId: {
                shared: { expectedPay: 9, expectedPayComplete: true },
            },
            gigIdsByStopId: { shared: ["gig_2"] },
            gigManagedStopIds: [],
        },
        basic: null,
        pending: null,
    };

    const result = clearInspectorAdeRouteWork(history, validIds);
    assert.deepEqual(result.history.google.routeIds, ["shared"]);
    assert.deepEqual(result.history.google.orderIdsByStopId, {});
    assert.deepEqual(result.history.google.workbookPayByStopId, {});
    assert.equal(result.history.google.optimizationStatus, "google_optimized");
    assert.equal(result.removedStopCount, 0);
});

test("Clear Manual Gig Work removes only gig-managed gig-only stops", () => {
    const before = normalizeRouteHistory(mixedHistory(), validIds);
    const result = clearManualGigRouteWork(before, validIds);

    assert.deepEqual(result.history.google.routeIds, ["ade", "shared", "manual"]);
    assert.deepEqual(result.history.basic.routeIds, ["manual", "shared", "ade"]);
    assert.deepEqual(result.history.google.gigIdsByStopId, {});
    assert.deepEqual(result.history.basic.gigIdsByStopId, {});
    assert.deepEqual(result.history.google.gigManagedStopIds, []);
    assert.deepEqual(result.history.google.orderIdsByStopId, {
        ade: ["ADE-1"],
        shared: ["ADE-2"],
    });
    assert.deepEqual(result.history.google.workbookPayByStopId, {
        ade: { expectedPay: 18, expectedPayComplete: true },
        shared: { expectedPay: 9, expectedPayComplete: false },
    });
    assert.equal(result.history.google.optimizationStatus, "manually_changed");
    assert.equal(result.history.basic.optimizationStatus, "not_optimized");
    assert.deepEqual(result.history.pending, before.pending);
    assert.equal(result.removedGigIdCount, 4);
    assert.equal(result.removedStopCount, 2);
});

test("Clear Manual Gig Work keeps shared and pre-existing stops when route membership does not change", () => {
    const history = {
        version: 5,
        google: {
            routeIds: ["shared", "manual"],
            sourceUpdatedAt: null,
            optimizationStatus: "google_optimized",
            orderIdsByStopId: { shared: ["ADE-2"] },
            workbookPayByStopId: {
                shared: { expectedPay: 9, expectedPayComplete: true },
            },
            gigIdsByStopId: {
                shared: ["gig_2"],
                manual: ["gig_3"],
            },
            gigManagedStopIds: [],
        },
        basic: null,
        pending: null,
    };

    const result = clearManualGigRouteWork(history, validIds);
    assert.deepEqual(result.history.google.routeIds, ["shared", "manual"]);
    assert.deepEqual(result.history.google.gigIdsByStopId, {});
    assert.deepEqual(result.history.google.orderIdsByStopId, {
        shared: ["ADE-2"],
    });
    assert.deepEqual(result.history.google.workbookPayByStopId, {
        shared: { expectedPay: 9, expectedPayComplete: true },
    });
    assert.equal(result.history.google.optimizationStatus, "google_optimized");
    assert.equal(result.removedStopCount, 0);
});

test("clearing an entire obsolete plan releases work references even after both route slots were cleared",()=>{
    const {clearEntireLocalPlan}=require("../route-work-clear.js");
    const {startPendingRoute,replaceRoute,writeRouteHistory,readRouteHistory,workbookRouteRelation}=require("../route-history.js");
    const valid=new Set(["a","b","c","d"]);
    const pending={version:6,google:null,basic:null,pending:{
        routeIds:[...valid],sourceUpdatedAt:"2026-12-02T12:00:00.000Z",
        orderIdsByStopId:{a:["o1"],b:["o2"],c:["o3"],d:["o4"]},
    }};
    let history=startPendingRoute(pending,valid).history;
    history=replaceRoute(history,"google",[],valid);
    history=replaceRoute(history,"basic",[],valid);
    assert.equal(history.activePlan.workItems.length,4);
    assert.equal(history.google.routeIds.length,0);
    assert.equal(history.basic.routeIds.length,0);
    const original=JSON.stringify(history);
    const next=clearEntireLocalPlan(history,valid);
    assert.equal(JSON.stringify(history),original);
    assert.deepEqual(next.activePlan.workItems,[]);
    assert.deepEqual(next.activePlan.standaloneStops,[]);
    assert.equal(next.activePlan.days.length,1);
    assert.equal(next.pending,null);
    assert.equal(next.google.routeIds.length,0);
    assert.equal(next.basic.routeIds.length,0);
    assert.equal(workbookRouteRelation(next,"2026-12-02T12:00:00.000Z"),"same");
    assert.equal(workbookRouteRelation(next,"2026-12-01T12:00:00.000Z"),"older");
    const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
    writeRouteHistory(storage,history,valid);
    writeRouteHistory(storage,next,valid);
    assert.deepEqual(readRouteHistory(storage,valid).activePlan.workItems,[]);
});
test("discarding an entire local plan preserves the newest pending workbook export watermark",()=>{
    const {clearEntireLocalPlan}=require("../route-work-clear.js");
    const {workbookRouteRelation}=require("../route-history.js");
    const before=normalizeRouteHistory(mixedHistory(),validIds);
    const next=clearEntireLocalPlan(before,validIds);
    assert.equal(next.pending,null);
    assert.deepEqual(next.activePlan.workItems,[]);
    assert.deepEqual(next.activePlan.standaloneStops,[]);
    assert.equal(workbookRouteRelation(next,before.pending.sourceUpdatedAt),"same");
    assert.equal(workbookRouteRelation(next,"2026-08-22T14:00:00.000Z"),"newer");
});


test("selected stop removal preserves unrelated route work, pending route, and revisions",()=>{
    const {removeSelectedStops}=require("../route-work-clear.js");
    const before=normalizeRouteHistory(mixedHistory(),validIds),serialized=JSON.stringify(before);
    const after=removeSelectedStops(before,["ade"],"2026-12-03T19:00:00.000Z");
    assert.equal(JSON.stringify(before),serialized);
    assert.deepEqual(after.google.routeIds,["gig","shared","manual"]);
    assert.deepEqual(after.basic.routeIds,["manual","shared","gig"]);
    assert.deepEqual(after.google.orderIdsByStopId,{shared:["ADE-2"]});
    assert.deepEqual(after.google.gigIdsByStopId,before.google.gigIdsByStopId);
    assert.deepEqual(after.pending,before.pending);
    assert.equal(after.google.optimizationStatus,"manually_changed");
    assert.equal(after.activePlan.revision,before.activePlan.revision+1);
    assert.ok(after.activePlan.workItems.every(w=>w.stopId!=="ade"));
    assert.ok(after.activePlan.workItems.some(w=>w.workItemId==="ADE-2"));
});

test("confirmed entire plan clear persists removal of every Day and completion reference",()=>{
    const {clearEntireLocalPlan}=require("../route-work-clear.js");
    const history=require("../route-history.js"), days=require("../route-plan-days.js");
    const valid=new Set(["a","b"]), timestamp="2026-12-05T12:00:00.000Z";
    const ctx={routeDate:"2026-12-05",departureTime:"08:00",preferredFinishTime:"15:00",homeByTime:"17:00",timeZone:"America/Chicago"};
    const original=history.normalizeRouteHistory({version:6,dayContext:ctx,google:{routeIds:["a","b"],sourceUpdatedAt:timestamp,orderIdsByStopId:{a:["ORDER-A"],b:["ORDER-B"]}},basic:{routeIds:["b","a"],sourceUpdatedAt:timestamp,orderIdsByStopId:{a:["ORDER-A"],b:["ORDER-B"]}}},valid);
    const multi=days.planFromAssignments({plan:original.activePlan,dayContexts:days.buildDayContexts(ctx,2),assignmentByStopId:{a:"2026-12-05",b:"2026-12-06"},activeRouteDate:"2026-12-05",replaceIdentity:true,identitySeed:"clear-regression",now:timestamp});
    const record=history.completeActivePlanStop(history.normalizeRouteHistory({version:7,activePlan:multi,pending:null},valid),"a",valid,"2026-12-05T12:30:00.000Z");
    assert.equal(record.activePlan.days[0].completedWorkItems[0].workItemId,"ORDER-A");
    assert.equal(record.activePlan.days.length,2);
    assert.ok(record.activePlan.days[1].google.routeIds.includes("b"));
    const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};
    history.writeRouteHistory(storage,record,valid);
    history.writeRouteHistory(storage,clearEntireLocalPlan(record,valid),valid);
    const persisted=history.readRouteHistory(storage,valid);
    assert.equal(persisted.activePlan.days.length,1);
    assert.deepEqual(persisted.activePlan.workItems,[]);
    assert.deepEqual(persisted.activePlan.standaloneStops,[]);
    assert.deepEqual(persisted.google.routeIds,[]);
    assert.deepEqual(persisted.basic.routeIds,[]);
    assert.equal(persisted.pending,null);
    assert.equal(persisted.activePlan.days.some(day=>day.completedWorkItems?.length||day.completedStandaloneStops?.length),false);
    assert.equal(history.workbookRouteRelation(persisted,timestamp),"same");
    assert.equal(history.workbookRouteRelation(persisted,"2026-12-05T13:00:00.000Z"),"newer");
});
