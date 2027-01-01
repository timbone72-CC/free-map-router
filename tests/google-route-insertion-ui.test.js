"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const RouteHistory = require("../route-history.js");
const RouteOrder = require("../route-order.js");
const RoutePlanDays = require("../route-plan-days.js");
const GoogleBrowser = require("../google-route-browser.js");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const browserSource = fs.readFileSync(path.join(__dirname, "..", "google-route-browser.js"), "utf8");

const ids = new Set(["s1", "s2", "s3", "new"]);

function memoryStorage() {
    const values = new Map();
    let writes = 0;
    return {
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, value) { writes++; values.set(key, String(value)); },
        count() { return writes; },
    };
}

function context(date = "2026-11-20") {
    return {
        routeDate: date,
        departureTime: "08:00",
        preferredFinishTime: "15:00",
        homeByTime: "17:00",
        timeZone: "America/Chicago",
    };
}

function setup() {
    const storage = memoryStorage();
    const seeded = RouteHistory.normalizeRouteHistory({
        version: 6,
        dayContext: context(),
        google: {
            routeIds: ["s1", "s2", "s3"],
            sourceUpdatedAt: "2026-11-20T14:00:00.000Z",
            optimizationStatus: "google_optimized",
            orderIdsByStopId: { s1: ["ORDER-1"], s2: ["ORDER-2"] },
            gigIdsByStopId: { s3: ["GIG-3"] },
        },
        basic: {
            routeIds: ["s3", "s2", "s1"],
            sourceUpdatedAt: "2026-11-20T14:00:00.000Z",
            optimizationStatus: "basic_optimized",
            orderIdsByStopId: { s1: ["ORDER-1"], s2: ["ORDER-2"] },
            gigIdsByStopId: { s3: ["GIG-3"] },
        },
    }, ids);
    RouteHistory.writeRouteHistory(storage, seeded, ids);
    const current = () => RouteHistory.readRouteHistory(storage, ids);
    const expected = current();
    const insertion = (override = {}) => ({
        planId: expected.activePlan.planId,
        planRevision: expected.activePlan.revision,
        dayId: expected.activePlan.activeDayId,
        originalIds: ["s1", "s2", "s3"],
        newStopId: "new",
        orderedIds: ["s1", "new", "s2", "s3"],
        ...override,
    });
    return { storage, current, insertion };
}

test("one inserted saved address preserves old order, exact work IDs, Basic and route return, with a single write", () => {
    const harness = setup();
    const before = harness.current();
    assert.equal(RouteHistory.canInsertSavedStop(before, "new"), true);
    const beforeWrites = harness.storage.count();
    const result = RouteHistory.commitGoogleInsertion(
        harness.storage, harness.insertion(), ids,
    );
    assert.equal(harness.storage.count(), beforeWrites + 1);
    assert.deepEqual(result.google.routeIds, ["s1", "new", "s2", "s3"]);
    assert.equal(result.google.optimizationStatus, "google_optimized");
    assert.equal(result.google.schedule, null);
    assert.deepEqual(result.basic, before.basic);
    assert.deepEqual(result.google.orderIdsByStopId.s1, ["ORDER-1"]);
    assert.deepEqual(result.google.orderIdsByStopId.s2, ["ORDER-2"]);
    assert.deepEqual(result.google.gigIdsByStopId.s3, ["GIG-3"]);
    assert.equal(result.activePlan.standaloneStops.some((x) => x.stopId === "new"), true);
    const stops = {
        s1: { id: "s1", address: "100 First St" },
        s2: { id: "s2", address: "200 Second St" },
        s3: { id: "s3", address: "300 Third St" },
        new: { id: "new", address: "150 New Ave" },
    };
    const artifact = RouteOrder.buildActiveDayWorkbookRouteOrder({
        routeSlot: "google",
        routeHistory: harness.current(),
        routeStops: result.google.routeIds.map((id) => stops[id]),
        now: "2026-11-20T18:00:00.000Z",
    });
    assert.deepEqual(artifact.stops.map((s) => s.address), [
        "100 First St", "150 New Ave", "200 Second St", "300 Third St",
    ]);
    assert.deepEqual(artifact.stops[0].orderIds, ["ORDER-1"]);
    assert.deepEqual(artifact.stops[1].orderIds, []);
    assert.deepEqual(artifact.stops[3].gigIds, ["GIG-3"]);
});

test("insertion is rejected atomically if Google reorders old stops or repeats the new one", () => {
    const h = setup();
    const before = h.storage.getItem(RouteHistory.STORAGE_KEY);
    for (const orderedIds of [
        ["s2", "new", "s1", "s3"],
        ["s1", "new", "s2", "new"],
        ["s1", "s2", "s3"],
    ]) {
        assert.throws(
            () => RouteHistory.commitGoogleInsertion(h.storage, h.insertion({ orderedIds }), ids),
            /order|route was changed/i,
        );
        assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), before);
    }
});

test("concurrent route editing and a changed active Day reject stale results without overwriting state", () => {
    const h = setup();
    const old = h.insertion();
    const changed = RouteHistory.replaceRoute(h.current(), "google", ["s3", "s2", "s1"], ids);
    RouteHistory.writeRouteHistory(h.storage, changed, ids);
    const afterChange = h.storage.getItem(RouteHistory.STORAGE_KEY);
    assert.throws(
        () => RouteHistory.commitGoogleInsertion(h.storage, old, ids),
        /route changed during calculation/,
    );
    assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), afterChange);
});

test("a stop assigned to another Day is not eligible for insertion", () => {
    const h = setup();
    const current = h.current();
    const plan = RoutePlanDays.planFromAssignments({
        plan: current.activePlan,
        dayContexts: RoutePlanDays.buildDayContexts(context(), 2),
        assignmentByStopId: {
            s1: "2026-11-20",
            s2: "2026-11-21",
            s3: "2026-11-20",
        },
        activeRouteDate: "2026-11-20",
        replaceIdentity: true,
        identitySeed: "insert-fixture",
        now: "2026-11-20T18:00:00.000Z",
    });
    const second = plan.days[1];
    const newSecond = {
        ...second,
        google: {
            ...(second.google || {}),
            routeIds: [...(second.google?.routeIds || []), "new"],
        },
    };
    const otherDayPlan = RouteHistory.normalizeRouteHistory({
        version: 7,
        activePlan: {
            ...plan,
            standaloneStops: [
                ...plan.standaloneStops,
                { stopId: "new", assignedDate: "2026-11-21", lockedDay: true },
            ],
            days: [plan.days[0], newSecond],
        },
        pending: null,
    }, ids);
    assert.equal(RouteHistory.canInsertSavedStop(otherDayPlan, "new"), false);
});

test("insertion with a valid timed Google schedule saves it in the same atomic route write", () => {
    const h = setup();
    const ordered = h.insertion().orderedIds;
    const service = { s1: 300, s2: 300, s3: 300, new: 0 };
    const schedule = {
        basisKey: GoogleBrowser.buildScheduleBasisKey({
            routeIds: ordered,
            home: { address: "Home", latitude: 35, longitude: -99 },
            serviceByStopId: service,
            timing: {
                departureTime: "2026-11-20T14:00:00Z",
                homeByTime: "2026-11-20T23:00:00Z",
            },
        }),
        vehicleStartTime: "2026-11-20T14:00:00Z",
        vehicleEndTime: "2026-11-20T16:00:00Z",
        travelDurationSeconds: 3600,
        totalServiceDurationSeconds: 900,
        waitDurationSeconds: 0,
        visits: ordered.map((stopId, index) => ({
            stopId, startTime: `2026-11-20T1${4 + Math.floor(index / 2)}:${index % 2 ? "30" : "00"}:00Z`,
        })),
    };
    const before = h.storage.count();
    const result = RouteHistory.commitGoogleInsertion(
        h.storage, h.insertion({ schedule }), ids,
    );
    assert.equal(h.storage.count(), before + 1);
    assert.deepEqual(result.google.schedule.visits.map((v) => v.stopId), ordered);
    assert.equal(result.basic.schedule, null);
    assert.equal(h.current().google.schedule.basisKey, schedule.basisKey);
});

