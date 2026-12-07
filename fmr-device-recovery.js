(function attach(root, factory) {
    const load = typeof module === "object" && module.exports;
    const api = factory(
        load ? require("./contract.js") : root.FMRContract,
        load ? require("./gig-contract.js") : root.FMRGigContract,
        load ? require("./work-item-planning.js") : root.FMRWorkItemPlanning,
        load ? require("./route-history.js") : root.FMRRouteHistory,
        load ? require("./manual-work-library.js") : root.FMRManualWorkLibrary,
    );
    if (load) module.exports = api;
    else root.FMRDeviceRecovery = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function build(stops, gigs, planning, routes, library) {
    "use strict";
    const APP = "free-map-router-device-recovery";
    const VERSION = 1;
    const MAX_BYTES = 10 * 1024 * 1024;
    const MARKER = "fmr_device_recovery_pending_v1";
    const KEYS = Object.freeze([
        stops.STOPS_STORAGE_KEY, stops.HOME_STORAGE_KEY, gigs.GIGS_STORAGE_KEY,
        planning.PLANNING_STORAGE_KEY, routes.STORAGE_KEY, library.MANUAL_WORK_STORAGE_KEY,
        "fmr_home_by_enabled", stops.MIGRATION_MARKER_KEY,
    ]);
    const DATA_KEYS = KEYS.slice(0, -1);
    const ROLLING_KEY = "fmr_rolling_backup_state_v1";
    const SHARED_MANAGED_KEY = "fmr_shared_sync_managed_v1";
    const MANUAL_OBSERVED_KEY = "fmr_manual_work_observed_v1";
    const verifiedRouteRestore = Symbol("verified route restore");
    const sharedManaged = storage => storage.getItem(SHARED_MANAGED_KEY) !== null;
    function markSharedManaged(storage) {
        storage.setItem(SHARED_MANAGED_KEY,"1");
        if(storage.getItem(SHARED_MANAGED_KEY)!=="1")throw Error("Shared data protection could not be saved.");
    }
    const JOURNAL_KEYS = [...KEYS, ROLLING_KEY];
    const invalid = label => new Error("Device recovery has invalid or noncanonical " + label + ". No data was replaced.");
    const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
    function exactKeys(value, keys) {
        return plain(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
    }
    function same(a, b) {
        if (a === b) return true;
        if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) &&
            a.length === b.length && a.every((v, i) => same(v, b[i]));
        if (!plain(a) || !plain(b)) return false;
        return exactKeys(a, Object.keys(b)) && Object.keys(b).every(k => same(a[k], b[k]));
    }
    function parse(text, label) {
        if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_BYTES) throw invalid(label);
        try { return JSON.parse(text); }
        catch { throw invalid(label); }
    }
    function capture(storage, keys) {
        return Object.fromEntries(keys.map(key => [key, storage.getItem(key)]));
    }
    function canonical(raw, label, normalize) {
        try {
            const value = normalize(raw);
            if (!same(raw, JSON.parse(JSON.stringify(value)))) throw invalid(label);
            return value;
        } catch { throw invalid(label); }
    }
    function validate(data) {
        if (!exactKeys(data, DATA_KEYS)) throw invalid("storage fields");
        const s = stops.STOPS_STORAGE_KEY, h = stops.HOME_STORAGE_KEY, g = gigs.GIGS_STORAGE_KEY;
        const p = planning.PLANNING_STORAGE_KEY, r = routes.STORAGE_KEY, l = library.MANUAL_WORK_STORAGE_KEY;
        if (!Array.isArray(data[s]) || !Array.isArray(data[g]) || !Array.isArray(data[p])) throw invalid("record lists");
        const saved = canonical(data[s], "addresses", stops.normalizeStopList);
        const ids = new Set(saved.map(x => x.id));
        if (ids.size !== saved.length || ids.has("home")) throw invalid("address identities");
        if (data[h] !== null) canonical(data[h], "Home", stops.normalizeHome);
        const gigList = canonical(data[g], "manual gigs", x => gigs.normalizeGigList(x, { validStopIds: ids }));
        canonical(data[p], "work-item planning", planning.normalizePlanningList);
        const history = canonical(data[r], "current route", x => routes.normalizeRouteHistory(x, ids));
        const gigById = new Map(gigList.map(x => [x.id, x.stopId]));
        function checkSnapshot(snapshot) {
            for (const [stopId, gigIds] of Object.entries(snapshot?.gigIdsByStopId || {})) {
                for (const id of gigIds) if (gigById.get(id) !== stopId) throw invalid("route gig identities");
            }
        }
        for (const item of history.activePlan?.workItems || []) {
            if (item.kind === "gig" && gigById.get(item.workItemId) !== item.stopId) throw invalid("route gig identities");
        }
        for (const day of history.activePlan?.days || []) {
            checkSnapshot(day.google); checkSnapshot(day.basic);
        }
        checkSnapshot(history.pending);
        canonical(data[l], "Manual Work Library", x => library.parseManualWorkRecord(JSON.stringify(x)));
        if (data.fmr_home_by_enabled !== null && !["true", "false"].includes(data.fmr_home_by_enabled)) throw invalid("Home By preference");
        return data;
    }
    function create(storage, { deviceLabel, now = new Date() } = {}) {
        if (storage.getItem(MARKER) !== null) throw new Error("Resolve the pending device recovery before exporting.");
        const label = String(deviceLabel ?? "").trim();
        if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) throw invalid("device label");
        const raw = capture(storage, DATA_KEYS);
        const read = (key, fallback) => raw[key] === null ? fallback : parse(raw[key], key);
        // Do not silently export empty addresses if the older storage migration has not run.
        if (raw[stops.STOPS_STORAGE_KEY] === null && storage.getItem(stops.LEGACY_JOBS_STORAGE_KEY) !== null) {
            throw new Error("Open the existing app to finish its address migration before exporting.");
        }
        const data = validate({
            [stops.STOPS_STORAGE_KEY]: read(stops.STOPS_STORAGE_KEY, []),
            [stops.HOME_STORAGE_KEY]: read(stops.HOME_STORAGE_KEY, null),
            [gigs.GIGS_STORAGE_KEY]: read(gigs.GIGS_STORAGE_KEY, []),
            [planning.PLANNING_STORAGE_KEY]: read(planning.PLANNING_STORAGE_KEY, []),
            [routes.STORAGE_KEY]: read(routes.STORAGE_KEY, routes.normalizeRouteHistory(null)),
            [library.MANUAL_WORK_STORAGE_KEY]: read(library.MANUAL_WORK_STORAGE_KEY, library.emptyLibrary()),
            fmr_home_by_enabled: raw.fmr_home_by_enabled,
        });
        const file = { app: APP, recoveryVersion: VERSION, deviceLabel: label, createdAt: now.toISOString(), data };
        const text = JSON.stringify(file, null, 2);
        if (new TextEncoder().encode(text).length > MAX_BYTES) throw invalid("file size");
        return text;
    }
    function inspect(text) {
        const file = parse(text, "file");
        if (!exactKeys(file, ["app", "recoveryVersion", "deviceLabel", "createdAt", "data"]) ||
            file.app !== APP || file.recoveryVersion !== VERSION ||
            typeof file.deviceLabel !== "string" || !file.deviceLabel.trim() || file.deviceLabel.length > 80 ||
            /[\x00-\x1f\x7f]/.test(file.deviceLabel) ||
            typeof file.createdAt !== "string" || !Number.isFinite(Date.parse(file.createdAt))) throw invalid("file header");
        validate(file.data);
        return file;
    }
    function filename(file) {
        const slug = file.deviceLabel.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "device";
        return "fmr-device-recovery-" + slug + "-" + new Date(file.createdAt).toISOString().replace(/[:.]/g, "-") + ".json";
    }
    function write(storage, key, value) {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
        if (storage.getItem(key) !== value) throw new Error("Device recovery write could not be verified.");
    }
    function rollback(storage) {
        const raw = storage.getItem(MARKER);
        if (raw === null) return false;
        // Prior raw values are local only, never exported. Unknown fields are rejected.
        const marker = parse(raw, "rollback marker");
        const keys = marker?.version === 2 ? JOURNAL_KEYS : KEYS;
        if (!exactKeys(marker, ["version", "before"]) || ![VERSION, 2].includes(marker.version) ||
            !exactKeys(marker.before, keys) || keys.some(k => marker.before[k] !== null && typeof marker.before[k] !== "string")) {
            throw new Error("Device recovery rollback marker is damaged. Do not continue using this device until recovered.");
        }
        for (const key of keys) write(storage, key, marker.before[key]);
        write(storage, MARKER, null);
        return true;
    }
    // Caller must stop all app writers, including other tabs, and reload before resuming.
    // This is a local rollback journal, not a cross-tab transaction or a Drive backup.
    function restore(storage, text, { confirmed = false, sharedState = null, routeRestore = null } = {}) {
        const file = inspect(text);
        if (confirmed !== true) throw new Error("Confirm replacement of this device's local data first.");
        const managed=sharedManaged(storage);
        if(managed&&routeRestore!==verifiedRouteRestore)
            throw Error("Shared permanent data is protected. Restore a verified route backup instead; old device recovery files cannot replace shared data.");
        if (storage.getItem(MARKER) !== null) throw new Error("Resolve the pending device recovery before restoring.");
        const previous = storage.getItem(ROLLING_KEY);
        if (previous !== null) {
            const state = parse(previous, "rolling backup state");
            if (state?.pending !== null) throw Error("Resolve the pending shared route clear before restoring.");
        }
        if (sharedState !== null && typeof sharedState !== "string") throw invalid("shared revision");
        const before = capture(storage, JOURNAL_KEYS);
        const marker = JSON.stringify({ version: 2, before });
        if (new TextEncoder().encode(marker).length > MAX_BYTES) throw invalid("rollback size");
        // A whole-device recovery is not an observed library edit. Clear
        // only its comparison metadata so the next sync must review conflicts.
        if(!managed&&storage.getItem(MANUAL_OBSERVED_KEY)!==null){
            storage.removeItem(MANUAL_OBSERVED_KEY);
            if(storage.getItem(MANUAL_OBSERVED_KEY)!==null)throw Error("Could not invalidate the old library observation.");
        }
        // Never start replacing data if there is not enough space for the journal.
        write(storage, MARKER, marker);
        try {
            for (const key of DATA_KEYS) {
                if(managed&&![gigs.GIGS_STORAGE_KEY,planning.PLANNING_STORAGE_KEY,routes.STORAGE_KEY].includes(key))continue;
                const value = file.data[key];
                write(storage, key, key === "fmr_home_by_enabled" ? value : JSON.stringify(value));
            }
            if(!managed)write(storage, stops.MIGRATION_MARKER_KEY, new Date(file.createdAt).toISOString());
            write(storage, ROLLING_KEY, sharedState);
            write(storage, MARKER, null);
        } catch {
            try {
                // If the marker disappeared after commit, do not claim a rollback occurred.
                if (!rollback(storage)) throw Error("Rollback journal unavailable.");
            } catch { throw new Error("Device recovery interrupted. Rollback must finish before opening the app."); }
            throw new Error("Device recovery failed; prior local data was restored.");
        }
        return { deviceLabel: file.deviceLabel, createdAt: file.createdAt, addressCount: file.data[stops.STOPS_STORAGE_KEY].length };
    }
    // Shared restores use the same journal but retain the local permanent
    // library and preference. Only canonical validated replacement data is written.
    function restoreShared(storage, parsed, sharedState, now = new Date(), routeRestore = null) {
        const s = stops.STOPS_STORAGE_KEY, h = stops.HOME_STORAGE_KEY, g = gigs.GIGS_STORAGE_KEY;
        const p = planning.PLANNING_STORAGE_KEY, r = routes.STORAGE_KEY, l = library.MANUAL_WORK_STORAGE_KEY;
        const saved = stops.normalizeStopList(parsed.stops);
        if (saved.length !== parsed.stops.length || saved.some((row,i) => row.id !== parsed.stops[i].id)) throw invalid("shared address identities");
        const home = parsed.home === null ? null : stops.normalizeHome(parsed.home);
        if (parsed.home !== null && !home) throw invalid("shared Home");
        const existingLibrary = storage.getItem(l);
        const data = {
            [s]: saved, [h]: home, [g]: parsed.gigs, [p]: parsed.planning,
            [r]: JSON.parse(JSON.stringify(parsed.routes)),
            [l]: existingLibrary === null ? library.emptyLibrary() : parse(existingLibrary, "Manual Work Library"),
            fmr_home_by_enabled: storage.getItem("fmr_home_by_enabled"),
        };
        validate(data);
        const file = {app:APP,recoveryVersion:VERSION,deviceLabel:"Shared backup",createdAt:now.toISOString(),data};
        return restore(storage,JSON.stringify(file),{confirmed:true,sharedState,routeRestore});
    }
    // Include every occurrence, not just visible stops on the selected day.
    function routeRestoreIds(parsed){
        const ids=new Set(parsed.routeIds||[]);
        const add=snapshot=>{for(const id of snapshot?.routeIds||[])ids.add(id);};
        const plan=parsed.routes.activePlan;
        add(parsed.routes.pending);
        for(const item of [...(plan?.workItems||[]),...(plan?.standaloneStops||[]),...parsed.gigs])ids.add(item.stopId);
        for(const day of plan?.days||[]){
            add(day.google);add(day.basic);
            for(const item of [...(day.completedWorkItems||[]),...(day.completedStandaloneStops||[])])ids.add(item.stopId);
        }
        return [...ids];
    }
    const restoreBasis = storage => JSON.stringify(capture(storage, JOURNAL_KEYS));
    async function restoreReviewedShared(storage,parsed,sharedState,verifyPermanent,now=new Date()){
        if(!sharedManaged(storage))return restoreShared(storage,parsed,typeof sharedState==="function"?sharedState({}):sharedState,now);
        if(typeof verifyPermanent!=="function")throw Error("Verify current shared addresses online before restoring a route backup.");
        const before=restoreBasis(storage);
        const referenced=routeRestoreIds(parsed);
        const verified=await verifyPermanent(parsed.stops,parsed.home,referenced,parsed.routeIdentity ?? null);
        if(!verified||restoreBasis(storage)!==before)
            throw Error("Shared or local data changed. Review the backup again.");
        const current=JSON.parse(storage.getItem(stops.STOPS_STORAGE_KEY)??"[]");
        const home=JSON.parse(storage.getItem(stops.HOME_STORAGE_KEY)??"null");
        const mismatch=()=>Error("The backup addresses or Home do not match current shared data. No data was replaced.");
        // Preserve strict legacy verifier behavior. The route-only verifier
        // returns a one-to-one mapping checked against current shared data.
        if(verified===true){
            if(!same(current,parsed.stops)||!same(home,parsed.home))throw mismatch();
            return restoreShared(storage,parsed,typeof sharedState==="function"?sharedState({}):sharedState,now,verifiedRouteRestore);
        }
        const remap=verified.remap;
        if(!plain(remap)||!exactKeys(remap,referenced)||
            new Set(Object.values(remap)).size!==referenced.length||!home)throw mismatch();
        const byId=new Map(current.map(s=>[s.id,s]));
        const selected=parsed.stops.filter(s=>referenced.includes(s.id));
        if(selected.length!==referenced.length)throw mismatch();
        const identityKeys=stop=>[stop.address,...(stop.addressAliases||[])].map(stops.addressKey);
        for(const old of selected){
            const dest=byId.get(remap[old.id]);
            if(!dest||!identityKeys(old).every(key=>key&&identityKeys(dest).includes(key)))throw mismatch();
        }
        const validIds=new Set(byId.keys());
        const requiresRemap=verified.invalidateTiming===true||!same(home,parsed.home)||selected.some(s=>remap[s.id]!==s.id||
            !same(identityKeys(s),identityKeys(byId.get(remap[s.id])))||
            s.address!==byId.get(remap[s.id]).address||
            ["latitude","longitude","placeId","pinStatus"].some(k=>s[k]!==byId.get(remap[s.id])[k]));
        const record={...parsed,stops:current,home,
            gigs:gigs.remapGigStopIds(parsed.gigs,remap,validIds),
            routes:requiresRemap?routes.remapRouteStopIds(parsed.routes,remap,validIds):parsed.routes};
        return restoreShared(storage,record,typeof sharedState==="function"?sharedState(remap):sharedState,now,verifiedRouteRestore);
    }
    return Object.freeze({ APP, VERSION, MARKER, ROLLING_KEY, SHARED_MANAGED_KEY, MAX_BYTES, create, inspect, filename, restore, restoreShared,
        restoreReviewedShared, sharedManaged,markSharedManaged,restoreBasis, rollback });
});
