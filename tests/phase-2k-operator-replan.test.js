"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Replan = require("../remaining-replan.js");
const Routes = require("../route-history.js");
const Routing = require("../routing.js");
const Google = require("../google-route-browser.js");
const Assumed = require("../assumed-route-location.js");
const Backup = require("../backup.js");
const RouteOrder = require("../route-order.js");

const home = { address: "Home", latitude: 35, longitude: -99, pinStatus: "manual" };
const jobs = [
    { id: "done", address: "Completed", latitude: 35.3, longitude: -99, pinStatus: "manual" },
    { id: "a", address: "Near Home", latitude: 35.1, longitude: -99, pinStatus: "manual" },
    { id: "b", address: "Near field", latitude: 35.9, longitude: -99, pinStatus: "geocoded" },
    { id: "later", address: "Tomorrow", latitude: 36.2, longitude: -99, pinStatus: "manual" },
];
const ids = new Set(jobs.map(stop => stop.id));
const now = "2026-12-03T18:00:00Z";
const context = routeDate => ({
    routeDate, departureTime: "08:00", preferredFinishTime: "15:00",
    homeByTime: "17:00", timeZone: "America/Chicago",
});
const snapshot = (routeIds, orders = {}, gigs = {}) => ({
    routeIds, sourceUpdatedAt: "2026-12-03T14:00:00Z",
    orderIdsByStopId: orders, gigIdsByStopId: gigs,
    optimizationStatus: "not_optimized",
});
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const operatorSource = app.slice(app.indexOf("// Replan coordinates"), app.indexOf("// Heading Here is a device-local assumption"));

