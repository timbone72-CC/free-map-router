"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function sourceBetween(startName, endName) {
    const start = app.indexOf(`function ${startName}`);
    const end = app.indexOf(`function ${endName}`, start);
    assert.ok(start >= 0 && end > start, `missing ${startName} boundary`);
    return app.slice(start, end);
}

function storage() {
    const values = new Map();
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); },
    };
}

function dayHistory({ planId = "plan-1", dayId = "day-1", google = ["s1", "s2"], basic = ["s2", "s1"] } = {}) {
    return {
        google: { routeIds: google },
        basic: { routeIds: basic },
        activePlan: {
            planId,
            activeDayId: dayId,
            days: [{
                dayId,
                google: { routeIds: google },
                basic: { routeIds: basic },
            }],
        },
    };
}

function pauseHarness(history) {
    const localStorage = storage();
    const context = {
        localStorage,
        NAVIGATION_PAUSE_STORAGE_KEY: "fmr_navigation_pause_v1",
        savedJobIds: () => new Set(),
        readRouteHistory: () => history,
        routeHistory: history,
        activeRouteSlot: "google",
        routeIds: ["s1", "s2"],
        els: { routeStatus: { textContent: "" } },
        renderRouteList() {},
        alert() {},
        Date,
    };
    vm.runInNewContext(
        "const NAVIGATION_PAUSE_STORAGE_KEY = 'fmr_navigation_pause_v1';" +
            sourceBetween("readNavigationPauseState", "pauseCurrentRoute") +
            sourceBetween("pauseCurrentRoute", "resumeCurrentRoute") +
            sourceBetween("resumeCurrentRoute", "persistRouteSlot"),
        context,
    );
    return { context, localStorage };
}

test("Package 4A exposes explicit pause and resume controls", () => {
    for (const id of ["pauseRoute", "resumeRoute"]) {
        assert.equal(html.split(`id="${id}"`).length - 1, 1);
    }
    assert.match(html, /id="pauseRoute"[^>]*>\s*Pause Route/s);
    assert.match(html, /id="resumeRoute"[^>]*>\s*Resume Route/s);
    assert.match(app, /fmr_navigation_pause_v1/);
});

test("pause state stores only current plan/day identity and revalidates it", () => {
    assert.match(app, /planId: plan\.planId, dayId: plan\.activeDayId/);
    assert.match(app, /value\.planId === plan\.planId/);
    assert.match(app, /value\.dayId === plan\.activeDayId/);
    assert.match(app, /localStorage\.removeItem\(NAVIGATION_PAUSE_STORAGE_KEY\)/);
    assert.doesNotMatch(app.slice(app.indexOf("localStorage.setItem(NAVIGATION_PAUSE_STORAGE_KEY"), app.indexOf("localStorage.setItem(NAVIGATION_PAUSE_STORAGE_KEY") + 500), /routeIds|address|stop/);
});

