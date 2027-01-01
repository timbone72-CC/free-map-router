const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const appSource = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const htmlSource = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function functionBody(source, name) {
    const marker = `function ${name}(`;
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, `${name} must exist`);
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
        if (source[index] === "{") depth += 1;
        if (source[index] === "}") depth -= 1;
        if (depth === 0) return source.slice(open + 1, index);
    }
    throw new Error(`${name} has no closing brace`);
}

test("Addresses and Build Route expose unambiguous clear controls", () => {
    assert.match(htmlSource, /id="clearRoute"[\s\S]*?>\s*Clear Route\s*</);
    assert.match(appSource, /btnClear\.textContent = "Clear Route"/);
    assert.match(appSource, /btnDeleteAll\.textContent = "Delete All Addresses"/);
    assert.match(appSource, /els\.clearRoute\.addEventListener\("click", clearRouteSelection\)/);
});

test("Clear Route invokes the confirmed whole-plan owner, not the legacy backup slot clear", () => {
    const entry = functionBody(appSource, "clearRouteSelection");
    assert.match(entry, /clearEntireLocalRoutePlan\(true\)/);
    assert.doesNotMatch(entry, /rollingBackupController\.clear/);
    const body = functionBody(appSource, "clearEntireLocalRoutePlan");
    assert.match(body, /confirm\(/);
    assert.match(body, /clearEntireLocalPlan\(/);
    assert.match(body, /routeIncluded:false/);
    assert.match(body, /prepareCompound\(/);
    assert.match(body, /routeIds=\[\]/);
    assert.doesNotMatch(body, /writeJobs\(|deleteGig\(/);
    for (const id of ["clearEntireLocalPlan","clearInspectorAdeJobs","clearManualGigWork"])
        assert.ok(!htmlSource.includes('id="'+id+'"'));
});

test("Delete All Addresses clears app stops and route only after confirmation", () => {
    const body = functionBody(appSource, "deleteAllAddresses");
    assert.match(body, /confirm\(/);
    assert.match(body, /jobs = \[\]/);
    assert.match(body, /routeIds = \[\]/);
    assert.match(body, /writeJobs\(jobs\)/);
    assert.match(body, /resetForm\(\)/);
    assert.doesNotMatch(body, /writeHome\(/);
    assert.match(body, /workbook or Google Doc history/);
});