test("the existing Google optimize action is separate and the new saved-stop control is in Route Builder", () => {
    assert.match(html, /id="googleOptimizeRoute"/);
    assert.match(html, /id="googleInsertStopChoice"/);
    assert.match(html, /id="googleInsertStop"/);
    const driving = html.indexOf('<section class="plannerActionSection"');
    const panelStart = html.indexOf('<details id="manualRouteInsertion" class="frnDisclosure">', driving);
    const panelEnd = html.indexOf("</details>", panelStart);
    const drivingEnd = html.indexOf("</section>", driving);
    assert.ok(driving >= 0 && driving < panelStart && panelStart < panelEnd && panelEnd < drivingEnd);
    const panel = html.slice(panelStart, panelEnd);
    assert.match(panel, /Add Stop to Route/);
    assert.match(panel, /Select Google Route/);
    assert.match(panel, /or cancel/);
    assert.match(panel, /id="manualRouteNewAddress"[^>]*>Use Entered Address/);
    assert.match(panel, /Manual Jobs and Include in Route/);
    for (const id of ["googleInsertStopSearch", "googleInsertStopCity", "googleInsertStopCounty", "googleInsertStopChoice", "googleInsertStop"]) {
        assert.match(panel, new RegExp('id="' + id + '"'));
        assert.equal(html.split('id="' + id + '"').length - 1, 1);
    }
    assert.match(panel, /id="googleInsertStop"[^>]*disabled/);
    const insertionStatusIndex = panel.indexOf('id="manualRouteInsertionStatus"');
    assert.ok(insertionStatusIndex > panel.indexOf('id="googleInsertStop"'));
    assert.match(panel, /id="manualRouteInsertionStatus"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.ok(html.indexOf('id="routeStatus"', panelEnd) < drivingEnd);
    assert.ok(html.indexOf('id="googleOptimizeRoute"') < driving);
    assert.ok(html.indexOf('id="routeOptimizeFeedback"') < driving);
    assert.match(app, /function googleInsertionContext\(newStopId, fieldOrigin = null\)/);
    assert.match(app, /commitGoogleInsertion\(/);
    assert.match(app, /function renderGoogleInsertionChoices\(/);
    assert.match(browserSource, /insertionStopId: newStopId/);
    assert.match(browserSource, /assertPreparedContextCurrent\(prepared, currentPrepared\)/);
    assert.match(browserSource, /newStopButton\.addEventListener\("click"/);
});

async function runAuthenticatedInsertion({
    changeDuringCalculation = false,
    changeDuringPreview = false,
    decision = "continue",
    assumedStopId = "s2",
    fieldOrigin = null,
    originEcho = true,
    missingHome = false,
    signedIn = true,
    bulk = false,
    insertionDecision = null,
} = {}) {
    let authorize = null;
    let requestCount = 0;
    let insertClick = null;
    let applied = null;
    let request = null;
    let status = "";
    const localMessages = [];
    let guard = "unchanged";
    let previewSnapshot = null;
    const actionHandlers = new Map();
    const reviewButton = (name) => ({
        addEventListener(event, fn) {
            if (event === "click") actionHandlers.set(name, fn);
        },
        removeEventListener(event, fn) {
            if (event === "click" && actionHandlers.get(name) === fn) actionHandlers.delete(name);
        },
    });
    const previewDialog = {
        open: false,
        handlers: new Map(),
        addEventListener(event, fn) { this.handlers.set(event, fn); },
        removeEventListener(event, fn) {
            if (this.handlers.get(event) === fn) this.handlers.delete(event);
        },
        showModal() {
            this.open = true;
            previewSnapshot = {
                address: elements.googleInsertionPreviewAddress.textContent,
                position: elements.googleInsertionPreviewPosition.textContent,
                map: elements.googleInsertionPreviewMap.textContent,
                backtrack: elements.googleInsertionPreviewBacktrack.textContent,
                detailsOpen: elements.googleInsertionPreviewDetails.open,
                detailsSummaryHidden: elements.googleInsertionPreviewDetailsSummary.hidden,
            };
            assert.equal(applied, null, "opening the preview must not commit a route");
            if (changeDuringPreview) guard = "changed";
            actionHandlers.get(decision === "cancel" ? "cancel" : "continue")();
        },
        close() { this.open = false; },
    };
    const button = (record) => ({
        disabled: true,
        addEventListener(event, fn) {
            if (event === "click" && record === "insert") insertClick = fn;
        },
    });
    const newStopButton = button("insert");
    const newStopSelect = { value: "new", disabled: false, addEventListener() {} };
    const elements = {
        googleRouteSignIn: { hidden: false },
        googleOptimizeRoute: button("regular"),
        googleInsertStop: newStopButton,
        googleInsertStopChoice: newStopSelect,
        googleRouteAuthStatus: { textContent: "" },
        manualRouteInsertionStatus: { set textContent(value) { localMessages.push(value); } },
        googleInsertionPreviewDialog: previewDialog,
        googleInsertionPreviewAddress: { textContent: "" },
        googleInsertionPreviewDetails: { open: true },
        googleInsertionPreviewDetailsSummary: { hidden: false },
        googleInsertionPreviewPosition: { textContent: "" },
        googleInsertionPreviewMap: { textContent: "" },
        googleInsertionPreviewBacktrack: { textContent: "", dataset: {} },
        googleInsertionPreviewContinue: reviewButton("continue"),
        googleInsertionPreviewCancel: reviewButton("cancel"),
    };
    const dayContext = context();
    const history = {
        google: { routeIds: ["s1", "s2"], ...(fieldOrigin ? { fieldStart: true } : {}) },
        dayContext,
    };
    const root = {
        document: {
            readyState: "complete",
            visibilityState: "hidden",
            getElementById(id) { return elements[id] || null; },
            addEventListener() {},
        },
        localStorage: { getItem() { return null; } },
        addEventListener() {},
        FMRGoogleRouteBrowser: {},
        FMRRouting: require("../routing.js"),
        FMRRemainingReplan: require("../remaining-replan.js"),
        FMRAssumedRouteLocation: {
            read() { return assumedStopId ? { stopId: assumedStopId } : null; },
        },
        FMRRouteHistory: {
            readRouteHistory() { return history; },
            googleInsertionWorkbookSnapshot(_history, selected) {
                if (!bulk) return null;
                assert.deepEqual(selected, ["s1", "new", "new2"]);
                return { routeIds: ["s1", "s2", "new", "new2"] };
            },
            validateDayContext(value) {
                return { ok: true, dayContext: value };
            },
        },
        FMRWorkItemPlanningRuntime: {
            projectRoute() {
                return {
                    complete: true,
                    stops: [
                        { stopId: "s1", serviceMinutes: bulk ? 10 : 5, items: [] },
                        { stopId: "s2", serviceMinutes: 5, items: [] },
                        ...(bulk ? [{ stopId: "new", serviceMinutes: 5 }, { stopId: "new2", serviceMinutes: 5 }] : []),
                    ],
                };
            },
        },
        FMRWorkdayContext: {
            homeByRestrictionEnabled() { return false; },
        },
        FMRRouteBridge: {
            setRouteStatus() {},
            setOptimizerFeedback(text) { status = text; },
            setGoogleInsertionBusy(value) { newStopSelect.disabled = value; },
            chooseGoogleInsertionOrigin() { return fieldOrigin; },
            googleInsertionContext(newStopId, selectedOrigin) {
                assert.deepEqual(selectedOrigin ?? null, fieldOrigin);
                return {
                    planId: "plan",
                    planRevision: 1,
                    dayId: "day",
                    originalIds: ["s1", "s2"],
                    newStopId,
                    decision: insertionDecision,
                    guard,
                };
            },
            async prepareGoogleInsertionSnapshot(newStopId, selectedOrigin) {
                assert.deepEqual(selectedOrigin ?? null, fieldOrigin);
                if (missingHome) throw new Error("Verify the Home location before inserting a stop.");
                return {
                    home: { address: "Home Base", latitude: 35, longitude: -99 },
                    ...(selectedOrigin ? { origin: selectedOrigin.origin } : {}),
                    stops: [
                        { id: "s1", address: "100 Main St" },
                        { id: "s2", address: "200 Main St" },
                        { id: bulk ? "new" : newStopId, address: "150 New Ave" },
                        ...(bulk ? [{ id: "new2", address: "250 New Ave" }] : []),
                    ],
                    insertion: bulk ? { newStopIds: ["new", "new2"] } : { newStopId },
                    ...(bulk ? { workbookAdditionIds: newStopId } : {}),
                };
            },
            applyGoogleInsertionResult(value) {
                if (guard !== value.expected.guard) {
                    throw new Error("The route changed while the preview was open. Nothing was inserted.");
                }
                applied = value;
            },
        },
        google: {
            accounts: {
                id: {
                    initialize(options) { authorize = options.callback; },
                    renderButton() {},
                },
            },
        },
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
        assert.match(url, /\/optimize$/);
        request = JSON.parse(options.body);
        requestCount++;
        if (changeDuringCalculation) guard = "changed";
        return {
            ok: true,
            status: 200,
            async json() {
                return {
                    requestId: request.requestId,
                    ...(request.origin && originEcho ? { origin: request.origin } : {}),
                    orderedStopIds: bulk ? ["new2", "s1", "new", "s2"] : ["s1", "new", "s2"],
                    skippedStopIds: [],
                    totalDistanceMeters: 16093,
                    totalDurationSeconds: 1800,
                };
            },
        };
    };
    try {
        assert.equal(GoogleBrowser.initializeBrowserUi(root), true);
        if (signedIn) await authorize({ credential: "approved-test-token" });
        if (bulk) await root.FMRGoogleRouteBrowser.findBestPosition(["s1", "new", "new2"]);
        else await insertClick();
    } finally {
        globalThis.fetch = originalFetch;
    }
    return { applied, request, requestCount, status, preview: previewSnapshot, localMessages };
}

test("signed-in insertion sends the unchanged two-stop chain plus new address and applies only the validated answer", async () => {
    const result = await runAuthenticatedInsertion();
    assert.deepEqual(result.request.stops.map((stop) => stop.id), ["s1", "s2", "new"]);
    assert.deepEqual(result.request.insertion, { newStopId: "new" });
    assert.equal(result.request.stops[2].serviceDurationSeconds, 0);
    assert.deepEqual(result.applied.response.orderedStopIds, ["s1", "new", "s2"]);
    assert.equal(result.applied.schedule, null);
    assert.match(result.preview.address, /150 New Ave/);
    assert.match(result.preview.position, /After: 100 Main St[\s\S]*Before: 200 Main St/);
    assert.match(result.preview.map, /Proposed Map 1 of 1/);
    assert.match(result.preview.backtrack, /Possible backtracking/);
    assert.match(result.status, /New stop inserted. All previous stops kept their order/);
});

test("signed-in insertion refuses a stale route changed during the Google request", async () => {
    const result = await runAuthenticatedInsertion({ changeDuringCalculation: true });
    assert.equal(result.applied, null);
    assert.match(result.status, /Nothing was inserted/);
});

test("Cancel does not write the previewed new stop", async () => {
    const result = await runAuthenticatedInsertion({ decision: "cancel" });
    assert.equal(result.applied, null);
    assert.match(result.preview.map, /Proposed Map/);
    assert.match(result.status, /cancelled.*unchanged/i);
});

test("Continue rejects stale route edits made while the preview is open", async () => {
    const result = await runAuthenticatedInsertion({ changeDuringPreview: true });
    assert.equal(result.applied, null);
    assert.match(result.status, /route changed.*Nothing was inserted/i);
});

test("preview uses existing map sections and compares order to Heading Here, not GPS", () => {
    const home = { address: "Home Base" };
    const old = Array.from({ length: 19 }, (_, i) => ({
        id: `s${i}`, address: `${100 + i} Main St`,
    }));
    const newStop = { id: "new", address: "152 New Ave" };
    const ordered = old.map((stop) => stop.id);
    ordered.splice(13, 0, "new");
    const preview = GoogleBrowser.buildGoogleInsertionPreview(
        { home, stops: [...old, newStop] },
        ordered, "new", "s15", require("../routing.js"),
    );
    assert.match(preview.mapSection, /Proposed Map 2 of 3/);
    assert.match(preview.backtrackingMessage, /Possible backtracking/);
    assert.equal(preview.backtracking, true);
    const withoutPosition = GoogleBrowser.buildGoogleInsertionPreview(
        { home, stops: [...old, newStop] },
        ordered, "new", "", require("../routing.js"),
    );
    assert.equal(withoutPosition.backtracking, null);
    assert.match(withoutPosition.backtrackingMessage, /check unavailable/);
    assert.throws(() => GoogleBrowser.buildGoogleInsertionPreview(
        { home, stops: [...old, newStop] },
        ["s1", "s0", ...ordered.slice(2)],
        "new", "s15", require("../routing.js"),
    ), /preserve the existing stop order/);
});

test("new stop review requires Continue and Cancel controls before a route write", () => {
    for (const id of [
        "googleInsertionPreviewDialog", "googleInsertionPreviewAddress",
        "googleInsertionPreviewPosition", "googleInsertionPreviewMap",
        "googleInsertionPreviewBacktrack", "googleInsertionPreviewContinue",
        "googleInsertionPreviewCancel",
    ]) {
        assert.match(html, new RegExp('id="' + id + '"'));
    }
    assert.match(html, /google-route-browser\.js\?v=\d+\.\d+\.\d+/);
});


test("actual Send Route Order serializes the inserted address-only stop without changing work IDs", async () => {
    const { createRouteOrderSendController } = require("../route-order-ui.js");
    const GigHandoff = require("../gig-handoff.js");
    const h = setup();
    RouteHistory.commitGoogleInsertion(h.storage, h.insertion(), ids);
    const addressById = {
        s1: "100 First St",
        s2: "200 Second St",
        s3: "300 Third St",
        new: "150 New Ave",
    };
    const current = h.current();
    const displayed = current.google.routeIds.map((stopId) => ({
        dataset: { stopId },
    }));
    const button = { dataset: {}, disabled: false, addEventListener(type, handler) {
        if (type === "click") this.handler = handler;
    } };
    const status = { textContent: "" };
    const writes = [];
    const controller = createRouteOrderSendController({
        contractApi: {
            readStops() {
                return {
                    stops: Object.entries(addressById).map(([id, address]) => ({
                        id, address,
                    })),
                };
            },
        },
        routeHistoryApi: RouteHistory,
        routeOrderApi: RouteOrder,
        gigHandoffApi: {
            ...GigHandoff,
            async saveGigHandoffToDrive(token, handoff) {
                writes.push({ type: "gig", content: JSON.stringify(handoff) });
            },
        },
        manualGigsProvider() {
            return [{
                id: "GIG-3",
                stopId: "s3",
                source: "HNP",
                workOrderId: "WORK-3",
                expectedPay: 25,
                dueDate: "2026-11-20",
                completedDate: null,
                notes: "",
                updatedAt: "2026-11-20T15:00:00.000Z",
            }];
        },
        driveApi: {
            async requestDriveToken() { return "fake-local-token"; },
            async saveRouteOrderToDrive(token, routeOrder) {
                writes.push({ type: "route", content: JSON.stringify(routeOrder) });
            },
        },
        storage: h.storage,
        documentRef: {
            getElementById(id) {
                return {
                    sendRouteOrder: button,
                    workbookRouteOrderStatus: status,
                    routeChoice: { value: "google" },
                }[id] || null;
            },
            querySelectorAll(selector) {
                assert.equal(selector, "#routeList > li[data-stop-id]");
                return displayed;
            },
        },
        now: () => new Date("2026-11-20T18:00:00.000Z"),
    });
    assert.equal(controller.attach(), true);
    button.handler({
        preventDefault() {},
        stopImmediatePropagation() {},
    });
    await controller.whenIdle();
    assert.deepEqual(writes.map((item) => item.type), ["gig", "route"]);
    const handoff = JSON.parse(writes[0].content);
    const sent = JSON.parse(writes[1].content);
    assert.equal(sent.routeOrderVersion, 2);
    assert.equal(sent.routeScope, "active_day");
    assert.equal(sent.routeSlot, "google");
    assert.equal(sent.sourceUpdatedAt, "2026-11-20T14:00:00.000Z");
    assert.equal(sent.updatedAt, handoff.updatedAt);
    assert.equal(sent.routePlan.routeDate, "2026-11-20");
    assert.deepEqual(sent.stops, [
        { stopNumber: 1, address: "100 First St", orderIds: ["ORDER-1"] },
        { stopNumber: 2, address: "150 New Ave", orderIds: [] },
        { stopNumber: 3, address: "200 Second St", orderIds: ["ORDER-2"] },
        { stopNumber: 4, address: "300 Third St", orderIds: [], gigIds: ["GIG-3"] },
    ]);
    assert.deepEqual(handoff.gigs.map((item) => item.gigId), ["GIG-3"]);
    assert.match(status.textContent, /2 InspectorADE jobs/);
    assert.match(status.textContent, /1 manual gig/);
    assert.match(status.textContent, /4 physical stops \(1 address-only\)/);
    assert.deepEqual(h.current().basic.routeIds, ["s3", "s2", "s1"]);
    assert.equal(h.current().pending, null);
    // The Drive stubs capture payloads in memory only; no shared handoff is written.
});

test("field insertion commits once, retains completion and Basic route, and refuses Home-only writes", () => {
    const h = setup();
    let current = RouteHistory.writeRouteHistory(h.storage,
        RouteHistory.completeActivePlanStop(h.current(), "s1", ids), ids);
    const replan = RouteHistory.prepareRemainingReplan(h.storage, "google", ids);
    current = RouteHistory.commitRemainingReplan(h.storage, replan, ["s3", "s2"], ids);
    const input = {
        planId: current.activePlan.planId, planRevision: current.activePlan.revision,
        dayId: current.activePlan.activeDayId, originalIds: ["s3", "s2"],
        newStopId: "new", orderedIds: ["s3", "new", "s2"],
    };
    assert.equal(RouteHistory.canInsertSavedStop(current, "new"), true);
    assert.equal(RouteHistory.canInsertSavedStop(current, "s1"), false);
    const before = h.storage.getItem(RouteHistory.STORAGE_KEY);
    const count = h.storage.count();
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, input, ids), /active route changed/);
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, { ...input, fieldStart: true, schedule: {} }, ids), /Home-based/);
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, { ...input, fieldStart: true, orderedIds: ["s2", "new", "s3"] }, ids), /order/);
    assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), before);
    assert.equal(h.storage.count(), count);
    const written = RouteHistory.commitGoogleInsertion(h.storage, { ...input, fieldStart: true }, ids);
    assert.equal(h.storage.count(), count + 1);
    assert.equal(written.google.fieldStart, true);
    assert.deepEqual(written.google.routeIds, input.orderedIds);
    assert.deepEqual(written.basic, current.basic);
    assert.ok(current.activePlan.days[0].completedWorkItems.length > 0);
    assert.deepEqual(written.activePlan.days[0].completedWorkItems, current.activePlan.days[0].completedWorkItems);
    assert.equal(RouteHistory.canInsertSavedStop(written, "s1"), false);
    assert.equal(written.google.schedule, null);
    assert.equal(h.current().google.fieldStart, true);
});