function setup(slot = "basic", options = {}) {
    const values = new Map();
    let writes = 0;
    const localStorage = {
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, value) { values.set(key, String(value)); if (key === Routes.STORAGE_KEY) writes++; },
    };
    const route = snapshot(["done", "a", "b"], { done: ["DONE"], a: ["A-1", "A-2"], b: ["B"] }, { b: ["G-B"] });
    const tomorrow = snapshot(["later"], { later: ["LATER"] });
    const workItems = [
        {kind: "workbook", workItemId: "DONE", stopId: "done"},
        {kind: "workbook", workItemId: "A-1", stopId: "a"},
        {kind: "workbook", workItemId: "A-2", stopId: "a"},
        {kind: "workbook", workItemId: "B", stopId: "b"},
        {kind: "gig", workItemId: "G-B", stopId: "b"},
        {kind: "workbook", workItemId: "LATER", stopId: "later"},
    ];
    let h = Routes.writeRouteHistory(localStorage, {
        version: 7,
        activePlan: {
            schemaVersion: 1, planId: "plan", activeDayId: "today", revision: 1, updatedAt: now,
            workItems, standaloneStops: [],
            days: [
                {dayId: "today", revision: 1, updatedAt: now, dayContext: context("2026-12-03"), google: route, basic: route},
                {dayId: "tomorrow", revision: 1, updatedAt: now, dayContext: context("2026-12-04"), google: tomorrow, basic: tomorrow},
            ],
        },
        pending: null,
    }, ids);
    h = Routes.writeRouteHistory(localStorage, Routes.completeActivePlanStop(h, "done", ids, now), ids);
    const nodes = new Map();
    const node = () => ({
        hidden: false, disabled: false, open: false, value: "", children: [], listeners: {},
        get textContent() { return this.text || ""; },
        set textContent(value) { this.text = value; this.children = []; },
        style: {}, attributes: {},
        setAttribute(name,value) { this.attributes[name]=value; },
        addEventListener(name, callback) { this.listeners[name] = callback; },
        appendChild(child) { this.children.push(child); },
        showModal() { this.open = true; },
        close() { this.open = false; this.listeners.close?.(); },
    });
    const get = id => {
        if (!nodes.has(id)) nodes.set(id, node());
        return nodes.get(id);
    };
    let gpsCalls = 0;
    let googleCalls = 0;
    const sandbox = {
        FMRRemainingReplan: Replan, FMRRouteHistory: Routes, FMRAssumedRouteLocation: Assumed,
        FMRWorkdayContext: { homeByRestrictionEnabled: () => false },
        FMRWorkItemPlanningRuntime: { projectRoute: () => ({ complete: true }) },
        plannerServiceByStopId: () => ({ a: 300, b: 600 }),
        localStorage, home, jobs: jobs.map(stop => ({ ...stop })), routeHistory: h,
        routeIds: h[slot].routeIds.slice(), activeRouteSlot: slot,
        pendingRemainingReplan: null, appliedReplanOrigin: null,
        routeOrderSendPromise: null, workbookInboxApplying: false,
        sharedAddressSaveBusy: false, editingJobId: null, googleInsertionBusy: false,
        pendingAssumedRouteLocation: null,
        calculateRemainingGoogle: snapshot => {
            googleCalls++;
            return Google.optimizeWithGoogle({ snapshot, sessionRequest: async (kind, request) => {
                assert.equal(kind, "optimize");
                assert.deepEqual(request.origin, options.googleOrigin || { latitude: 35.9, longitude: -99 });
                assert.deepEqual(request.home, { latitude: 35, longitude: -99 });
                assert.deepEqual(request.stops.map(stop => stop.id), ["a", "b"]);
                assert.deepEqual(request.stops.map(stop => stop.serviceDurationSeconds), [300, 600]);
                return { requestId: request.requestId, origin: request.origin, orderedStopIds: ["b", "a"], totalDistanceMeters: 120000, totalDurationSeconds: 7200 };
            }});
        },
        savedJobIds: () => ids,
        readRouteHistory: Routes.readRouteHistory,
        readHome: () => home,
        readStops: () => ({ stops: jobs }),
        navigator: {
            geolocation: { getCurrentPosition(success, fail, settings) {
                gpsCalls++;
                assert.equal(settings.maximumAge, 0);
                assert.equal(settings.timeout, 15000);
                if (options.deferGps) options.deferGps.resolve = () => success({coords: {latitude: 35.9, longitude: -99, accuracy: 10}});
                else if (options.denyGps) fail();
                else success({coords: {latitude: 35.9, longitude: -99, accuracy: options.accuracy ?? 10}});
            }},
        },
        document: { getElementById: get, createElement: node },
        els: { routeStatus: get("routeStatus") },
        renderAll() {},
    };
    sandbox.selectedRouteJobs = () => sandbox.routeIds.map(id => sandbox.jobs.find(stop => stop.id === id));
    const tollSource = app.slice(app.indexOf("function tollOptions()"), app.indexOf("globalThis.FMRSettings?.bindAvoidTollsControl?."));
    vm.runInNewContext(tollSource + operatorSource, sandbox);
    return {
        sandbox, get, localStorage, writes: () => writes,
        current: () => Routes.readRouteHistory(localStorage, ids),
        gpsCalls: () => gpsCalls, googleCalls: () => googleCalls,
        confirmHeading() {
            const selected = Assumed.prepare(h, slot, "b", jobs);
            Assumed.confirm(localStorage, selected, h, slot, jobs);
        },
    };
}

test("actual Basic controls: open, request GPS, preview without writes, then apply once and export correct remaining work", async () => {
    const h = setup();
    const { sandbox: s } = h;
    const before = h.current();
    const writes = h.writes();
    h.get("replanRemaining").listeners.click();
    assert.equal(h.get("remainingReplanDialog").open, true);
    assert.equal(h.get("replanApply").disabled, true);
    assert.equal(h.gpsCalls(), 0);
    await s.calculateRemainingReplan("gps");
    assert.equal(h.gpsCalls(), 1);
    assert.equal(h.googleCalls(), 0);
    assert.equal(h.writes(), writes);
    assert.deepEqual(Array.from(s.pendingRemainingReplan.result.orderedIds), ["b", "a"]);
    assert.match(h.get("replanStatus").textContent, /straight-line miles/);
    assert.equal(h.get("replanApply").disabled, false);
    assert.equal(h.get("replanApply").listeners.click(), true);
    assert.equal(h.writes(), writes + 1);
    const after = h.current();
    assert.deepEqual(after.basic.routeIds, ["b", "a"]);
    assert.equal(after.basic.fieldStart, true);
    assert.deepEqual(after.google, before.google);
    assert.deepEqual(after.activePlan.days[1], before.activePlan.days[1]);
    assert.deepEqual(after.activePlan.days[0].completedWorkItems, before.activePlan.days[0].completedWorkItems);
    assert.equal(h.get("remainingReplanDialog").open, false);
    const origin = s.currentReplanMapOrigin();
    assert.equal(origin.latitude, 35.9);
    assert.equal(new URL(Routing.buildGoogleMapsDirectionsUrl(home, s.selectedRouteJobs(), origin)).searchParams.get("origin"), "35.9,-99");
    const raw = h.localStorage.getItem(Routes.STORAGE_KEY);
    // Inspect actual JSON values, not substrings of unrelated timestamps.
    const gpsValues = new Set([origin.latitude, origin.longitude,
        String(origin.latitude), String(origin.longitude), `${origin.latitude},${origin.longitude}`]);
    JSON.parse(raw, (_key, value) => {
        assert.equal(gpsValues.has(value), false, "GPS coordinates must not be persisted in route history");
        return value;
    });
    const saved = Backup.createBackup({home, stops: jobs, gigs: [], planning: [], routes: after});
    const restored = Backup.parseBackup(JSON.stringify(saved));
    assert.equal(restored.routes.basic.fieldStart, true);
    const artifact = RouteOrder.buildActiveDayWorkbookRouteOrder({
        routeSlot: "basic", routeHistory: after, routeStops: s.selectedRouteJobs(), now,
    });
    assert.deepEqual(artifact.stops.map(stop => stop.orderIds), [["B"], ["A-1", "A-2"]]);
    assert.deepEqual(artifact.stops[0].gigIds, ["G-B"]);
});

