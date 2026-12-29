"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const contract = require("../contract.js");
const history = require("../route-history.js");
const filters = require("../address-filters.js");
const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");

function slice(from, to) {
    const start = app.indexOf(from);
    const end = app.indexOf(to, start);
    assert.ok(start >= 0 && end > start);
    return app.slice(start, end);
}

function element(value = "") {
    return { value, disabled: false, hidden: false, listeners: {},
        focus() {}, removeAttribute() {},
        addEventListener(name, fn) { this.listeners[name] = fn; },
        dispatchEvent(event) { this.listeners[event.type]?.(event); }
    };
}
function select(value = "") {
    const e = element(value);
    e.options = [];
    e.appendChild = item => e.options.push(item);
    e.replaceChildren = () => { e.options = []; e.value = ""; };
    Object.defineProperty(e, "textContent", { set(v) { if (!v) e.replaceChildren(); } });
    return e;
}

function setup({ shared = false, reject = false, deleted = false, approveReadd = true, wrongSlot = false, ineligible = false, ambiguous = false } = {}) {
    const data = new Map();
    const storage = { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) };
    const originalJobs = contract.writeStops(storage, [
        { id: "first", address: "111 First St, Elk City, OK", addressAliases: ["111 Old First St, Elk City, OK"] },
        { id: "second", address: "222 Second St, Elk City, OK" },
        { id: "saved", address: "333 Saved St, Elk City, OK", addressAliases: ["333 Old Saved St, Elk City, OK"],
            latitude: 35.4, longitude: -99.4, pinStatus: "manual", label: "Saved property", notes: "Keep this" },
        ...(ambiguous ? [{ id: "other", address: "334 Other St, Elk City, OK",
            addressAliases: ["333 Old Saved St, Elk City, OK"] }] : [])
    ]);
    const originalHistory = history.writeRouteHistory(storage, history.normalizeRouteHistory({
        version: 5,
        google: { routeIds: ["first","second"], optimizationStatus: "google_optimized" },
        basic: { routeIds: ["second","first"], optimizationStatus: "basic_optimized" },
    }));
    const oldRoute = JSON.stringify(history.readRouteHistory(storage));
    const e = { address: element(), label: element(), latitude: element(), longitude: element(), notes: element(),
        findLocation: element(), locationPreview: element(), locationStatus: element(), locationMap: element(),
        manualRouteNewAddress: element(), manualRouteAddressCancel: element(), manualRouteInsertionStatus: element(),
        googleInsertStopSearch: element(), googleInsertStopCity: select("All"), googleInsertStopCounty: select("All"),
        googleInsertStopChoice: select(), googleInsertStop: element() };
    const alerts = [], saves = [], changes = [];
    e.googleInsertStopChoice.addEventListener("change", () => changes.push(e.googleInsertStopChoice.value));
    const dialog = e.manualRouteAddressDialog = element();
    dialog.open = false;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; dialog.listeners.close?.(); };
    const originalParent = { appendChild(form) { form.parentElement = this; } };
    e.manualRouteAddressFormHost = { appendChild(form) { form.parentElement = this; } };
    const form = e.jobForm = element();
    form.parentElement = originalParent;
    form.elements = [e.address, e.label, e.latitude, e.longitude, e.notes, e.findLocation];
    form.reset = () => form.elements.forEach(el => { el.value = ""; });
    const context = {
        els: e, localStorage: storage, jobs: originalJobs, home: {address:"Home"},
        routeHistory: originalHistory, routeIds: ["first","second"], activeRouteSlot: wrongSlot ? "basic" : "google",
        routeOrderSendPromise: null, googleInsertionBusy: false, pendingAddressDeletion: null,
        routeProjectionBusyReason: () => null, FMRAddressFilters: filters,
        FMRRouteHistory: ineligible ? {...history, googleInsertionDecision: () => ({kind:"blocked", message:"This saved address is not available for insertion."})} : history,
        normalizeAddress: contract.normalizeAddress, addressKey: contract.addressKey,
        normalizeStop: contract.normalizeStop, toNumberOrNull: v => v === "" ? null : Number(v),
        uid: () => "new-stop", readRouteHistory: history.readRouteHistory,
        savedJobIds: () => new Set(context.jobs.map(j=>j.id)),
        document: { createElement: () => ({value:"",textContent:""}) },
        Event: class { constructor(type) { this.type = type; } },
        alert: msg => alerts.push(msg), confirm: () => approveReadd,
        refreshAddressSuggestions() {},
        renderAll: () => vm.runInNewContext("renderGoogleInsertionChoices()", context),
        writeJobs: jobs => { saves.push("local"); context.jobs=contract.writeStops(storage,jobs); return context.jobs; },
        controller: shared ? {
            async wasDeleted() { return deleted; },
            async readdStop(job) { saves.push("readd"); context.jobs=contract.writeStops(storage,[...context.jobs,job]); },
            async saveStop(job,before) {
                assert.equal(before,null);
                if (reject) throw Error("Shared save rejected");
                saves.push("shared"); context.jobs=contract.writeStops(storage,[...context.jobs,job]);
            },
            async resume() {},
        } : null,
    };
    vm.runInNewContext(
        'let editingJobId = null; let routeEditReturnStopId = null; let formPinStatus = "unverified"; let sharedAddressController = controller; let sharedAddressSaveBusy = false;\n' +
        slice("function updateAddressFilterOptions(", "\nfunction getFilteredAddressRows(") +
        slice("function googleInsertionCandidates(", "\nfunction googleInsertionContext(") +
        slice("function resetForm() {", "\nfunction updateLocationPreview(") +
        slice("async function saveSharedAddress(", "\nif (els.homeForm) {") +
        slice('if (els.jobForm) {\n    els.jobForm.addEventListener("submit"', "\nif (els.address) {"),
        context
    );
    return { e, dialog, form, originalParent, saves, alerts, changes, context,
        open: () => e.manualRouteNewAddress.listeners.click(),
        cancel: () => e.manualRouteAddressCancel.listeners.click(),
        submit: () => form.listeners.submit({preventDefault(){}}),
        unchanged: () => assert.equal(JSON.stringify(history.readRouteHistory(storage)), oldRoute),
        stored: () => contract.readStops(storage).stops };
}

