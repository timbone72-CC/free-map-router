const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const uiSource = fs.readFileSync(path.join(root, "gig-handoff-ui.js"), "utf8");

function scriptIndex(filename) {
    return html.indexOf(`src="${filename}`);
}

test("manual gigs surface owns one explicit Sync Gigs to Workbook action", () => {
    assert.match(html, /id="syncGigsToWorkbook"/);
    assert.match(html, />\s*Sync Gigs to Workbook\s*</);
    assert.match(html, /id="gigHandoffStatus"/);
    assert.doesNotMatch(uiSource, /setInterval|setTimeout|MutationObserver/);
});

test("gig handoff scripts load before app without adding a page", () => {
    assert.ok(scriptIndex("gig-handoff.js") >= 0);
    assert.ok(scriptIndex("manual-gigs.js") >= 0);
    assert.ok(scriptIndex("gig-handoff-ui.js") >= 0);
    assert.ok(scriptIndex("app.js") >= 0);
    assert.ok(scriptIndex("gig-handoff.js") < scriptIndex("gig-handoff-ui.js"));
    assert.ok(scriptIndex("manual-gigs.js") < scriptIndex("gig-handoff-ui.js"));
    assert.ok(scriptIndex("gig-handoff-ui.js") < scriptIndex("app.js"));

    const pageOptions = Array.from(
        html.matchAll(/<option value="(home|addresses|import|route|settings)">/g),
    ).map((match) => match[1]);
    assert.deepEqual(pageOptions, ["home", "addresses", "import", "route", "settings"]);
});

test("gig sync reads current gigs and saved stops but never changes local gig state", () => {
    assert.match(uiSource, /buildGigHandoff\(manualGigs\.list\(\), jobs, new Date\(\)\)/);
    assert.match(uiSource, /requestDriveToken\(\)/);
    assert.match(uiSource, /saveGigHandoffToDrive\(token, handoff\)/);
    assert.doesNotMatch(uiSource, /writeGigs|applyGigEdit|deleteGig|setGigRouteMembership/);
});


test("existing Sync Gigs control uses unified handoff and reports success only after confirmation", async () => {
    const vm = require("node:vm");
    const { buildGigHandoff } = require("../gig-handoff.js");
    const { createWorkbookHandoff } = require("../fmr-connection-ui.js");
    const gigs = [{ id: "GIG-A", stopId: "a", source: "HNP", expectedPay: 25, updatedAt: "2026-11-29T12:00:00.000Z" }];
    const stops = [{ id: "a", address: "100 Main St" }];
    let fail = false, sent, ready;
    const api = createWorkbookHandoff({ request: async (kind, record) => {
        assert.equal(kind, "gigHandoff");
        sent = record;
        return { ok: true, updatedAt: record.updatedAt, routeOrderSaved: false, gigHandoffSaved: !fail };
    } });
    const button = { disabled: false, addEventListener() {} }, status = { textContent: "" };
    const ctx = {
        FMRStartup: { onReady(fn) { ready = fn; } },
        FMRGigHandoff: { buildGigHandoff, saveGigHandoffToDrive() { assert.fail("legacy write"); } },
        FMRManualGigs: { list: () => gigs },
        FMRGoogleDrive: { requestDriveToken() { assert.fail("legacy sign in"); } },
        FMRWorkbookHandoff: api,
        jobs: stops, document: { getElementById: id => id === "syncGigsToWorkbook" ? button : status },
    };
    vm.runInNewContext(uiSource, ctx);
    ready();
    const result = await ctx.FMRGigHandoffUi.syncGigsToWorkbook();
    assert.equal(result.gigs[0].gigId, "GIG-A");
    assert.equal(sent.gigs[0].expectedPay, 25);
    assert.match(status.textContent, /Synced 1 manual gig/);
    fail = true;
    assert.equal(await ctx.FMRGigHandoffUi.syncGigsToWorkbook(), null);
    assert.match(status.textContent, /could not be confirmed/);
    assert.equal(gigs[0].id, "GIG-A");
    assert.equal(button.disabled, false);
});