const fieldSelection = { source: "heading", origin: {
    latitude: 36, longitude: -98, pinStatus: "manual", label: "Heading Here — 200 Main St",
} };

test("signed-in field insertion uses a chosen origin, previews it and preserves the existing order", async () => {
    const r = await runAuthenticatedInsertion({ fieldOrigin: fieldSelection });
    assert.deepEqual(r.request.origin, { latitude: 36, longitude: -98 });
    assert.deepEqual(r.request.home, { latitude: 35, longitude: -99 });
    assert.deepEqual(r.request.insertion, { newStopId: "new" });
    assert.deepEqual(r.applied.response.orderedStopIds, ["s1", "new", "s2"]);
    assert.match(r.preview.position, /Start: 200 Main St/);
    assert.equal(r.applied.schedule, null);
});

test("field insertion rejects a missing origin echo and cancellation or stale preview never commits", async () => {
    const staleBackend = await runAuthenticatedInsertion({ fieldOrigin: fieldSelection, originEcho: false });
    assert.equal(staleBackend.applied, null);
    assert.match(staleBackend.status, /starting point/);
    const cancel = await runAuthenticatedInsertion({ fieldOrigin: fieldSelection, decision: "cancel" });
    assert.equal(cancel.applied, null);
    const stale = await runAuthenticatedInsertion({ fieldOrigin: fieldSelection, changeDuringPreview: true });
    assert.equal(stale.applied, null);
});