test("actual Google controls use the authenticated request shape and a confirmed Heading Here without GPS or premature writes", async () => {
    const h = setup("google");
    h.confirmHeading();
    const writes = h.writes();
    h.sandbox.beginRemainingReplan();
    assert.equal(h.get("replanHeading").disabled, false);
    await h.sandbox.calculateRemainingReplan("heading");
    assert.equal(h.gpsCalls(), 0);
    assert.equal(h.googleCalls(), 1);
    assert.equal(h.writes(), writes);
    assert.match(h.get("replanOriginSummary").textContent, /Starting from: Near field/);
    assert.equal(h.sandbox.applyRemainingReplan(), true);
    assert.equal(h.current().google.fieldStart, true);
    assert.equal(h.current().google.schedule, null);
    assert.equal(h.writes(), writes + 1);
});

test("Cancel, denied GPS and a late GPS callback do not write or apply a route", async () => {
    const delayed = {};
    const h = setup("basic", { deferGps: delayed });
    const writes = h.writes();
    h.sandbox.beginRemainingReplan();
    const pending = h.sandbox.calculateRemainingReplan("gps");
    h.get("replanCancel").listeners.click();
    delayed.resolve();
    await pending;
    assert.equal(h.writes(), writes);
    assert.equal(h.sandbox.applyRemainingReplan(), false);
    assert.equal(h.sandbox.pendingRemainingReplan, null);
    const denied = setup("basic", { denyGps: true });
    const count = denied.writes();
    denied.sandbox.beginRemainingReplan();
    await denied.sandbox.calculateRemainingReplan("gps");
    assert.match(denied.get("replanStatus").textContent, /Allow location access/);
    assert.equal(denied.get("replanApply").disabled, true);
    assert.equal(denied.writes(), count);
});

test("a route or saved stop edit between preview and Apply refuses the stale result", async () => {
    for (const mutate of [
        h => Routes.writeRouteHistory(h.localStorage, Routes.completeActivePlanStop(h.current(), "a", ids, now), ids),
        h => { h.sandbox.jobs[1].address = "Edited address"; },
        h => { h.sandbox.activeRouteSlot = "google"; },
    ]) {
        const h = setup();
        h.sandbox.beginRemainingReplan();
        await h.sandbox.calculateRemainingReplan("gps");
        mutate(h);
        const count = h.writes();
        assert.equal(h.sandbox.applyRemainingReplan(), false);
        assert.equal(h.writes(), count);
        assert.equal(h.get("replanApply").disabled, true);
    }
});