test("paused routes block navigation while preserving completion-only map actions", () => {
    assert.match(app, /function exportToGoogleMaps\(\) \{\s*if \(navigationRoutePaused\(\)/s);
    assert.match(app, /function startCurrentStopNavigation\(\) \{\s*if \(navigationRoutePaused\(\)/s);
    assert.match(app, /function completeCurrentStopAndNavigate\(\) \{\s*if \(navigationRoutePaused\(\)/s);
    assert.match(app, /Mark Map Complete remains available/);
    assert.match(app, /Navigation paused — resume to open this map\./);
    assert.match(app, /FRN cannot pause external Google Maps navigation/);
});

test("pause persists and resume reads current completion-preserving Route History", () => {
    const current = dayHistory();
    const harness = pauseHarness(current);
    vm.runInNewContext("pauseCurrentRoute();", harness.context);
    assert.deepEqual(JSON.parse(harness.localStorage.getItem("fmr_navigation_pause_v1")), {
        version: 1,
        planId: "plan-1",
        dayId: "day-1",
        pausedAt: harness.context.els.routeStatus.textContent ?
            JSON.parse(harness.localStorage.getItem("fmr_navigation_pause_v1")).pausedAt : undefined,
    });

    const resumed = dayHistory({ google: ["s2"], basic: ["s2" ] });
    resumed.activePlan.days[0].completedWorkItems = [{
        kind: "workbook", workItemId: "O-1", stopId: "s1", completedAt: "2026-12-10T15:00:00.000Z",
    }];
    harness.context.readRouteHistory = () => resumed;
    vm.runInNewContext("resumeCurrentRoute();", harness.context);
    assert.equal(harness.localStorage.getItem("fmr_navigation_pause_v1"), null);
    assert.deepEqual(harness.context.routeIds, ["s2"]);
    assert.equal(resumed.activePlan.days[0].completedWorkItems[0].workItemId, "O-1");
});

test("stale plan/day identity and completed active Days clear pause state", () => {
    const harness = pauseHarness(dayHistory());
    harness.localStorage.setItem("fmr_navigation_pause_v1", JSON.stringify({
        version: 1, planId: "old-plan", dayId: "old-day",
    }));
    assert.equal(vm.runInNewContext("readNavigationPauseState();", harness.context), null);
    assert.equal(harness.localStorage.getItem("fmr_navigation_pause_v1"), null);

    harness.localStorage.setItem("fmr_navigation_pause_v1", JSON.stringify({
        version: 1, planId: "plan-1", dayId: "day-1",
    }));
    harness.context.readRouteHistory = () => dayHistory({ google: [], basic: [] });
    assert.equal(vm.runInNewContext("readNavigationPauseState();", harness.context), null);
    assert.equal(harness.localStorage.getItem("fmr_navigation_pause_v1"), null);
});

test("navigation guard reads persisted Route History rather than stale memory", () => {
    const persisted = dayHistory();
    const harness = pauseHarness(persisted);
    harness.localStorage.setItem("fmr_navigation_pause_v1", JSON.stringify({
        version: 1, planId: "plan-1", dayId: "day-1",
    }));
    harness.context.routeHistory = dayHistory({ planId: "stale-plan" });
    vm.runInNewContext(sourceBetween("navigationRoutePaused", "clearNavigationPauseState"), harness.context);
    assert.equal(vm.runInNewContext("navigationRoutePaused();", harness.context), true);
});

test("failed route restoration retains pause until the existing write succeeds", () => {
    const source = app.slice(app.indexOf("function restoreRoutes"), app.indexOf("function activateRouteSlot"));
    const calls = [];
    const context = {
        localStorage: storage(),
        savedJobIds: () => new Set(),
        clearNavigationPauseState: () => calls.push("clear"),
        writeRouteHistory: () => { throw new Error("restore failed"); },
        appliedReplanOrigin: "existing",
        activeRouteSlot: "basic",
        routeIds: ["old"],
    };
    vm.runInNewContext(source, context);
    assert.throws(() => vm.runInNewContext("restoreRoutes({});", context), /restore failed/);
    assert.deepEqual(calls, []);

    context.writeRouteHistory = () => ({ google: { routeIds: ["restored"] } });
    vm.runInNewContext("restoreRoutes({});", context);
    assert.deepEqual(calls, ["clear"]);
    assert.deepEqual(context.routeIds, ["restored"]);
});

test("paused explanation is restored from persisted state on reopen", () => {
    const context = {
        els: { routeStatus: { textContent: "" } },
        navigationRoutePaused: () => true,
    };
    vm.runInNewContext(sourceBetween("renderNavigationPauseStatus", "pauseCurrentRoute"), context);
    vm.runInNewContext("renderNavigationPauseStatus();", context);
    assert.match(context.els.routeStatus.textContent, /Route paused/);
    assert.match(context.els.routeStatus.textContent, /cannot pause external Google Maps/);
});