test("field insertion timing uses a captured departure now and never the morning Home departure", async () => {
    const Replan = require("../remaining-replan.js");
    const dayContext = context();
    const root = {
        localStorage: {},
        FMRRemainingReplan: Replan,
        FMRRouteHistory: { readRouteHistory: () => ({ google: { routeIds: ["s1", "s2"], fieldStart: true }, dayContext }),
            validateDayContext: value => ({ ok: true, dayContext: value }) },
        FMRWorkItemPlanningRuntime: { projectRoute: () => ({ complete: true, stops: [{ stopId: "s1", serviceMinutes: 5 }, { stopId: "s2", serviceMinutes: 5 }] }) },
        FMRWorkdayContext: {},
    };
    const bridge = { prepareGoogleInsertionSnapshot: () => ({
        home: { latitude: 35, longitude: -99 },
        origin: fieldSelection.origin,
        insertion: { newStopId: "new" },
        stops: [{ id: "s1" }, { id: "s2" }, { id: "new" }],
    }) };
    const options = { root, insertionStopId: "new", fieldOrigin: fieldSelection,
        now: new Date("2026-11-20T18:10:00Z"), enforceHomeBy: true };
    const prepared = await GoogleBrowser.prepareTimeAwareSnapshot(bridge, options);
    assert.equal(prepared.snapshot.timing.departureTime, "2026-11-20T18:10:00Z");
    assert.equal(prepared.snapshot.timing.homeByTime, "2026-11-20T23:00:00Z");
    assert.deepEqual(prepared.snapshot.origin, fieldSelection.origin);
    assert.throws(() => GoogleBrowser.assertPreparedContextCurrent(prepared, {
        ...prepared, snapshot: { ...prepared.snapshot, origin: { latitude: 34, longitude: -99 } },
    }), /changed/);
    await assert.rejects(GoogleBrowser.prepareTimeAwareSnapshot(bridge, { ...options, now: new Date("2026-11-20T23:01:00Z") }), /Home By has already passed/);
});