test("reload, stop completion and manual reorder use current location; explicit Home optimization restores Home", () => {
    const h = setup();
    const initial = Routes.prepareRemainingReplan(h.localStorage, "basic", ids);
    let history = Routes.commitRemainingReplan(h.localStorage, initial, ["b", "a"], ids);
    let origin = Replan.mapOrigin(history, "basic", home, jobs, null);
    assert.equal(origin.currentLocation, true);
    let sections = Routing.buildGoogleMapsRouteSections(home, [jobs[2], jobs[1]], 0, origin);
    assert.equal(new URL(sections[0].url).searchParams.has("origin"), false);
    assert.equal(new URL(sections[1].url).searchParams.get("origin"), "Near field");
    assert.equal(new URL(sections.at(-1).url).searchParams.get("destination"), "35,-99");
    const previous = { basis: Replan.mapBasis(history, "basic", home, jobs), origin: Replan.headingOrigin(jobs[2]) };
    history = Routes.writeRouteHistory(h.localStorage, Routes.completeActivePlanStop(history, "b", ids, now), ids);
    assert.equal(history.basic.fieldStart, true);
    assert.equal(Replan.mapOrigin(history, "basic", home, jobs, previous).currentLocation, true);
    history = Routes.writeRouteHistory(h.localStorage, Routes.replaceRoute(history, "basic", ["a"], ids), ids);
    assert.equal(history.basic.fieldStart, true);
    history = Routes.writeRouteHistory(h.localStorage, Routes.replaceRoute(history, "basic", ["a"], ids, { fromHome: true }), ids);
    assert.equal(history.basic.fieldStart, undefined);
    assert.equal(Replan.mapOrigin(history, "basic", home, jobs, null), home);
});

