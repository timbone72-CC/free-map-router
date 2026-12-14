"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("Build Route owns one persistent optimizer status display", () => {
    assert.match(html, /id="routeOptimizationStatus"/);
    assert.match(html, /Google Route: Not Optimized/);
    assert.match(app, /function renderRouteOptimizationStatus/);
    assert.match(app, /Basic Route/);
    assert.match(app, /Google Optimized/);
    assert.match(app, /Basic Optimized/);
    assert.match(app, /Manually Changed/);
});

test("each optimizer records its route source", () => {
    assert.match(
        app,
        /optimizeSelectedRoute[\s\S]*const basicRouteIds = routeHistory\.basic\?\.routeIds\.slice\(\) \|\| \[\][\s\S]*persistRouteSlot\([\s\S]*"basic"[\s\S]*"basic_optimized"/,
    );
    assert.match(
        app,
        /applyGoogleRouteResult[\s\S]*persistRouteSlot\("google", googleRouteIds, "google_optimized"\)/,
    );
});

test("optimizer results remain bound to their own slot if selection changes", () => {
    assert.match(
        app,
        /const basicRouteIds = routeHistory\.basic\?\.routeIds\.slice\(\) \|\| \[\][\s\S]*prepareMissingRouteCoordinates\([\s\S]*basicRouteIds[\s\S]*persistRouteSlot\([\s\S]*"basic"/,
    );
    assert.match(
        app,
        /applyGoogleRouteResult[\s\S]*routeHistory\.google\?\.routeIds[\s\S]*persistRouteSlot\("google"/,
    );
});

test("Build Route exposes two named route slots and the controlled pending action", () => {
    assert.match(html, /option value="google">Google Route/);
    assert.match(html, /option value="basic">Basic Route/);
    assert.match(html, /id="newRouteAvailable"/);
    assert.match(html, /id="startNewRoute"/);
    assert.match(app, /New Route Available/);
    assert.match(app, /startPendingRoute/);
    assert.doesNotMatch(html, />Current Route<|>Previous Route</);
});

test("workbook receipt cannot activate a route before confirmed Start New Route", () => {
    const inboxPath = app.slice(
        app.indexOf("async function syncWorkbookInboxFrom"),
        app.indexOf("if (els.backupGoogleDrive)"),
    );
    const startHandler = app.slice(
        app.indexOf("if (els.startNewRoute)"),
        app.indexOf("// ============================================================================\n// SECTION 9"),
    );

    assert.match(inboxPath, /stageWorkbookRoute/);
    assert.doesNotMatch(inboxPath, /activeRouteSlot\s*=/);
    assert.ok(
        startHandler.indexOf("confirm(") <
            startHandler.indexOf("startPendingRoute("),
    );
    assert.match(startHandler, /activeRouteSlot = "google"/);
});

test("manual route-order controls invalidate an optimizer label", () => {
    const routeRenderer = app.slice(
        app.indexOf("function renderRouteList"),
        app.indexOf("function renderRouteChoice"),
    );
    for (const [button, nextButton] of [["upBtn", "downBtn"], ["downBtn", "removeBtn"]]) {
        const start = routeRenderer.indexOf(`${button}.addEventListener`);
        const end = routeRenderer.indexOf(`const ${nextButton} =`, start);
        assert.ok(start >= 0 && end > start);
        assert.match(
            routeRenderer.slice(start, end),
            /persistActiveRoute\("manually_changed",\s*\{\s*publish:\s*true\s*\}\)/,
        );
    }
});

test("clearing or completing the final stop resets an empty route", () => {
    assert.match(
        app,
        /function clearRouteSelection\(\)[\s\S]*persistActiveRoute\("not_optimized"\)/,
    );
    assert.match(
        app,
        /function completeCurrentStopAndNavigate\(\)[\s\S]*completeActivePlanStop\([\s\S]*writeRouteHistory\(/,
    );
});


test("optimizer controls name the route they will change", () => {
    assert.match(html, />\s*Optimize Route \(Basic\)\s*</);
    assert.match(html, />\s*Optimize Route \(Google\)\s*</);
    assert.doesNotMatch(html, />\s*Optimize Route\s*</);
});

test("Basic optimization does not switch away from Google until Basic succeeds", () => {
    const basicOptimizer = app.slice(
        app.indexOf("async function optimizeSelectedRoute()"),
        app.indexOf("function exportToGoogleMaps()"),
    );
    const persistIndex = basicOptimizer.indexOf("persistRouteSlot(");
    assert.ok(persistIndex > 0);
    assert.doesNotMatch(
        basicOptimizer.slice(0, persistIndex),
        /activateRouteSlot\("basic"\)/,
    );
    assert.match(
        basicOptimizer.slice(persistIndex),
        /activeRouteSlot = "basic"/,
    );
    assert.match(
        basicOptimizer,
        /Basic Route optimized with[\s\S]*Google Route was kept/,
    );
});

test("route selector shows saved state and guards optimized-to-unoptimized switches", () => {
    assert.match(
        app,
        /Google Route — \$\{routeChoiceStatusLabel\("google"\)\}/,
    );
    assert.match(
        app,
        /Basic Route — \$\{routeChoiceStatusLabel\("basic"\)\}/,
    );
    assert.match(app, /function routeSwitchNeedsConfirmation/);
    assert.match(app, /function confirmRouteSwitchIfNeeded/);

    const switchHandlerStart = app.indexOf("function selectRequestedRouteVersion(requested)");
    const listenerStart = app.indexOf('if (els.routeChoice) {\n    els.routeChoice.addEventListener("change"', switchHandlerStart);
    assert.ok(switchHandlerStart >= 0 && listenerStart > switchHandlerStart);
    const switchHandler = app.slice(switchHandlerStart, listenerStart);
    const populatedStart = switchHandler.indexOf("if (routeHistory[requested]?.routeIds.length)");
    const emptyStart = switchHandler.indexOf("const sourceSlot =");
    assert.ok(populatedStart >= 0 && emptyStart > populatedStart);
    const populated = switchHandler.slice(populatedStart, emptyStart);
    const confirmation = populated.indexOf("if (!confirmRouteSwitchIfNeeded(requested)) return fail();");
    const activation = populated.indexOf("activateRouteSlot(requested)");
    assert.ok(confirmation >= 0 && activation > confirmation);
    assert.match(switchHandler, /const fail = message => \{[\s\S]*?renderRouteChoice\(\);[\s\S]*?return false;/);
    const render = app.slice(app.indexOf("function renderRouteChoice()"), app.indexOf("function renderNewRouteAvailable()"));
    assert.match(render, /els\.routeChoice\.value = activeRouteSlot;/);
    assert.match(app.slice(listenerStart, app.indexOf("if (els.startNewRoute)", listenerStart)),
        /selectRequestedRouteVersion\(els\.routeChoice\.value === "basic" \? "basic" : "google"\)/);
});