function fieldAppFixture() {
    const vm = require("node:vm");
    const Replan = require("../remaining-replan.js");
    const Assumed = require("../assumed-route-location.js");
    const Contract = require("../google-route-contract.js");
    const h = setup();
    const replan = RouteHistory.prepareRemainingReplan(h.storage, "google", ids);
    const history = RouteHistory.commitRemainingReplan(h.storage, replan, ["s1", "s2", "s3"], ids);
    const jobs = ["s1", "s2", "s3", "new"].map((id, index) => ({
        id, address: id + " address", latitude: 35 + index * 0.1, longitude: -99, pinStatus: "manual",
    }));
    const home = { address: "Home", latitude: 35, longitude: -98, pinStatus: "manual" };
    const setHeading = id => Assumed.confirm(h.storage,
        Assumed.prepare(h.current(), "google", id, jobs), h.current(), "google", jobs);
    setHeading("s2");
    const elements = new Map();
    const get = id => {
        if (!elements.has(id)) {
            const listeners = new Map();
            elements.set(id, {
                listeners, disabled: false, open: false, textContent: "",
                addEventListener(event, fn) { listeners.set(event, fn); },
                removeEventListener(event, fn) { if (listeners.get(event) === fn) listeners.delete(event); },
                showModal() { this.open = true; },
                close() { this.open = false; listeners.get("close")?.(); },
                click() { if (!this.disabled) listeners.get("click")?.(); },
            });
        }
        return elements.get(id);
    };
    let gpsCalls = 0;
    const sandbox = {
        readRouteHistory: RouteHistory.readRouteHistory,
        savedJobIds: () => ids, readHome: () => home, readStops: () => ({ stops: jobs }),
        localStorage: h.storage, home, jobs, routeHistory: history,
        routeIds: history.google.routeIds.slice(), activeRouteSlot: "google",
        routeOrderSendPromise: null, pendingRemainingReplan: null, workbookInboxApplying: false,
        sharedAddressSaveBusy: false, editingJobId: null, pendingAssumedRouteLocation: null,
        appliedReplanOrigin: null, FMRRouteHistory: RouteHistory,
        FMRRemainingReplan: Replan, FMRAssumedRouteLocation: Assumed, FMRGoogleRouteContract: Contract,
        document: { getElementById: get },
        navigator: { geolocation: { getCurrentPosition(success, failure, options) {
            gpsCalls++;
            assert.equal(options.maximumAge, 0);
            success({ coords: { latitude: 36, longitude: -98, accuracy: 10 } });
        } } },
        renderAll() {},
    };
    sandbox.selectedRouteJobs = () => sandbox.routeIds.map(id => jobs.find(job => job.id === id));
    const start = app.indexOf("function googleInsertionContext(newStopId,");
    const end = app.indexOf("\nfunction renderRouteChoice()", start);
    const bridgeStart = app.indexOf("    applyGoogleInsertionResult({");
    const bridgeEnd = app.indexOf("\n    setGoogleInsertionBusy(", bridgeStart);
    assert.ok(start >= 0 && end > start && bridgeStart >= 0 && bridgeEnd > bridgeStart);
    vm.runInNewContext(app.slice(start, end) + "\nglobalThis.bridge = ({\n" +
        app.slice(bridgeStart, bridgeEnd) + "\n});", sandbox);
    return { h, sandbox, get, setHeading, gpsCalls: () => gpsCalls };
}

test("actual field origin dialog uses confirmed Heading Here, then the guarded bridge writes exactly once", async () => {
    const f = fieldAppFixture();
    const before = f.h.storage.count();
    assert.throws(() => f.sandbox.prepareGoogleInsertionSnapshot("new"), /Choose a field starting location/);
    const selecting = f.sandbox.chooseGoogleInsertionOrigin("new");
    assert.equal(f.get("googleInsertionOriginDialog").open, true);
    assert.match(f.get("googleInsertionHeadingSummary").textContent, /s2 address \(not GPS\)/);
    f.get("googleInsertionUseHeading").click();
    const choice = await selecting;
    assert.equal(choice.source, "heading");
    assert.equal(choice.origin.savedStopId, "s2");
    assert.equal(f.gpsCalls(), 0);
    assert.equal(f.h.storage.count(), before);
    const expected = f.sandbox.googleInsertionContext("new", choice);
    const snapshot = f.sandbox.prepareGoogleInsertionSnapshot("new", choice);
    const request = GoogleBrowser.buildBrowserRequest(snapshot, "field-app");
    const response = { requestId: request.requestId, origin: request.origin,
        orderedStopIds: ["s1", "new", "s2", "s3"], totalDistanceMeters: 1000, totalDurationSeconds: 100 };
    f.sandbox.bridge.applyGoogleInsertionResult({ expected, request, response });
    assert.equal(f.h.storage.count(), before + 1);
    assert.deepEqual(f.h.current().google.routeIds, response.orderedStopIds);
    assert.equal(f.h.current().google.fieldStart, true);
    assert.equal(f.sandbox.appliedReplanOrigin.origin.savedStopId, "s2");
});

test("actual field origin dialog cancellation, changed Heading Here and fresh GPS do not write routes", async () => {
    const f = fieldAppFixture();
    const before = f.h.storage.count();
    const cancel = f.sandbox.chooseGoogleInsertionOrigin("new");
    f.get("googleInsertionOriginCancel").click();
    await assert.rejects(cancel, /cancelled/);
    assert.equal(f.h.storage.count(), before);
    assert.equal(f.gpsCalls(), 0);
    const stale = f.sandbox.chooseGoogleInsertionOrigin("new");
    f.setHeading("s3");
    const changed = f.h.storage.count();
    f.get("googleInsertionUseHeading").click();
    await assert.rejects(stale, /starting address changed/);
    assert.equal(f.h.storage.count(), changed);
    const gps = f.sandbox.chooseGoogleInsertionOrigin("new");
    f.get("googleInsertionUseGps").click();
    const choice = await gps;
    assert.equal(choice.source, "gps");
    assert.equal(choice.origin.latitude, 36);
    assert.equal(f.gpsCalls(), 1);
    assert.equal(f.h.storage.count(), changed);
});

test("actual field insertion bridge refuses a mismatched origin or changed assumption without writing", async () => {
    const f = fieldAppFixture();
    const selecting = f.sandbox.chooseGoogleInsertionOrigin("new");
    f.get("googleInsertionUseHeading").click();
    const choice = await selecting;
    const expected = f.sandbox.googleInsertionContext("new", choice);
    const snapshot = f.sandbox.prepareGoogleInsertionSnapshot("new", choice);
    const request = GoogleBrowser.buildBrowserRequest(snapshot, "field-app");
    const wrong = { ...request, origin: { latitude: 36, longitude: -98 } };
    const response = { requestId: request.requestId, origin: wrong.origin,
        orderedStopIds: ["s1", "new", "s2", "s3"], totalDistanceMeters: 1000, totalDurationSeconds: 100 };
    const before = f.h.storage.count();
    assert.throws(() => f.sandbox.bridge.applyGoogleInsertionResult({ expected, request: wrong, response }), /starting location does not match/);
    assert.equal(f.h.storage.count(), before);
    f.setHeading("s3");
    const changed = f.h.storage.count();
    assert.throws(() => f.sandbox.bridge.applyGoogleInsertionResult({
        expected, request, response: { ...response, origin: request.origin },
    }), /Saved location changed/);
    assert.equal(f.h.storage.count(), changed);
});