test("Google timing starts now, respects Home By, and never fabricates a past or future Day departure", async () => {
    const t = new Date("2026-12-03T18:00:00.123Z");
    const result = Replan.googleTiming(context("2026-12-03"), true, t);
    assert.equal(result.timing.departureTime, "2026-12-03T18:00:01Z");
    assert.equal(result.timing.homeByTime, "2026-12-03T23:00:00Z");
    assert.throws(() => Replan.googleTiming(context("2026-12-04"), true, t), /today's active Day/);
    assert.throws(() => Replan.googleTiming(context("2026-12-03"), true, new Date("2026-12-04T00:00:00Z")), /already passed/);
    assert.deepEqual(Replan.googleTiming(null, false, t), {});
});

test("missing pins and incomplete service or malformed optimizer response fail safely", async () => {
    const origin = Replan.headingOrigin(jobs[2]);
    await assert.rejects(Replan.calculate({ slot: "basic", home, stops: [{ id: "a", address: "No pin" }] }, origin), /confirmed map location/);
    await assert.rejects(Replan.calculate({ slot: "google", home, stops: [jobs[1]], serviceByStopId: {} }, origin, async () => assert.fail("should not request")), /service times/);
    await assert.rejects(Replan.calculate({ slot: "google", home, stops: [jobs[1]], serviceByStopId: {a: 0}, enforceHomeBy: false }, origin, async () => ({response: {orderedStopIds: ["done"]}})), /every remaining stop/);
    await assert.rejects(Replan.requestGps({getCurrentPosition(ok) { ok({coords:{latitude:35,longitude:-99,accuracy:5000}}); }}), /too imprecise/);
});

test("Google requires exact origin acknowledgment so an older backend cannot silently calculate from Home", () => {
    const contract = require("../google-route-contract.js");
    const provider = require("../google-route-provider.js");
    const request = contract.buildCoordinateRequest({
        requestId: "field-start", home, origin: Replan.headingOrigin(jobs[2]), stops: [jobs[1], jobs[2]],
    });
    const response = { requestId: request.requestId, orderedStopIds: ["b", "a"] };
    assert.throws(() => contract.validateBackendResponse(request, response), /confirm the field starting point/);
    assert.throws(() => contract.validateBackendResponse(request, { ...response, origin: home }), /different field starting point/);
    const interpreted = provider.interpretGoogleOptimizeToursResponse(request, {
        routes: [{ visits: [{ shipmentLabel: "b" }, { shipmentLabel: "a" }] }],
    });
    assert.deepEqual(interpreted.origin, request.origin);
    assert.deepEqual(contract.validateBackendResponse(request, interpreted).origin, request.origin);
});

test("the actual managed Google browser adapter reuses authorization and rejects a concurrent paid calculation", async () => {
    let calculate;
    let connected = false;
    let finish;
    let requestCount = 0;
    const elements = {
        googleRouteSignIn: { hidden: false },
        googleOptimizeRoute: { disabled: true, addEventListener() {} },
    };
    const runtime = {
        document: { visibilityState: "hidden", getElementById: id => elements[id] || null, addEventListener() {} },
        addEventListener() {},
        FMRStartup: { onReady(fn) { fn(); } },
        FMRRouteBridge: { registerRemainingReplanOptimizer(fn) { calculate = fn; }, setRouteStatus() {} },
        FMRRouteConnection: {
            isConnected: () => connected,
            subscribe(fn) { fn(connected); },
            request(kind, request) {
                requestCount++;
                assert.equal(kind, "optimize");
                return new Promise(resolve => { finish = () => resolve({
                    requestId: request.requestId, origin: request.origin,
                    orderedStopIds: ["b", "a"],
                }); });
            },
        },
    };
    assert.equal(Google.initializeBrowserUi(runtime), true);
    const snapshot = { home, origin: Replan.headingOrigin(jobs[2]), stops: [jobs[1], jobs[2]] };
    await assert.rejects(calculate(snapshot), /Connect Google/);
    assert.equal(requestCount, 0);
    connected = true;
    const pending = calculate(snapshot);
    assert.equal(elements.googleOptimizeRoute.disabled, true);
    await assert.rejects(calculate(snapshot), /Another Google calculation/);
    assert.equal(requestCount, 1);
    finish();
    const result = await pending;
    assert.deepEqual(result.response.orderedStopIds, ["b", "a"]);
    assert.equal(elements.googleOptimizeRoute.disabled, false);
});

test("timed Google preview includes the actual departure, finish and return Home estimate", async () => {
    const date = new Date("2026-12-03T18:00:00Z");
    const result = await Replan.calculate({
        slot: "google", home, stops: [jobs[1], jobs[2]], dayContext: context("2026-12-03"),
        enforceHomeBy: true, serviceByStopId: { a: 300, b: 600 },
    }, Replan.headingOrigin(jobs[2]), async snapshot => {
        assert.equal(snapshot.timing.departureTime, "2026-12-03T18:00:00Z");
        assert.equal(snapshot.timing.homeByTime, "2026-12-03T23:00:00Z");
        return { response: {
            orderedStopIds: ["b", "a"], totalDistanceMeters: 80000, totalDurationSeconds: 3600,
            schedule: {
                vehicleEndTime: "2026-12-03T19:30:00Z",
                visits: [{ stopId: "b", startTime: "2026-12-03T18:10:00Z" }, { stopId: "a", startTime: "2026-12-03T19:00:00Z" }],
            },
        } };
    }, date);
    assert.match(result.summary, /Field work finishes about 1:05 PM; Home about 1:30 PM/);
    assert.match(result.summary, /road miles/);
});

test("field routes cannot accidentally invoke Home-based Garmin export or a legacy Home-only insertion", () => {
    const h = setup("google");
    const expected = Routes.prepareRemainingReplan(h.localStorage, "google", ids);
    const written = Routes.commitRemainingReplan(h.localStorage, expected, ["b", "a"], ids);
    assert.throws(() => Routes.commitGoogleInsertion(h.localStorage, {
        planId: written.activePlan.planId, planRevision: written.activePlan.revision,
        dayId: written.activePlan.activeDayId, originalIds: ["b", "a"],
        newStopId: "new", orderedIds: ["b", "new", "a"],
    }, ids), /active route changed/);
    let click;
    let message = "";
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "garmin-export-ui.js"), "utf8"), {
        FMRRouteBridge: { fieldStartActive: () => true },
        FMRContract: { readHome() { assert.fail("must not create a Home-based export"); } },
        document: { getElementById: () => ({ addEventListener(_, fn) { click = fn; } }) },
        alert(text) { message = text; },
    });
    click();
    assert.match(message, /Use Google Maps/);
});