test("one existing address editor is hosted by a native route dialog, not a second form", () => {
    assert.equal(html.split('id="jobForm"').length - 1, 1);
    assert.match(html, /id="manualRouteNewAddress"[^>]*>Use Entered Address/);
    assert.match(html, /<dialog id="manualRouteAddressDialog"/);
    assert.match(html, /id="manualRouteAddressFormHost"/);
    assert.match(html, /Saving alone does not change your route/);
});
test("route dialog reuses the editor; cancel returns it without saving or changing the plan", () => {
    const h=setup();
    h.e.googleInsertStopSearch.value="999 New St, Elk City, OK";
    h.open();
    assert.equal(h.dialog.open,true);
    assert.equal(h.form.parentElement,h.e.manualRouteAddressFormHost);
    assert.equal(h.e.address.value,"999 New St, Elk City, OK");
    h.cancel();
    assert.equal(h.dialog.open,false);
    assert.equal(h.form.parentElement,h.originalParent);
    assert.equal(h.e.address.value,"");
    assert.deepEqual(h.saves,[]); h.unchanged();
});
test("new-address entry never discards an existing draft or silently switches Basic Route", () => {
    const h=setup(); h.e.notes.value="Unsaved note"; h.open();
    assert.equal(h.dialog.open,false); assert.equal(h.e.notes.value,"Unsaved note");
    assert.match(h.alerts[0],/draft/); h.unchanged();
    const basic=setup({wrongSlot:true}); basic.open();
    assert.equal(basic.dialog.open,false); assert.equal(basic.context.activeRouteSlot,"basic");
    basic.unchanged();
});
test("local and shared saves select only the exact new eligible address and never insert it", async () => {
    for (const shared of [false,true]) {
        const h=setup({shared}); h.open();
        h.e.googleInsertStopSearch.value="old filter";
        h.e.address.value="999 New St, Elk City, OK";
        h.e.label.value="Manual visit";
        await h.submit();
        assert.equal(h.dialog.open,false);
        assert.equal(h.form.parentElement,h.originalParent);
        assert.equal(h.stored().find(j=>j.id==="new-stop").label,"Manual visit");
        assert.deepEqual(h.saves,[shared?"shared":"local"]);
        assert.equal(h.e.googleInsertStopChoice.value,"new-stop");
        assert.deepEqual(h.changes,["new-stop"]);
        assert.match(h.e.manualRouteInsertionStatus.textContent,/Nothing has been added to the route yet/);
        h.unchanged();
    }
});
test("exact saved address or alias selects the existing ID without saving, geocoding or route changes", () => {
    for (const address of ["333 Saved St, Elk City, OK", "333 OLD SAVED ST, Elk City, OK"]) {
        const h=setup({shared:true});
        const before=h.stored();
        h.e.googleInsertStopSearch.value=address;
        h.open();
        assert.equal(h.dialog.open,false);
        assert.equal(h.e.googleInsertStopChoice.value,"saved");
        assert.deepEqual(h.changes,["saved"]);
        assert.deepEqual(h.saves,[]);
        assert.deepEqual(h.stored(),before);
        assert.match(h.e.manualRouteInsertionStatus.textContent,/Saved address selected/);
        h.unchanged();
    }
});
test("already routed or otherwise unavailable saved matches are not recreated", () => {
    for (const [address, ineligible] of [["111 First St, Elk City, OK",false],["333 Saved St, Elk City, OK",true]]) {
        const h=setup({ineligible});
        h.e.googleInsertStopSearch.value=address;
        h.open();
        assert.equal(h.dialog.open,false);
        assert.equal(h.e.googleInsertStopChoice.value,"");
        assert.deepEqual(h.saves,[]); assert.deepEqual(h.changes,[]);
        assert.match(h.e.manualRouteInsertionStatus.textContent,/already on the Google Route|not available/);
        h.unchanged();
    }
});
test("ambiguous alias shows saved candidates without automatically selecting one", () => {
    const h=setup({ambiguous:true});
    h.e.googleInsertStopSearch.value="333 Old Saved St, Elk City, OK";
    h.open();
    assert.equal(h.dialog.open,false);
    assert.deepEqual(h.e.googleInsertStopChoice.options.map(o=>o.value),["","saved","other"]);
    assert.equal(h.e.googleInsertStopChoice.value,"");
    assert.deepEqual(h.saves,[]);
    assert.match(h.e.manualRouteInsertionStatus.textContent,/More than one/);
    h.unchanged();
});
test("a recognized address entered in the existing editor reuses the saved record; unsaved details require consent", async () => {
    const h=setup({shared:true}); h.open(); h.e.address.value="333 Old Saved St, Elk City, OK";
    await h.submit();
    assert.equal(h.dialog.open,false);
    assert.equal(h.e.googleInsertStopChoice.value,"saved");
    assert.deepEqual(h.saves,[]); h.unchanged();

    const draft=setup({approveReadd:false}); draft.open();
    draft.e.address.value="333 Saved St, Elk City, OK"; draft.e.notes.value="New draft";
    await draft.submit();
    assert.equal(draft.dialog.open,true);
    assert.equal(draft.e.notes.value,"New draft");
    assert.deepEqual(draft.saves,[]); draft.unchanged();

    const failed=setup({shared:true,reject:true}); failed.open(); failed.e.address.value="999 New St, Elk City, OK";
    await failed.submit(); assert.equal(failed.dialog.open,true); assert.equal(failed.e.address.value,"999 New St, Elk City, OK");
    assert.match(failed.alerts[0],/Shared save rejected/); assert.deepEqual(failed.changes,[]); failed.unchanged();
});
test("existing explicit re-add confirmation and eligibility checks remain authoritative", async () => {
    const denied=setup({shared:true,deleted:true,approveReadd:false}); denied.open();
    denied.e.address.value="999 New St, Elk City, OK"; await denied.submit();
    assert.equal(denied.dialog.open,true); assert.deepEqual(denied.saves,[]); denied.unchanged();
    const accepted=setup({shared:true,deleted:true}); accepted.open();
    accepted.e.address.value="999 New St, Elk City, OK"; await accepted.submit();
    assert.deepEqual(accepted.saves,["readd"]); assert.equal(accepted.e.googleInsertStopChoice.value,"new-stop"); accepted.unchanged();
    const blocked=setup({ineligible:true}); blocked.open(); blocked.e.address.value="999 New St, Elk City, OK";
    await blocked.submit(); assert.equal(blocked.e.googleInsertStopChoice.value,"");
    assert.deepEqual(blocked.changes,[]); assert.match(blocked.e.manualRouteInsertionStatus.textContent,/not available/);
    blocked.unchanged();
});