test("insertion feedback is local throughout progress, preview, success, cancellation and failures", async () => {
    const accepted = await runAuthenticatedInsertion();
    assert.match(accepted.localMessages[0], /Preparing locked route order/);
    assert.match(accepted.localMessages[1], /Google is finding the best place/);
    assert.match(accepted.localMessages[2], /Review the proposed map and stop order/);
    assert.equal(accepted.localMessages.at(-1), accepted.status);
    assert.match(accepted.status, /New stop inserted/);
    for (const options of [{ decision: "cancel" }, { changeDuringCalculation: true }, { changeDuringPreview: true }]) {
        const result = await runAuthenticatedInsertion(options);
        assert.equal(result.applied, null);
        assert.equal(result.localMessages.at(-1), result.status);
        assert.match(result.status, /cancelled|Nothing was inserted/i);
    }
    const missing = await runAuthenticatedInsertion({ missingHome: true });
    assert.equal(missing.request, null);
    assert.equal(missing.applied, null);
    assert.equal(missing.localMessages.at(-1), "Verify the Home location before inserting a stop.");
    const unauthorized = await runAuthenticatedInsertion({ signedIn: false });
    assert.equal(unauthorized.request, null);
    assert.equal(unauthorized.applied, null);
    assert.match(unauthorized.localMessages.at(-1), /Sign in with the company Google account first/);
});

test("manual gig insertion moves the existing physical stop once, retaining all work and completion", () => {
    const h = setup();
    let current = RouteHistory.writeRouteHistory(h.storage,
        RouteHistory.setGigRouteMembership(h.current(), { id: "NEW-GIG", stopId: "new" }, true, ids), ids);
    current = RouteHistory.writeRouteHistory(h.storage,
        RouteHistory.setGigRouteMembership(current, { id: "SECOND-GIG", stopId: "new" }, true, ids), ids);
    current = RouteHistory.writeRouteHistory(h.storage,
        RouteHistory.setGigRouteMembership(current, { id: "SHARED-GIG", stopId: "s2" }, true, ids), ids);
    current = RouteHistory.writeRouteHistory(h.storage,
        RouteHistory.completeActivePlanStop(current, "s1", ids), ids);
    assert.deepEqual(current.google.routeIds, ["s2", "s3", "new"]);
    assert.equal(RouteHistory.canInsertSavedStop(current, "new"), false);
    assert.equal(RouteHistory.canInsertSavedStop(current, "new", { repositionGig: true }), true);
    for (const id of ["s1", "s2", "s3"]) {
        assert.equal(RouteHistory.canInsertSavedStop(current, id, { repositionGig: true }), false);
    }
    const input = {
        planId: current.activePlan.planId, planRevision: current.activePlan.revision,
        dayId: current.activePlan.activeDayId, originalIds: current.google.routeIds.slice(),
        newStopId: "new", orderedIds: ["s2", "new", "s3"],
    };
    const raw = h.storage.getItem(RouteHistory.STORAGE_KEY);
    const count = h.storage.count();
    for (const orderedIds of [["s3", "new", "s2"], ["s2", "new", "new"], ["s2", "s3"]]) {
        assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, { ...input, orderedIds }, ids), /order/);
    }
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage,
        { ...input, newStopId: "s2", orderedIds: ["s3", "s2", "new"] }, ids), /no longer available/);
    assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), raw);
    assert.equal(h.storage.count(), count);
    const result = RouteHistory.commitGoogleInsertion(h.storage, input, ids);
    assert.equal(h.storage.count(), count + 1);
    assert.deepEqual(result.google, { ...current.google, routeIds: input.orderedIds, optimizationStatus: "google_optimized", schedule: null });
    assert.deepEqual(result.basic, current.basic);
    assert.deepEqual(result.activePlan.workItems, current.activePlan.workItems);
    assert.deepEqual(result.activePlan.standaloneStops, current.activePlan.standaloneStops);
    assert.deepEqual(result.activePlan.days[0].completedWorkItems, current.activePlan.days[0].completedWorkItems);
    assert.deepEqual(result.pending, current.pending);
    assert.deepEqual(h.current().google.gigIdsByStopId.new, ["NEW-GIG", "SECOND-GIG"]);
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, input, ids), /route changed during calculation/);
    assert.equal(h.storage.count(), count + 1);
});

test("actual gig placement uses default and explicit durations without saving planning, keeping the original route until Apply", async () => {
    const f = fieldAppFixture();
    let current = RouteHistory.writeRouteHistory(f.h.storage,
        RouteHistory.setGigRouteMembership(f.h.current(), { id: "NEW-GIG", stopId: "new" }, true, ids), ids);
    const replan = RouteHistory.prepareRemainingReplan(f.h.storage, "google", ids);
    current = RouteHistory.commitRemainingReplan(f.h.storage, replan, ["s1", "new", "s2", "s3"], ids);
    f.setHeading("s2");
    const selecting = f.sandbox.chooseGoogleInsertionOrigin("new");
    f.get("googleInsertionUseHeading").click();
    const choice = await selecting;
    const expected = f.sandbox.googleInsertionContext("new", choice);
    const snapshot = f.sandbox.prepareGoogleInsertionSnapshot("new", choice);
    assert.deepEqual(Array.from(snapshot.stops, s => s.id), ["s1", "s2", "s3", "new"]);
    const before = f.h.storage.getItem(RouteHistory.STORAGE_KEY);
    const count = f.h.storage.count();
    const root = {
        localStorage: f.h.storage, FMRRouteHistory: RouteHistory,
        FMRRemainingReplan: require("../remaining-replan.js"),
        FMRWorkItemPlanningRuntime: { projectRoute(route) {
            assert.deepEqual(route.gigIdsByStopId.new, ["NEW-GIG"]);
            assert.deepEqual(route.routeIds, ["s1", "new", "s2", "s3"]);
            return require("../route-work-planning.js").buildRoutePlanningProjection(route, [
                require("../work-item-planning.js").createPlanningRecord({
                    kind: "gig", workItemId: "GIG-3", serviceMinutes: 17,
                }),
            ]);
        } },
        FMRWorkdayContext: {},
    };
    const prepared = await GoogleBrowser.prepareTimeAwareSnapshot({
        prepareGoogleInsertionSnapshot: f.sandbox.prepareGoogleInsertionSnapshot,
    }, { root, insertionStopId: "new", fieldOrigin: choice, enforceHomeBy: false });
    assert.equal(prepared.snapshot.stops.find(s => s.id === "new").serviceDurationSeconds, 300);
    assert.equal(prepared.snapshot.stops.find(s => s.id === "s3").serviceDurationSeconds, 1020);
    const request = GoogleBrowser.buildBrowserRequest(prepared.snapshot, "gig-placement");
    assert.equal(new Set(request.stops.map(s => s.id)).size, 4);
    assert.equal(f.h.storage.getItem(RouteHistory.STORAGE_KEY), before);
    assert.equal(f.h.storage.count(), count);
    const response = { requestId: request.requestId, origin: request.origin,
        orderedStopIds: ["s1", "s2", "new", "s3"], totalDistanceMeters: 1000, totalDurationSeconds: 100 };
    f.sandbox.bridge.applyGoogleInsertionResult({ expected, request, response });
    assert.equal(f.h.storage.count(), count + 1);
    const result = f.h.current();
    assert.deepEqual(result.google.routeIds, response.orderedStopIds);
    assert.deepEqual(result.google.gigIdsByStopId, current.google.gigIdsByStopId);
    assert.deepEqual(result.basic, current.basic);
});