test("laptop GPS rejection offers an address fallback without weakening the accuracy gate", async () => {
    const h = setup("basic", { accuracy: 1001 });
    const s = h.sandbox;
    const before = h.current();
    const writes = h.writes();
    h.get("replanRemaining").listeners.click();
    await s.calculateRemainingReplan("gps");
    assert.match(h.get("replanStatus").textContent, /Choose a saved starting address/);
    assert.doesNotMatch(h.get("replanStatus").textContent, /outside/);
    assert.equal(h.get("replanApply").disabled, true);
    assert.equal(h.writes(), writes);
    const select = h.get("replanStartAddress");
    assert.deepEqual(select.children.map(o => o.value), ["done", "b", "a", "later"].sort((a,b) => {
        const labels = {done:"Completed",b:"Near field",a:"Near Home",later:"Tomorrow"};
        return labels[a].localeCompare(labels[b]);
    }));
    select.children.find(o=>o.value==="done").listeners.click();
    assert.equal(h.get("replanUseAddress").disabled, false);
    await s.calculateRemainingReplan("address");
    assert.match(h.get("replanOriginSummary").textContent, /Starting from: Completed/);
    assert.equal(h.writes(), writes);
    assert.equal(h.gpsCalls(), 1);
    assert.equal(h.googleCalls(), 0);
    assert.equal(h.get("replanApply").listeners.click(), true);
    const after = h.current();
    assert.deepEqual([...after.basic.routeIds].sort(), ["a","b"]);
    assert.deepEqual(after.activePlan.days[1], before.activePlan.days[1]);
    assert.deepEqual(after.activePlan.days[0].completedWorkItems, before.activePlan.days[0].completedWorkItems);
    assert.equal(h.writes(), writes + 1);
    assert.equal(s.currentReplanMapOrigin().latitude, 35.3);
    s.jobs.find(stop => stop.id === "done").latitude = 35.4;
    assert.equal(s.currentReplanMapOrigin().currentLocation, true);
});

test("Google can use a saved address assigned to a different day without adding it to the route", async () => {
    const h = setup("google", { googleOrigin: {latitude:36.2,longitude:-99} });
    const s = h.sandbox;
    const before = h.current();
    const writes = h.writes();
    h.get("replanRemaining").listeners.click();
    h.get("replanStartAddress").children.find(o=>o.value==="later").listeners.click();
    await s.calculateRemainingReplan("address");
    assert.equal(h.googleCalls(), 1);
    assert.equal(h.gpsCalls(), 0);
    assert.equal(h.writes(), writes);
    assert.equal(h.get("replanApply").listeners.click(), true);
    const after = h.current();
    assert.deepEqual(after.google.routeIds, ["b","a"]);
    assert.deepEqual(after.basic, before.basic);
    assert.deepEqual(after.activePlan.days[1], before.activePlan.days[1]);
});

test("changing the selected starting address invalidates the preview; a changed saved pin prevents Apply", async () => {
    const h = setup();
    const s = h.sandbox;
    const writes = h.writes();
    h.get("replanRemaining").listeners.click();
    const select = h.get("replanStartAddress");
    select.children.find(o=>o.value==="done").listeners.click();
    await s.calculateRemainingReplan("address");
    assert.equal(h.get("replanApply").disabled, false);
    select.children.find(o=>o.value==="later").listeners.click();
    assert.equal(h.get("replanApply").disabled, true);
    assert.equal(h.get("replanApply").listeners.click(), false);
    await s.calculateRemainingReplan("address");
    s.readStops = () => ({stops: jobs.map(stop => stop.id === "later" ? {...stop,latitude:36.3} : stop)});
    assert.equal(h.get("replanApply").listeners.click(), false);
    assert.equal(h.writes(), writes);
    h.get("replanCancel").listeners.click();
    assert.equal(h.writes(), writes);
});

test("starting address list omits missing and unverified pins", () => {
    const origins = Replan.savedAddressOrigins([
        ...jobs,
        {id:"unverified",address:"Unverified",latitude:35,longitude:-99,pinStatus:"unverified"},
        {id:"missing",address:"Missing",latitude:null,longitude:null,pinStatus:"manual"},
        {id:"invalid",address:"Invalid",latitude:100,longitude:-99,pinStatus:"geocoded"},
    ]);
    assert.equal(origins.length, jobs.length);
    assert.equal(origins.find(o => o.savedStopId === "b").pinStatus, "manual");
    assert.equal(Replan.savedOriginIsCurrent(origins[0], jobs), true);
    assert.equal(Replan.savedOriginIsCurrent(origins[0], jobs.filter(s => s.id !== origins[0].savedStopId)), false);
});

