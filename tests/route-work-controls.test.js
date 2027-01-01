const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const controls = fs.readFileSync(path.join(root, "route-work-controls.js"), "utf8");

function scriptIndex(file) {
    return html.indexOf(`src="${file}`);
}

test("Build Route exposes one confirmed route clear control", () => {
    assert.match(html, /id="clearRoute"[\s\S]*?>\s*Clear Route\s*</);
    assert.doesNotMatch(html, /id="(?:clearInspectorAdeJobs|clearManualGigWork|clearEntireLocalPlan)"/);
});

test("route work contracts and controls load before app ownership initializes", () => {
    assert.ok(scriptIndex("route-history.js") >= 0);
    assert.ok(scriptIndex("route-work-clear.js") > scriptIndex("route-history.js"));
    assert.ok(scriptIndex("manual-gigs.js") > scriptIndex("route-work-clear.js"));
    assert.ok(scriptIndex("route-work-controls.js") > scriptIndex("manual-gigs.js"));
    assert.ok(scriptIndex("route-work-controls.js") < scriptIndex("app.js"));
});

test("old source-specific clear handlers are retired; planning initialization remains", () => {
    assert.doesNotMatch(controls, /clearInspectorAdeJobs|clearManualGigWork|window\.location\.reload/);
    assert.match(controls, /loadPlanningControls\(/);
    assert.match(controls, /showPage\("route"\)/);
});