test("existing Workbook panel shows the added address and Find Best Position, then disappears on acceptance", () => {
    const vm = require("node:vm");
    const fragment = app.slice(app.indexOf("function renderNewRouteAvailable()"), app.indexOf("async function addPendingWorkbookJob()"));
    const h = setup();
    const current = h.current();
    const sourceUpdatedAt = "2026-11-20T16:00:00.000Z";
    const staged = RouteHistory.stageWorkbookRoute(current, ["new"], sourceUpdatedAt, ids,
        { new: ["NEW-ORDER"] }, { new: { expectedPay: 10, expectedPayComplete: true } },
        null, current.google.sourceUpdatedAt).history;
    RouteHistory.writeRouteHistory(h.storage, staged, ids);
    const context = { routeHistory: h.current(), googleInsertionBusy: false,
        jobs: [{ id: "new", address: "150 New Ave" }], FMRRouteHistory: RouteHistory,
        els: { newRouteAvailable: {}, newRouteAvailableStatus: {}, startNewRoute: {} } };
    vm.runInNewContext(fragment + "\nthis.render = renderNewRouteAvailable;", context);
    context.render();
    assert.equal(context.els.newRouteAvailable.hidden, false);
    assert.equal(context.els.newRouteAvailableStatus.textContent, "New Job Available — 150 New Ave");
    assert.equal(context.els.startNewRoute.textContent, "Find Best Position");
    assert.equal(context.els.startNewRoute.disabled, false);
    const pending = h.current();
    context.routeHistory = RouteHistory.commitGoogleInsertion(h.storage, {
        ...h.insertion(), planRevision: pending.activePlan.revision,
    }, ids);
    context.render();
    assert.equal(context.els.newRouteAvailable.hidden, true);
    assert.equal(context.els.startNewRoute.textContent, "Start New Route");
});

test("bulk workbook action submits one request, reviews all new positions, and attaches work without another shipment", async () => {
    const result = await runAuthenticatedInsertion({ bulk: true });
    assert.equal(result.requestCount, 1);
    assert.deepEqual(result.request.insertion, { newStopIds: ["new", "new2"] });
    assert.deepEqual(result.request.stops.map(stop => [stop.id, stop.serviceDurationSeconds]),
        [["s1", 600], ["s2", 300], ["new", 300], ["new2", 300]]);
    assert.deepEqual(result.applied.response.orderedStopIds, ["new2", "s1", "new", "s2"]);
    assert.deepEqual(result.applied.expected.newStopId, ["s1", "new", "new2"]);
    assert.equal(result.preview.address, "2 new stops · Work added at 1 existing stop. Existing stop order preserved.");
    assert.equal(result.preview.detailsOpen, false);
    assert.equal(result.preview.detailsSummaryHidden, false);
    assert.match(result.preview.position, /150 New Ave[\s\S]*250 New Ave[\s\S]*100 Main St \(existing stop\)/);
    assert.match(result.preview.position, /Proposed Map/);
    assert.equal(result.preview.map, "");
    assert.match(result.status, /Workbook jobs inserted/);
    for (const options of [{ decision: "cancel" }, { changeDuringCalculation: true }, { changeDuringPreview: true }]) {
        const rejected = await runAuthenticatedInsertion({ bulk: true, ...options });
        assert.equal(rejected.requestCount, 1);
        assert.equal(rejected.applied, null);
    }
});

test("actual Workbook button passes all eligible pending addresses once and directly commits existing-stop-only work", async () => {
    const f = fieldAppFixture();
    const vm = require("node:vm");
    const { sandbox, h } = f;
    sandbox.els = { newRouteAvailable: {}, newRouteAvailableStatus: {}, startNewRoute: {}, workbookRouteCheckStatus: {} };
    sandbox.googleInsertionBusy = false;
    const choices = [];
    sandbox.FMRGoogleRouteBrowser = { async findBestPosition(selected) { choices.push(Array.from(selected)); } };
    const start = app.indexOf("function renderNewRouteAvailable()");
    const end = app.indexOf("function renderHome()", start);
    vm.runInNewContext(app.slice(start, end), sandbox);
    const stage = (stopIds, orderIds, stamp) => {
        const current = h.current();
        const next = RouteHistory.stageWorkbookRoute(current, stopIds, stamp, ids, orderIds,
            null, null, current.google.sourceUpdatedAt).history;
        sandbox.routeHistory = RouteHistory.writeRouteHistory(h.storage, next, ids);
    };
    stage(["new", "s2"], { new: ["NEW"], s2: ["S2-NEW"] }, "2026-11-20T15:00:00.000Z");
    sandbox.renderNewRouteAvailable();
    assert.match(sandbox.els.newRouteAvailableStatus.textContent, /2 jobs at 2 stops/);
    await sandbox.addPendingWorkbookJob();
    assert.deepEqual(choices, [["new", "s2"]]);
    assert.deepEqual(h.current().pending.routeIds, ["new", "s2"]);
    // New exact assignments at existing stops are one route write, no optimization.
    stage(["s1", "s2"], { s1: ["S1-NEW"], s2: ["S2-NEW"] }, "2026-11-20T16:00:00.000Z");
    const writes = h.storage.count();
    await sandbox.addPendingWorkbookJob();
    assert.equal(h.storage.count(), writes + 1);
    assert.equal(choices.length, 1);
    assert.equal(h.current().pending, null);
    assert.deepEqual(h.current().google.routeIds, ["s1", "s2", "s3"]);
    assert.deepEqual(h.current().google.orderIdsByStopId.s1, ["ORDER-1", "S1-NEW"]);
    assert.deepEqual(h.current().google.orderIdsByStopId.s2, ["ORDER-2", "S2-NEW"]);
    sandbox.renderNewRouteAvailable();
    assert.equal(sandbox.els.newRouteAvailable.hidden, true);
});

test("pending workbook selection groups assignments at an address and preserves unchecked work", async () => {
    const { sandbox, h } = fieldAppFixture();
    const vm = require("node:vm");
    function element() {
        return {
            children: [], dataset: {}, style: {}, checked: false, hidden: false,
            append(...children) {
                this.children.push(...children);
                children.forEach((child, i) => { child.nextElementSibling = children[i + 1]; });
            },
            replaceChildren(...children) { this.children = children; },
            querySelectorAll() { return this.children.map(label => label.children[0]); },
            addEventListener(name, handler) { this[name] = handler; },
        };
    }
    sandbox.document = { createElement: element };
    sandbox.els = { newRouteAvailable: {}, newRouteAvailableStatus: {}, startNewRoute: {},
        workbookRouteCheckStatus: {}, pendingWorkbookSelections: element(),
        pendingWorkbookStopChoices: element() };
    sandbox.googleInsertionBusy = false;
    const calls = [];
    sandbox.FMRGoogleRouteBrowser = { async findBestPosition(selected) { calls.push(Array.from(selected)); } };
    const start = app.indexOf("function renderNewRouteAvailable()");
    vm.runInNewContext(app.slice(start, app.indexOf("function renderHome()", start)), sandbox);
    const current = h.current();
    const staged = RouteHistory.stageWorkbookRoute(current, ["s1", "new"], "2026-11-20T15:00:00.000Z", ids,
        { s1: ["NEW-A", "NEW-B"], new: ["NEW-C"] }, null, null, current.google.sourceUpdatedAt).history;
    sandbox.routeHistory = RouteHistory.writeRouteHistory(h.storage, staged, ids);
    sandbox.renderNewRouteAvailable();
    const choices = sandbox.els.pendingWorkbookStopChoices;
    const [group, other] = choices.querySelectorAll("input");
    assert.equal(group.checked, true);
    assert.equal(other.checked, true);
    assert.match(group.nextElementSibling.textContent, /\(2 jobs\)/);
    assert.equal(sandbox.els.pendingWorkbookSelections.hidden, false);
    group.checked = false;
    group.change();
    sandbox.renderNewRouteAvailable();
    assert.equal(choices.querySelectorAll("input")[0], group);
    assert.equal(group.checked, false);
    await sandbox.addPendingWorkbookJob();
    assert.deepEqual(calls, [["new"]]);
    other.checked = false;
    other.change();
    assert.equal(sandbox.els.startNewRoute.disabled, true);
    await sandbox.addPendingWorkbookJob();
    assert.equal(calls.length, 1);
    group.checked = true;
    group.change();
    await sandbox.addPendingWorkbookJob();
    assert.deepEqual(h.current().google.orderIdsByStopId.s1, ["ORDER-1", "NEW-A", "NEW-B"]);
    assert.deepEqual(h.current().google.routeIds, current.google.routeIds);
    assert.deepEqual(h.current().pending.routeIds, ["new"]);
    assert.deepEqual(h.current().pending.orderIdsByStopId.new, ["NEW-C"]);
    sandbox.renderNewRouteAvailable();
    assert.equal(sandbox.els.pendingWorkbookSelections.hidden, true);
    await sandbox.addPendingWorkbookJob();
    assert.deepEqual(calls, [["new"], ["new"]]);
});

