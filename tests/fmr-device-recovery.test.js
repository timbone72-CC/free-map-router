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
test("recovery preserves multi-day completion, exact pending workbook identities and date", () => {
    const s = source();
    const saved = stops.readStops(s).stops;
    stops.writeStops(s, [...saved, { id: "b", address: "200 Main St, Elk City, OK" }, { id: "c", address: "300 Main St, Elk City, OK" }]);
    const ids = new Set(["a", "b", "c"]);
    const ts = now.toISOString();
    const snapshot = (id, order) => ({ routeIds: [id], sourceUpdatedAt: ts, optimizationStatus: "not_optimized", orderIdsByStopId: { [id]: [order] } });
    const day = (dayId, date, id, order) => ({
        dayId, revision: 1, updatedAt: ts,
        dayContext: { routeDate: date, departureTime: "07:00", preferredFinishTime: "16:00", homeByTime: "18:00", timeZone: "America/Chicago" },
        google: snapshot(id, order), basic: snapshot(id, order),
    });
    let h = routes.normalizeRouteHistory({ version: 7, activePlan: {
        planId: "plan-recovery", revision: 1, updatedAt: ts, activeDayId: "d1",
        workItems: [{ kind: "workbook", workItemId: "ORDER-A", stopId: "a" }, { kind: "workbook", workItemId: "ORDER-B", stopId: "b" }],
        standaloneStops: [], days: [day("d1", "2026-11-28", "a", "ORDER-A"), day("d2", "2026-11-29", "b", "ORDER-B")],
    }, pending: null }, ids);
    h = routes.completeActivePlanStop(h, "a", ids, "2026-11-28T15:00:00Z");
    h = routes.stageWorkbookRoute(h, ["c"], "2026-11-29T15:00:00Z", ids, { c: ["ORDER-C"] }, null, "2026-12-01").history;
    routes.writeRouteHistory(s, routes.markRestoreReplacement(h), ids);
    const text = exportFile(s), dest = memory();
    recovery.restore(dest, text, { confirmed: true });
    const restored = routes.readRouteHistory(dest, ids);
    assert.equal(restored.activePlan.days.length, 2);
    assert.equal(restored.activePlan.days[0].completedWorkItems[0].workItemId, "ORDER-A");
    assert.equal(restored.activePlan.days[1].dayContext.routeDate, "2026-11-29");
    assert.deepEqual(restored.activePlan.days[1].google.orderIdsByStopId, { b: ["ORDER-B"] });
    assert.deepEqual(restored.pending.orderIdsByStopId, { c: ["ORDER-C"] });
    assert.equal(restored.pending.planningDate, "2026-12-01");
    assert.deepEqual(recovery.inspect(exportFile(dest)).data, recovery.inspect(text).data);
});
test("managed device rejects old full recovery and only restores reviewed matching route data",async()=>{
    const s=source(),text=exportFile(s);
    recovery.markSharedManaged(s);
    const before=[...s.map];
    assert.throws(()=>recovery.restore(s,text,{confirmed:true}),/shared/i);
    assert.deepEqual([...s.map],before);
    const parsed={stops:stops.readStops(s).stops,home:stops.readHome(s),gigs:gigs.readGigs(s),
        planning:require("../work-item-planning.js").readPlanningRecords(s),routes:routes.readRouteHistory(s)};
    await assert.rejects(recovery.restoreReviewedShared(s,parsed,null),/Verify current shared/);
    await assert.rejects(recovery.restoreReviewedShared(s,{...parsed,stops:[]},null,async()=>true),/do not match/);
    await recovery.restoreReviewedShared(s,parsed,null,async()=>true,now);
    for(const k of [stops.STOPS_STORAGE_KEY,stops.HOME_STORAGE_KEY,library.MANUAL_WORK_STORAGE_KEY,"fmr_home_by_enabled",recovery.SHARED_MANAGED_KEY])
        assert.equal(s.getItem(k),new Map(before).get(k));
});

test("legacy shared route recovery stops before writes when generation provenance is absent", async () => {
    const destination = source();
    recovery.markSharedManaged(destination);
    const file = recovery.inspect(exportFile(source())).data;
    const parsed = { stops: file[stops.STOPS_STORAGE_KEY], home: file[stops.HOME_STORAGE_KEY],
        gigs: file[gigs.GIGS_STORAGE_KEY], planning: file[require("../work-item-planning.js").PLANNING_STORAGE_KEY],
        routes: file[routes.STORAGE_KEY] };
    const before = recovery.restoreBasis(destination);
    let verifierCalls = 0;
    await assert.rejects(
        recovery.restoreReviewedShared(destination, parsed, null, async (_stops, _home, referenced, provenance) => {
            verifierCalls++;
            assert.deepEqual(referenced, ["a"]);
            assert.equal(provenance, null);
            throw Object.assign(new Error("generation proof required"), { code: "SYNC_RESTORE_DELETED" });
        }),
        /generation proof required/
    );
    assert.equal(verifierCalls, 1);
    assert.equal(recovery.restoreBasis(destination), before);
});
