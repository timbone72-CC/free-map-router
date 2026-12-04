"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

function routeChoiceSection() {
    const start = app.indexOf("function routeChoiceStatusLabel");
    const end = app.indexOf(
        'if (els.startNewRoute) {\n    els.startNewRoute.addEventListener',
        start,
    );
    assert.ok(start >= 0, "route choice helpers must exist");
    assert.ok(end > start, "route choice handler boundary must exist");
    return app.slice(start, end);
}

function buildHarness({
    googleStatus = "google_optimized",
    basicStatus = "not_optimized",
    confirmResult = false,
} = {}) {
    const googleOption = { textContent: "", disabled: false };
    const basicOption = { textContent: "", disabled: false };
    let changeHandler = null;
    const routeChoice = {
        value: "google",
        querySelector(selector) {
            if (selector === 'option[value="google"]') return googleOption;
            if (selector === 'option[value="basic"]') return basicOption;
            return null;
        },
        addEventListener(eventName, handler) {
            if (eventName === "change") changeHandler = handler;
        },
    };
    const activated = [];
    const confirmations = [];
    const alerts = [];
    const writes = [];
    const context = vm.createContext({
        routeHistory: {
            google: {
                routeIds: ["g1", "g2"],
                optimizationStatus: googleStatus,
            },
            basic: {
                routeIds: ["b2", "b1"],
                optimizationStatus: basicStatus,
            },
            pending: null,
        },
        activeRouteSlot: "google",
        routeIds: ["g1", "g2"],
        sharedAddressSaveBusy: false,
        pendingBulkPins: null,
        editingJobId: null,
        routeOrderSendPromise: null,
        workbookInboxApplying: false,
        googleInsertionBusy: false,
        pendingAssumedRouteLocation: null,
        pendingRemainingReplan: null,
        pendingAddressDeletion: null,
        alert(message) { alerts.push(message); },
        els: {
            routeChoice,
            workbookRouteOrderStatus: null,
            routeStatus: null,
            newRouteAvailable: null,
            homeAddress: null,
            homeStatus: null,
            geoapifyKey: null,
            geoapifyKeyStatus: null,
        },
        confirm(message) {
            confirmations.push(String(message || ""));
            return confirmResult;
        },
        activateRouteSlot(slot) {
            activated.push(slot);
            context.activeRouteSlot = slot;
            context.routeIds = context.routeHistory[slot].routeIds.slice();
        },
        renderJobsList() {},
        renderRouteList() {},
        ensureSelectionControls() {},
        renderHome() {},
        renderNewRouteAvailable() {},
        renderSettings() {},
        readGeoapifyKey() {
            return "";
        },
        localStorage: { setItem(...args) { writes.push(args); } },
        showHomeLocationMap() {},
        home: null,
        homeDraftLatitude: null,
        homeDraftLongitude: null,
        homeDraftPinStatus: "unverified",
    });

    const busyStart = app.indexOf("function routeProjectionBusyReason()");
    const busyEnd = app.indexOf("function routeProjectionBusy()", busyStart);
    assert.ok(busyStart >= 0 && busyEnd > busyStart);
    vm.runInContext(app.slice(busyStart, busyEnd) + routeChoiceSection(), context);
    return {
        context,
        routeChoice,
        googleOption,
        basicOption,
        activated,
        confirmations,
        alerts,
        writes,
        change: () => changeHandler?.(),
        render: () => vm.runInContext("renderRouteChoice()", context),
    };
}

test("route selector labels exact saved state and cancel keeps the optimized Google order displayed", () => {
    const harness = buildHarness({ confirmResult: false });
    harness.render();

    assert.equal(harness.googleOption.textContent, "Google Route — Optimized");
    assert.equal(harness.basicOption.textContent, "Basic Route — Not Optimized");

    harness.routeChoice.value = "basic";
    harness.change();

    assert.deepEqual(harness.activated, []);
    assert.equal(harness.context.activeRouteSlot, "google");
    assert.deepEqual(harness.context.routeIds, ["g1", "g2"]);
    assert.equal(harness.routeChoice.value, "google");
    assert.equal(harness.confirmations.length, 1);
    assert.match(harness.confirmations[0], /Basic Route is Not Optimized/);
    assert.match(harness.confirmations[0], /Google Route is Optimized/);
    assert.match(harness.confirmations[0], /will stay saved/);
    assert.deepEqual(harness.writes, []);
    assert.deepEqual(harness.alerts, []);
});

test("confirming the warning deliberately switches to the unoptimized Basic saved route", () => {
    const harness = buildHarness({ confirmResult: true });
    harness.render();

    harness.routeChoice.value = "basic";
    harness.change();

    assert.deepEqual(harness.activated, ["basic"]);
    assert.equal(harness.context.activeRouteSlot, "basic");
    assert.deepEqual(harness.context.routeIds, ["b2", "b1"]);
    assert.equal(harness.confirmations.length, 1);
    assert.deepEqual(harness.writes, []);
    assert.deepEqual(harness.alerts, []);
});

test("switching between two prepared routes remains immediate", () => {
    const harness = buildHarness({
        basicStatus: "basic_optimized",
        confirmResult: false,
    });
    harness.render();

    assert.equal(harness.basicOption.textContent, "Basic Route — Optimized");
    harness.routeChoice.value = "basic";
    harness.change();

    assert.deepEqual(harness.activated, ["basic"]);
    assert.equal(harness.confirmations.length, 0);
    assert.deepEqual(harness.writes, []);
    assert.deepEqual(harness.alerts, []);
});

test("actual route-switch busy guards preserve selection and both saved versions", () => {
    for (const [key, value, message] of [
        ["pendingRemainingReplan", {}, /Apply or cancel the remaining-route preview/],
        ["pendingAddressDeletion", {}, /Finish or cancel the address deletion review/],
        ["routeOrderSendPromise", {}, /route order is being sent/],
    ]) {
        const harness = buildHarness({ basicStatus: "basic_optimized", confirmResult: true });
        const original = JSON.stringify(harness.context.routeHistory);
        harness.context[key] = value;
        harness.routeChoice.value = "basic";
        harness.change();
        assert.equal(harness.routeChoice.value, "google");
        assert.equal(harness.context.activeRouteSlot, "google");
        assert.deepEqual(harness.activated, []);
        assert.deepEqual(harness.confirmations, []);
        assert.deepEqual(harness.writes, []);
        assert.equal(JSON.stringify(harness.context.routeHistory), original);
        assert.equal(harness.alerts.length, 1);
        assert.match(harness.alerts[0], message);
    }
});