test("starting-address search matches partial address words case-insensitively and keeps exact eligible IDs", () => {
    const origins = Replan.savedAddressOrigins([
        {id:"one",address:"1000 N Randall Ave, Elk City, OK 73644",latitude:35,longitude:-99,pinStatus:"manual"},
        {id:"two",address:"207 Parkview Pl, Elk City, OK 73644",latitude:35,longitude:-99,pinStatus:"geocoded"},
        {id:"three",address:"801 N Market St, New Cordell, OK 73632",latitude:35,longitude:-99,pinStatus:"manual"},
        {id:"bad",address:"1000 Randall Ave",latitude:35,longitude:-99,pinStatus:"unverified"},
    ]);
    const match = query => Replan.filterStartingAddresses(origins, query).map(o=>o.savedStopId);
    assert.deepEqual(match("1000 rand"),["one"]);
    assert.deepEqual(match("all elk"),["one"]);
    assert.deepEqual(match("ELK CITY"),["one","two"]);
    assert.deepEqual(match("park, elk"),["two"]);
    assert.deepEqual(match("73632"),["three"]);
    assert.deepEqual(match("nonexistent"),[]);
    assert.deepEqual(match(""),["one","two","three"]);
});

test("search filters the actual selector, invalidates stale previews and makes no writes or paid calls", async () => {
    const h=setup();
    const s=h.sandbox;
    const writes=h.writes();
    s.beginRemainingReplan();
    const search=h.get("replanAddressSearch");
    const select=h.get("replanStartAddress");
    select.children.find(o=>o.value==="done").listeners.click();
    await s.calculateRemainingReplan("address");
    assert.equal(h.get("replanApply").disabled,false);
    search.value="near f";
    search.listeners.input();
    assert.deepEqual(select.children.map(o=>o.value),["b"]);
    assert.equal(h.get("replanAddressMatchCount").textContent,"1 matching address");
    assert.equal(s.pendingRemainingReplan.selectedAddressId,"");
    assert.equal(h.get("replanApply").disabled,true);
    assert.equal(h.get("replanUseAddress").disabled,true);
    select.children.find(o=>o.value==="b").listeners.click();
    assert.equal(h.get("remainingReplanDialog").open,true);
    assert.equal(select.children[0].attributes["aria-pressed"],"true");
    assert.equal(h.get("replanUseAddress").disabled,false);
    await s.calculateRemainingReplan("address");
    assert.match(h.get("replanOriginSummary").textContent,/Near field/);
    search.value="no such address";
    search.listeners.input();
    assert.equal(select.children.length,0);
    assert.equal(h.get("replanAddressMatchCount").textContent,"No matching addresses.");
    assert.equal(h.get("replanUseAddress").disabled,true);
    assert.equal(s.applyRemainingReplan(),false);
    // A stale ID cannot bypass the filtered list.
    s.pendingRemainingReplan.selectedAddressId="b";
    await s.calculateRemainingReplan("address");
    assert.equal(h.get("replanApply").disabled,true);
    search.value="";
    search.listeners.input();
    assert.equal(select.children.length,4);
    h.get("replanCancel").listeners.click();
    s.beginRemainingReplan();
    assert.equal(search.value,"");
    assert.equal(s.pendingRemainingReplan.selectedAddressId,"");
    assert.equal(h.writes(),writes);
    assert.equal(h.gpsCalls(),0);
    assert.equal(h.googleCalls(),0);
});

test("nearby saved origins use straight-line radius, nearest-first order, and original origin objects", () => {
    const fixtures=[
        {id:"a",address:"101 Main St, Elk City",latitude:35.07,longitude:-99,pinStatus:"manual"},
        {id:"b",address:"202 Main St, Elk City",latitude:35.01,longitude:-99,pinStatus:"geocoded"},
        {id:"c",address:"303 Main St, Elk City",latitude:35.08,longitude:-99,pinStatus:"manual"},
        {id:"d",address:"404 Main St, Elk City",latitude:35.3,longitude:-99,pinStatus:"manual"},
        {id:"e",address:"505 Main St, Elk City",latitude:35.001,longitude:-99,pinStatus:"unverified"},
    ];
    const origins=Replan.savedAddressOrigins(fixtures);
    const fix={latitude:35,longitude:-99};
    const before=JSON.stringify(origins);
    const nearby=(radius,query="",location=fix)=>Replan.nearbyStartingAddresses(origins,query,location,radius);
    const idsFor=rows=>rows.map(r=>r.origin.savedStopId);
    assert.deepEqual(idsFor(nearby("1")),["b"]);
    assert.deepEqual(idsFor(nearby("5")),["b","a"]);
    assert.deepEqual(idsFor(nearby("10")),["b","a","c"]);
    assert.deepEqual(idsFor(nearby("25")),["b","a","c","d"]);
    assert.deepEqual(idsFor(nearby("all")),["b","a","c","d"]);
    assert.deepEqual(idsFor(nearby("5","101 Main")),["a"]);
    assert.deepEqual(idsFor(nearby("5","303 Main")),[]);
    assert.deepEqual(idsFor(nearby("5","",null)),["a","b","c","d"]);
    assert.equal(nearby("5")[0].origin,origins[1]);
    assert.equal(Replan.savedOriginIsCurrent(nearby("5")[0].origin,fixtures),true);
    assert.equal(JSON.stringify(origins),before);
});