test("confirmed paid revisit is navigation only and completion remains exact", () => {
    const h = setup();
    const completed = RouteHistory.completeActivePlanStop(h.current(), "s1", ids, "2026-11-20T18:00:00.000Z");
    RouteHistory.writeRouteHistory(h.storage, completed, ids);
    const before = h.current();
    const facts = before.activePlan.days[0].completedWorkItems;
    const insertion = {
        planId: before.activePlan.planId, planRevision: before.activePlan.revision,
        dayId: before.activePlan.activeDayId, originalIds: before.google.routeIds,
        newStopId: "s1", orderedIds: ["s2", "s1", "s3"],
    };
    assert.equal(RouteHistory.googleInsertionDecision(before, "s1").kind, "revisit");
    const raw = h.storage.getItem(RouteHistory.STORAGE_KEY);
    assert.throws(() => RouteHistory.commitGoogleInsertion(h.storage, insertion, ids), /no longer available/);
    assert.throws(() => RouteHistory.replaceRoute(before, "google", insertion.orderedIds, ids), /confirmed revisit/);
    assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), raw);
    const after = RouteHistory.commitGoogleInsertion(h.storage, {...insertion, confirmedAction:"revisit"}, ids);
    assert.deepEqual(after.google.routeIds, insertion.orderedIds);
    assert.deepEqual(after.activePlan.workItems, before.activePlan.workItems);
    assert.deepEqual(after.activePlan.days[0].completedWorkItems, facts);
    assert.equal(after.google.orderIdsByStopId.s1, undefined);
    assert.equal(after.google.workbookPayByStopId.s1, undefined);
    assert.equal(after.google.gigIdsByStopId.s1, undefined);
    assert.deepEqual(RouteHistory.summarizeRouteExpectedPay(after.google), RouteHistory.summarizeRouteExpectedPay(before.google));
    assert.deepEqual(after.basic, before.basic);
    assert.deepEqual(h.current().activePlan, after.activePlan);
    const doneAgain = RouteHistory.completeActivePlanStop(after, "s1", ids, "2026-11-20T19:00:00.000Z");
    assert.deepEqual(doneAgain.activePlan.days[0].completedWorkItems, facts);
    assert.deepEqual(doneAgain.google.routeIds, before.google.routeIds);
});

test("confirmed standalone revisit reopens only the selected temporary completion", () => {
    const h = setup();
    RouteHistory.commitGoogleInsertion(h.storage, h.insertion(), ids);
    const completed = RouteHistory.completeActivePlanStop(h.current(), "new", ids, "2026-11-20T18:00:00.000Z");
    RouteHistory.writeRouteHistory(h.storage, completed, ids);
    const before = h.current();
    const insertion = { planId: before.activePlan.planId, planRevision: before.activePlan.revision,
        dayId: before.activePlan.activeDayId, originalIds: before.google.routeIds,
        newStopId: "new", orderedIds: ["s1", "new", "s2", "s3"], confirmedAction:"revisit" };
    assert.equal(RouteHistory.googleInsertionDecision(before, "new").kind, "revisit");
    const after = RouteHistory.commitGoogleInsertion(h.storage, insertion, ids);
    assert.equal(after.activePlan.days[0].completedStandaloneStops, undefined);
    assert.deepEqual(after.activePlan.workItems, before.activePlan.workItems);
    assert.deepEqual(after.basic, before.basic);
    assert.deepEqual(after.google.routeIds, insertion.orderedIds);
});

test("confirmed Day move prepares one exact paid assignment and preserves unrelated Day and existing order", () => {
    const h = setup();
    const current = h.current();
    const plan = RoutePlanDays.planFromAssignments({
        plan: current.activePlan, dayContexts: RoutePlanDays.buildDayContexts(context(), 3),
        assignmentByStopId: { s1: "2026-11-20", s2: "2026-11-21", s3: "2026-11-22" },
        activeRouteDate: "2026-11-20", replaceIdentity: true, identitySeed:"move-test",
        now:"2026-11-20T18:00:00.000Z",
    });
    plan.days[1].google.workbookPayByStopId.s2 = { expectedPay: 23, expectedPayComplete: true };
    plan.days[1].basic.workbookPayByStopId.s2 = { expectedPay: 23, expectedPayComplete: true };
    RouteHistory.writeRouteHistory(h.storage, RouteHistory.normalizeRouteHistory({ version:7, activePlan:plan, pending:null }), ids);
    const before = h.current();
    const planning = require("../work-item-planning.js");
    const beforePlanning = [
        planning.createPlanningRecord({kind:"workbook",workItemId:"ORDER-2",assignedDate:"2026-11-21",lockedDay:true,serviceMinutes:5},{now:"2026-11-20T17:00:00.000Z"}),
    ];
    const decision = RouteHistory.googleInsertionDecision(before, "s2");
    assert.equal(decision.kind, "move");
    assert.match(decision.message, /2026-11-21.*2026-11-20/);
    const raw = h.storage.getItem(RouteHistory.STORAGE_KEY);
    const move = RoutePlanDays.moveStop({plan:before.activePlan, planningRecords:beforePlanning,
        stopId:"s2",routeDate:decision.targetDate,preserveRoutes:true,now:"2026-11-20T19:00:00.000Z"});
    assert.equal(move.planningRecords.length, 1);
    assert.equal(move.planningRecords[0].assignedDate, "2026-11-20");
    assert.equal(move.planningRecords[0].lockedDay, true);
    assert.equal(move.planningRecords[0].serviceMinutes, 5);
    const insertion = {planId:before.activePlan.planId,planRevision:before.activePlan.revision,
        dayId:before.activePlan.activeDayId,originalIds:before.google.routeIds,newStopId:"s2",orderedIds:["s2","s1"]};
    assert.throws(() => RouteHistory.prepareGoogleInsertion(before, {...insertion,movedPlan:move.plan}, ids), /no longer available/);
    const next = RouteHistory.prepareGoogleInsertion(before, {...insertion,confirmedAction:"move",movedPlan:move.plan}, ids);
    assert.equal(h.storage.getItem(RouteHistory.STORAGE_KEY), raw, "preparing or cancelling changes neither Day");
    assert.deepEqual(next.activePlan.days[2], before.activePlan.days[2]);
    assert.deepEqual(next.activePlan.workItems, before.activePlan.workItems);
    assert.deepEqual(next.google.routeIds, ["s2","s1"]);
    assert.deepEqual(next.google.orderIdsByStopId.s2, ["ORDER-2"]);
    assert.equal(next.google.workbookPayByStopId.s2.expectedPay, 23);
    assert.ok(!next.activePlan.days[1].google?.routeIds.includes("s2"));
    assert.ok(!next.activePlan.days[1].basic?.routeIds.includes("s2"));
});

test("existing placement review explicitly presents revisit and Day move confirmation and cancel writes nothing", async () => {
    for (const insertionDecision of [
        { kind:"revisit", message:"This stop was previously completed. Add it back to your route? Navigation only. Completed work and pay stay unchanged." },
        { kind:"move", message:"Move this stop from 2026-11-21 to 2026-11-20?" }
    ]) {
        const result = await runAuthenticatedInsertion({insertionDecision,decision:"cancel"});
        assert.match(result.preview.position, new RegExp(insertionDecision.kind === "revisit" ? "previously completed" : "2026-11-21 to 2026-11-20"));
        assert.equal(result.applied, null);
        assert.equal(result.requestCount, 1);
    }
});
