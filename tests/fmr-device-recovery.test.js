"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const recovery = require("../fmr-device-recovery.js");
const stops = require("../contract.js");
const gigs = require("../gig-contract.js");
const routes = require("../route-history.js");
const library = require("../manual-work-library.js");
const now = new Date("2026-11-28T12:00:00Z");
function memory() {
    const map = new Map();
    return { map, getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,String(v)), removeItem: k => map.delete(k) };
}
function source() {
    const s = memory();
    const saved = stops.writeStops(s, [{ id: "a", address: "100 Main St, Elk City, OK", addressAliases: ["100 Main Street, Elk City, OK"], latitude: 35.4, longitude: -99.4, pinStatus: "manual" }]);
    stops.writeHome(s, { address: "200 Main St, Cordell, OK" });
    const ids = new Set(["a"]);
    routes.writeRouteHistory(s, routes.replaceRoute(routes.normalizeRouteHistory(null), "google", ["a"], ids), ids);
    let lib = library.upsertPropertyFromStop(library.emptyLibrary(), saved[0], { now, idFactory: () => "property-one" });
    lib = library.upsertRepeatTemplate(lib, "property-one", { source: "HNP", expectedPay: "18", recurrenceCount: 30, recurrenceUnit: "days", nextDueDate: "2026-12-01" }, { now, idFactory: () => "template-one" });
    library.writeManualWork(s, lib);
    s.setItem("fmr_home_by_enabled", "false");
    s.setItem("fmr_geoapify_api_key", "SECRET-KEY");
    s.setItem("free-map-router-drive-connected", "1");
    return s;
}
const exportFile = s => recovery.create(s, { deviceLabel: "Laptop", now });
test("device file preserves canonical current route, pins, aliases, unsynced library schedules and preference; excludes secrets", () => {
    const s = source(), before = [...s.map], text = exportFile(s), file = recovery.inspect(text);
    assert.deepEqual([...s.map], before);
    assert.equal(file.data[stops.STOPS_STORAGE_KEY][0].pinStatus, "manual");
    assert.equal(file.data[stops.STOPS_STORAGE_KEY][0].addressAliases.length, 1);
    assert.equal(file.data[library.MANUAL_WORK_STORAGE_KEY].templates[0].nextDueDate, "2026-12-01");
    assert.equal(file.data.fmr_home_by_enabled, "false");
    assert.doesNotMatch(text, /SECRET-KEY|free-map-router-drive-connected|fmr_geoapify_api_key/);
    assert.match(recovery.filename(file), /^fmr-device-recovery-laptop-.*\.json$/);
    const dest = memory();
    dest.setItem("fmr_geoapify_api_key", "destination-only");
    recovery.restore(dest, text, { confirmed: true });
    assert.deepEqual(recovery.inspect(exportFile(dest)).data, file.data);
    assert.equal(dest.getItem("fmr_geoapify_api_key"), "destination-only");
    assert.equal(dest.getItem(recovery.MARKER), null);
});
test("empty device without Home or routes can be exported and restored", () => {
    const f = recovery.inspect(exportFile(memory()));
    assert.equal(f.data[stops.HOME_STORAGE_KEY], null);
    const dest = source();
    recovery.restore(dest, JSON.stringify(f), { confirmed: true });
    assert.equal(stops.readHome(dest), null);
    assert.deepEqual(stops.readStops(dest).stops, []);
});
test("invalid record, unknown field, missing references and unconfirmed restore do not write", () => {
    const s = source(), text = exportFile(s), before = [...s.map];
    for (const alter of [
        f => { f.data.secret = "x"; },
        f => { f.data[stops.STOPS_STORAGE_KEY] = []; },
        f => { f.data[stops.STOPS_STORAGE_KEY][0].latitude = 500; },
        f => { f.data[library.MANUAL_WORK_STORAGE_KEY].templates[0].propertyId = "missing"; },
        f => { f.data[gigs.GIGS_STORAGE_KEY] = [{}]; },
    ]) {
        const f = JSON.parse(text); alter(f);
        assert.throws(() => recovery.restore(s, JSON.stringify(f), { confirmed: true }), /invalid/);
    }
    assert.throws(() => recovery.restore(s, text), /Confirm/);
    assert.deepEqual([...s.map], before);
});
test("failed replacement rolls back exact prior raw values and unrelated keys", () => {
    const dest = memory();
    dest.setItem(stops.HOME_STORAGE_KEY, "null");
    dest.setItem("unrelated", "keep");
    const before = Object.fromEntries(dest.map);
    const set = dest.setItem;
    let fail = true;
    dest.setItem = (k,v) => {
        if (k === routes.STORAGE_KEY && fail) { fail = false; throw Error("quota"); }
        set(k,v);
    };
    assert.throws(() => recovery.restore(dest, exportFile(source()), { confirmed: true }), /prior local data was restored/);
    assert.deepEqual(Object.fromEntries(dest.map), before);
});
test("interrupted rollback retains marker until retry succeeds", () => {
    const dest = memory(), set = dest.setItem, remove = dest.removeItem;
    let fail = false;
    dest.setItem = (k,v) => {
        if (k === routes.STORAGE_KEY) { fail = true; throw Error("quota"); }
        set(k,v);
    };
    dest.removeItem = k => { if (fail) throw Error("unavailable"); remove(k); };
    assert.throws(() => recovery.restore(dest, exportFile(source()), { confirmed: true }), /Rollback must finish/);
    assert.ok(dest.getItem(recovery.MARKER));
    assert.throws(() => exportFile(dest), /pending device recovery/);
    dest.setItem = set; dest.removeItem = remove;
    assert.equal(recovery.rollback(dest), true);
    assert.equal(dest.map.size, 0);
});
test("journal quota failure prevents data replacement; malformed legacy data not silently erased", () => {
    const dest = memory(), set = dest.setItem;
    dest.setItem = (k,v) => { if (k === recovery.MARKER) throw Error("quota"); set(k,v); };
    assert.throws(() => recovery.restore(dest, exportFile(source()), { confirmed: true }), /quota/);
    assert.equal(dest.map.size, 0);
    set(stops.LEGACY_JOBS_STORAGE_KEY, "[]");
    assert.throws(() => exportFile(dest), /address migration/);
    set(stops.STOPS_STORAGE_KEY, "not-json");
    assert.throws(() => exportFile(dest), /invalid/);
});