test("nearby lookup uses one explicit GPS request; changing radius never calculates or writes a route", async () => {
    const h=setup();
    const s=h.sandbox;
    const writes=h.writes();
    s.beginRemainingReplan();
    const state=s.pendingRemainingReplan;
    assert.equal(state.radius,"5");
    assert.equal(h.get("replanAddressPicker").open,false);
    assert.equal(h.gpsCalls(),0);
    assert.equal(h.get("replanAddressMatchCount").textContent,"4 saved addresses");
    await s.findNearbyReplanAddresses();
    assert.equal(h.gpsCalls(),1);
    assert.equal(h.googleCalls(),0);
    assert.equal(h.writes(),writes);
    assert.equal(h.get("replanAddressPicker").open,true);
    assert.equal(h.get("replanAddressMatchCount").textContent,"1 nearby address");
    assert.deepEqual(h.get("replanStartAddress").children.map(o=>o.value),["b"]);
    assert.match(h.get("replanStartAddress").children[0].textContent,/0.0 mi/);
    h.get("replanStartAddress").children[0].listeners.click();
    assert.equal(h.get("replanAddressPicker").open,false);
    assert.match(h.get("replanAddressSummary").textContent,/Near field/);
    assert.equal(h.get("replanUseAddress").disabled,false);
    await s.calculateRemainingReplan("address");
    assert.equal(h.get("replanApply").disabled,false);
    h.get("replanRadius25").listeners.click();
    assert.equal(h.get("replanApply").disabled,true);
    assert.deepEqual(h.get("replanStartAddress").children.map(o=>o.value),["b","later"]);
    assert.equal(h.gpsCalls(),1);
    assert.equal(h.googleCalls(),0);
    assert.equal(h.writes(),writes);
    h.get("replanCancel").listeners.click();
    s.beginRemainingReplan();
    assert.equal(s.pendingRemainingReplan.radius,"25");
    assert.equal(s.pendingRemainingReplan.nearbyLocation,null);
    assert.equal(h.get("replanAddressPicker").open,false);
    assert.equal(h.gpsCalls(),1);
    assert.equal(h.writes(),writes);
});

test("inaccurate nearby GPS falls back to all pinned addresses and ignores late callbacks after cancel", async () => {
    const h=setup("basic",{accuracy:1001});
    h.sandbox.beginRemainingReplan();
    await h.sandbox.findNearbyReplanAddresses();
    assert.equal(h.sandbox.pendingRemainingReplan.nearbyLocation,null);
    assert.match(h.get("replanRadiusStatus").textContent,/Searching all pinned addresses/);
    assert.equal(h.get("replanStartAddress").children.length,4);
    assert.equal(h.gpsCalls(),1);
    assert.equal(h.googleCalls(),0);
    const delayed={};
    const late=setup("basic",{deferGps:delayed});
    const writes=late.writes();
    late.sandbox.beginRemainingReplan();
    const pending=late.sandbox.findNearbyReplanAddresses();
    late.get("replanCancel").listeners.click();
    delayed.resolve();
    await pending;
    assert.equal(late.sandbox.pendingRemainingReplan,null);
    assert.equal(late.get("remainingReplanDialog").open,false);
    assert.equal(late.writes(),writes);
});

test("radius preference stores only a validated option and falls back safely on storage failure", () => {
    const map=new Map();
    const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
    assert.equal(Replan.readRadiusPreference(storage),"5");
    assert.equal(Replan.writeRadiusPreference(storage,"10"),"10");
    assert.equal(Replan.readRadiusPreference(storage),"10");
    assert.deepEqual([...map.values()],["10"]);
    assert.equal(Replan.writeRadiusPreference(storage,"invalid"),"5");
    assert.equal(Replan.readRadiusPreference({getItem(){throw Error("blocked")}}),"5");
    assert.equal(Replan.writeRadiusPreference({setItem(){throw Error("blocked")}},"all"),"all");
});
