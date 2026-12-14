"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const html = fs.readFileSync(require.resolve("../index.html"), "utf8");
function source(start, end) {
    const a = app.indexOf(start), b = app.indexOf(end, a);
    assert.ok(a >= 0 && b > a);
    return app.slice(a, b);
}
test("Home opens when unconfigured, collapses when configured, and respects a reopened editor", () => {
    const editor = {open: true, dataset: {}};
    const maps = [];
    const ctx = {home: null, els: {homeAddressEditor: editor, homeAddress: {}, homeStatus: {}, homeLocationStatus: {}},
        homeDraftLatitude: null, homeDraftLongitude: null, homeDraftPinStatus: "unverified",
        showHomeLocationMap: (...args) => maps.push(args)};
    vm.createContext(ctx);
    vm.runInContext(source("function renderHome()", "function renderAll()"), ctx);
    ctx.renderHome();
    assert.equal(editor.open, true);
    ctx.home = {address: "Synthetic Home", latitude: 35, longitude: -98, pinStatus: "manual"};
    editor.dataset = {};
    ctx.renderHome();
    assert.equal(editor.open, false);
    assert.deepEqual(maps, [[35, -98]]);
    assert.match(ctx.els.homeStatus.textContent, /Synthetic Home/);
    editor.open = true;
    ctx.renderHome();
    assert.equal(editor.open, true);
    assert.match(app, /homeAddressEditor\.addEventListener\("toggle",[\s\S]*?homeLocationMap\?\.invalidateSize\?\.\(\)/);
    assert.match(html, /id="homeStatus"[\s\S]*?id="homeAddressEditor"/);
});
test("duration is hidden only when a single known work item's exact total agrees", () => {
    const ctx = {
        document: {createElement: () => ({children: [], dataset: {}, append(...nodes) { this.children.push(...nodes); }, appendChild(node) { this.children.push(node); }})},
        plannerMinutesText: n => n + " min",
        moneyText: n => "$" + n,
    };
    vm.createContext(ctx);
    vm.runInContext(source("function plannerWorkIdentity(", "// Replan coordinates"), ctx);
    const item = {kind:"gig", source:"HNP", workItemId:"job-a", expectedPay:25, serviceMinutes:5};
    const facts = (items, complete, total) => ctx.plannerWorkRows({workItems:items, serviceComplete:complete, serviceMinutes:total}).children.map(row=>row.children[1].textContent);
    assert.deepEqual(facts([item], true, 5), ["Pay $25"]);
    assert.match(facts([item], true, 10)[0], /Service 5 min/);
    assert.match(facts([item], false, 5)[0], /Service 5 min/);
    assert.match(facts([{...item,serviceMinutes:null}], false, null)[0], /Service unknown/);
    assert.ok(facts([item,{...item,workItemId:"job-b"}], true,10).every(text=>text.includes("Service 5 min")));
});
test("a paused route opens its existing Resume controls and keeps the warning visible", () => {
    const ctx = {navigationRoutePaused: () => true, els:{routePauseControls:{open:false},routeStatus:{}}};
    vm.createContext(ctx);
    vm.runInContext(source("function renderNavigationPauseStatus()", "\n}").concat("\n}"), ctx);
    ctx.renderNavigationPauseStatus();
    assert.equal(ctx.els.routePauseControls.open,true);
    assert.match(ctx.els.routeStatus.textContent,/Route paused/);
    assert.match(html, /id="routePauseControls"[\s\S]*?id="resumeRoute"[\s\S]*?<\/details>[\s\S]*?id="routeStatus"/);
});
