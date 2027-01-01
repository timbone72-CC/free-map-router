// Free Map Router — V2 (Vanilla)
// Address-first localStorage + stop CRUD + route selection rendering
// Optimize Route: nearest-neighbor from verified Home IF all points have coords
// Export: Google Maps Directions URL in the current route order
// CSV Import: file picker + pasted CSV text, de-dupe by physical address, coords optional
// Drag/drop: global drop handler for CSV files (Windows File Explorer works best)
// Address suggestions: offline-only datalist from saved stops

// ============================================================================
// SECTION 1 — Storage Contract
// ============================================================================
if (!globalThis.FMRContract) {
    throw new Error("Free Map Router contract failed to load.");
}

if (!globalThis.FMRGigContract) {
    throw new Error("Free Map Router gig contract failed to load.");
}

if (!globalThis.FMRGeocoder) {
    throw new Error("Free Map Router geocoder failed to load.");
}

if (!globalThis.FMRRouting) {
    throw new Error("Free Map Router routing failed to load.");
}

if (!globalThis.FMRSettings) {
    throw new Error("Free Map Router settings failed to load.");
}

if (!globalThis.FMRInbox) {
    throw new Error("Free Map Router workbook inbox failed to load.");
}

if (!globalThis.FMRAddressCorrections) {
    throw new Error("Free Map Router address corrections failed to load.");
}

if (!globalThis.FMRAddressFilters) {
    throw new Error("Free Map Router address filters failed to load.");
}

if (!globalThis.FMRRouteHistory) {
    throw new Error("Free Map Router route history failed to load.");
}
if (!globalThis.FMRAssumedRouteLocation) {
    throw new Error("Free Map Router assumed location failed to load.");
}

if (!globalThis.FMRRouteOrder) {
    throw new Error("Free Map Router route order failed to load.");
}

const {
    applyStopEdit,
    normalizeAddress,
    addressKey,
    normalizeStop,
    readStops,
    writeStops,
    readHome,
    writeHome,
} = globalThis.FMRContract;
const { readGigs } = globalThis.FMRGigContract;

const {
    findAddress,
    findAddressWithGeoapify,
    mapUrl,
} = globalThis.FMRGeocoder;
const {
    buildGoogleMapsDirectionsUrl,
    buildGoogleMapsNavigationUrl,
    buildGoogleMapsRouteSections,
    optimizeRoundTripOrder,
} = globalThis.FMRRouting;
const {
    maskedKey,
    readGeoapifyKey,
    updateApp,
    writeGeoapifyKey,
} = globalThis.FMRSettings;
const {
    backupFilename,
    createBackup,
    parseBackup,
} = globalThis.FMRBackup;
const {
    applyAddressInbox,
    formatInboxImportStatus,
    isAddressInboxExportedToday,
    parseAddressInbox,
    selectWorkbookAddition,
} = globalThis.FMRInbox;
const {
    addStreetCorrectionRule,
    applyCorrectionsToInbox,
    createCorrectionRecord,
    effectiveStreetRules,
    mergeCorrectionRecords,
    proposeStreetCorrection,
    removeStreetCorrectionRules,
    streetDecisionForAddress,
    parseCorrectionRecord,
    savedAddressSuggestions,
} = globalThis.FMRAddressCorrections;
const {
    completeActivePlanStop,
    readRouteHistory,
    remapRouteStopIds,
    replaceRoute,
    setRouteOptimizationStatus,
    stageWorkbookRoute,
    startPendingRoute,
    summarizeRouteExpectedPay,
    workbookRouteRelation,
    writeRouteHistory,
} = globalThis.FMRRouteHistory;
const {
    buildWorkbookRouteOrder,
    workbookOrderIdCount,
} = globalThis.FMRRouteOrder;
const {
    createLatestDriveSaveQueue,
    currentDriveToken,
    loadAddressCorrectionsFromDrive,
    loadAddressInboxFromDrive,
    loadBackupFromDrive,
    requestDriveToken,
    saveAddressCorrectionsToDrive,
    saveBackupToDrive,
    saveRouteOrderToDrive,
} = globalThis.FMRGoogleDrive;

// ============================================================================
// SECTION 2 — Utilities
// ============================================================================
function uid() {
    return (
        "job_" +
        Math.random().toString(16).slice(2) +
        "_" +
        Date.now().toString(16)
    );
}

function writeJobs(nextJobs) {
    // Once mounted, permanent address mutations must use the queue owner.
    if (typeof sharedAddressController !== "undefined" && sharedAddressController) {
        throw Error("Use the shared address save path. Local work was kept.");
    }
    jobs = writeStops(localStorage, nextJobs);
    return jobs;
}

async function saveSharedStopList(nextJobs, expectedJobs = jobs, { resumeAfter = true } = {}) {
    if (!sharedAddressController) return writeJobs(nextJobs);
    await sharedAddressController.saveStops(nextJobs, expectedJobs);
    if (resumeAfter) void sharedAddressController.resume().catch(() => {
        if (els.googleDriveStatus) els.googleDriveStatus.textContent = "Shared save pending. Local work is kept.";
    });
    return jobs;
}

function blockSharedAddressDeletion() {
    if (!sharedAddressController) return false;
    alert("Shared address removal requires review of route and manual-work references. No addresses were deleted.");
    return true;
}

function toNumberOrNull(v) {
    const s = (v ?? "").toString().trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
}

function isValidCoordinatePair(latitude, longitude) {
    return (
        latitude !== null &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude !== null &&
        longitude >= -180 &&
        longitude <= 180
    );
}

// ============================================================================
// SECTION 4 — CSV Parsing + Import
// ============================================================================
function parseCsvLine(line) {
    // Handles commas inside quotes
    const out = [];
    let cur = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];

        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                // escaped quote
                cur += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
            continue;
        }

        if (ch === "," && !inQuotes) {
            out.push(cur);
            cur = "";
            continue;
        }

        cur += ch;
    }

    out.push(cur);
    return out.map((s) => s.trim());
}

function parseCsvText(csvText) {
    const lines = (csvText || "").split(/\r?\n/).map((l) => l.trimEnd());
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    if (nonEmpty.length === 0) return { headers: [], rows: [] };

    const headers = parseCsvLine(nonEmpty[0]).map((h) => h.trim());
    const rows = [];

    for (let i = 1; i < nonEmpty.length; i++) {
        const cols = parseCsvLine(nonEmpty[i]);
        const row = {};
        for (let c = 0; c < headers.length; c++) {
            row[headers[c]] = cols[c] ?? "";
        }
        rows.push(row);
    }

    return { headers, rows };
}

function pickFirst(row, keys) {
    for (const k of keys) {
        if (row[k] != null && String(row[k]).trim() !== "")
            return String(row[k]).trim();
    }
    return "";
}

function buildAddressFromRow(row) {
    const a1 = pickFirst(row, ["MappingAddress1", "Address1", "Address"]);
    const a2 = pickFirst(row, ["MappingAddress2", "Address2"]);
    const city = pickFirst(row, ["MappingCity", "City"]);
    const state = pickFirst(row, ["MappingState", "State"]);
    const zip = pickFirst(row, ["MappingZip", "Zip"]);

    const parts = [];
    if (a1) parts.push(a1);
    if (a2) parts.push(a2);

    const cityStateZip = [city, state, zip].filter(Boolean).join(" ");
    if (cityStateZip) parts.push(cityStateZip);

    return parts.join(", ").trim();
}

async function importJobsFromRows(rows) {
    // De-dupe by normalized physical address only.
    const existing = jobs.slice();
    const seen = new Set(existing.map((j) => addressKey(j.address)));

    let added = 0;

    for (const row of rows) {
        const label = pickFirst(row, [
            "Label",
            "label",
            "Client",
            "Company",
            "company",
            "client",
        ]);

        const address = normalizeAddress(buildAddressFromRow(row));
        if (!address) continue;

        const latRaw = pickFirst(row, ["Latitude", "Lat", "latitude"]);
        const lonRaw = pickFirst(row, ["Longitude", "Lon", "Lng", "longitude"]);

        const latitude = toNumberOrNull(latRaw);
        const longitude = toNumberOrNull(lonRaw);

        // keep only if BOTH exist
        const latOk = latitude != null;
        const lonOk = longitude != null;

        const coordLat = latOk && lonOk ? latitude : null;
        const coordLon = latOk && lonOk ? longitude : null;

        // Notes: keep existing Notes field or build from common columns
        const notesDirect = pickFirst(row, ["Notes", "notes", "Note", "note"]);
        const srcID = pickFirst(row, ["ID", "Id", "JobId", "jobId", "srcID"]);
        const order = pickFirst(row, ["Order", "order"]);
        const work = pickFirst(row, ["Work", "work", "Type", "type"]);

        let notes = notesDirect;
        if (!notes) {
            const parts = [];
            if (srcID) parts.push(`ID:${srcID}`);
            if (order) parts.push(`Order:${order}`);
            if (work) parts.push(`Work:${work}`);
            notes = parts.join(" | ");
        }

        const key = addressKey(address);
        if (seen.has(key)) continue;

        seen.add(key);

        const stop = normalizeStop({
            id: uid(),
            label,
            address,
            latitude: coordLat,
            longitude: coordLon,
            notes: notes || "",
        });
        if (stop) existing.push(stop);

        added++;
    }

    await saveSharedStopList(existing, jobs);
    renderAll();

    return added;
}

async function importJobsFromCsvText(csvText) {
    const parsed = parseCsvText(csvText);
    if (!parsed.rows.length) {
        alert("No rows found in CSV.");
        return;
    }
    try {
        const added = await importJobsFromRows(parsed.rows);
        alert(`Imported ${added} new addresses (de-duplicated by address).`);
    } catch (error) {
        alert(error?.message || "Import needs review. Saved work is kept.");
    }
}

// ============================================================================
// SECTION 5 — State
// ============================================================================
const initialRead = readStops(localStorage);
let jobs = initialRead.stops;
let home = readHome(localStorage);
let routeHistory = readRouteHistory(
    localStorage,
    new Set(jobs.map((job) => job.id)),
);
let activeRouteSlot = "google";
const optimizerFeedbackByRoute = { google: "", basic: "" };
let routeIds = routeHistory.google?.routeIds.slice() || [];
let editingJobId = null;
let routeEditReturnStopId = null;
let streetCorrectionRecord = createCorrectionRecord([], new Date(0));
let correctionWriteQueue = Promise.resolve();
let correctionObservedDigest = null;
let formPinStatus = "unverified";
let locationMap = null;
let locationMarker = null;
let homeLocationMap = null;
let homeLocationMarker = null;
let homeDraftLatitude = null;
let homeDraftLongitude = null;
let homeDraftPinStatus = "unverified";
let driveSaveRevision = 0;
let rollingBackupController = null;
let driveInboxSyncPromise = null;
let workbookInboxApplying = false;
let routeOrderSendPromise = null;
let googleInsertionBusy = false;
let pendingAssumedRouteLocation = null;
let pendingRemainingReplan = null;
let pendingBulkPins = null;
let appliedReplanOrigin = null;
let calculateRemainingGoogle = null;
const driveSaveQueue = createLatestDriveSaveQueue(saveBackupToDrive);
const NAVIGATION_PAUSE_STORAGE_KEY = "fmr_navigation_pause_v1";

function savedJobIds() {
    return new Set(jobs.map((job) => job.id));
}

// Device-local guard only; resume always reads the current Route History.
function readNavigationPauseState(history = readRouteHistory(localStorage, savedJobIds())) {
    let value = null;
    try {
        const raw = localStorage.getItem(NAVIGATION_PAUSE_STORAGE_KEY);
        value = raw ? JSON.parse(raw) : null;
    } catch { value = null; }
    const plan = history?.activePlan;
    const day = plan?.days?.find((item) => item.dayId === plan.activeDayId);
    const valid = Boolean(value?.version === 1 && value?.planId && value?.dayId &&
        plan && value.planId === plan.planId && value.dayId === plan.activeDayId &&
        day && (day.google?.routeIds?.length || day.basic?.routeIds?.length));
    if (!valid && value !== null) localStorage.removeItem(NAVIGATION_PAUSE_STORAGE_KEY);
    return valid ? value : null;
}

function navigationRoutePaused(history = routeHistory) {
    const current = readRouteHistory(localStorage, savedJobIds());
    return Boolean(readNavigationPauseState(current));
}

function clearNavigationPauseState() {
    localStorage.removeItem(NAVIGATION_PAUSE_STORAGE_KEY);
}

function renderNavigationPauseStatus() {
    if (!navigationRoutePaused()) return;
    if (els.routePauseControls) els.routePauseControls.open = true;
    if (!els.routeStatus) return;
    els.routeStatus.textContent =
        "Route paused. FRN cannot pause external Google Maps navigation; close it there if needed. Resume Route when ready.";
}

function pauseCurrentRoute() {
    const current = readRouteHistory(localStorage, savedJobIds());
    const plan = current.activePlan;
    if (!plan || !routeIds.length) {
        alert("There is no unfinished route to pause.");
        return;
    }
    localStorage.setItem(NAVIGATION_PAUSE_STORAGE_KEY, JSON.stringify({
        version: 1, planId: plan.planId, dayId: plan.activeDayId,
        pausedAt: new Date().toISOString(),
    }));
    routeHistory = current;
    if (els.routeStatus) els.routeStatus.textContent =
        "Route paused. FRN cannot pause external Google Maps navigation; close it there if needed. Resume Route when ready.";
    renderRouteList();
}

function resumeCurrentRoute() {
    const current = readRouteHistory(localStorage, savedJobIds());
    if (!readNavigationPauseState(current)) {
        alert("No paused unfinished route is available for this active Day.");
        renderRouteList();
        return;
    }
    clearNavigationPauseState();
    routeHistory = current;
    routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
    if (els.routeStatus) els.routeStatus.textContent =
        "Route resumed from the current unfinished route. Review the first stop before starting navigation.";
    renderRouteList();
}

function persistRouteSlot(slot, nextRouteIds, optimizationStatus = null, {publish=false}={}) {
    routeHistory = replaceRoute(
        routeHistory,
        slot,
        nextRouteIds,
        savedJobIds(),
        { fromHome: optimizationStatus === "basic_optimized" || optimizationStatus === "google_optimized" },
    );
    if (optimizationStatus) {
        routeHistory = setRouteOptimizationStatus(
            routeHistory,
            slot,
            optimizationStatus,
            savedJobIds(),
        );
    }
    routeHistory = writeRouteHistory(
        localStorage,
        routeHistory,
        savedJobIds(),
        {recordRouteSlot:publish},
    );
    if (activeRouteSlot === slot) {
        routeIds = routeHistory[slot]?.routeIds.slice() || [];
        if (els?.workbookRouteOrderStatus) {
            els.workbookRouteOrderStatus.textContent = "";
        }
    }
    if(publish){
        try { globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"route-slot"}); } catch { /* keep committed local work */ }
    }
}

function persistActiveRoute(optimizationStatus = null, options) {
    persistRouteSlot(activeRouteSlot, routeIds, optimizationStatus, options);
}

function markRouteManuallyChanged() {
    if (routeIds.length === 0) return "not_optimized";
    const status = routeHistory[activeRouteSlot]?.optimizationStatus;
    if (
        status === "basic_optimized" ||
        status === "google_optimized" ||
        status === "manually_changed"
    ) {
        return "manually_changed";
    }
    return null;
}

function reverseSelectedRoute() {
    if (routeIds.length < 2 || routeOrderSendPromise) return false;
    const previousRouteIds = routeIds.slice();
    routeIds = routeIds.slice().reverse();
    try {
        persistActiveRoute("manually_changed",{publish:true});
    } catch (error) {
        routeIds = previousRouteIds;
        renderRouteList();
        if (els.routeStatus) {
            els.routeStatus.textContent =
                error?.message || "Could not reverse the selected route.";
        }
        return false;
    }
    renderRouteList();
    if (els.routeStatus) {
        els.routeStatus.textContent =
            `${activeRouteSlot === "basic" ? "Basic Route" : "Google Route"} reversed — ${routeIds.length} stops.`;
    }
    return true;
}

function filterRoutesForSavedJobs() {
    routeHistory = writeRouteHistory(
        localStorage,
        routeHistory,
        savedJobIds(),
    );
    routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
}

function restoreRoutes(routes) {
    const restored = writeRouteHistory(localStorage, routes, savedJobIds());
    clearNavigationPauseState();
    routeHistory = restored;
    appliedReplanOrigin = null;
    activeRouteSlot = "google";
    routeIds = routeHistory.google?.routeIds.slice() || [];
}

function activateRouteSlot(slot) {
    activeRouteSlot = slot === "basic" ? "basic" : "google";
    routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
    renderJobsList();
    renderRouteList();
    renderRouteChoice();
}

// ============================================================================
// SECTION 6 — DOM
// ============================================================================
const els = {
    // page navigation
    pageMenu: document.getElementById("pageMenu"),
    appPages: document.querySelectorAll(".appPage"),

    // home
    homeForm: document.getElementById("homeForm"),
    homeAddress: document.getElementById("homeAddress"),
    homeStatus: document.getElementById("homeStatus"),
    homeAddressEditor: document.getElementById("homeAddressEditor"),
    findHomeLocation: document.getElementById("findHomeLocation"),
    homeLocationStatus: document.getElementById("homeLocationStatus"),
    homeLocationMap: document.getElementById("homeLocationMap"),

    // settings
    settingsForm: document.getElementById("settingsForm"),
    geoapifyKey: document.getElementById("geoapifyKey"),
    geoapifyKeyStatus: document.getElementById("geoapifyKeyStatus"),
    clearGeoapifyKey: document.getElementById("clearGeoapifyKey"),
    updateApp: document.getElementById("updateApp"),
    updateAppStatus: document.getElementById("updateAppStatus"),
    downloadBackup: document.getElementById("downloadBackup"),
    restoreBackup: document.getElementById("restoreBackup"),
    backupFile: document.getElementById("backupFile"),
    backupStatus: document.getElementById("backupStatus"),
    backupGoogleDrive: document.getElementById("backupGoogleDrive"),
    restoreGoogleDrive: document.getElementById("restoreGoogleDrive"),
    googleDriveStatus: document.getElementById("googleDriveStatus"),
    addressCorrectionStatus: document.getElementById("addressCorrectionStatus"),
    manageStreetCorrections: document.getElementById("manageStreetCorrections"),
    streetCorrectionManageStatus: document.getElementById("streetCorrectionManageStatus"),
    streetCorrectionManagePanel: document.getElementById("streetCorrectionManagePanel"),
    streetCorrectionRuleChoice: document.getElementById("streetCorrectionRuleChoice"),
    removeSelectedStreetCorrection: document.getElementById("removeSelectedStreetCorrection"),
    closeStreetCorrectionManage: document.getElementById("closeStreetCorrectionManage"),
    googleDriveInboxStatus: document.getElementById("googleDriveInboxStatus"),

    // import
    csvFile: document.getElementById("csvFile"),
    importCsvBtn: document.getElementById("importCsvBtn"),
    csvText: document.getElementById("csvText"),
    importCsvTextBtn: document.getElementById("importCsvTextBtn"),
    dropHint: document.getElementById("dropHint"),

    // address suggestions
    addressSuggestions: document.getElementById("addressSuggestions"),

    // job form
    jobForm: document.getElementById("jobForm"),
    address: document.getElementById("address"),
    label: document.getElementById("label"),
    latitude: document.getElementById("latitude"),
    longitude: document.getElementById("longitude"),
    notes: document.getElementById("notes"),
    findLocation: document.getElementById("findLocation"),
    locationPreview: document.getElementById("locationPreview"),
    locationStatus: document.getElementById("locationStatus"),
    locationMap: document.getElementById("locationMap"),

    // lists
    jobList: document.getElementById("jobList"),
    addressSearch: document.getElementById("addressSearch"),
    addressSourceFilter: document.getElementById("addressSourceFilter"),
    addressTownFilter: document.getElementById("addressTownFilter"),
    addressCountyFilter: document.getElementById("addressCountyFilter"),
    addressPinFilter: document.getElementById("addressPinFilter"),
    addressFilterCount: document.getElementById("addressFilterCount"),
    routeList: document.getElementById("routeList"),
    reverseRoute: document.getElementById("reverseRoute"),
    routeChoice: document.getElementById("routeChoice"),
    googleInsertStopSearch: document.getElementById("googleInsertStopSearch"),
    googleInsertStopCity: document.getElementById("googleInsertStopCity"),
    googleInsertStopCounty: document.getElementById("googleInsertStopCounty"),
    googleInsertStopChoice: document.getElementById("googleInsertStopChoice"),
    googleInsertStop: document.getElementById("googleInsertStop"),
    manualRouteNewAddress: document.getElementById("manualRouteNewAddress"),
    manualRouteAddressDialog: document.getElementById("manualRouteAddressDialog"),
    manualRouteAddressFormHost: document.getElementById("manualRouteAddressFormHost"),
    manualRouteAddressCancel: document.getElementById("manualRouteAddressCancel"),
    manualRouteInsertionStatus: document.getElementById("manualRouteInsertionStatus"),
    routePage: document.getElementById("routePage"),
    checkWorkbookRoute: document.getElementById("checkWorkbookRoute"),
    workbookRouteCheckStatus: document.getElementById("workbookRouteCheckStatus"),
    routeOptimizationStatus: document.getElementById(
        "routeOptimizationStatus",
    ),
    routePaySummary: document.getElementById("routePaySummary"),
    sendRouteOrder: document.getElementById("sendRouteOrder"),
    workbookRouteOrderStatus: document.getElementById(
        "workbookRouteOrderStatus",
    ),
    newRouteAvailable: document.getElementById("newRouteAvailable"),
    newRouteAvailableStatus: document.getElementById(
        "newRouteAvailableStatus",
    ),
    pendingWorkbookSelections: document.getElementById("pendingWorkbookSelections"),
    pendingWorkbookStopChoices: document.getElementById("pendingWorkbookStopChoices"),
    startNewRoute: document.getElementById("startNewRoute"),
    routeStatus: document.getElementById("routeStatus"),
    routeOptimizeFeedback: document.getElementById("routeOptimizeFeedback"),
    routeMapLinks: document.getElementById("routeMapLinks"),
    clearRoute: document.getElementById("clearRoute"),
    startRouteNavigation: document.getElementById("startRouteNavigation"),
    pauseRoute: document.getElementById("pauseRoute"),
    routePauseControls: document.getElementById("routePauseControls"),
    resumeRoute: document.getElementById("resumeRoute"),
    completeAndNavigateNext: document.getElementById(
        "completeAndNavigateNext",
    ),
    assumedRouteLocationStatus: document.getElementById("assumedRouteLocationStatus"),
    assumedRouteLocationDialog: document.getElementById("assumedRouteLocationDialog"),
    assumedRouteLocationAddress: document.getElementById("assumedRouteLocationAddress"),
    assumedRouteLocationDescription: document.getElementById("assumedRouteLocationDescription"),
    assumedRouteLocationContinue: document.getElementById("assumedRouteLocationContinue"),
    assumedRouteLocationCancel: document.getElementById("assumedRouteLocationCancel"),

    // actions
    optimizeRoute: document.getElementById("optimizeRoute"),
    exportRoute: document.getElementById("exportRoute"),
};

function showPage(pageName) {
    const validPages = new Set([
        "home",
        "addresses",
        "import",
        "route",
        "settings",
    ]);
    const nextPage = validPages.has(pageName) ? pageName : "home";

    els.appPages.forEach((page) => {
        page.hidden = page.dataset.page !== nextPage;
    });

    if (els.pageMenu) {
        els.pageMenu.value = nextPage;
    }

    window.scrollTo({ top: 0, behavior: "instant" });
}

// ============================================================================
// SECTION 7 — Selection Controls (Select All / Clear / Delete Selected)
//  - Select All: adds filtered jobs to the routeIds selection
//  - Clear: clears routeIds only (does not delete jobs)
//  - Delete Selected: deletes jobs currently selected (checked) with confirmation,
//    then clears routeIds
// ============================================================================
async function clearRouteSelection() {
    try {
        const cleared=await clearEntireLocalRoutePlan(true);
        if(cleared&&sharedAddressController&&!globalThis.FMRLocalWorkWriterGate)
            void (sharedAddressController.resumeFresh?.()??sharedAddressController.resume()).catch(()=>{});
        return cleared;
    } catch(error) { alert(error.message); return false; }
}

function clearLocalRouteSelection() {
    globalThis.FMRLocalWorkWriterGate?.markLocalOnly();
    routeIds = [];
    persistActiveRoute("not_optimized");
    renderJobsList();
    renderRouteList();
    if (els.routeStatus) {
        els.routeStatus.textContent =
            "Route cleared. Saved addresses were kept.";
    }
}

function deleteAllAddresses() {
    if (sharedAddressController) {openAddressDeletion(jobs.map(j=>j.id));return;}
    if (globalThis.FMRDeviceRecovery?.sharedManaged(localStorage)) {
        alert("Shared synchronization is not ready. Connect before deleting.");return;
    }
    if (jobs.length === 0) {
        alert("No saved addresses to delete.");
        return;
    }

    const ok = confirm(
        `Delete all ${jobs.length} saved address(es) from this app? ` +
            "This clears Build Route but does not delete workbook or Google Doc history. " +
            "Restore a backup or import the jobs again to bring them back.",
    );
    if (!ok) return;

    jobs = [];
    routeIds = [];
    routeHistory = { google: null, basic: null, pending: null };
    routeHistory = writeRouteHistory(
        localStorage,
        routeHistory,
        savedJobIds(),
    );
    activeRouteSlot = "google";
    editingJobId = null;
    writeJobs(jobs);
    resetForm();
    renderAll();
    if (els.routeStatus) {
        els.routeStatus.textContent =
            "All saved addresses were deleted from this app.";
    }
}

function deleteSelectedJobs() {
    if (!sharedAddressController && globalThis.FMRDeviceRecovery?.sharedManaged(localStorage)) {
        alert("Shared synchronization is not ready. Connect before deleting.");return;
    }
    if (sharedAddressController) {
        if (!addressCleanupMode && !routeIds.length) {
            toggleAddressCleanupMode();
            return;
        }
        openAddressDeletion(addressCleanupMode ? [...addressCleanupSelected] : routeIds.slice());
        return;
    }
    if (blockSharedAddressDeletion()) return;
    if (routeIds.length === 0) {
        alert("No addresses selected to delete.");
        return;
    }

    const ok = confirm(
        `Delete ${routeIds.length} selected address(es)? This cannot be undone.`,
    );
    if (!ok) return;

    const selectedSet = new Set(routeIds);

    // If editing one of the selected, exit edit mode first
    if (editingJobId && selectedSet.has(editingJobId)) {
        editingJobId = null;
        if (els.jobForm) els.jobForm.reset();
    }

    // Delete from jobs
    jobs = jobs.filter((j) => !selectedSet.has(j.id));

    // Clear route selection
    routeIds = [];

    writeJobs(jobs);
    persistActiveRoute("not_optimized");
    filterRoutesForSavedJobs();
    renderAll();
}

const ADDRESS_DELETE_LIMIT = 5000;
const ADDRESS_DELETE_BATCH = 100;
let addressCleanupMode = false;
const addressCleanupSelected = new Set();
let pendingAddressDeletion = null;

function updateCleanupControls() {
    const toggle = document.getElementById("addressCleanupToggle");
    if (!toggle) return;
    toggle.hidden = !sharedAddressController;
    toggle.textContent = addressCleanupMode ? "Back to route selection" : "Select for deletion";
    toggle.setAttribute("aria-pressed", String(addressCleanupMode));
    const clear = document.getElementById("addressSelectionClear");
    const selectAll = document.getElementById("addressSelectionAll");
    if (selectAll) selectAll.textContent = addressCleanupMode ? "Select all shown for deletion" : "Add all shown to route";
    const all = document.getElementById("addressDeleteAll");
    if (clear) clear.textContent = addressCleanupMode ? "Clear Selection" : "Clear Route";
    if (all) all.hidden = false;
    const status = document.getElementById("addressCleanupStatus");
    if (status) status.textContent = addressCleanupMode
        ? "Cleanup mode: " + addressCleanupSelected.size + " selected (up to " + ADDRESS_DELETE_LIMIT + "). Route selections are unchanged."
        : "";
}

function toggleAddressCleanupMode() {
    if (!sharedAddressController || pendingAddressDeletion) return;
    addressCleanupMode = !addressCleanupMode;
    if (!addressCleanupMode) addressCleanupSelected.clear();
    updateCleanupControls();
    renderJobsList();
}

function addressDeletionReview(stop) {
    const gigs=readGigs(localStorage).filter(g=>g.stopId===stop.id);
    const history=readRouteHistory(localStorage);
    const reasons=[];
    const routed=currentProtectedRouteIds(history).has(stop.id);
    if(routed){
        const locations=[];
        if(routeIds.includes(stop.id))locations.push("current route selection");
        const add=(snapshot,label)=>{
            if(!snapshot?.routeIds.includes(stop.id))return;
            const orders=snapshot.orderIdsByStopId?.[stop.id]||[];
            const gigIds=snapshot.gigIdsByStopId?.[stop.id]||[];
            locations.push(label+" stop "+(snapshot.routeIds.indexOf(stop.id)+1)+
                (orders.length?" (Order IDs: "+orders.join(", ")+")":"")+
                (gigIds.length?" (Gig IDs: "+gigIds.join(", ")+")":""));
        };
        for(const slot of ["google","basic","pending"])add(history[slot],slot==="pending"?"pending workbook route":slot+" route");
        for(const [i,day] of (history.activePlan?.days||[]).entries()){
            add(day.google,"Day "+(i+1)+" Google");add(day.basic,"Day "+(i+1)+" Basic");
        }
        for(const item of history.activePlan?.workItems||[])if(item.stopId===stop.id)
            locations.push("retained "+(item.kind==="gig"?"Gig ID":"Order ID")+" "+item.workItemId);
        if((history.activePlan?.standaloneStops||[]).some(item=>item.stopId===stop.id))
            locations.push("retained standalone stop");
        reasons.push("Exact saved record is in "+(locations.join("; ")||"a saved route or Day")+". Deleting it removes only this record from the local route plan.");
    }
    if(gigs.length)reasons.push("Also delete "+gigs.length+" attached manual gig"+(gigs.length===1?"":"s")+": "+
        gigs.map(g=>g.source+(g.workOrderId?" / "+g.workOrderId:"")+
            (g.completedDate?" (completed "+g.completedDate+")":g.dueDate?" (due "+g.dueDate+")":"")).join("; ")+".");
    return {kind:routed?"route":"ready",reason:reasons.join(" ")||"Ready to delete.",gigs};
}

function currentDeletionReview(row) {
    const stop=jobs.find(j=>j.id===row.stop.id);
    const stored=readStops(localStorage).stops.find(j=>j.id===row.stop.id);
    if (JSON.stringify(stop)!==JSON.stringify(row.stop) || JSON.stringify(stored)!==JSON.stringify(row.stop))
        return {kind:"protected",reason:"Saved address changed during review. Select it again to delete."};
    return addressDeletionReview(stop);
}

function deletionElement(id) { return document.getElementById(id); }
function openAddressDeletion(ids) {
    if (pendingAddressDeletion) return;
    const reason=routeProjectionBusyReason();
    if (reason) { alert(reason); return; }
    if (globalThis.navigator?.onLine===false || !sharedAddressController) {
        alert("Connect and synchronize before deleting shared addresses.");return;
    }
    const unique=[...new Set(ids)];
    if (!unique.length) {alert("Select addresses to delete first.");return;}
    if (unique.length>ADDRESS_DELETE_LIMIT) {alert("Review up to "+ADDRESS_DELETE_LIMIT+" addresses at a time.");return;}
    const rows=unique.map(id=>jobs.find(j=>j.id===id)).filter(Boolean)
        .map(stop=>({stop:JSON.parse(JSON.stringify(stop)),review:addressDeletionReview(stop),status:"waiting"}));
    if (!rows.length) {alert("Those saved addresses are no longer available.");return;}
    const state={rows,stage:"summary",running:false,halted:false,message:"",
        routeBasis:JSON.stringify(readRouteHistory(localStorage)),
        routeSelectionBasis:JSON.stringify(routeIds),routeRemoved:0,gigsRemoved:0};
    pendingAddressDeletion=state;
    renderAddressDeletion(state);
    deletionElement("addressDeleteDialog").showModal();
}
function closeAddressDeletion() {
    if (pendingAddressDeletion?.running) return;
    pendingAddressDeletion=null;
    const dialog=deletionElement("addressDeleteDialog");
    if (dialog?.open) dialog.close();
    renderJobsList();
}
function deletionButton(parent,label,handler,disabled=false) {
    const button=document.createElement("button");
    button.type="button";button.className="btn btnSmall";button.textContent=label;
    button.disabled=disabled;button.addEventListener("click",handler);parent.appendChild(button);
}
function deletionRow(parent,row) {
    const line=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("p");
    title.textContent=row.stop.address;line.appendChild(title);
    detail.className="tiny";
    detail.textContent=(row.status==="deleted"?"Deleted":row.status==="skipped"?"Kept — "+row.review.reason:row.review.reason)
        +(row.removedGigs?" "+row.removedGigs+" attached gig"+(row.removedGigs===1?"":"s")+" deleted on this device.":"");
    line.appendChild(detail);parent.appendChild(line);
}
function renderAddressDeletion(state) {
    if(pendingAddressDeletion!==state)return;
    const summary=deletionElement("addressDeleteSummary"),list=deletionElement("addressDeleteRows"),actions=deletionElement("addressDeleteActions");
    list.textContent="";actions.textContent="";
    const waiting=state.rows.filter(r=>r.status==="waiting");
    const ready=waiting.filter(r=>r.review.kind==="ready"||r.review.kind==="route");
    const routed=ready.filter(r=>r.review.kind==="route");
    const gigCount=ready.reduce((n,row)=>n+(row.review.gigs?.length||0),0);
    const count=status=>state.rows.filter(r=>r.status===status).length;
    summary.textContent=state.rows.length+" selected · "+count("deleted")+" deleted · "+count("skipped")+" kept · "+count("unconfirmed")+" unconfirmed · "+waiting.length+" remaining";
    deletionElement("addressDeleteProgress").textContent=state.message;
    if(state.stage==="summary"){
        const counts=document.createElement("p");
        counts.textContent=ready.length+" saved addresses and "+gigCount+" attached manual gig"+(gigCount===1?"":"s")+" to delete. Work Library properties, recurring schedules and existing workbook records are unaffected."
            +(routed.length?" "+routed.length+" selected addresses will also be removed from this device's route plan (including their Day and work references).":"")
            +(routed.length||gigCount?(typeof globalThis.FMRLocalWorkWriterGate?.prepareAddressDeletion==="function"?
                " Local work is removed only after the shared deletion is confirmed.":
                " Local gig and route removals happen before shared address deletion and remain removed if sync fails."):"");
        list.appendChild(counts);
    }
    state.rows.forEach(row=>deletionRow(list,row));
    if(state.running){deletionButton(actions,"Deleting…",closeAddressDeletion,true);return;}
    if(state.stage==="summary"){
        deletionButton(actions,"Cancel",closeAddressDeletion);
        deletionButton(actions,"Delete "+ready.length+(ready.length===1?" address":" addresses")+
            (gigCount?" & "+gigCount+" gig"+(gigCount===1?"":"s"):routed.length?" & remove route references":""),()=>void runAddressDeletion(state),!ready.length);
        return;
    }
    deletionButton(actions,"Done",closeAddressDeletion);
}
async function runAddressDeletion(state) {
    if(pendingAddressDeletion!==state||state.running||state.stage!=="summary")return;
    state.running=true;state.stage="processing";state.message="Deleting selected addresses…";renderAddressDeletion(state);
    let attempted=[];
    try{
        const busy=routeProjectionBusyReason();if(busy)throw Error(busy);
        // Recheck every originally approved ready row before dispatch. A
        // changed or previously protected row is never silently included.
        const eligible=[];
        const controller=sharedAddressController;
        if(typeof controller.inspect==="function"&&(await controller.inspect()).length)
            throw Error("A prior shared operation needs synchronization review first.");
        const resume=()=>typeof controller.resumeAddresses==="function"?controller.resumeAddresses():controller.resume();
        for(const row of state.rows){
            const latest=currentDeletionReview(row);
            if(!["ready","route"].includes(row.review.kind)||latest.kind!==row.review.kind||
                JSON.stringify(latest)!==JSON.stringify(row.review)){
                row.review={...latest,reason:latest.kind==="protected"?latest.reason:"Address or route references changed. Select it again."};
                row.status="skipped";continue;
            }
            eligible.push(row);
        }
        for(let offset=0;offset<eligible.length;offset+=ADDRESS_DELETE_BATCH){
            const chunk=[];
            for(const row of eligible.slice(offset,offset+ADDRESS_DELETE_BATCH)){
                const latest=currentDeletionReview(row);
                // Earlier approved chunks can shift route positions. The
                // exact route basis below detects any outside route changes.
                if(!["ready","route"].includes(latest.kind)||latest.kind!==row.review.kind||
                    JSON.stringify(latest.gigs)!==JSON.stringify(row.review.gigs)){
                    row.review={...latest,reason:latest.kind==="protected"?latest.reason:"Address or route references changed. Select it again."};
                    row.status="skipped";
                }else chunk.push(row);
            }
            if(!chunk.length)continue;
            if(routeProjectionBusyReason())throw Error("Finish the current route or address operation.");
            // Route detachment is explicitly included in the one confirmation.
            // Only approved exact IDs are removed, never the entire plan.
            const work=globalThis.FMRManualGigs;
            const gigEntries=rows=>rows.map(row=>({stopId:row.stop.id,gigs:row.review.gigs||[]}));
            const withGigs=chunk.filter(row=>row.review.gigs?.length);
            if(withGigs.length){
                try {
                    if(!work || typeof work.verifyAddressDeletionGigs!=="function" ||
                        typeof work.removeReviewedAddressGigs!=="function")throw Error("Manual gig owner unavailable.");
                    work.verifyAddressDeletionGigs(gigEntries(withGigs));
                }catch(error){
                    for(const row of withGigs){
                        row.status="skipped";row.review={kind:"protected",reason:error?.message||"Attached gigs need fresh review."};
                    }
                }
            }
            const routed=chunk.filter(row=>row.status==="waiting"&&row.review.kind==="route");
            const gate=globalThis.FMRLocalWorkWriterGate;
            if(typeof gate?.prepareAddressDeletion==="function"){
                // The existing journal binds the exact review to the queued
                // operation before any route or gig data is removed.
                const before=readRouteHistory(localStorage);
                if(JSON.stringify(before)!==state.routeBasis||JSON.stringify(routeIds)!==state.routeSelectionBasis)
                    throw Error("Route changed during review. Select it again.");
                const approved=chunk.filter(row=>row.status==="waiting");
                if(!approved.length)continue;
                work.verifyAddressDeletionGigs(gigEntries(approved));
                const evidence=gate.readAddressDeletionWork();
                attempted=approved;
                if(await controller.deleteStops(approved.map(r=>r.stop),evidence)!==true)
                    throw Error("Deletion was not queued.");
                const result=await resume();
                const remaining=new Set(readStops(localStorage).stops.map(s=>s.id));
                for(const row of approved)if(!remaining.has(row.stop.id)){
                    row.status="deleted";addressCleanupSelected.delete(row.stop.id);
                    row.removedGigs=row.review.gigs?.length??0;
                    state.gigsRemoved+=row.removedGigs;
                    if(row.review.kind==="route")state.routeRemoved++;
                }
                state.routeBasis=JSON.stringify(readRouteHistory(localStorage));
                state.routeSelectionBasis=JSON.stringify(routeIds);
                globalThis.FMRAddressFilters.savePinReviewHistory(localStorage,jobs);
                if(approved.some(r=>r.status!=="deleted")||!result||result.paused||result.pending||
                    ["paused","pending"].includes(result.status))
                    throw Error("Shared deletion needs synchronization review"+(result?.code?" ("+result.code+")":"")+".");
                attempted=[];continue;
            }
            if(routed.length){
                const before=readRouteHistory(localStorage);
                if(JSON.stringify(before)!==state.routeBasis||JSON.stringify(routeIds)!==state.routeSelectionBasis||
                    JSON.stringify(routeIds)!==JSON.stringify(before[activeRouteSlot]?.routeIds||[])){
                    for(const row of routed){
                        row.status="skipped";row.review={kind:"protected",reason:"Route changed during review. Select it again."};
                    }
                }else{
                    const ids=routed.map(row=>row.stop.id);
                    const next=globalThis.FMRRouteWorkClear.removeSelectedStops(before,ids);
                    routeHistory=writeRouteHistory(localStorage,next);
                    routeIds=routeHistory[activeRouteSlot]?.routeIds.slice()||[];
                    state.routeBasis=JSON.stringify(readRouteHistory(localStorage));
                    state.routeSelectionBasis=JSON.stringify(routeIds);
                    state.routeRemoved+=ids.length;
                    renderJobsList();renderRouteList();renderRouteChoice();
                    for(const row of routed){
                        const latest=currentDeletionReview(row);
                        if(latest.kind!=="ready"||JSON.stringify(latest.gigs)!==JSON.stringify(row.review.gigs)){
                            row.status="skipped";row.review={...latest,reason:"Route or attached gig records changed. Select it again."};
                        }
                    }
                }
            }
            const approved=chunk.filter(row=>row.status==="waiting");
            if(!approved.length)continue;
            const attached=approved.filter(row=>row.review.gigs?.length);
            if(attached.length){
                // The same confirmation authorizes these exact local
                // occurrences. A failed shared save must not conceal them.
                const expected=attached.reduce((n,row)=>n+row.review.gigs.length,0);
                const removed=work.removeReviewedAddressGigs(gigEntries(attached));
                if(removed!==expected)throw Error("Local gig removal count could not be verified.");
                state.gigsRemoved+=removed;
                for(const row of attached)row.removedGigs=row.review.gigs.length;
                renderJobsList();renderRouteList();renderRouteChoice();
            }
            attempted=approved;
            if(await controller.deleteStops(approved.map(r=>r.stop))!==true)throw Error("Deletion was not queued.");
            const result=await resume();
            const remaining=new Set([...jobs,...readStops(localStorage).stops].map(s=>s.id));
            for(const row of approved)if(!remaining.has(row.stop.id)){
                row.status="deleted";addressCleanupSelected.delete(row.stop.id);
            }
            globalThis.FMRAddressFilters.savePinReviewHistory(localStorage,jobs);
            if(approved.some(r=>r.status!=="deleted")||!result||result.paused||result.pending||["paused","pending"].includes(result.status))
                throw Error("Shared deletion needs synchronization review"+(result?.code?" ("+result.code+")":"")+".");
            attempted=[];
        }
        state.message="Deletion finished. Any changed records were kept. No properties were archived.";
    }catch(error){
        state.halted=true;
        for(const row of attempted)if(row.status!=="deleted"){
            row.status="unconfirmed";row.review={kind:"protected",reason:"Deletion not confirmed. Check Sync now before retrying."};
        }
        state.message=(error?.message||"Deletion not confirmed.")+" No further changes attempted.";
    }finally{
        if(state.gigsRemoved)state.message+=" "+state.gigsRemoved+" attached manual gig"+(state.gigsRemoved===1?"":"s")+" deleted on this device.";
        if(state.routeRemoved)state.message+=" "+state.routeRemoved+" selected addresses were detached from this device's route plan.";
        state.running=false;state.stage="finished";renderAddressDeletion(state);updateCleanupControls();
    }
}

function ensureSelectionControls() {
    if (!els.jobList) return;

    // Single-instance guard
    if (document.getElementById("fmrSelectionControls")) return;

    const wrap = document.createElement("div");
    wrap.id = "fmrSelectionControls";
    wrap.style.display = "flex";
    wrap.style.gap = "10px";
    wrap.style.alignItems = "center";
    wrap.style.margin = "10px 0";

    const btnSelectAll = document.createElement("button");
    btnSelectAll.type = "button";
    btnSelectAll.id = "addressSelectionAll";
    btnSelectAll.textContent = "Add all shown to route";

    const btnClear = document.createElement("button");
    btnClear.type = "button";
    btnClear.textContent = "Clear Route";
    btnClear.id = "addressSelectionClear";
    const cleanupToggle = document.createElement("button");
    cleanupToggle.type = "button";
    cleanupToggle.id = "addressCleanupToggle";
    cleanupToggle.textContent = "Select for deletion";
    cleanupToggle.hidden = !sharedAddressController;
    cleanupToggle.addEventListener("click", toggleAddressCleanupMode);

    // NEW: Delete button beside Clear
    const btnDeleteSelected = document.createElement("button");
    btnDeleteSelected.type = "button";
    btnDeleteSelected.textContent = "Delete Selected";

    const btnDeleteAll = document.createElement("button");
    btnDeleteAll.type = "button";
    btnDeleteAll.textContent = "Delete All Addresses";
    btnDeleteAll.id = "addressDeleteAll";

    wrap.style.flexWrap = "wrap";
    wrap.appendChild(cleanupToggle);
    wrap.appendChild(btnSelectAll);
    wrap.appendChild(btnClear);
    wrap.appendChild(btnDeleteSelected);
    wrap.appendChild(btnDeleteAll);

    // Insert controls right above the job list
    const parent = els.jobList.parentNode;
    if (parent) {
        const manage = document.createElement("details");
        manage.className = "frnDisclosure";
        const summary = document.createElement("summary");
        summary.textContent = "Manage Addresses";
        const description = document.createElement("span");
        description.className = "frnDisclosureDescription";
        description.textContent = "Add addresses to the route, clear the route or delete saved addresses.";
        summary.appendChild(description);
        manage.appendChild(summary);
        manage.appendChild(wrap);
        parent.insertBefore(manage, els.jobList);
    }

    // Select All = only filtered jobs
    btnSelectAll.addEventListener("click", () => {
        const filtered = getFilteredJobs();
        if (addressCleanupMode) {
            for (const job of filtered) {
                if (addressCleanupSelected.size >= ADDRESS_DELETE_LIMIT) break;
                addressCleanupSelected.add(job.id);
            }
            renderJobsList();
            updateCleanupControls();
            return;
        }
        const set = new Set(routeIds);
        for (const j of filtered) set.add(j.id);
        const selectionChanged = set.size !== routeIds.length;
        routeIds = Array.from(set);
        persistActiveRoute(
            selectionChanged ? markRouteManuallyChanged() : null,
            {publish:selectionChanged},
        );
        renderJobsList();
        renderRouteList();
    });

    // Clear Route = clear route selection only
    btnClear.addEventListener("click", () => {
        if (addressCleanupMode) {
            addressCleanupSelected.clear();
            renderJobsList();
            updateCleanupControls();
        } else clearRouteSelection();
    });

    // Delete Selected = delete checked jobs + clear route (confirmed)
    btnDeleteSelected.addEventListener("click", () => {
        deleteSelectedJobs();
    });

    btnDeleteAll.addEventListener("click", deleteAllAddresses);
    deletionElement("addressDeleteDialog")?.addEventListener("cancel",event=>{
        event.preventDefault();
        closeAddressDeletion();
    });
}

// ============================================================================
// SECTION 8 — Rendering
// ============================================================================
function updateAddressFilterOptions(select, options, allLabel) {
    if (!select) return;
    const previous = select.value || "All";
    const choices = options.map((value) => ({
        value,
        label: value === "All" ? allLabel : value,
    }));
    const current = Array.from(select.options).map((option) => option.value);
    if (
        choices.length !== current.length ||
        choices.some((choice, index) => choice.value !== current[index])
    ) {
        select.replaceChildren();
        for (const choice of choices) {
            const option = document.createElement("option");
            option.value = choice.value;
            option.textContent = choice.label;
            select.appendChild(option);
        }
    }
    select.value = choices.some((choice) => choice.value === previous)
        ? previous
        : "All";
}

function getFilteredAddressRows() {
    const filters = globalThis.FMRAddressFilters;
    const rows = filters.describeStops(jobs, readGigs(localStorage, savedJobIds()),
        filters.readPinReviewHistory(localStorage, jobs));
    const options = filters.availableFilters(rows);
    updateAddressFilterOptions(
        els.addressSourceFilter,
        options.sources,
        "All companies / sources",
    );
    updateAddressFilterOptions(
        els.addressTownFilter,
        ["All", ...options.towns],
        "All cities",
    );
    updateAddressFilterOptions(
        els.addressCountyFilter,
        ["All", ...options.counties],
        "All counties",
    );
    return filters.filterRows(rows, {
        query: els.addressSearch?.value || "",
        source: els.addressSourceFilter?.value || "All",
        town: els.addressTownFilter?.value || "All",
        county: els.addressCountyFilter?.value || "All",
        pin: els.addressPinFilter?.value || "All",
    });
}

function getFilteredJobs() {
    return getFilteredAddressRows().map((row) => row.stop);
}

function formatJobLine(job) {
    const label = job.label ? `${job.label} — ` : "";
    const addr = job.address || "";
    const notesRaw = String(job.notes || "").trim();
    const notes = notesRaw ? ` | Notes: ${notesRaw}` : "";
    return `${label}${addr}${notes}`;
}

function routeDisplaySource(job) {
    const source = String(job?.source || "").trim().toUpperCase();
    if (source === "DCFS" || source === "GIS") return source;

    const searchable = [job?.label, job?.notes]
        .filter(Boolean)
        .join(" ")
        .toUpperCase();

    if (/\bDCFS\b/.test(searchable)) return "DCFS";
    if (/\bGIS\b/.test(searchable)) return "GIS";
    return "";
}

function formatRouteStopLine(job, index) {
    const stopNumber = String(index + 1).padStart(2, "0");
    const source = routeDisplaySource(job);
    const address = String(job?.address || "").trim();
    return [stopNumber, source, address].filter(Boolean).join(" — ");
}

function selectedRouteJobs() {
    return routeIds
        .map((id) => jobs.find((job) => job.id === id))
        .filter(Boolean);
}

function moneyText(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function renderRoutePaySummary() {
    if (!els.routePaySummary) return;
    const routeName =
        activeRouteSlot === "basic" ? "Basic Route" : "Google Route";
    const manualGigs = readGigs(localStorage, savedJobIds());
    const summary = summarizeRouteExpectedPay(
        routeHistory[activeRouteSlot],
        manualGigs,
    );

    if (!summary.hasRepresentedWork) {
        els.routePaySummary.textContent =
            `${routeName} expected pay: no InspectorADE or manual gig pay attached.`;
        return;
    }

    const parts = [
        `InspectorADE ${moneyText(summary.inspectorAdeExpectedPay)}`,
        `Manual gigs ${moneyText(summary.manualGigExpectedPay)}`,
        `Total known ${moneyText(summary.totalKnownExpectedPay)}`,
    ];
    if (summary.payIncomplete) parts.push("Pay incomplete");
    els.routePaySummary.textContent = parts.join(" • ");
}

function mapSectionStopIds(section, currentHome, currentRouteIds) {
    const activeIds = new Set(currentRouteIds);
    const sectionIds = [];
    // Each map's origin is either Home or the previous map's final stop.
    // Only its waypoints and destination belong to this map's completion.
    for (const stop of [...section.waypoints, section.destination]) {
        if (stop === currentHome || !stop?.id || !activeIds.has(stop.id)) continue;
        if (!sectionIds.includes(stop.id)) sectionIds.push(stop.id);
    }
    return sectionIds;
}

function markGoogleMapSectionComplete(sectionNumber, sectionStopIds, expected) {
    if (!sectionStopIds.length) return;
    if (routeOrderSendPromise) {
        alert("A workbook route send is in progress. No map was completed.");
        return;
    }

    const validIds = savedJobIds();
    const latest = readRouteHistory(localStorage, validIds);
    const plan = latest.activePlan;
    const currentIds = latest[expected.slot]?.routeIds || [];
    if (
        !plan ||
        plan.planId !== expected.planId ||
        plan.revision !== expected.planRevision ||
        plan.activeDayId !== expected.dayId ||
        activeRouteSlot !== expected.slot ||
        JSON.stringify(currentIds) !== JSON.stringify(expected.routeIds) ||
        sectionStopIds.some((id) => !currentIds.includes(id))
    ) {
        alert("The route changed. Review the refreshed maps before marking one complete.");
        renderRouteList();
        return;
    }

    const stopCount = sectionStopIds.length;
    const accepted = confirm(
        "Mark Map " + sectionNumber + " complete?\n\n" +
        "This marks all " + stopCount + " remaining stop" +
        (stopCount === 1 ? "" : "s") +
        " on this map complete and removes them from BOTH Google and Basic remaining routes.\n\n" +
        "Saved addresses, job records, and workbook turn-in statuses are not changed. " +
        "The remaining Google Maps sections will be renumbered."
    );
    if (!accepted) return;

    try {
        const completedAt = new Date().toISOString();
        let next = latest;
        for (const stopId of sectionStopIds) {
            next = completeActivePlanStop(next, stopId, validIds, completedAt);
        }
        // One write for the entire map. Failed validation cannot partially complete it.
        routeHistory = writeRouteHistory(localStorage, next, validIds,{ownerAction:"map-complete"});
        try { globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"map-complete"}); } catch { /* keep committed local work */ }
        routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
        renderAll();
        if (els.routeStatus) {
            els.routeStatus.textContent =
                "Map " + sectionNumber + " completed (" + stopCount +
                " stops). Remaining map sections were rebuilt from unfinished work.";
        }
    } catch (error) {
        alert(error?.message || "The map could not be completed. No changes were saved.");
        renderRouteList();
    }
}

function renderGoogleMapsActions() {
    if (!els.exportRoute || !els.routeMapLinks) return;

    els.routeMapLinks.innerHTML = "";
    els.routeMapLinks.hidden = true;
    els.exportRoute.hidden = false;

    if (!home || routeIds.length === 0) return;

    const sections = buildGoogleMapsRouteSections(home, selectedRouteJobs(), 9, currentReplanMapOrigin(), tollOptions());
    if (!sections.length) return;
    const multipleMaps = sections.length > 1;
    els.exportRoute.hidden = multipleMaps;
    const paused = navigationRoutePaused();
    els.exportRoute.disabled = paused;
    els.routeMapLinks.hidden = false;

    if (multipleMaps) {
        const message = document.createElement("span");
        message.className = "tiny muted";
        message.textContent = "Open these " + sections.length + " map sections in order:";
        els.routeMapLinks.appendChild(message);
    }

    const plan = routeHistory.activePlan;
    const expected = {
        planId: plan?.planId,
        planRevision: plan?.revision,
        dayId: plan?.activeDayId,
        slot: activeRouteSlot,
        routeIds: routeIds.slice(),
    };
    for (const section of sections) {
        const controls = document.createElement("div");
        controls.className = "btnRow";
        if (multipleMaps) {
            if (paused) {
                const pausedText = document.createElement("span");
                pausedText.className = "tiny muted";
                pausedText.textContent = "Navigation paused — resume to open this map.";
                controls.appendChild(pausedText);
            } else {
                const link = document.createElement("a");
                link.className = "btn btnSmall";
                link.href = section.url;
                link.target = "_blank";
                link.rel = "noopener";
                link.textContent = `Map ${section.number} of ${section.total}`;
                controls.appendChild(link);
            }
        }

        const stopIds = mapSectionStopIds(section, home, routeIds);
        const completeButton = document.createElement("button");
        completeButton.type = "button";
        completeButton.className = "btn btnSmall";
        completeButton.textContent = "Mark Map " + section.number + " Complete";
        completeButton.disabled = !expected.planId || stopIds.length === 0;
        completeButton.addEventListener("click", () =>
            markGoogleMapSectionComplete(section.number, stopIds, expected),
        );
        controls.appendChild(completeButton);
        els.routeMapLinks.appendChild(controls);
    }
}


function appendStreetConflictWarning(parent, address, aliases = []) {
    const rawConflictAddress = [address, ...aliases].find((candidate) =>
        streetDecisionForAddress(candidate, streetCorrectionRecord)?.status === "conflict"
    );
    if (!rawConflictAddress) return;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "!";
    button.className = "btn btnSmall";
    button.style.width = "auto";
    button.style.padding = "0.1em 0.5em";
    button.title = "Conflicting street-name corrections — choose one";
    button.setAttribute("aria-label", "Resolve street-name correction conflict for " + rawConflictAddress);
    button.addEventListener("click", (event) => {
        event.stopPropagation();
        void resolveStreetConflict(rawConflictAddress);
    });
    parent.appendChild(button);
}

async function resolveStreetConflict(address) {
    const decision = streetDecisionForAddress(address, streetCorrectionRecord);
    if (decision?.status !== "conflict") return;
    const options = decision.choices.map((entry, index) =>
        (index + 1) + ". " + entry.street
    ).join("\n");
    const selected = prompt(
        "Conflicting corrections for " + decision.originalStreet + " in " +
        decision.town + ", " + decision.state + ":\n" +
        options + "\nEnter the number of the correct street name:",
    );
    if (selected === null) return;
    const choiceIndex = Number(selected) - 1;
    if (!Number.isInteger(choiceIndex) || !decision.choices[choiceIndex]) {
        alert("No correction changed. Select a listed number.");
        return;
    }
    const rejectedIds = decision.choices.flatMap((choice, index) =>
        index === choiceIndex ? [] : choice.ruleIds
    );
    const amended = removeStreetCorrectionRules(streetCorrectionRecord, rejectedIds);
    await commitCorrectionDelta(amended);
}


function renderStreetCorrectionChoices() {
    const choice = els.streetCorrectionRuleChoice;
    const panel = els.streetCorrectionManagePanel;
    if (!choice || !panel) return;
    const selectedId = choice.value;
    const rules = effectiveStreetRules(streetCorrectionRecord);
    choice.replaceChildren();
    for (const rule of rules) {
        const option = document.createElement("option");
        option.value = rule.id;
        option.textContent =
            rule.town + ", " + rule.state + ": " +
            rule.originalStreet + " → " + rule.correctedStreet;
        choice.appendChild(option);
    }
    choice.value = rules.some((rule) => rule.id === selectedId) ? selectedId : "";
    panel.hidden = false;
    if (els.removeSelectedStreetCorrection) {
        els.removeSelectedStreetCorrection.disabled = !choice.value;
    }
}

async function removeSelectedStreetCorrection() {
    const choice = els.streetCorrectionRuleChoice;
    const button = els.removeSelectedStreetCorrection;
    if (!choice || !button || button.disabled) return;
    const rule = effectiveStreetRules(streetCorrectionRecord).find(
        (entry) => entry.id === choice.value,
    );
    if (!rule) return;
    if (!confirm(
        "Stop automatically correcting " + rule.originalStreet + " to " +
        rule.correctedStreet + " in " + rule.town + ", " +
        rule.state + "? Existing jobs will not be changed.",
    )) return;
    button.disabled = true;
    if (els.streetCorrectionManageStatus) {
        els.streetCorrectionManageStatus.textContent = "Saving correction removal…";
    }
    const saved = await commitCorrectionDelta(
        removeStreetCorrectionRules(streetCorrectionRecord, [rule.id]),
    );
    if (saved) renderStreetCorrectionChoices();
    if (els.streetCorrectionManageStatus) {
        els.streetCorrectionManageStatus.textContent = saved
            ? "Street correction removed and synced. " +
                effectiveStreetRules(streetCorrectionRecord).length + " remaining."
            : globalThis.FMRStartup
                ? "Removal not confirmed. Reload shared corrections and review before retrying."
                : "Could not sync the removal. The shared rule was not changed.";
    }
    if (!saved) button.disabled = false;
}

async function manageStreetCorrections() {
    const button = els.manageStreetCorrections;
    if (!button || button.disabled) return;
    button.disabled = true;
    if (els.streetCorrectionManageStatus) {
        els.streetCorrectionManageStatus.textContent = "Connecting to Google Drive…";
    }
    try {
        // Only the user-clicked manager may request interactive Drive consent.
        // Automatic workbook import still requires an existing token.
        if (!globalThis.FMRStartup) await requestDriveToken();
        streetCorrectionRecord = await loadPermanentAddressCorrections();
        renderJobsList();
        renderRouteList();
    } catch (error) {
        if (els.streetCorrectionManageStatus) {
            els.streetCorrectionManageStatus.textContent =
                error?.message || "Could not load street corrections from Google Drive.";
        }
        return;
    } finally {
        button.disabled = false;
    }
    renderStreetCorrectionChoices();
    if (els.streetCorrectionManageStatus) {
        els.streetCorrectionManageStatus.textContent =
            "Loaded " + effectiveStreetRules(streetCorrectionRecord).length +
            " street corrections from Google Drive.";
    }
}

function renderJobsList() {
    const list = els.jobList;
    if (!list) return;
    if (addressCleanupMode) {
        const ids = new Set(jobs.map(job => job.id));
        for (const id of addressCleanupSelected) if (!ids.has(id)) addressCleanupSelected.delete(id);
    }
    updateCleanupControls();
    list.innerHTML = "";

    const filtered = getFilteredAddressRows();
    if (els.addressFilterCount) {
        els.addressFilterCount.textContent =
            `Showing ${filtered.length} of ${jobs.length} saved addresses.`;
    }

    if (filtered.length === 0) {
        const li = document.createElement("li");
        li.textContent = jobs.length
            ? "No matching addresses. Change the search or filters."
            : "No addresses yet.";
        list.appendChild(li);
        return;
    }

    for (const row of filtered) {
        const job = row.stop;
        const li = document.createElement("li");

        const checked = addressCleanupMode ? addressCleanupSelected.has(job.id) : routeIds.includes(job.id);

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = checked;
        const selectionPurpose = addressCleanupMode ? "Select for deletion" : "Include in route";
        checkbox.setAttribute("aria-label", selectionPurpose + ": " + job.address);
        const selectionLabel = document.createElement("span");
        selectionLabel.className = "tiny";
        selectionLabel.textContent = selectionPurpose;
        checkbox.addEventListener("change", () => {
            if (addressCleanupMode) {
                if (checkbox.checked && addressCleanupSelected.size < ADDRESS_DELETE_LIMIT) addressCleanupSelected.add(job.id);
                else addressCleanupSelected.delete(job.id);
                checkbox.checked = addressCleanupSelected.has(job.id);
                updateCleanupControls();
                return;
            }
            if (checkbox.checked) {
                if (!routeIds.includes(job.id)) routeIds.push(job.id);
            } else {
                routeIds = routeIds.filter((id) => id !== job.id);
            }
            persistActiveRoute(markRouteManuallyChanged(),{publish:true});
            renderRouteList();
        });

        const label = document.createElement("span");
        label.textContent = formatJobLine(job);

        const sourceLabel = document.createElement("span");
        sourceLabel.className = "addressSourceLabel";
        sourceLabel.textContent = `${row.sources.join(" · ")} — `;

        const editBtn = document.createElement("button");
        editBtn.textContent = "Edit";
        editBtn.style.width = "auto";
        editBtn.addEventListener("click", () => startEditJob(job.id));

        const delBtn = document.createElement("button");
        delBtn.textContent = "Delete";
        delBtn.style.width = "auto";
        delBtn.addEventListener("click", async () => {
            if (!sharedAddressController && globalThis.FMRDeviceRecovery?.sharedManaged(localStorage)) {
                alert("Shared synchronization is not ready. Connect before deleting.");return;
            }
            if (sharedAddressController) {
                openAddressDeletion([job.id]);
                return;
            }
            const removedFromRoute = routeIds.includes(job.id);
            jobs = jobs.filter((j) => j.id !== job.id);
            routeIds = routeIds.filter((id) => id !== job.id);

            if (editingJobId === job.id) {
                editingJobId = null;
                if (els.jobForm) els.jobForm.reset();
            }

            writeJobs(jobs);
            persistActiveRoute(
                removedFromRoute ? markRouteManuallyChanged() : null,
            );
            filterRoutesForSavedJobs();
            renderAll();
        });

        const pinIndicator = document.createElement("div");
        pinIndicator.className = "tiny";
        const hasPin = globalThis.FMRAddressFilters.hasMapPin(job);
        pinIndicator.textContent = hasPin ? "📍 Map pin saved" :
            row.needsPinReview ? "Location Needs Review" : "⚠ Needs map pin";
        li.appendChild(pinIndicator);
        if (row.needsPinReview) {
            const retry = document.createElement("button");
            retry.type = "button";
            retry.textContent = "Find Again";
            retry.style.width = "auto";
            retry.addEventListener("click", () => openBulkPinLookup(job.id));
            li.appendChild(retry);
        }
        li.appendChild(checkbox);
        li.appendChild(selectionLabel);
        li.appendChild(document.createTextNode(" — "));
        li.appendChild(sourceLabel);
        li.appendChild(label);
        appendStreetConflictWarning(li, job.address, job.addressAliases || []);
        li.appendChild(document.createTextNode(" "));
        li.appendChild(editBtn);
        li.appendChild(document.createTextNode(" "));
        li.appendChild(delBtn);

        list.appendChild(li);
    }
}

function renderRouteList() {
    const list = els.routeList;
    if (!list) return;
    renderRouteChoice();
    const paused = navigationRoutePaused();
    renderNavigationPauseStatus();
    renderGoogleInsertionChoices();
    renderRouteOptimizationStatus();
    renderRoutePaySummary();
    list.innerHTML = "";
    renderGoogleMapsActions();
    renderRemainingReplanControl();

    if (els.completeAndNavigateNext) {
        els.completeAndNavigateNext.disabled = paused || !home || routeIds.length === 0;
    }
    if (els.startRouteNavigation) {
        els.startRouteNavigation.disabled = paused || !home || routeIds.length === 0;
    }
    if (els.pauseRoute) els.pauseRoute.disabled = paused || !home || routeIds.length === 0;
    if (els.resumeRoute) els.resumeRoute.disabled = !paused;
    if (els.sendRouteOrder) {
        els.sendRouteOrder.disabled =
            routeIds.length === 0 || Boolean(routeOrderSendPromise);
    }
    if (els.reverseRoute) {
        els.reverseRoute.disabled =
            routeIds.length < 2 || Boolean(routeOrderSendPromise);
    }

    if (!home) {
        const li = document.createElement("li");
        li.textContent = "Save your Home Address first.";
        list.appendChild(li);
        return;
    }

    const start = document.createElement("li");
    start.textContent = `Starting from — ${(currentReplanMapOrigin()?.label || home.address).replace(/^(Heading Here|Assumed start) — /, "")}`;
    list.appendChild(start);

    if (routeIds.length === 0) {
        const li = document.createElement("li");
        li.textContent = "No addresses selected for route.";
        list.appendChild(li);
    } else {
        for (let i = 0; i < routeIds.length; i++) {
            const jobId = routeIds[i];
            const job = jobs.find((j) => j.id === jobId);
            if (!job) continue;

            const li = document.createElement("li");
            li.dataset.stopId = job.id;

            const label = document.createElement("span");
            label.textContent = formatRouteStopLine(job, i);

            const upBtn = document.createElement("button");
            upBtn.textContent = "Up";
            upBtn.style.width = "auto";
            upBtn.disabled = i === 0;
            upBtn.addEventListener("click", () => {
                if (i === 0) return;
                const tmp = routeIds[i - 1];
                routeIds[i - 1] = routeIds[i];
                routeIds[i] = tmp;
                persistActiveRoute("manually_changed",{publish:true});
                renderRouteList();
            });

            const downBtn = document.createElement("button");
            downBtn.textContent = "Down";
            downBtn.style.width = "auto";
            downBtn.disabled = i === routeIds.length - 1;
            downBtn.addEventListener("click", () => {
                if (i === routeIds.length - 1) return;
                const tmp = routeIds[i + 1];
                routeIds[i + 1] = routeIds[i];
                routeIds[i] = tmp;
                persistActiveRoute("manually_changed",{publish:true});
                renderRouteList();
            });

            const removeBtn = document.createElement("button");
            removeBtn.textContent = "Remove";
            removeBtn.style.width = "auto";
            removeBtn.addEventListener("click", () => {
                routeIds = routeIds.filter((id) => id !== jobId);
                persistActiveRoute(markRouteManuallyChanged(),{publish:true});
                renderRouteList();
                renderJobsList();
            });

            li.appendChild(label);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(upBtn);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(downBtn);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(removeBtn);

            list.appendChild(li);
        }
    }

    const finish = document.createElement("li");
    finish.textContent = `Finish — ${home.address}`;
    list.appendChild(finish);
}

function renderRouteOptimizationStatus() {
    if (!els.routeOptimizationStatus) return;
    const status = routeHistory[activeRouteSlot]?.optimizationStatus;
    const labels = {
        basic_optimized: "Basic Optimized",
        google_optimized: "Google Optimized",
        manually_changed: "Manually Changed",
        not_optimized: "Not Optimized",
    };
    const routeName =
        activeRouteSlot === "basic" ? "Basic Route" : "Google Route";
    els.routeOptimizationStatus.textContent = `${routeName}: ${
        labels[status] || labels.not_optimized
    }`;
}

function routeChoiceStatusLabel(slot) {
    const status = routeHistory[slot]?.optimizationStatus;
    return (
        {
            basic_optimized: "Optimized",
            google_optimized: "Optimized",
            manually_changed: "Manually Changed",
            not_optimized: "Not Optimized",
        }[status] || "Not Optimized"
    );
}

function routeChoiceName(slot) {
    return slot === "basic" ? "Basic Route" : "Google Route";
}

function routeSwitchNeedsConfirmation(requested) {
    if (requested === activeRouteSlot) return false;
    const currentStatus = routeHistory[activeRouteSlot]?.optimizationStatus;
    const requestedStatus = routeHistory[requested]?.optimizationStatus;
    const currentIsPrepared =
        currentStatus === "basic_optimized" ||
        currentStatus === "google_optimized" ||
        currentStatus === "manually_changed";
    return currentIsPrepared && requestedStatus === "not_optimized";
}

function confirmRouteSwitchIfNeeded(requested) {
    if (!routeSwitchNeedsConfirmation(requested)) return true;
    return confirm(
        `${routeChoiceName(requested)} is Not Optimized. ` +
            `${routeChoiceName(activeRouteSlot)} is ${routeChoiceStatusLabel(activeRouteSlot)} and will stay saved.\n\n` +
            `Switch to ${routeChoiceName(requested)} anyway?`,
    );
}

function googleInsertionCandidates(current = readRouteHistory(localStorage, savedJobIds())) {
    if (!current.google?.routeIds?.length) return [];
    const routeApi = globalThis.FMRRouteHistory;
    return jobs
        .filter((job) => routeApi.googleInsertionDecision(current, job.id, { repositionGig: true }).kind !== "blocked" &&
            !(current.google.routeIds.includes(job.id) && routeApi.workbookAdditionForStop(current, job.id)))
        .map((job) => ({
            id: job.id,
            address: job.address,
            label: job.label,
            notes: job.notes,
            county: job.county,
        }));
}

function matchingManualRouteAddresses(address) {
    const key = addressKey(address);
    return key ? jobs.filter(job =>
        [job.address, ...(job.addressAliases || [])].some(value => addressKey(value) === key)) : [];
}

function renderGoogleInsertionChoices() {
    if (!els.googleInsertStopChoice || !els.googleInsertStop) return;
    const select = els.googleInsertStopChoice;
    const selected = select.value;
    const query = String(els.googleInsertStopSearch?.value || "").trim();
    const exactMatches = matchingManualRouteAddresses(query);
    // A leading house number must match the start of the saved street address,
    // never a digit in its street, town, ZIP code, label, or notes.
    const houseNumberPrefix = /^\d+(?=\s|$)/.exec(query)?.[0] || "";
    const textQuery = houseNumberPrefix
        ? query.slice(houseNumberPrefix.length).trim()
        : query;
    const words = textQuery.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const filters = globalThis.FMRAddressFilters;
    const current = readRouteHistory(localStorage, savedJobIds());
    const eligible = googleInsertionCandidates(current);
    // Use the same conservative city/county extraction as Saved Addresses.
    const rows = filters.describeStops(eligible);
    const options = filters.availableFilters(rows);
    updateAddressFilterOptions(
        els.googleInsertStopCounty,
        ["All", ...options.counties],
        "All counties",
    );
    const county = els.googleInsertStopCounty?.value || "All";
    // A county narrows the City dropdown to towns present in eligible
    // saved stops in that county; never list unrelated towns.
    const countyRows = county === "All"
        ? rows
        : rows.filter((row) => row.county === county);
    updateAddressFilterOptions(
        els.googleInsertStopCity,
        ["All", ...filters.availableFilters(countyRows).towns],
        "All cities",
    );
    const city = els.googleInsertStopCity?.value || "All";
    const candidates = eligible.filter((candidate) => {
        if (city !== "All" && filters.townForStop(candidate) !== city) return false;
        if (county !== "All" && filters.countyForStop(candidate) !== county) return false;
        if (exactMatches.length) return exactMatches.some(match => match.id === candidate.id);
        if (houseNumberPrefix &&
            !String(candidate.address || "").trimStart().startsWith(houseNumberPrefix)) {
            return false;
        }
        const searchable = [
            candidate.address, candidate.label, candidate.notes,
            filters.townForStop(candidate), filters.countyForStop(candidate),
        ].map((value) => String(value || "")).join(" ").toLocaleLowerCase();
        return words.every((word) => searchable.includes(word));
    });
    select.textContent = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = candidates.length
        ? (query
            ? `${candidates.length} matching address${candidates.length === 1 ? "" : "es"} — choose one`
            : "Choose a saved address")
        : (query ? "No matching saved addresses" : "No available saved addresses");
    select.appendChild(placeholder);
    for (const candidate of candidates) {
        const option = document.createElement("option");
        option.value = candidate.id;
        const decision = globalThis.FMRRouteHistory.googleInsertionDecision(current, candidate.id, { repositionGig: true });
        option.textContent = candidate.address +
            (decision.kind === "revisit" ? " — Completed (revisit)" :
                decision.kind === "move" ? ` — Move from ${decision.sourceDate}` :
                globalThis.FMRRouteHistory.workbookAdditionForStop(current, candidate.id) ? " — Workbook Job (add)" :
                current.google.routeIds.includes(candidate.id) ? " — Manual Job (move)" : "");
        select.appendChild(option);
    }
    select.value = candidates.some((entry) => entry.id === selected)
        ? selected
        : "";
    select.disabled =
        googleInsertionBusy ||
        !candidates.length ||
        activeRouteSlot !== "google";
    els.googleInsertStop.disabled =
        googleInsertionBusy ||
        Boolean(routeOrderSendPromise) ||
        activeRouteSlot !== "google" ||
        !select.value ||
        !home;
}

function googleInsertionContext(newStopId, fieldOrigin = null) {
    const history = readRouteHistory(localStorage, savedJobIds());
    const routeApi = globalThis.FMRRouteHistory;
    if (activeRouteSlot !== "google" || routeOrderSendPromise || pendingRemainingReplan ||
        workbookInboxApplying || sharedAddressSaveBusy || editingJobId || pendingAssumedRouteLocation) {
        throw new Error("Finish the current route or address operation before inserting a stop.");
    }
    const fieldStart = history.google?.fieldStart === true;
    if (!fieldStart && fieldOrigin) throw new Error("The route starting mode changed. Nothing was inserted.");
    const batch = Array.isArray(newStopId);
    const selectedIds = batch ? newStopId : [newStopId];
    const decision = !batch ? routeApi.googleInsertionDecision(history, newStopId, { repositionGig: true }) : null;
    if (!selectedIds.length || (batch && (!routeApi.googleInsertionWorkbookSnapshot(history, selectedIds) ||
        selectedIds.some(id => !routeApi.canInsertSavedStop(history, id)))) || decision?.kind === "blocked") {
        throw new Error(decision?.message || "The selected workbook jobs are not available for insertion.");
    }
    const beforePlanning = decision?.kind === "move"
        ? globalThis.FMRWorkItemPlanning.readPlanningRecords(localStorage) : null;
    const move = beforePlanning && globalThis.FMRRoutePlanDays.moveStop({
        plan: history.activePlan, planningRecords: beforePlanning, stopId: newStopId,
        routeDate: decision.targetDate, preserveRoutes: true,
    });
    const currentHome = readHome(localStorage);
    const saved = readStops(localStorage).stops;
    const originalIds = history.google.routeIds.slice();
    const movingIds = batch ? selectedIds.filter(id => !originalIds.includes(id)) : selectedIds;
    const ids = [...originalIds.filter(id => !movingIds.includes(id)), ...movingIds];
    const savedStops = ids.map((id) => saved.find((item) => item.id === id));
    const displayedStops = ids.map((id) => jobs.find((item) => item.id === id));
    if (!currentHome || !savedStops.every(Boolean) ||
        JSON.stringify(currentHome) !== JSON.stringify(home) ||
        JSON.stringify(savedStops) !== JSON.stringify(displayedStops)) {
        throw new Error("Saved addresses or Home changed. Refresh FMR and try again.");
    }
    const assumed = fieldStart
        ? globalThis.FMRAssumedRouteLocation.read(localStorage, history, "google", saved) : null;
    const assumedStop = assumed && saved.find(item => item.id === assumed.stopId);
    const heading = assumedStop
        ? globalThis.FMRRemainingReplan.savedAddressOrigins([assumedStop])[0] || null : null;
    if (fieldOrigin) {
        globalThis.FMRRemainingReplan.point(fieldOrigin.origin, "Starting location");
        if (fieldOrigin.source === "heading") {
            if (!heading || JSON.stringify(heading) !== JSON.stringify(fieldOrigin.origin)) {
                throw new Error("Saved location changed. Nothing was inserted.");
            }
        } else if (fieldOrigin.source !== "gps") {
            throw new Error("Choose a valid field starting location.");
        }
    }
    return {
        planId: history.activePlan.planId,
        planRevision: history.activePlan.revision,
        dayId: history.activePlan.activeDayId,
        originalIds,
        newStopId,
        movingIds,
        fieldStart, fieldOrigin, heading,
        decision, beforePlanning, move,
        guard: JSON.stringify({
            decision, beforePlanning,
            activePlan: history.activePlan,
            pending: history.pending,
            home: currentHome,
            stops: savedStops,
            activeRouteSlot,
            assumed, heading, fieldOrigin,
        }),
    };
}

// Only an explicit operator choice can supply a field insertion origin.
// Never fall back to Home or reuse a stale GPS fix after completion/reload.
async function chooseGoogleInsertionOrigin(newStopId) {
    const initial = googleInsertionContext(newStopId);
    if (!initial.fieldStart) return null;
    const dialog = document.getElementById("googleInsertionOriginDialog");
    const heading = document.getElementById("googleInsertionUseHeading");
    const gps = document.getElementById("googleInsertionUseGps");
    const cancel = document.getElementById("googleInsertionOriginCancel");
    const summary = document.getElementById("googleInsertionHeadingSummary");
    if (!dialog || !heading || !gps || !cancel || !summary || typeof dialog.showModal !== "function") {
        throw new Error("Field starting location chooser unavailable. Update App and retry.");
    }
    heading.disabled = !initial.heading;
    summary.textContent = initial.heading
        ? initial.heading.label.replace(/^Heading Here — /, "") + " (not GPS)"
        : "No saved starting location with a map pin. Choose GPS, or cancel and use Set My Location.";
    const source = await new Promise(resolve => {
        const finish = value => {
            heading.removeEventListener("click", useHeading);
            gps.removeEventListener("click", useGps);
            cancel.removeEventListener("click", abort);
            dialog.removeEventListener("cancel", abort);
            dialog.removeEventListener("close", abort);
            if (dialog.open) dialog.close();
            resolve(value);
        };
        const useHeading = () => finish("heading");
        const useGps = () => finish("gps");
        const abort = () => finish(null);
        heading.addEventListener("click", useHeading);
        gps.addEventListener("click", useGps);
        cancel.addEventListener("click", abort);
        dialog.addEventListener("cancel", abort);
        dialog.addEventListener("close", abort);
        dialog.showModal();
    });
    if (!source) throw new Error("New stop cancelled. Existing route unchanged.");
    if (googleInsertionContext(newStopId).guard !== initial.guard) {
        throw new Error("The route or starting address changed. Nothing was inserted.");
    }
    const origin = source === "heading" ? initial.heading
        : await globalThis.FMRRemainingReplan.requestGps(globalThis.navigator?.geolocation);
    if (!origin || googleInsertionContext(newStopId).guard !== initial.guard) {
        throw new Error("The route or starting address changed. Nothing was inserted.");
    }
    return { source, origin };
}

function prepareGoogleInsertionSnapshot(newStopId, fieldOrigin = null) {
    const context = googleInsertionContext(newStopId, fieldOrigin);
    if (context.fieldStart && !fieldOrigin) {
        throw new Error("Choose a field starting location before inserting a stop.");
    }
    if (home?.latitude == null || home?.longitude == null) {
        throw new Error("Verify the Home location before inserting a stop.");
    }
    const movingIds = context.movingIds;
    const ids = [...context.originalIds.filter(id => !movingIds.includes(id)), ...movingIds];
    const projectionSnapshot = context.move ? globalThis.FMRRouteHistory.prepareGoogleInsertion(
        readRouteHistory(localStorage, savedJobIds()),
        { ...context, orderedIds: ids, confirmedAction: "move", movedPlan: context.move.plan },
        savedJobIds(),
    ).google : null;
    return {
        home: { ...home },
        ...(projectionSnapshot ? { projectionSnapshot } : {}),
        ...(fieldOrigin ? { origin: { ...fieldOrigin.origin } } : {}),
        stops: ids.map((id) => ({ ...jobs.find((job) => job.id === id) })),
        insertion: movingIds.length === 1 ? { newStopId: movingIds[0] } : { newStopIds: movingIds },
        ...(Array.isArray(newStopId) ? { workbookAdditionIds: newStopId } : {}),
    };
}

function renderRouteChoice() {
    if (!els.routeChoice) return;
    els.routeChoice.value = activeRouteSlot;
    if (els.routePage) {
        els.routePage.dataset.activeRoute = activeRouteSlot;
    }
    if (els.routeOptimizeFeedback) {
        els.routeOptimizeFeedback.textContent =
            optimizerFeedbackByRoute[activeRouteSlot] ||
            "Optimization progress and results appear here.";
    }
    const googleOption = els.routeChoice.querySelector(
        'option[value="google"]',
    );
    const basicOption = els.routeChoice.querySelector(
        'option[value="basic"]',
    );
    const hasGoogle = Boolean(routeHistory.google?.routeIds.length);
    const hasBasic = Boolean(routeHistory.basic?.routeIds.length);
    if (googleOption) {
        googleOption.textContent = !hasGoogle && hasBasic
            ? "Google Route — Create from Basic"
            : `Google Route — ${routeChoiceStatusLabel("google")}`;
        googleOption.disabled = !hasGoogle && !hasBasic;
    }
    if (basicOption) {
        basicOption.textContent = !hasBasic && hasGoogle
            ? "Basic Route — Create from Google"
            : `Basic Route — ${routeChoiceStatusLabel("basic")}`;
        basicOption.disabled = !hasBasic && !hasGoogle;
    }
}

function renderNewRouteAvailable() {
    if (!els.newRouteAvailable) return;
    const pending = routeHistory.pending;
    const hasPending = Boolean(pending?.routeIds.length);
    els.newRouteAvailable.hidden = !hasPending;
    if (pending?.routeAddition && hasPending) {
        const eligibleIds = pending.routeIds.filter(id => globalThis.FMRRouteHistory.workbookAdditionForStop(routeHistory, id));
        const stopId = eligibleIds[0] || pending.routeIds[0];
        const address = jobs.find(job => job.id === stopId)?.address || "Saved address";
        const jobCount = pending.routeIds.reduce((count, id) => count + (pending.orderIdsByStopId[id] || []).length, 0);
        if (els.newRouteAvailableStatus) els.newRouteAvailableStatus.textContent =
            (jobCount > 1 ? `New Jobs Available — ${jobCount} jobs at ${pending.routeIds.length} stop${pending.routeIds.length === 1 ? "" : "s"}`
                : "New Job Available — " + address) +
            (eligibleIds.length < pending.routeIds.length ? " — some work needs route review" : "");
        const fieldset = els.pendingWorkbookSelections;
        const choices = els.pendingWorkbookStopChoices;
        if (fieldset && choices) {
            fieldset.hidden = pending.routeIds.length < 2;
            const entries = pending.routeIds.map(id => ({
                id, key: JSON.stringify([id, pending.orderIdsByStopId[id] || []]),
                label: (jobs.find(job => job.id === id)?.address || "Saved address") +
                    ((pending.orderIdsByStopId[id] || []).length > 1 ? ` (${pending.orderIdsByStopId[id].length} jobs)` : ""),
            }));
            const previous = Array.from(choices.querySelectorAll("input"));
            if (fieldset.hidden) {
                choices.replaceChildren();
            } else {
                const checkedByKey = new Map(previous.map(input => [input.dataset.selectionKey, input.checked]));
                if (entries.length !== previous.length || entries.some((entry, index) => entry.key !== previous[index].dataset.selectionKey)) {
                    choices.replaceChildren(...entries.map(entry => {
                        const label = document.createElement("label");
                        label.style.display = "block";
                        const input = document.createElement("input");
                        input.type = "checkbox";
                        input.value = entry.id;
                        input.dataset.selectionKey = entry.key;
                        input.checked = checkedByKey.get(entry.key) ?? true;
                        input.addEventListener("change", () => {
                            els.startNewRoute.disabled = googleInsertionBusy || !selectedPendingWorkbookIds().length;
                        });
                        label.append(input, document.createElement("span"));
                        return label;
                    }));
                }
                Array.from(choices.querySelectorAll("input")).forEach((input, index) => {
                    input.disabled = googleInsertionBusy || !eligibleIds.includes(input.value);
                    input.nextElementSibling.textContent = " " + entries[index].label +
                        (!eligibleIds.includes(input.value) ? " — needs route review" : "");
                });
            }
        }
        if (els.startNewRoute) {
            els.startNewRoute.textContent = "Find Best Position";
            els.startNewRoute.disabled = !selectedPendingWorkbookIds().length || googleInsertionBusy;
        }
        return;
    }
    if (els.pendingWorkbookSelections) els.pendingWorkbookSelections.hidden = true;
    els.pendingWorkbookStopChoices?.replaceChildren();
    if (els.startNewRoute) els.startNewRoute.textContent = "Start New Route";
    if (els.startNewRoute) els.startNewRoute.disabled = !hasPending;
    if (els.newRouteAvailableStatus) {
        els.newRouteAvailableStatus.textContent = hasPending
            ? `New Route Available — ${pending.routeIds.length} job${pending.routeIds.length === 1 ? "" : "s"}.`
            : "";
    }
}

function selectedPendingWorkbookIds() {
    const pending = routeHistory.pending;
    if (!pending?.routeAddition) return [];
    const choices = els.pendingWorkbookStopChoices;
    const chosen = choices && !els.pendingWorkbookSelections?.hidden
        ? new Set(Array.from(choices.querySelectorAll("input")).filter(input => input.checked).map(input => input.dataset.selectionKey))
        : null;
    return pending.routeIds.filter(id => (!chosen || chosen.has(JSON.stringify([id, pending.orderIdsByStopId[id] || []]))) &&
        globalThis.FMRRouteHistory.workbookAdditionForStop(routeHistory, id));
}

async function addPendingWorkbookJob() {
    if (!routeHistory.pending?.routeAddition || googleInsertionBusy) return;
    const stopIds = selectedPendingWorkbookIds();
    if (!stopIds.length) return;
    const selectedWork = stopIds.map(id => globalThis.FMRRouteHistory.workbookAdditionForStop(routeHistory, id));
    const status = els.workbookRouteCheckStatus || els.routeStatus;
    try {
        // A background-only preview does not authorize a shared route write.
        // Use the existing explicit workbook check to publish it first.
        if (globalThis.FMRLocalWorkWriterGate?.readBoundary()?.kind === "local-only") {
            const result = await checkWorkbookRouteFromDrive();
            if (!["newer", "pending"].includes(result)) return;
        }
        const history = readRouteHistory(localStorage, savedJobIds());
        if (!stopIds.every((id, index) => JSON.stringify(globalThis.FMRRouteHistory.workbookAdditionForStop(history, id)) === JSON.stringify(selectedWork[index]))) {
            throw new Error("The added jobs changed or need route review. Existing route kept.");
        }
        if (activeRouteSlot !== "google") throw new Error("Choose Google Route to find the best position.");
        if (stopIds.every(id => history.google.routeIds.includes(id))) {
            // New assignments at remaining stops require no road lookup.
            const expected = googleInsertionContext(stopIds);
            routeHistory = globalThis.FMRRouteHistory.commitGoogleInsertion(localStorage, {
                ...expected, orderedIds: expected.originalIds,
            }, savedJobIds(), { ownerAction: "google-insert" });
            routeIds = routeHistory.google.routeIds.slice();
            renderAll();
            try { globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"google-insert"}); }
            catch { /* keep accepted local work */ }
            if (status) status.textContent = stopIds.length === 1
                ? "Workbook job added at its existing stop. Route order kept."
                : "Workbook jobs added at existing stops. Route order kept.";
            return;
        }
        if (!globalThis.FMRGoogleRouteBrowser?.findBestPosition) throw new Error("Find Best Position is not ready. Check the Google connection and Home location.");
        await globalThis.FMRGoogleRouteBrowser.findBestPosition(stopIds);
    } catch (error) {
        if (status) status.textContent = error?.message || "The added job could not be inserted. Existing route kept.";
    }
}

function renderHome() {
    if (els.homeAddress) {
        els.homeAddress.value = home?.address || "";
    }

    if (els.homeStatus) {
        els.homeStatus.textContent = home
            ? `Saved on this device: ${home.address}`
            : "Required before building a round trip.";
    }

    homeDraftLatitude = home?.latitude ?? null;
    homeDraftLongitude = home?.longitude ?? null;
    homeDraftPinStatus = home?.pinStatus || "unverified";
    const editor = els.homeAddressEditor;
    if (editor) {
        const configured = Boolean(home?.address && homeDraftLatitude != null && homeDraftLongitude != null);
        if (!editor.dataset.initialized || !configured) editor.open = !configured;
        editor.dataset.initialized = "true";
    }

    if (els.homeLocationStatus) {
        const hasSavedPin = homeDraftLatitude != null && homeDraftLongitude != null;
        els.homeLocationStatus.textContent = hasSavedPin
            ? (homeDraftPinStatus === "manual"
                ? "Manual Home pin saved on this device. Move the pin and save again only if you need to correct it."
                : "Home location saved on this device. Check the exact property and correct the pin if needed.")
            : "No saved Home pin. Find Home Location, then save the address.";
    }

    if (homeDraftLatitude != null && homeDraftLongitude != null) {
        showHomeLocationMap(homeDraftLatitude, homeDraftLongitude);
    }
}

function renderAll() {
    ensureSelectionControls();
    renderHome();
    renderJobsList();
    renderRouteChoice();
    renderNewRouteAvailable();
    renderRouteList();
    renderSettings();
}

function renderSettings() {
    const savedKey = readGeoapifyKey(localStorage);
    if (els.geoapifyKey) els.geoapifyKey.value = savedKey;
    if (els.geoapifyKeyStatus) {
        els.geoapifyKeyStatus.textContent = maskedKey(savedKey);
    }
}

function selectRequestedRouteVersion(requested) {
    if (!["google", "basic"].includes(requested)) return false;
    const fail = message => {
        renderRouteChoice();
        if (message && els.routeStatus) els.routeStatus.textContent = message;
        if (message) alert(message);
        return false;
    };
    const busy = routeProjectionBusyReason();
    if (busy || pendingAddressDeletion) {
        return fail(busy || "Finish or cancel the address deletion review first.");
    }
    if (routeHistory[requested]?.routeIds.length) {
        if (!confirmRouteSwitchIfNeeded(requested)) return fail();
        activateRouteSlot(requested);
        if (els.workbookRouteOrderStatus) els.workbookRouteOrderStatus.textContent = "";
        if (els.routeStatus) els.routeStatus.textContent = routeChoiceName(requested) + " selected.";
        return true;
    }
    const sourceSlot = requested === "google" ? "basic" : "google";
    try {
        const validIds = new Set(readStops(localStorage).stops.map(stop => stop.id));
        const latest = readRouteHistory(localStorage, validIds);
        if (JSON.stringify(latest.activePlan) !== JSON.stringify(routeHistory.activePlan)) {
            return fail("The saved route changed. Refresh the route and try again.");
        }
        if (!latest[sourceSlot]?.routeIds.length) return fail("No remaining route stops to copy.");
        const api = globalThis.FMRRemainingReplan;
        const sourceStops = latest[sourceSlot].routeIds.map(id => jobs.find(job => job.id === id));
        const preserveOrigin = appliedReplanOrigin?.basis === api.mapBasis(latest, sourceSlot, home, sourceStops) &&
            api.savedOriginIsCurrent(appliedReplanOrigin.origin, jobs);
        routeHistory = globalThis.FMRRouteHistory.initializeEmptyRouteVersion(
            localStorage, sourceSlot, requested, JSON.stringify(latest.activePlan), validIds,
        );
        if (preserveOrigin) {
            appliedReplanOrigin = {
                ...appliedReplanOrigin,
                basis: api.mapBasis(routeHistory, sourceSlot, home, sourceStops),
            };
        }
    } catch (error) {
        return fail(error?.message || "Could not create the other route version.");
    }
    activateRouteSlot(requested);
    if (els.workbookRouteOrderStatus) els.workbookRouteOrderStatus.textContent = "";
    if (els.routeStatus) els.routeStatus.textContent =
        routeChoiceName(requested) + " created from " + routeChoiceName(sourceSlot) +
        " — " + routeIds.length + " remaining stops, Not Optimized. " +
        routeChoiceName(sourceSlot) + " kept. Optimize or Replan Remaining Stops.";
    return true;
}

if (els.routeChoice) {
    els.routeChoice.addEventListener("change", () => {
        selectRequestedRouteVersion(els.routeChoice.value === "basic" ? "basic" : "google");
    });
}

els.reverseRoute?.addEventListener("click", reverseSelectedRoute);

if (els.startNewRoute) {
    els.startNewRoute.addEventListener("click", () => {
        if (routeHistory.pending?.routeAddition) {
            void addPendingWorkbookJob();
            return;
        }
        const pendingCount = routeHistory.pending?.routeIds.length || 0;
        if (pendingCount === 0) return;
        if (
            !confirm(
                `Start the new ${pendingCount}-job route? This replaces the active Route Plan, both saved route versions, and any temporary completion progress for that plan. When route synchronization is enabled, this also authorizes the same replacement on your approved devices, subject to the existing conflict checks. Saved addresses, pins, manual gigs, and the pending route jobs being started will be kept.`,
            )
        ) {
            return;
        }

        const started = startPendingRoute(
            routeHistory,
            savedJobIds(),
            globalThis.FMRWorkdayContext.defaultDayContext(),
            globalThis.FMRLocalWorkWriterGate
                ? globalThis.FMRManualGigs.readSyncGigs()
                : [],
        );
        routeHistory = writeRouteHistory(
            localStorage,
            started.history,
            savedJobIds(),
            {ownerAction:"workbook-start"},
        );
        clearNavigationPauseState();
        let sharedStart=null;
        if(globalThis.FMRLocalWorkWriterGate)
            try { sharedStart=globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"workbook-start"}); } catch { /* keep committed local work */ }
        activeRouteSlot = "google";
        routeIds = routeHistory.google?.routeIds.slice() || [];
        renderAll();
        if (els.workbookRouteOrderStatus) {
            els.workbookRouteOrderStatus.textContent = "";
        }
        if (els.routeStatus) {
            const message=`New route started with ${routeIds.length} job${routeIds.length === 1 ? "" : "s"}. Google Route selected; both versions are Not Optimized.`;
            const shared=Boolean(globalThis.FMRLocalWorkWriterGate);
            const pendingMessage=message+" Started on this device; shared confirmation pending.";
            els.routeStatus.textContent=shared?pendingMessage:message;
            if(shared&&sharedStart){
                const planId=routeHistory.activePlan?.planId;
                Promise.resolve(sharedStart).then(result=>{
                    if(routeHistory.activePlan?.planId!==planId||els.routeStatus.textContent!==pendingMessage)return;
                    if(result?.status==="synced"&&result.pending===false)
                        els.routeStatus.textContent=message+" Shared route confirmed.";
                    else if(result?.status==="review"||result?.status==="paused")
                        els.routeStatus.textContent=message+" Shared route not confirmed; check Shared data.";
                }).catch(()=>{ /* the existing sync owner retains pending work */ });
            }
        }
    });
}

function openGoogleInsertionCityPicker(event) {
    const citySelect = els.googleInsertStopCity;
    // On desktop, open the native dropdown from anywhere on its field,
    // not only from the small arrow. Leave touch and keyboard native.
    if (event.pointerType !== "mouse" ||
        citySelect?.disabled ||
        typeof citySelect?.showPicker !== "function") return;
    try {
        citySelect.showPicker();
        event.preventDefault();
    } catch {
        // Browsers that disallow showPicker retain their native interaction.
    }
}

els.googleInsertStopCity?.addEventListener(
    "pointerdown",
    openGoogleInsertionCityPicker,
);

for (const filter of [
    els.googleInsertStopSearch,
    els.googleInsertStopCity,
    els.googleInsertStopCounty,
]) {
    filter?.addEventListener(
        filter === els.googleInsertStopSearch ? "input" : "change",
        () => {
            renderGoogleInsertionChoices();
            // Refresh the signed-in button if filtering removes the selected stop.
            if (typeof Event === "function") {
                els.googleInsertStopChoice?.dispatchEvent?.(new Event("change"));
            }
        },
    );
}

for (const filter of [
    els.addressSearch,
    els.addressSourceFilter,
    els.addressTownFilter,
    els.addressCountyFilter,
    els.addressPinFilter,
]) {
    filter?.addEventListener(
        filter === els.addressSearch ? "input" : "change",
        renderJobsList,
    );
}

// Bulk map-pin lookup. Independent of the address list's route checkboxes.
const BULK_PIN_LIMIT = 100;
function bulkPinElement(id) { return document.getElementById(id); }

function needsBulkPin(stop) {
    // Even a malformed manual pin must be reviewed by the operator.
    return Boolean(stop?.id && stop.address && stop.pinStatus !== "manual" &&
        !globalThis.FMRAddressFilters.hasMapPin(stop));
}

function renderBulkPinControls(state) {
    const active = pendingBulkPins === state;
    const count = active ? state.selected.size : 0;
    bulkPinElement("bulkPinCount").textContent = count + " selected (up to " + BULK_PIN_LIMIT + " per batch)";
    for (const id of ["bulkPinSelectAll", "bulkPinClear", "bulkPinFind"]) {
        bulkPinElement(id).disabled = !active || state.running || state.finished ||
            (id === "bulkPinFind" && !count) || (id === "bulkPinSelectAll" && !state.candidates.length);
    }
    bulkPinElement("bulkPinCancel").disabled = active && state.saving;
    bulkPinElement("bulkPinCancel").textContent = active && state.finished ? "Close" : "Cancel";
    for (const input of bulkPinElement("bulkPinList").querySelectorAll("input")) {
        input.checked = active && state.selected.has(input.value);
        input.disabled = !active || state.running || state.finished;
    }
}

function openBulkPinLookup(retryId = null) {
    if (pendingBulkPins || (typeof pendingAddressDeletion !== "undefined" && pendingAddressDeletion)) return;
    const reason = routeProjectionBusyReason();
    if (reason) { bulkPinElement("bulkPinStatus").textContent = reason; return; }
    const retry = typeof retryId === "string";
    const candidates = getFilteredAddressRows().filter(row => retry
        ? row.stop.id === retryId && row.needsPinReview
        : !row.needsPinReview).map(row => row.stop).filter(needsBulkPin)
        .map(stop => ({...stop}));
    const state = {candidates, retry, selected:new Set(retry ? candidates.map(stop => stop.id) : []),
        running:false, saving:false, finished:false};
    pendingBulkPins = state;
    const list = bulkPinElement("bulkPinList");
    list.textContent = "";
    for (const stop of candidates) {
        const label = document.createElement("label");
        label.style.cssText = "display:flex;align-items:flex-start;gap:8px;overflow-wrap:anywhere;";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.value = stop.id;
        input.style.cssText = "width:auto;flex:none;";
        input.addEventListener("change", () => {
            if (pendingBulkPins !== state || state.running || state.finished) return;
            if (input.checked && state.selected.size < BULK_PIN_LIMIT) state.selected.add(stop.id);
            else state.selected.delete(stop.id);
            renderBulkPinControls(state);
        });
        const address = document.createElement("span");
        address.textContent = stop.address;
        label.appendChild(input);
        label.appendChild(address);
        list.appendChild(label);
    }
    bulkPinElement("bulkPinProgress").textContent = candidates.length
        ? (retry ? "Explicit retry of this review address." : candidates.length + " unattempted addresses in the current filters.")
        : "No unattempted missing pins in the current filters. Use Needs review to edit or retry previously attempted addresses.";
    renderBulkPinControls(state);
    bulkPinElement("bulkPinDialog").showModal();
}

function closeBulkPinLookup() {
    if (pendingBulkPins?.saving) return;
    pendingBulkPins = null;
    if (bulkPinElement("bulkPinDialog").open) bulkPinElement("bulkPinDialog").close();
}

async function findBulkMissingPins() {
    const state = pendingBulkPins;
    if (!state || state.running || state.finished || !state.selected.size ||
        state.selected.size > BULK_PIN_LIMIT) return;
    const reason = routeProjectionBusyReason();
    if (reason) { bulkPinElement("bulkPinProgress").textContent = reason; return; }
    const key = readGeoapifyKey(localStorage);
    if (!key) { bulkPinElement("bulkPinProgress").textContent = "Save the Geoapify key in Settings first."; return; }
    if (globalThis.navigator?.onLine === false) {
        bulkPinElement("bulkPinProgress").textContent = "Connect to the internet for address lookup."; return;
    }
    const selected = state.candidates.filter(stop => state.selected.has(stop.id));
    const matches = new Map(), reviewed = new Map();
    let attempted = 0, review = 0, skipped = 0, saved = 0, unavailable = false, saveFailed = false, historyFailed = false;
    state.running = true;
    renderBulkPinControls(state);
    const currentMatches = (current, original) => needsBulkPin(current) &&
        JSON.stringify(current) === JSON.stringify(original);
    try {
        for (const stop of selected) {
            if (pendingBulkPins !== state) return;
            if (!currentMatches(jobs.find(job => job.id === stop.id), stop) ||
                (!state.retry && globalThis.FMRAddressFilters.readPinReviewHistory(localStorage, jobs).has(stop.id))) {
                skipped++; continue;
            }
            attempted++;
            bulkPinElement("bulkPinProgress").textContent = "Finding " + attempted + " of " + selected.length + ": " + stop.address;
            try {
                const found = await findAddressWithGeoapify(stop.address, key, {
                    storage:localStorage, requirePropertyMatch:true,
                });
                if (pendingBulkPins !== state) return;
                matches.set(stop.id, {original:stop, found});
            } catch (error) {
                if (pendingBulkPins !== state) return;
                if (error?.code === "PIN_REVIEW") { reviewed.set(stop.id, stop); continue; }
                unavailable = true;
                break;
            }
        }
        if (pendingBulkPins !== state) return;
        const before = jobs;
        if (JSON.stringify(readStops(localStorage).stops) !== JSON.stringify(before)) {
            throw Error("Saved addresses changed. Reopen the lookup.");
        }
        const next = before.map(job => {
            const match = matches.get(job.id);
            if (!match || !currentMatches(job, match.original)) return job;
            return normalizeStop({...job,latitude:match.found.latitude,longitude:match.found.longitude,pinStatus:"geocoded"});
        });
        const changed = next.filter((job,i) => job !== before[i]).length;
        skipped += matches.size - changed;
        if (changed) {
            state.saving = true;
            renderBulkPinControls(state);
            bulkPinElement("bulkPinProgress").textContent = "Saving " + changed + " matched pins…";
            await saveSharedStopList(next, before, {resumeAfter:false});
            saved = changed;
        }
        // Store only completed uncertain matches for unchanged eligible rows.
        // An outage, cancellation or stale response is not a review result.
        const unchangedReviews = [...reviewed.values()].filter(stop =>
            currentMatches(jobs.find(job => job.id === stop.id), stop));
        skipped += reviewed.size - unchangedReviews.length;
        const filters = globalThis.FMRAddressFilters;
        if (unchangedReviews.length || saved) {
            if (filters.savePinReviewHistory(localStorage, jobs, unchangedReviews))
                review = unchangedReviews.length;
            else historyFailed = true;
        }
    } catch {
        saveFailed = true;
    } finally {
        if (pendingBulkPins === state) {
            state.running = false;
            state.saving = false;
            state.finished = true;
            const remaining = selected.length - saved;
            const summary = (saveFailed ? "Pin save was not confirmed." :
                saved + " pins saved. " + remaining + " not updated in this batch.") +
                (review ? " " + review + " need manual review (remembered on this device)." : "") +
                (historyFailed ? " Review history could not be saved; those addresses may be retried." : "") +
                (skipped ? " " + skipped + " changed or were skipped." : "") +
                (unavailable ? " Lookup service unavailable; remaining requests stopped." : "") +
                (saveFailed ? " Save needs review. Check shared sync before retrying." : "") +
                (saved && sharedAddressController ? " Shared synchronization uses the existing sync queue." : "");
            bulkPinElement("bulkPinProgress").textContent = summary;
            bulkPinElement("bulkPinStatus").textContent = summary;
            renderBulkPinControls(state);
            renderJobsList();
            refreshAddressSuggestions();
            renderRouteList();
            if ((saved || saveFailed) && sharedAddressController) {
                void sharedAddressController.resume().catch(() => {
                    if (els.googleDriveStatus) els.googleDriveStatus.textContent = "Shared save pending. Local work is kept.";
                });
            }
        }
    }
}

bulkPinElement("bulkPinOpen")?.addEventListener("click", () => openBulkPinLookup());
bulkPinElement("bulkPinSelectAll")?.addEventListener("click", () => {
    const state = pendingBulkPins;
    if (!state || state.running || state.finished) return;
    state.selected = new Set(state.candidates.slice(0, BULK_PIN_LIMIT).map(stop => stop.id));
    renderBulkPinControls(state);
});
bulkPinElement("bulkPinClear")?.addEventListener("click", () => {
    const state = pendingBulkPins;
    if (!state || state.running || state.finished) return;
    state.selected.clear();
    renderBulkPinControls(state);
});
bulkPinElement("bulkPinFind")?.addEventListener("click", () => void findBulkMissingPins());
bulkPinElement("bulkPinCancel")?.addEventListener("click", closeBulkPinLookup);
bulkPinElement("bulkPinDialog")?.addEventListener("cancel", event => {
    event.preventDefault();
    closeBulkPinLookup();
});

// ============================================================================
// SECTION 9 — Address Suggestions (Saved-only, Offline)
// ============================================================================
function refreshAddressSuggestions() {
    const dl = els.addressSuggestions;
    if (!dl) return;

    const suggestions = savedAddressSuggestions(
        jobs,
        els.address?.value || "",
    );
    dl.replaceChildren();
    for (const address of suggestions) {
        const opt = document.createElement("option");
        opt.value = address;
        dl.appendChild(opt);
    }
}

// ============================================================================
// SECTION 11 — Job CRUD (Add/Edit)
// ============================================================================
function resetForm() {
    editingJobId = null;
    routeEditReturnStopId = null;
    formPinStatus = "unverified";
    if (els.jobForm) els.jobForm.reset();
    if (els.locationPreview) {
        els.locationPreview.hidden = true;
        els.locationPreview.removeAttribute("href");
    }
    if (els.locationStatus) {
        els.locationStatus.textContent =
            "Find the location, then click the exact property on the map.";
    }
    if (els.locationMap) els.locationMap.hidden = true;
    if (els.address) els.address.focus();
    refreshAddressSuggestions();
}

function startEditJob(jobId, returnToRoute = false) {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;

    editingJobId = jobId;
    routeEditReturnStopId = returnToRoute ? jobId : null;

    if (els.address) els.address.value = job.address || "";
    if (els.label) els.label.value = job.label || "";
    if (els.latitude)
        els.latitude.value = job.latitude != null ? String(job.latitude) : "";
    if (els.longitude)
        els.longitude.value =
            job.longitude != null ? String(job.longitude) : "";
    if (els.notes) els.notes.value = job.notes || "";
    formPinStatus = job.pinStatus || "unverified";

    if (job.latitude != null && job.longitude != null) {
        showLocationMap(job.latitude, job.longitude);
    } else if (els.locationMap) {
        els.locationMap.hidden = true;
    }

    if (els.address) els.address.focus();
    refreshAddressSuggestions();
}

// The route dialog temporarily hosts the existing address editor; it does not
// own another address form, address writer, or route writer.
let manualRouteAddressHome = null;

function restoreManualRouteAddressForm() {
    if (manualRouteAddressHome && els.jobForm) {
        manualRouteAddressHome.appendChild(els.jobForm);
        manualRouteAddressHome = null;
    }
}

function openManualRouteAddress() {
    const dialog = els.manualRouteAddressDialog;
    const form = els.jobForm;
    if (!dialog || !form || !els.manualRouteAddressFormHost || dialog.open) return;
    if (activeRouteSlot !== "google" ||
        !readRouteHistory(localStorage, savedJobIds()).google?.routeIds?.length) {
        alert("Select an existing Google Route before adding a new stop.");
        return;
    }
    const busy = routeProjectionBusyReason();
    if (busy || pendingAddressDeletion || els.findLocation?.disabled) {
        alert(busy || "Finish the current address operation first.");
        return;
    }
    const address = normalizeAddress(els.googleInsertStopSearch?.value);
    if (useExistingManualRouteAddress(address)) return;
    if (editingJobId || [els.address, els.label, els.latitude, els.longitude, els.notes]
        .some(field => String(field?.value || "").trim())) {
        alert("An address draft is open. Finish it in Addresses before entering a new route address.");
        return;
    }
    const formHome = form.parentElement;
    if (!formHome || typeof dialog.showModal !== "function") {
        alert("The address dialog is unavailable. Use Addresses → Add / Edit instead.");
        return;
    }
    dialog.showModal();
    manualRouteAddressHome = formHome;
    els.manualRouteAddressFormHost.appendChild(form);
    if (els.address) els.address.value = address;
    refreshAddressSuggestions();
    if (els.manualRouteInsertionStatus) els.manualRouteInsertionStatus.textContent = "";
    els.address?.focus();
}

function cancelManualRouteAddress() {
    if (!els.manualRouteAddressDialog?.open) return;
    if (sharedAddressSaveBusy || els.findLocation?.disabled) {
        alert("Finish the current address save or location lookup first.");
        return;
    }
    resetForm();
    restoreManualRouteAddressForm();
    els.manualRouteAddressDialog.close();
    els.manualRouteNewAddress?.focus();
}

function useExistingManualRouteAddress(address) {
    const matches = matchingManualRouteAddresses(address);
    if (!matches.length) return false;

    if (els.manualRouteAddressDialog?.open) {
        // Reuse the saved record, never apply new-address draft details to it.
        if ([els.label, els.latitude, els.longitude, els.notes]
            .some(field => String(field?.value || "").trim()) &&
            !confirm("This address is already saved. Use the saved address and pin instead of the unsaved details?")) return true;
        resetForm();
        restoreManualRouteAddressForm();
        els.manualRouteAddressDialog.close();
    }

    if (matches.length === 1) {
        finishManualRouteAddress(matches[0].id, true);
    } else {
        // Keep ambiguous identities explicit; don't select one even if only
        // one is eligible for this route.
        const select = els.googleInsertStopChoice;
        if (els.googleInsertStopSearch) els.googleInsertStopSearch.value = address;
        if (els.googleInsertStopCity) els.googleInsertStopCity.value = "All";
        if (els.googleInsertStopCounty) els.googleInsertStopCounty.value = "All";
        if (select) select.value = "";
        renderGoogleInsertionChoices();
        select?.dispatchEvent(new Event("change"));
        if (els.manualRouteInsertionStatus) els.manualRouteInsertionStatus.textContent =
            "More than one saved address matches. Choose the intended saved address if available for this route.";
        select?.focus();
    }
    return true;
}

function finishManualRouteAddress(stopId, existing = false) {
    restoreManualRouteAddressForm();
    if (els.manualRouteAddressDialog?.open) els.manualRouteAddressDialog.close();
    const status = els.manualRouteInsertionStatus;
    const select = els.googleInsertStopChoice;
    // Select only the exact saved ID through the existing eligibility
    // renderer. A stale or remapped ID never becomes an inferred route target.
    if (els.googleInsertStopSearch) els.googleInsertStopSearch.value = "";
    if (els.googleInsertStopCity) els.googleInsertStopCity.value = "All";
    if (els.googleInsertStopCounty) els.googleInsertStopCounty.value = "All";
    if (select) select.value = "";
    renderGoogleInsertionChoices();
    if (!select || select.disabled || !Array.from(select.options).some(option => option.value === stopId)) {
        if (status) {
            const decision = globalThis.FMRRouteHistory.googleInsertionDecision(
                readRouteHistory(localStorage, savedJobIds()), stopId, { repositionGig: true });
            status.textContent = decision.message || "Select the active Google Route to continue.";
        }
        els.manualRouteNewAddress?.focus();
        return;
    }
    select.value = stopId;
    renderGoogleInsertionChoices();
    select.dispatchEvent(new Event("change"));
    if (status) status.textContent = select.value === stopId
        ? (existing ? "Saved address selected. Tap Find Best Position to review its placement. Your route has not changed."
            : "Address saved and selected. Tap Find Best Position to review its placement. Nothing has been added to the route yet.")
        : "Address saved. Select an eligible address to continue.";
    select.focus();
}

els.manualRouteNewAddress?.addEventListener("click", openManualRouteAddress);
els.manualRouteAddressCancel?.addEventListener("click", cancelManualRouteAddress);
els.manualRouteAddressDialog?.addEventListener("cancel", event => {
    event.preventDefault();
    cancelManualRouteAddress();
});
els.manualRouteAddressDialog?.addEventListener("close", restoreManualRouteAddressForm);

function updateLocationPreview(latitude, longitude) {
    if (!els.locationPreview) return;
    els.locationPreview.href = mapUrl(latitude, longitude);
    els.locationPreview.hidden = false;
}

function setHomeManualPin(latitude, longitude) {
    homeLocationMarker.setLatLng([latitude, longitude]);
    homeDraftLatitude = Number(latitude);
    homeDraftLongitude = Number(longitude);
    homeDraftPinStatus = "manual";
    if (els.homeLocationStatus) {
        els.homeLocationStatus.textContent =
            "Manual home pin ready. Save Home Address to remember it.";
    }
}

function addFreeMapLayers(map) {
    const aerial = globalThis.L.tileLayer(
        "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
        {
            maxNativeZoom: 16,
            maxZoom: 19,
            attribution: "USDA, USGS The National Map",
        },
    );
    const roads = globalThis.L.tileLayer(
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            // OSM requires a referrer; disclose only our HTTPS origin.
            referrerPolicy: "strict-origin",
            maxZoom: 19,
            attribution:
                '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        },
    );

    aerial.addTo(map);
    globalThis.L.control
        .layers(
            {
                Aerial: aerial,
                Roads: roads,
            },
            null,
            { collapsed: false },
        )
        .addTo(map);
}

function showHomeLocationMap(latitude, longitude) {
    if (!els.homeLocationMap || !globalThis.L) return;

    els.homeLocationMap.hidden = false;

    if (!homeLocationMap) {
        homeLocationMap = globalThis.L.map(els.homeLocationMap).setView(
            [latitude, longitude],
            19,
        );
        addFreeMapLayers(homeLocationMap);

        homeLocationMarker = globalThis.L.marker([latitude, longitude], {
            draggable: true,
            autoPan: true,
            title: "Drag to correct the home location",
            icon: globalThis.L.divIcon({
                className: "manualPinIcon",
                iconSize: [24, 24],
                iconAnchor: [12, 12],
            }),
        }).addTo(homeLocationMap);

        homeLocationMarker.on("dragend", () => {
            const corrected = homeLocationMarker.getLatLng();
            setHomeManualPin(corrected.lat, corrected.lng);
        });

        homeLocationMap.on("click", (event) => {
            setHomeManualPin(event.latlng.lat, event.latlng.lng);
        });
    } else {
        homeLocationMap.setView([latitude, longitude], 19);
        homeLocationMarker.setLatLng([latitude, longitude]);
    }

    setTimeout(() => homeLocationMap.invalidateSize(), 0);
}

async function findHomeFormLocation() {
    const address = normalizeAddress(els.homeAddress?.value);
    if (!address) {
        alert("Enter the home address first.");
        return;
    }

    els.findHomeLocation.disabled = true;
    if (els.homeLocationStatus) {
        els.homeLocationStatus.textContent = "Finding home…";
    }

    try {
        const result = await findAddress(address, {
            storage: localStorage,
        });
        homeDraftLatitude = result.latitude;
        homeDraftLongitude = result.longitude;
        homeDraftPinStatus = "geocoded";
        showHomeLocationMap(result.latitude, result.longitude);
        if (els.homeLocationStatus) {
            els.homeLocationStatus.textContent =
                "Home found. Click the exact property to move the pin.";
        }
    } catch (error) {
        if (els.homeLocationStatus) {
            els.homeLocationStatus.textContent =
                error?.message || "The home location could not be found.";
        }
    } finally {
        els.findHomeLocation.disabled = false;
    }
}

function setManualPin(latitude, longitude) {
    locationMarker.setLatLng([latitude, longitude]);
    els.latitude.value = Number(latitude).toFixed(7);
    els.longitude.value = Number(longitude).toFixed(7);
    formPinStatus = "manual";
    updateLocationPreview(latitude, longitude);
    if (els.locationStatus) {
        els.locationStatus.textContent =
            "Manual pin ready. Save Address to remember it.";
    }
}

function showLocationMap(latitude, longitude) {
    if (!els.locationMap || !globalThis.L) return;

    els.locationMap.hidden = false;

    if (!locationMap) {
        locationMap = globalThis.L.map(els.locationMap).setView(
            [latitude, longitude],
            19,
        );
        addFreeMapLayers(locationMap);

        locationMarker = globalThis.L.marker([latitude, longitude], {
            draggable: true,
            autoPan: true,
            title: "Drag to correct this location",
            icon: globalThis.L.divIcon({
                className: "manualPinIcon",
                iconSize: [24, 24],
                iconAnchor: [12, 12],
            }),
        }).addTo(locationMap);

        locationMarker.on("dragend", () => {
            const corrected = locationMarker.getLatLng();
            setManualPin(corrected.lat, corrected.lng);
        });

        locationMap.on("click", (event) => {
            setManualPin(event.latlng.lat, event.latlng.lng);
        });
    } else {
        locationMap.setView([latitude, longitude], 19);
        locationMarker.setLatLng([latitude, longitude]);
    }

    setTimeout(() => locationMap.invalidateSize(), 0);
}

async function findFormLocation() {
    const address = normalizeAddress(els.address?.value);
    if (!address) {
        alert("Enter an address first.");
        return;
    }

    const currentLatitude = toNumberOrNull(els.latitude?.value);
    const currentLongitude = toNumberOrNull(els.longitude?.value);
    const hasValidManualCoordinates = isValidCoordinatePair(
        currentLatitude,
        currentLongitude,
    );
    if (
        formPinStatus === "manual" &&
        hasValidManualCoordinates
    ) {
        showLocationMap(currentLatitude, currentLongitude);
        updateLocationPreview(currentLatitude, currentLongitude);
        if (els.locationStatus) {
            els.locationStatus.textContent =
                "Manual pin protected. Move the pin on the map to change it, or change the address for a new lookup.";
        }
        return;
    }

    els.findLocation.disabled = true;
    if (els.locationStatus) {
        els.locationStatus.textContent = "Finding the location…";
    }

    try {
        const result = await findAddress(address, {
            storage: localStorage,
        });

        if (normalizeAddress(els.address?.value) !== address) {
            if (els.locationStatus) {
                els.locationStatus.textContent =
                    "Address changed during lookup. Find the new location when ready.";
            }
            return;
        }

        const latestLatitude = toNumberOrNull(els.latitude?.value);
        const latestLongitude = toNumberOrNull(els.longitude?.value);
        if (
            formPinStatus === "manual" &&
            isValidCoordinatePair(latestLatitude, latestLongitude)
        ) {
            showLocationMap(latestLatitude, latestLongitude);
            updateLocationPreview(latestLatitude, latestLongitude);
            if (els.locationStatus) {
                els.locationStatus.textContent =
                    "Manual pin kept. The automatic lookup was not applied.";
            }
            return;
        }

        els.latitude.value = String(result.latitude);
        els.longitude.value = String(result.longitude);
        formPinStatus = "geocoded";
        showLocationMap(result.latitude, result.longitude);

        updateLocationPreview(result.latitude, result.longitude);
        if (els.locationStatus) {
            els.locationStatus.textContent = result.cached
                ? "Saved lookup found. Click the exact property to move the pin."
                : "Location found. Click the exact property to move the pin.";
        }
    } catch (error) {
        if (els.locationPreview) {
            els.locationPreview.hidden = true;
            els.locationPreview.removeAttribute("href");
        }
        if (els.locationStatus) {
            els.locationStatus.textContent =
                error?.message || "The location could not be found.";
        }
    } finally {
        els.findLocation.disabled = false;
    }
}

// ============================================================================
// SECTION 12 — Optimize Route + Export
// ============================================================================
async function prepareMissingRouteCoordinates(
    selected,
    apiKey,
    selectedRouteIds = routeIds,
) {
    const missingCoords = selected.filter(
        (job) => job.latitude == null || job.longitude == null,
    );

    for (let index = 0; index < missingCoords.length; index++) {
        const job = missingCoords[index];
        if (els.routeStatus) {
            els.routeStatus.textContent =
                `Finding location ${index + 1} of ${missingCoords.length}: ${job.address}`;
        }

        const found = await findAddressWithGeoapify(job.address, apiKey, {
            storage: localStorage,
        });
        const before = jobs;
        // A lookup in flight cannot overwrite a changed address or manual pin.
        const current = before.find(savedJob => savedJob.id === job.id);
        if (!current || current.addressKey !== job.addressKey ||
            current.pinStatus === "manual" || current.latitude != null || current.longitude != null) continue;
        const next = before.map(savedJob =>
            savedJob.id === job.id
                ? normalizeStop({
                      ...savedJob,
                      latitude: found.latitude,
                      longitude: found.longitude,
                      pinStatus: "geocoded",
                  })
                : savedJob,
        );
        await saveSharedStopList(next, before);
    }
    return selectedRouteIds
        .map((id) => jobs.find((job) => job.id === id))
        .filter(Boolean);
}

function writeOptimizationFeedback(message, slot = activeRouteSlot) {
    const targetSlot = slot === "basic" ? "basic" : "google";
    const value = String(message || "");
    optimizerFeedbackByRoute[targetSlot] = value;
    if (targetSlot !== activeRouteSlot) return;
    if (els.routeOptimizeFeedback) {
        els.routeOptimizeFeedback.textContent = value;
    }
    if (els.routeStatus) {
        els.routeStatus.textContent = value;
    }
}

async function optimizeSelectedRoute() {
    writeOptimizationFeedback("Preparing Basic Route…");
    const basicRouteIds = routeHistory.basic?.routeIds.slice() || [];
    if (basicRouteIds.length < 2) {
        writeOptimizationFeedback("Select at least 2 addresses to optimize.");
        alert("Select at least 2 addresses to optimize.");
        return;
    }

    let selected = basicRouteIds
        .map((id) => jobs.find((j) => j.id === id))
        .filter(Boolean);

    if (home?.latitude == null || home?.longitude == null) {
        writeOptimizationFeedback("Verify the Home location before optimizing the route.");
        alert("Verify the Home location before optimizing the route.");
        showPage("home");
        return;
    }

    const missingCoords = selected.filter(
        (j) => j.latitude == null || j.longitude == null,
    );

    if (missingCoords.length > 0) {
        writeOptimizationFeedback("Finding missing stop locations for Basic Route…");
        const apiKey = readGeoapifyKey(localStorage);
        if (!apiKey) {
            writeOptimizationFeedback("Save the Geoapify key in Settings first.");
            alert("Save the Geoapify key in Settings first.");
            showPage("settings");
            return;
        }

        els.optimizeRoute.disabled = true;
        try {
            selected = await prepareMissingRouteCoordinates(
                selected,
                apiKey,
                basicRouteIds,
            );
        } catch (error) {
            renderAll();
            writeOptimizationFeedback(
                error?.message || "A location could not be prepared.",
            );
            return;
        } finally {
            els.optimizeRoute.disabled = false;
        }
    }

    writeOptimizationFeedback("Optimizing Basic Route…");
    const ordered = optimizeRoundTripOrder(home, selected);
    const optimizedBasicRouteIds = ordered.map((j) => j.id);
    persistRouteSlot(
        "basic",
        optimizedBasicRouteIds,
        "basic_optimized",
        {publish:true},
    );
    activeRouteSlot = "basic";
    routeIds = routeHistory.basic?.routeIds.slice() || [];
    renderRouteList();
    renderJobsList();
    renderRouteChoice();
    const sections = buildGoogleMapsRouteSections(home, ordered, 9, home, tollOptions());
    const mapsReady =
        sections.length > 1
            ? ` ${sections.length} numbered Google Maps sections are ready below.`
            : "";
    writeOptimizationFeedback(
        `Basic Route optimized with ${selected.length} address${selected.length === 1 ? "" : "es"} and selected. Google Route was kept.${mapsReady}`,
    );
}

function exportToGoogleMaps() {
    if (navigationRoutePaused()) {
        alert("Route is paused. Resume Route before opening Google Maps. FRN cannot pause external Google Maps navigation itself.");
        return;
    }
    if (!home) {
        alert("Save your Home Address first.");
        return;
    }

    if (routeIds.length === 0) {
        alert("No addresses selected for route.");
        return;
    }

    const selected = selectedRouteJobs();
    const origin = currentReplanMapOrigin();
    const sections = buildGoogleMapsRouteSections(home, selected, 9, origin, tollOptions());

    if (sections.length > 1) {
        renderGoogleMapsActions();
        alert("Open the numbered Google Maps sections in order.");
        return;
    }

    const url = buildGoogleMapsDirectionsUrl(home, selected, origin, tollOptions());
    if (!url) {
        alert(
            "Every route item needs a readable address or a valid corrected pin.",
        );
        return;
    }

    window.open(url, "_blank");
}

function completeCurrentStopAndNavigate() {
    if (navigationRoutePaused()) {
        alert("Route is paused. Resume Route before using Done & Navigate Next. Mark Map Complete remains available for deliberate completion-only actions.");
        return;
    }
    if (!home) {
        alert("Save your Home Address first.");
        return;
    }

    if (routeIds.length === 0) {
        alert("No current stop remains in this route.");
        return;
    }

    const currentStopId = routeIds[0];
    const currentStop = jobs.find((job) => job.id === currentStopId);
    if (!currentStop) {
        alert("The current route stop could not be found.");
        return;
    }

    const nextRouteIds = routeIds.slice(1);
    const nextStop = nextRouteIds
        .map((id) => jobs.find((job) => job.id === id))
        .find(Boolean);
    const destination = nextStop || home;
    const url = buildGoogleMapsNavigationUrl(destination, tollOptions());

    if (!url) {
        alert("The next destination needs a readable address or corrected pin.");
        return;
    }

    routeHistory = completeActivePlanStop(
        routeHistory,
        currentStopId,
        savedJobIds(),
    );
    routeHistory = writeRouteHistory(
        localStorage,
        routeHistory,
        savedJobIds(),
        {ownerAction:"complete-stop"},
    );
    try { globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"complete-stop"}); } catch { /* keep committed local work */ }
    routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
    renderRouteList();
    renderJobsList();

    if (els.routeStatus) {
        els.routeStatus.textContent = nextStop
            ? `Completed ${currentStop.address}. Navigating to ${nextStop.address}. ${nextRouteIds.length} stop${nextRouteIds.length === 1 ? "" : "s"} remain.`
            : `Completed ${currentStop.address}. Route complete — navigating Home.`;
    }

    window.open(url, "_blank");
}

function startCurrentStopNavigation() {
    if (navigationRoutePaused()) {
        alert("Route is paused. Resume Route before starting navigation. FRN cannot pause external Google Maps navigation itself.");
        return;
    }
    if (!home) {
        alert("Save your Home Address first.");
        return;
    }

    if (routeIds.length === 0) {
        alert("No current stop remains in this route.");
        return;
    }

    const currentStop = jobs.find((job) => job.id === routeIds[0]);
    if (!currentStop) {
        alert("The current route stop could not be found.");
        return;
    }

    const url = buildGoogleMapsNavigationUrl(currentStop, tollOptions());
    if (!url) {
        alert(
            "The first destination needs a readable address or corrected pin.",
        );
        return;
    }

    if (els.routeStatus) {
        els.routeStatus.textContent =
            `Navigating to ${currentStop.address}. ` +
            "This stop remains first until you tap Done & Navigate Next.";
    }

    window.open(url, "_blank");
}

// ============================================================================
// SECTION 13 — Event Wiring
// ============================================================================
function tollOptions() {
    const avoidTolls = globalThis.FMRSettings?.readAvoidTolls?.(localStorage);
    return avoidTolls === undefined ? {} : { avoidTolls };
}

globalThis.FMRSettings?.bindAvoidTollsControl?.({
    document, storage: localStorage,
    onChange: avoidTolls => {
        if (routeIds.length) renderRouteList();
        else renderGoogleMapsActions();
        writeOptimizationFeedback("Avoid tolls " + (avoidTolls ? "ON" : "OFF") +
            " saved. Optimize Route (Google) again to apply the choice to your route.");
    },
});
// The authorized startup composition owns installation of this controller.
// The form callbacks use the existing storage owners; receipt mapping never
// rewrites the local route or gig IDs. No controller means existing behavior.
let sharedAddressController = null;
let sharedCorrectionQueue = null;
let sharedAddressSaveBusy = false;
let sharedProjectionBlock = null;
// Only the Manual Job new-address owner may temporarily project one exact
// previously unknown stop while a remaining-route preview is open. Existing
// edits and deleted-address re-adds never receive this authorization.
let independentAddressSaveId = null;
function routeProjectionBusyReason() {
    if (sharedAddressSaveBusy) return "An address or Home save is finishing.";
    if (typeof pendingBulkPins !== "undefined" && pendingBulkPins?.running) return "A missing-pin lookup is finishing.";
    if (editingJobId) return "An address edit is open. Save or cancel that edit.";
    if (routeOrderSendPromise) return "The route order is being sent to the workbook.";
    if (workbookInboxApplying) return "Workbook route import is applying saved addresses.";
    if (googleInsertionBusy) return "Google route insertion is in progress.";
    if (pendingAssumedRouteLocation) return "Confirm or cancel Set My Location.";
    if (pendingRemainingReplan) return "Apply or cancel the remaining-route preview.";
    return null;
}
function routeProjectionBusy() { return Boolean(routeProjectionBusyReason()); }
function homeDraftChanged() {
    return Boolean(els.homeAddress &&
        (els.homeAddress.value !== (home?.address || "") ||
        homeDraftLatitude !== (home?.latitude ?? null) ||
        homeDraftLongitude !== (home?.longitude ?? null) ||
        homeDraftPinStatus !== (home?.pinStatus || "unverified")));
}
function currentProtectedRouteIds(history, activeIds=routeIds) {
    const protectedIds = new Set(activeIds);
    for (const snapshot of [history.google, history.basic, history.pending]) {
        for (const id of snapshot?.routeIds || []) protectedIds.add(id);
    }
    for (const item of [...(history.activePlan?.workItems || []),
        ...(history.activePlan?.standaloneStops || [])]) protectedIds.add(item.stopId);
    for (const day of history.activePlan?.days || []) {
        for (const id of [...(day.google?.routeIds || []), ...(day.basic?.routeIds || [])])
            protectedIds.add(id);
    }
    return protectedIds;
}
function incomingDeletionGigEntries(ids) {
    const gigs=readGigs(localStorage);
    return ids.map(stopId=>({stopId,gigs:gigs.filter(gig=>gig.stopId===stopId)}));
}
function verifyIncomingDeletionGigs(ids) {
    const work=globalThis.FMRManualGigs;
    if(!work||typeof work.verifyIncomingAddressDeletionGigs!=="function"||
        typeof work.removeReviewedAddressGigs!=="function")
        throw Error("Manual gig records are not ready for shared deletion sync.");
    const entries=incomingDeletionGigEntries(ids);
    work.verifyIncomingAddressDeletionGigs(entries);
    return entries;
}
function applyIncomingDeletionReferences(stops,boundary=null) {
    const ids=stops.map(stop=>stop.id),removed=new Set(ids);
    if(boundary){
        const gate=globalThis.FMRLocalWorkWriterGate,work=globalThis.FMRManualGigs;
        if(!gate||!work||!gate.verifyAddressDeletion(boundary)||
            boundary.event.references.length!==ids.length||
            !boundary.event.references.every(ref=>removed.has(ref.localId)))
            throw Error("Reviewed shared deletion changed.");
        gate.finishAddressDeletion(boundary,{
            gigs:()=>work.applySyncGigs(work.readSyncGigs(),JSON.parse(boundary.after.gigs??"[]")),
            history:()=>writeRouteHistory(localStorage,globalThis.FMRRouteHistory.markRestoreReplacement(
                JSON.parse(boundary.after.history??"null")))
        });
        routeHistory=readRouteHistory(localStorage);
        routeIds=routeHistory[activeRouteSlot]?.routeIds.slice()||[];
        return !readGigs(localStorage).some(gig=>removed.has(gig.stopId))&&
            !ids.some(id=>currentProtectedRouteIds(routeHistory).has(id));
    }
    const entries=verifyIncomingDeletionGigs(ids);
    const before=readRouteHistory(localStorage);
    const protectedIds=currentProtectedRouteIds(before);
    if(ids.some(id=>protectedIds.has(id))){
        const next=globalThis.FMRRouteWorkClear.removeSelectedStops(before,ids);
        if(JSON.stringify(next)!==JSON.stringify(before))routeHistory=writeRouteHistory(localStorage,next);
        else routeHistory=before;
        routeIds=routeIds.filter(id=>!removed.has(id));
        const remaining=currentProtectedRouteIds(readRouteHistory(localStorage));
        if(ids.some(id=>remaining.has(id)))
            throw Error("Shared deletion route references could not be removed.");
    }
    if(entries.some(entry=>entry.gigs.length)){
        const expected=entries.reduce((sum,entry)=>sum+entry.gigs.length,0);
        if(globalThis.FMRManualGigs.removeReviewedAddressGigs(entries)!==expected)
            throw Error("Shared deletion gig removal could not be verified.");
    }
    return !readGigs(localStorage).some(gig=>removed.has(gig.stopId));
}
function clearEntireLocalRoutePlan(publish=false) {
    if (routeProjectionBusy()) throw Error("Finish the current edit or route operation first.");
    const shared=publish===true&&Boolean(globalThis.FMRLocalWorkWriterGate);
    if(shared&&!globalThis.FMRActiveRouteOwnerEvents)throw Error("Shared route synchronization is not ready.");
    if(publish&&globalThis.FMRDeviceRecovery?.sharedManaged(localStorage)&&!shared)
        throw Error("Shared route synchronization is not ready.");
    const gigOwner=globalThis.FMRManualGigs;
    const readRows=()=>gigOwner?.readSyncGigs?.()??globalThis.FMRGigContract.readGigs(localStorage);
    const before=readRouteHistory(localStorage,savedJobIds()),beforeGigs=readRows();
    const count=currentProtectedRouteIds(before).size;
    if (!count&&!beforeGigs.some(g=>g.routeIncluded)&&!shared) return false;
    const scope=shared?"on all approved devices":"on this device";
    if (!confirm("Clear Route "+scope+"? This clears both route versions, all Days, temporary progress, the pending workbook route and all route selections, including manual gigs. Saved addresses, pins, gig records, planning preferences, workbook records and the shared backup are kept.")) return false;
    const finish = expected => {
        if (routeProjectionBusy() || JSON.stringify(readRouteHistory(localStorage,savedJobIds()))!==JSON.stringify(expected)||
            JSON.stringify(readRows())!==JSON.stringify(beforeGigs))
            throw Error("The route or gigs changed during review. Review them again before clearing.");
        const validIds=savedJobIds(),gate=globalThis.FMRLocalWorkWriterGate;
        const cleared=globalThis.FMRRouteWorkClear.clearEntireLocalPlan(expected,validIds);
        const at=new Date().toISOString();
        const rows=beforeGigs.map(g=>g.routeIncluded?{...g,routeIncluded:false,updatedAt:at}:g);
        const selected=beforeGigs.some(g=>g.routeIncluded);
        // Keep the existing journal/action format for simultaneous gig
        // deselection and route writes, including restart recovery.
        const event={kind:"route",action:selected?"clear-manual-work":"clear-plan"};
        const writeRows=()=>{
            if(gigOwner?.applySyncGigs)gigOwner.applySyncGigs(beforeGigs,rows);
            else globalThis.FMRGigContract.writeGigs(localStorage,rows,validIds);
        };
        if(!shared)gate?.markLocalOnly();
        if(selected&&gate){
            const marker=gate.prepareCompound(JSON.stringify(rows),JSON.stringify(cleared),event,{publishWholePlan:shared});
            gate.finishCompound(marker,{
                gigs:writeRows,
                history:()=>writeRouteHistory(localStorage,cleared,validIds)
            });
        }else{
            if(selected)writeRows();
            writeRouteHistory(localStorage,cleared,validIds,shared?{ownerAction:"clear-plan"}:{});
        }
        const persisted=readRouteHistory(localStorage,validIds);
        if (JSON.stringify(persisted)!==JSON.stringify(cleared)||
            JSON.stringify(readRows())!==JSON.stringify(rows)||
            readRows().some(g=>g.routeIncluded)||currentProtectedRouteIds(persisted,[]).size)
            throw Error("Route and gig selections could not be verified as cleared.");
        routeHistory=persisted;
        activeRouteSlot="google";
        routeIds=[];
        clearNavigationPauseState();
        renderAll();
        if(els.workbookRouteOrderStatus)els.workbookRouteOrderStatus.textContent="";
        if (els.routeStatus) els.routeStatus.textContent=shared
            ?"Route cleared on this device; shared retirement pending."
            :"Entire local route plan cleared. Saved addresses and work records kept.";
        if(shared){
            const message="Route cleared on this device; shared retirement pending.";
            Promise.resolve(globalThis.FMRActiveRouteOwnerEvents.notify(event)).then(result=>{
                if(els.routeStatus?.textContent!==message)return;
                els.routeStatus.textContent=result?.status==="synced"||result?.status==="unchanged"
                    ?"Shared route retired. Saved addresses and work records kept."
                    :"Local route cleared; shared retirement not confirmed. Check Shared data.";
            }).catch(()=>{if(els.routeStatus?.textContent===message)els.routeStatus.textContent="Local route cleared; shared retirement not confirmed. Check Shared data.";});
        }
        return true;
    };
    if(shared&&globalThis.FMRLocalWorkWriterGate.readBoundary?.()?.kind==="route-slot"){
        return globalThis.FMRActiveRouteOwnerEvents.discardInterruptedRoute(before).then(finish);
    }
    return finish(before);
}

globalThis.FMRSharedAddressControls = Object.freeze({
    bind(controller, corrections = null) {
        if (sharedAddressController || !controller ||
            ["saveStop", "saveHome", "resume"].some(k => typeof controller[k] !== "function"))
            throw Error("Shared address controller is not available.");
        sharedAddressController = controller;
        sharedCorrectionQueue = corrections;
        if (els.jobList && typeof updateCleanupControls === "function") updateCleanupControls();
    },
    get active() { return sharedAddressController !== null; },
    getProjectionBlock() { return sharedProjectionBlock; },
    canAutoRefresh() { return !routeProjectionBusy() &&
        !(typeof pendingAddressDeletion !== "undefined" && pendingAddressDeletion); },
    clearEntireLocalPlan: clearEntireLocalRoutePlan,
    openSyncReview() { showPage("settings"); },
    async saveStops(next, expected) { return saveSharedStopList(next, expected); },
    async ensureLibraryStop(stop) {
        // A remaining-route preview is temporary route UI state. The shared
        // address owner still decides whether this new property is independent
        // of the protected route; do not make an unrelated Manual Job wait for
        // Apply or Cancel before it can be saved permanently.
        const controller=sharedAddressController;
        if (!controller) throw Error("Finish the current edit and connect before adding work.");
        const deleted=await controller.wasDeleted(stop);
        const stopKeys=[stop.address,...(stop.addressAliases||[])].map(addressKey);
        const known=jobs.some(j=>j.id===stop.id||[j.address,...(j.addressAliases||[])].map(addressKey).some(k=>stopKeys.includes(k)));
        const busyReason=routeProjectionBusyReason();
        const independentNewAddress=busyReason === "Apply or cancel the remaining-route preview." && !deleted && !known;
        if (busyReason && !independentNewAddress) throw Error("Finish the current edit and connect before adding work.");
        const previousIndependentAddressSaveId=independentAddressSaveId;
        independentAddressSaveId=independentNewAddress?stop.id:null;
        try {
            if(deleted)await controller.readdStop(stop);
            else await controller.saveStop(stop,null);
            const result=await (controller.resumeAddresses?.()??controller.resume());
            if(result?.paused||result?.pending)throw Error("Address add needs shared synchronization review.");
            const matches=jobs.filter(j=>[j.address,...(j.addressAliases||[])].map(addressKey).some(k=>stopKeys.includes(k)));
            if(matches.length!==1)throw Error("Saved address could not be verified.");
            return matches[0];
        } finally {
            independentAddressSaveId=previousIndependentAddressSaveId;
        }
    },
    async savePreference(value, expected) {
        if (!sharedAddressController) throw Error("Shared preferences are unavailable.");
        await sharedAddressController.savePreference(value, expected);
        void sharedAddressController.resume().catch(() => {});
    },
    async refreshCorrections({quiet=false}={}) {
        try {
            // Serialize with existing correction writers, not an independent
            // read that invalidates the observed digest during a save.
            const pending = correctionWriteQueue.catch(() => {}).then(async () => {
                if (sharedCorrectionQueue) {
                    if (quiet) { if (sharedCorrectionQueue.count()) return false; }
                    else {
                        const result = await sharedCorrectionQueue.resume();
                        if (result.pending) return false;
                    }
                }
                const next = await loadPermanentAddressCorrections();
                const changed = JSON.stringify(next) !== JSON.stringify(streetCorrectionRecord);
                streetCorrectionRecord = next;
                if (!quiet || changed) renderJobsList();
                return true;
            });
            correctionWriteQueue = pending;
            return await pending;
        } catch { return false; }
    },
    async verifyRestore(stops, base) {
        if (!sharedAddressController) return true;
        return sharedAddressController.verifyRestore(stops, base);
    },
    local: Object.freeze({
        readStops: () => readStops(localStorage).stops,
        readHome: () => readHome(localStorage),
        addressDeletionGate:()=>globalThis.FMRLocalWorkWriterGate??null,
        prepareTimingProjection(target) {
            // One exact derived invalidation for the address owner's
            // verified target, even when several location inputs change.
            const fields=["address","latitude","longitude","pinStatus","placeId"];
            const previous=new Map(readStops(localStorage).stops.map(s=>[s.id,s]));
            const stopIds=Object.values(target.stops??{}).filter(s=>{
                const old=previous.get(s.id);
                return old&&fields.some(k=>old[k]!==s[k]);
            }).map(s=>s.id);
            const oldHome=Object.hasOwn(target,"home")?readHome(localStorage):null;
            const homeChanged=Object.hasOwn(target,"home")&&fields.some(k=>oldHome?.[k]!==target.home?.[k]);
            const preferenceChanged=Object.hasOwn(target,"homeByEnabled")&&
                globalThis.FMRWorkdayContext.readHomeByPreference(localStorage)!==target.homeByEnabled;
            if(stopIds.length||homeChanged||preferenceChanged)
                routeHistory=globalThis.FMRRouteHistory.invalidateSharedTiming(localStorage,{stopIds,homeChanged,preferenceChanged});
            return true;
        },
        writeStops(next) {
            // Local intent and incoming projection use the same owner.
            globalThis.FMRSharedAddressControls.local.prepareTimingProjection({stops:next});
            jobs = writeStops(localStorage, next);
            return true;
        },
        writeHome(next) {
            globalThis.FMRSharedAddressControls.local.prepareTimingProjection({home:next});
            home = writeHome(localStorage, next);
            if (JSON.stringify(readHome(localStorage))!==JSON.stringify(home))
                throw Error("Shared Home could not be verified.");
            // Keep the accepted draft aligned even if a later journal write
            // fails and recovery must revisit the remaining fields.
            renderHome();
            renderRouteList();
            return true;
        },
        readPreference() {
            return globalThis.FMRWorkdayContext.readHomeByPreference(localStorage);
        },
        writePreference(value) {
            if (typeof value!=="boolean") throw Error("Invalid Home By preference.");
            const workday=globalThis.FMRWorkdayContext;
            globalThis.FMRSharedAddressControls.local.prepareTimingProjection({homeByEnabled:value});
            workday.writeHomeByPreference(localStorage, value);
            workday.refreshHomeByPreference(document, localStorage);
            renderRouteList();
            return true;
        },
        canProject({ changedLocalIds, homeChanged, preferenceChanged, confirmedRemovedIds=[], metadataOnlyIds=[], verifiedPinOnlyIds=[], verifiedCorrectionIds=[], verifiedHomeChange=false, verifiedPreferenceChange=false }) {
            // Keep navigation targets and all saved plan-day references
            // stable; never replace a draft being edited.
            sharedProjectionBlock=null;
            const busyReason=routeProjectionBusyReason();
            const storedHistory=readRouteHistory(localStorage);
            const protectedIds=currentProtectedRouteIds(storedHistory);
            const independentAddressDuringReplan=Boolean(
                busyReason === "Apply or cancel the remaining-route preview." &&
                !homeChanged && !preferenceChanged && independentAddressSaveId &&
                Array.isArray(changedLocalIds) && changedLocalIds.length === 1 &&
                changedLocalIds[0] === independentAddressSaveId &&
                !protectedIds.has(independentAddressSaveId),
            );
            if (busyReason && !independentAddressDuringReplan) {
                sharedProjectionBlock={reason:busyReason+" Then Sync now.",addresses:[],canClearPlan:false};
                return false;
            }
            const confirmed=new Set(confirmedRemovedIds);
            if(confirmed.size){
                try {verifyIncomingDeletionGigs(confirmedRemovedIds);}
                catch(error){
                    sharedProjectionBlock={reason:error?.message||"Finish the current manual gig action.",
                        addresses:[],canClearPlan:false};
                    return false;
                }
            }
            // Verified display-only edits do not change route targets or timing.
            // Missing classification retains the existing conservative guard.
            const displayOnly=new Set(metadataOnlyIds);
            const pinOnly=new Set(verifiedPinOnlyIds);
            const correctionOnly=new Set(verifiedCorrectionIds);
            const affected=changedLocalIds.filter(id=>protectedIds.has(id)&&!confirmed.has(id)&&!displayOnly.has(id)&&!pinOnly.has(id)&&!correctionOnly.has(id));
            const routeBlocked=affected.length || (((homeChanged&&!verifiedHomeChange) || (preferenceChanged&&!verifiedPreferenceChange)) && protectedIds.size);
            if (routeBlocked) {
                const labels=new Map(readStops(localStorage).stops.map(s=>[s.id,s.address]));
                sharedProjectionBlock={
                    reason:affected.length?"Saved route or Day assignments reference addresses that need a shared update.":"The saved route protects a Home or workday preference update.",
                    addresses:affected.map(id=>labels.get(id)||id),
                    canClearPlan:true,
                };
                return false;
            }
            if (homeChanged && homeDraftChanged()) {
                sharedProjectionBlock={reason:"Finish the Home address edit before synchronizing.",addresses:[],canClearPlan:false};
                return false;
            }
            return true;
        },
        applyConfirmedRemovals:applyIncomingDeletionReferences,
        canRemove(stop) {
            if (!globalThis.FMRSharedAddressControls.local.canProject({changedLocalIds:[stop.id],homeChanged:false,preferenceChanged:false})) return false;
            const gigs = readGigs(localStorage);
            return !gigs.some(gig => gig.stopId === stop.id);
        },
        onProjection({ changedLocalIds, homeChanged, preferenceChanged, confirmedRemovedIds=[], verifiedPinOnlyIds=[], verifiedCorrectionIds=[] }) {
            if (preferenceChanged) globalThis.FMRWorkdayContext.refreshHomeByPreference?.(document, localStorage);
            // Also refresh in-memory state after recovery of an already
            // committed local write; no route/history writes here.
            if (homeChanged) {
                const draftChanged=homeDraftChanged();
                home = readHome(localStorage);
                if (!draftChanged) renderHome();
            }
            if (changedLocalIds.length) {
                jobs = readStops(localStorage).stops;
                globalThis.FMRAddressFilters.savePinReviewHistory(localStorage, jobs);
                renderJobsList();
                refreshAddressSuggestions();
            }
            if(homeChanged||preferenceChanged||confirmedRemovedIds.length||verifiedPinOnlyIds.length||verifiedCorrectionIds.length){
                renderRouteList();renderRouteChoice();renderNewRouteAvailable();
            }
        },
    }),
});
async function saveSharedAddress(form, save) {
    if (sharedAddressSaveBusy) return false;
    sharedAddressSaveBusy = true;
    const enabled = Array.from(form.elements).filter(el => !el.disabled);
    enabled.forEach(el => { el.disabled = true; });
    try {
        await save();
        const controller = sharedAddressController;
        void controller.resume().catch(() => {
            if (els.googleDriveStatus) els.googleDriveStatus.textContent = "Shared save pending. Local work is kept.";
        });
        return true;
    } catch (error) {
        alert(error?.message || "Shared save needs review. Local work is kept.");
        return false;
    } finally {
        enabled.forEach(el => { el.disabled = false; });
        sharedAddressSaveBusy = false;
    }
}
if (els.homeForm) {
    els.homeForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const address = normalizeAddress(els.homeAddress?.value);

        if (!address) {
            alert("Home address is required.");
            return;
        }

        const samePhysicalHome =
            home && addressKey(home.address) === addressKey(address);

        const nextHome = globalThis.FMRContract.normalizeHome({
            ...(samePhysicalHome ? home : {}),
            address,
            latitude: homeDraftLatitude,
            longitude: homeDraftLongitude,
            pinStatus: homeDraftPinStatus,
        });
        if (sharedAddressController) {
            const previousHome = home;
            if (!await saveSharedAddress(els.homeForm, () => sharedAddressController.saveHome(nextHome, previousHome))) return;
        } else {
            home = writeHome(localStorage, nextHome);
        }
        renderAll();
        if (els.homeAddressEditor && home?.address === nextHome.address && home?.latitude === nextHome.latitude && home?.longitude === nextHome.longitude && home?.latitude != null && home?.longitude != null) {
            els.homeAddressEditor.open = false;
        }
    });
}

if (els.homeAddressEditor) {
    els.homeAddressEditor.addEventListener("toggle", () => {
        if (els.homeAddressEditor.open) homeLocationMap?.invalidateSize?.();
    });
}

if (els.homeAddress) {
    els.homeAddress.addEventListener("input", () => {
        homeDraftLatitude = null;
        homeDraftLongitude = null;
        homeDraftPinStatus = "unverified";
        if (els.homeLocationMap) els.homeLocationMap.hidden = true;
        if (els.homeLocationStatus) {
            els.homeLocationStatus.textContent =
                "Find home, then click the exact property on the map.";
        }
    });
}

if (els.findHomeLocation) {
    els.findHomeLocation.addEventListener("click", findHomeFormLocation);
}

if (els.settingsForm) {
    els.settingsForm.addEventListener("submit", (event) => {
        event.preventDefault();
        const savedKey = writeGeoapifyKey(
            localStorage,
            els.geoapifyKey?.value,
        );
        if (els.geoapifyKeyStatus) {
            els.geoapifyKeyStatus.textContent = maskedKey(savedKey);
        }
    });
}

if (els.clearGeoapifyKey) {
    els.clearGeoapifyKey.addEventListener("click", () => {
        writeGeoapifyKey(localStorage, "");
        renderSettings();
    });
}

if (els.updateApp) {
    els.updateApp.addEventListener("click", async () => {
        els.updateApp.disabled = true;
        if (els.updateAppStatus) {
            els.updateAppStatus.textContent = "Checking for the newest app…";
        }

        try {
            const result = await updateApp({
                online: navigator.onLine !== false,
                serviceWorker: navigator.serviceWorker,
                cacheStorage: globalThis.caches,
                location: globalThis.location,
            });

            if (!result.updated) {
                els.updateApp.disabled = false;
                if (els.updateAppStatus) {
                    els.updateAppStatus.textContent =
                        "Connect to the internet before updating the app.";
                }
            }
        } catch (error) {
            els.updateApp.disabled = false;
            if (els.updateAppStatus) {
                els.updateAppStatus.textContent =
                    error?.message || "The app could not be updated.";
            }
        }
    });
}

if (els.downloadBackup) {
    els.downloadBackup.addEventListener("click", () => {
        try {
            let text, filename;
            const device = document.getElementById("deviceRecoveryFile")?.checked;
            if (device) {
                if (!confirm("Finish pending saves and close other Free Map Router tabs before exporting this device's saved work. Continue?")) return;
                const label = prompt("Name this device (for example Laptop, Primary phone or A16):");
                if (label === null) return;
                const api = globalThis.FMRDeviceRecovery;
                if (!api) throw Error("Device recovery is unavailable. Update App and try again.");
                text = api.create(localStorage, { deviceLabel: label });
                filename = api.filename(api.inspect(text));
            } else {
                const backup = createBackup({ home, stops: jobs, routeIds, routes: routeHistory });
                text = JSON.stringify(backup, null, 2);
                filename = backupFilename();
            }
            const blob = new Blob([text], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            link.click();
            URL.revokeObjectURL(url);
            if (els.backupStatus) els.backupStatus.textContent = device
                ? "Device recovery file requested for download. Verify the file saved; keep it private and keep the old site until migration is verified."
                : "Backup downloaded. Save that file in Google Drive.";
        } catch (error) {
            if (els.backupStatus) els.backupStatus.textContent = error?.message || "Backup could not be downloaded.";
        }
    });
}

if (els.restoreBackup) {
    els.restoreBackup.addEventListener("click", () => {
        if (document.getElementById("deviceRecoveryFile")?.checked) {
            if (globalThis.FMRStartup) globalThis.FMRStartup.enterRecovery();
            else if (els.backupStatus) els.backupStatus.textContent = "Restore this device recovery file only on the new hosting address. The old site remains your recovery copy.";
            return;
        }
        els.backupFile?.click();
    });
}

if (els.backupFile) {
    els.backupFile.addEventListener("change", async () => {
        const file = els.backupFile.files?.[0];
        if (!file) return;

        try {
            const backup = parseBackup(await file.text());
            if (!backup.home) {
                throw new Error("The backup does not contain a Home address.");
            }
            if (
                !confirm(
                    "Replace the saved Home, addresses, pins, Google Route, Basic Route, and pending new route with this backup?",
                )
            ) {
                return;
            }

            if (sharedAddressController) await sharedAddressController.verifyRestore(backup.stops, backup.home);
            if (globalThis.FMRStartup) {
                const api = globalThis.FMRRollingBackupUI;
                if (!api) throw Error("Shared backup state is unavailable. Refresh and retry.");
                const state = api.readState(localStorage);
                if (state.pending) throw Error("Resolve the pending shared route clear before restoring a local file.");
                // Local file restores must never inherit the old cloud revision.
                localStorage.removeItem(api.KEY);
                if (localStorage.getItem(api.KEY) !== null) throw Error("Could not invalidate the prior shared revision.");
            }
            if (!sharedAddressController) {
                jobs = writeStops(localStorage, backup.stops);
                home = writeHome(localStorage, backup.home);
            }
            restoreRoutes(backup.routes);
            renderAll();
            if (els.backupStatus) {
                els.backupStatus.textContent =
                    `Backup restored: ${jobs.length} saved address${jobs.length === 1 ? "" : "es"}.`;
            }
        } catch (error) {
            if (els.backupStatus) {
                els.backupStatus.textContent =
                    error?.message || "The backup could not be restored.";
            }
        } finally {
            els.backupFile.value = "";
        }
    });
}

async function backUpNow() {
    if (globalThis.FMRStartup) {
        if (!rollingBackupController) throw Error("Shared backup is not ready. Refresh and retry.");
        return rollingBackupController.save();
    }
    const token = await requestDriveToken();
    const revision = ++driveSaveRevision;
    if (els.googleDriveStatus) {
        els.googleDriveStatus.textContent = "Backing up to Google Drive…";
    }
    const backup = createBackup({
        home,
        stops: jobs,
        routeIds,
        routes: routeHistory,
    });
    await driveSaveQueue.enqueue(token, backup);
    if (els.googleDriveStatus && revision === driveSaveRevision) {
        els.googleDriveStatus.textContent =
            "Backup complete: Free Map Router / Free Map Router Backup.json.";
    }
}

function setAddressCorrectionStatus(message) {
    if (els.addressCorrectionStatus) {
        els.addressCorrectionStatus.textContent = String(message || "");
    }
}

if (els.manageStreetCorrections) {
    els.manageStreetCorrections.addEventListener("click", () => {
        void manageStreetCorrections();
    });
}
if (els.streetCorrectionRuleChoice) {
    els.streetCorrectionRuleChoice.addEventListener("change", () => {
        if (els.removeSelectedStreetCorrection) {
            els.removeSelectedStreetCorrection.disabled =
                !els.streetCorrectionRuleChoice.value;
        }
    });
}
if (els.removeSelectedStreetCorrection) {
    els.removeSelectedStreetCorrection.addEventListener("click", () => {
        void removeSelectedStreetCorrection();
    });
}
if (els.closeStreetCorrectionManage) {
    els.closeStreetCorrectionManage.addEventListener("click", () => {
        if (els.streetCorrectionManagePanel) {
            els.streetCorrectionManagePanel.hidden = true;
        }
    });
}

async function loadPermanentAddressCorrections() {
    if (globalThis.FMRStartup) {
        const api = globalThis.FMRPermanentRecords;
        if (!api) throw Error("Google connection is not ready. Retry this action.");
        const snapshot = await api.read("corrections", parseCorrectionRecord);
        correctionObservedDigest = snapshot.digest;
        return snapshot.record;
    }
    const token = currentDriveToken();
    if (!token) {
        throw new Error(
            "Tap Check for New Jobs to connect Google Drive and safely load saved address corrections.",
        );
    }

    const rawRecord = await loadAddressCorrectionsFromDrive(token);
    return rawRecord
        ? parseCorrectionRecord(rawRecord)
        : createCorrectionRecord([], new Date(0));
}

function commitCorrectionDelta(localRecord) {
    if (typeof sharedCorrectionQueue !== "undefined" && sharedCorrectionQueue) {
        try {
            sharedCorrectionQueue.enqueue(localRecord, correctionObservedDigest ? streetCorrectionRecord : null);
        } catch(error) {
            setAddressCorrectionStatus(error?.message || "Correction was not saved. Review and retry.");
            return Promise.resolve(null);
        }
        const action = async () => {
            try {
                const result = await sharedCorrectionQueue.resume();
                if (result.latest) {
                    correctionObservedDigest = result.latest.digest;
                    streetCorrectionRecord = result.latest.record;
                    renderJobsList(); renderRouteList();
                }
                setAddressCorrectionStatus(result.pending ? "Correction saved locally; waiting for connection." : "Corrections saved for your devices.");
                return result.pending ? null : streetCorrectionRecord;
            } catch(error) {
                setAddressCorrectionStatus(error?.message || "Correction remains pending. Sync to review.");
                return null;
            }
        };
        const pending = correctionWriteQueue.catch(() => {}).then(action);
        correctionWriteQueue = pending;
        return pending;
    }
    // Capture the version the operator actually saw, not a later queue's read.
    const observedDigest = globalThis.FMRStartup ? correctionObservedDigest : null;
    const action = async () => {
        setAddressCorrectionStatus("Saving shared corrections to Google Drive…");
        let savedRecord;
        if (globalThis.FMRStartup) {
            const api = globalThis.FMRPermanentRecords;
            if (!api) throw Error("Google connection is not ready. Retry this action.");
            let current, observed;
            if (observedDigest) {
                current = api.observed("corrections", observedDigest);
                observed = current.record;
            } else {
                current = await api.read("corrections", parseCorrectionRecord);
                api.checkNewCorrections(current.record, localRecord);
                observed = null;
            }
            const delta = api.planDelta("corrections", observed, localRecord, current.record);
            const verified = delta.changed
                ? await api.save("corrections", delta.record, current.digest, parseCorrectionRecord)
                : current;
            correctionObservedDigest = verified.digest;
            savedRecord = verified.record;
        } else {
            const token = await requestDriveToken();
            const raw = await loadAddressCorrectionsFromDrive(token);
            const remote = raw
                ? parseCorrectionRecord(raw)
                : createCorrectionRecord([], new Date(0));
            const merged = mergeCorrectionRecords(remote, localRecord);
            await saveAddressCorrectionsToDrive(token, merged);
            savedRecord = merged;
        }
        streetCorrectionRecord = savedRecord;
        setAddressCorrectionStatus("Corrections saved in Google Drive for your devices.");
        const focusedStop = plannerFocusedStopId;
        renderJobsList();
        renderRouteList();
        if (focusedStop && !els.routePage?.hidden && focusPlannerStop(focusedStop)) {
            const focusedCard = Array.from(
                document.querySelectorAll("#routeList > li[data-stop-id]"),
            ).find((card) => card.dataset.stopId === focusedStop);
            focusedCard?.scrollIntoView?.({ block: "nearest" });
        }
        return savedRecord;
    };
    // One device never overlaps its own correction writes.
    const pending = correctionWriteQueue.catch(() => {}).then(action);
    correctionWriteQueue = pending;
    return pending.catch((error) => {
        setAddressCorrectionStatus(
            error?.message || "Correction was not synced. Existing saved addresses were kept.",
        );
        return null;
    });
}

function savePermanentAddressCorrections(stops, proposedStreetRule = null) {
    let localRecord = createCorrectionRecord(stops);
    if (proposedStreetRule) {
        localRecord = addStreetCorrectionRule(localRecord, proposedStreetRule);
    }
    if (
        localRecord.corrections.length === 0 &&
        !localRecord.streetRules?.length
    ) return Promise.resolve(null);
    return commitCorrectionDelta(localRecord);
}

async function sendDisplayedRouteOrderToWorkbook() {
    // New-origin sends are owned exclusively by the active-Day controller.
    if (globalThis.FMRStartup) {
        if (els.workbookRouteOrderStatus) els.workbookRouteOrderStatus.textContent = "Active-Day send is unavailable. Refresh the app and retry.";
        return null;
    }
    if (routeOrderSendPromise) return routeOrderSendPromise;

    let routeOrder;
    try {
        routeOrder = buildWorkbookRouteOrder({
            routeSlot: activeRouteSlot,
            routeSnapshot: routeHistory[activeRouteSlot],
            routeStops: selectedRouteJobs(),
        });
    } catch (error) {
        if (els.workbookRouteOrderStatus) {
            els.workbookRouteOrderStatus.textContent =
                error?.message || "The route order could not be prepared.";
        }
        return null;
    }

    const routeName =
        routeOrder.routeSlot === "basic" ? "Basic Route" : "Google Route";
    const orderIdCount = workbookOrderIdCount(routeOrder);
    if (els.workbookRouteOrderStatus) {
        els.workbookRouteOrderStatus.textContent =
            `Sending ${routeName} order to the workbook…`;
    }

    routeOrderSendPromise = (async () => {
        const token = await requestDriveToken();
        await saveRouteOrderToDrive(token, routeOrder);
        return routeOrder;
    })();
    renderRouteList();

    try {
        await routeOrderSendPromise;
        if (els.workbookRouteOrderStatus) {
            els.workbookRouteOrderStatus.textContent =
                `${routeName} order sent for ${orderIdCount} workbook job${orderIdCount === 1 ? "" : "s"}.`;
        }
        return routeOrder;
    } catch (error) {
        if (els.workbookRouteOrderStatus) {
            els.workbookRouteOrderStatus.textContent =
                error?.message || "The route order could not be sent.";
        }
        return null;
    } finally {
        routeOrderSendPromise = null;
        renderRouteList();
    }
}

if (els.sendRouteOrder) {
    els.sendRouteOrder.addEventListener("click", () => {
        void sendDisplayedRouteOrderToWorkbook();
    });
}

async function syncWorkbookInboxFrom(
    loadInbox,
    { allowStaleConfirmation = true, allowDeletedReaddConfirmation = false } = {},
) {
    if (driveInboxSyncPromise) return driveInboxSyncPromise;

    let publishPreview=allowDeletedReaddConfirmation;
    driveInboxSyncPromise = (async () => {
        const rawInbox=await loadInbox();
        let inbox = parseAddressInbox(rawInbox);
        let additionBase = null;
        // Recover shared operations first. A known unrelated review may
        // permit a strictly read-only, independently verified route stage.
        let isolatedReview = false;
        const review = () => {
            if (els.googleDriveInboxStatus) els.googleDriveInboxStatus.textContent =
                "Workbook route waiting for shared data review. Saved work kept.";
            return "sync-review";
        };
        if (sharedAddressController && inbox.addresses.length) {
            const preflight = await sharedAddressController.resume();
            const offline = globalThis.FMRRouteConnection?.isConnected?.() === false;
            if (!preflight || preflight.paused || preflight.status === "paused" ||
                (!offline && (preflight.pending || preflight.count))) {
                isolatedReview = !offline && ["FIELD_CONFLICT","SYNC_ROUTE_REVIEW"].includes(preflight?.code) &&
                    typeof sharedAddressController.withVerifiedWorkbookReferences === "function" &&
                    typeof routeProjectionBusyReason === "function" && !routeProjectionBusyReason() &&
                    !(typeof pendingAddressDeletion !== "undefined" && pendingAddressDeletion) &&
                    !(typeof sharedCorrectionQueue !== "undefined" && sharedCorrectionQueue?.count());
                if (!isolatedReview) return review();
            }
        }
        const corrections = await loadPermanentAddressCorrections();
        streetCorrectionRecord = corrections;
        if (inbox.routeAddition) additionBase = globalThis.FMRRouteHistory.activeWorkbookSource(routeHistory);
        const inboxRelation = workbookRouteRelation(
            routeHistory,
            inbox.updatedAt,
            additionBase,
        );
        if (inbox.routeAddition && (inboxRelation === "older" || inboxRelation === "same")) return inboxRelation;
        if (inbox.routeAddition) {
            const pending = routeHistory.pending?.routeAddition ? routeHistory.pending : null;
            inbox = selectWorkbookAddition(rawInbox, inbox, additionBase,
                Object.values(pending?.orderIdsByStopId || {}).flat(),
                (routeHistory.activePlan?.workItems || []).filter(item => item.kind === "workbook").map(item => item.workItemId));
        }
        inbox = applyCorrectionsToInbox(inbox, corrections, jobs);

        const exportedToday = isAddressInboxExportedToday(inbox);
        const importApproved =
            inbox.addresses.length === 0 ||
            inboxRelation === "same" ||
            inboxRelation === "pending" ||
            inboxRelation === "older" ||
            exportedToday ||
            (allowStaleConfirmation &&
                confirm(
                    `This workbook inbox was exported on ${new Date(inbox.updatedAt).toLocaleString()}, not today. ` +
                    `It contains ${inbox.addresses.length} job${inbox.addresses.length === 1 ? "" : "s"}. ` +
                    (inbox.routeAddition ? "Loading it will stage added jobs without replacing your current route. Load it anyway?" :
                        "Loading it will save the jobs as New Route Available without replacing your Google or Basic route. Load it anyway?"),
                ));

        if (inbox.addresses.length > 0 && inboxRelation === "older") {
            if (els.googleDriveInboxStatus) {
                els.googleDriveInboxStatus.textContent =
                    `Older inbox ignored — ${inbox.addresses.length} job${inbox.addresses.length === 1 ? "" : "s"} ` +
                    `were exported ${new Date(inbox.updatedAt).toLocaleString()}. ` +
                    "Google Route and Basic Route were kept.";
            }
            return "older";
        }
        if (inbox.addresses.length > 0 && !importApproved) {
            if (els.googleDriveInboxStatus) {
                els.googleDriveInboxStatus.textContent =
                    `Inbox not imported — ${inbox.addresses.length} job${inbox.addresses.length === 1 ? "" : "s"} ` +
                    `were exported ${new Date(inbox.updatedAt).toLocaleString()}, not today. ` +
                    "Google Route and Basic Route were kept.";
            }
            return "not-approved";
        }
        if (inbox.routeAddition && inbox.addresses.length === 0 &&
            inboxRelation === "newer" && allowDeletedReaddConfirmation && !isolatedReview &&
            !routeHistory.pending && !globalThis.FMRLocalWorkWriterGate?.readBoundary()) {
            const staged = stageWorkbookRoute(routeHistory, [], inbox.updatedAt, savedJobIds(),
                {}, {}, inbox.planningDate || null, additionBase);
            routeHistory = writeRouteHistory(localStorage, staged.history, savedJobIds(),
                {ownerAction:"workbook-pending"});
            renderAll();
            if (els.googleDriveInboxStatus) els.googleDriveInboxStatus.textContent =
                "Workbook jobs already assigned. Route order kept.";
            return staged.result;
        }
        if (inbox.addresses.length === 0) {
            if (els.googleDriveInboxStatus) {
                els.googleDriveInboxStatus.textContent =
                    formatInboxImportStatus(inbox, 0);
            }
            return "empty";
        }

        let expectedJobs = jobs;
        let imported = applyAddressInbox(expectedJobs, inbox);
        if (isolatedReview) {
            // Existing references can be staged read-only. A verified
            // independent non-removal import may use the existing queue and
            // receipt owner without resolving or discarding the rejected head.
            const exactOrders=imported.routeIds.map(id=>imported.orderIdsByStopId[id]||[]);
            const orderIds=exactOrders.flat();
            if (inboxRelation !== "newer" ||
                imported.routeIds.length === 0 || exactOrders.some(ids=>!ids.length) ||
                new Set(orderIds).size!==orderIds.length) return review();
            try {
                // The ordinary backend refresh can pass an already loaded
                // artifact. For this exceptional path, independently re-read
                // the existing governed inbox; a cached/changed export is
                // not sufficient evidence.
                const connection=globalThis.FMRRouteConnection;
                if(typeof connection?.request!=="function" ||
                    JSON.stringify(await connection.request("workbookInbox"))!==JSON.stringify(JSON.parse(rawInbox)))
                    return review();
                const controller=sharedAddressController;
                const rawRows=JSON.parse(rawInbox).addresses;
                const evidenceIds=new Set();
                if(allowDeletedReaddConfirmation){
                    const stamp=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
                    for(const raw of rawRows){
                        if(!Array.isArray(raw.orderIds)||!Array.isArray(raw.assignmentEvidence)||
                            raw.assignmentEvidence.length!==raw.orderIds.length)continue;
                        if(raw.assignmentEvidence.every((e,i)=>e&&e.orderId===raw.orderIds[i]&&
                            stamp(e.importedAt)&&stamp(e.acceptedAt)&&Date.parse(e.importedAt)<=Date.parse(e.acceptedAt)&&
                            Date.parse(e.acceptedAt)<=Date.parse(inbox.updatedAt)))
                            for(const id of raw.orderIds)evidenceIds.add(id);
                    }
                }
                const allowCurrentReadd=evidenceIds.size>0;
                if(allowCurrentReadd&&typeof controller.readdWorkbookStop==="function"&&
                    expectedJobs.every(s=>imported.stops.some(n=>n.id===s.id))){
                    const originalIds=new Set(expectedJobs.map(s=>s.id));
                    const returning=[];
                    for(const stop of imported.stops){
                        if(!originalIds.has(stop.id)&&await controller.wasDeleted(stop))returning.push(stop);
                    }
                    for(const stop of returning){
                        if(JSON.stringify(await connection.request("workbookInbox"))!==JSON.stringify(JSON.parse(rawInbox))||
                            jobs!==expectedJobs||routeProjectionBusyReason()||
                            (typeof pendingAddressDeletion!=="undefined"&&pendingAddressDeletion)||
                            (typeof sharedCorrectionQueue!=="undefined"&&sharedCorrectionQueue?.count()))return review();
                        if(!await controller.readdWorkbookStop(stop,rawInbox,inbox.updatedAt,
                            imported.orderIdsByStopId[stop.id],{independent:true}))return review();
                        expectedJobs=jobs;
                    }
                    if(returning.length)imported=applyAddressInbox(expectedJobs,inbox);
                }
                const currentReaddIds=allowCurrentReadd?imported.routeIds.filter(id=>{
                    const ids=imported.orderIdsByStopId[id]||[];
                    return ids.length>0&&ids.every(orderId=>evidenceIds.has(orderId));
                }):[];
                const changed=JSON.stringify(imported.stops)!==JSON.stringify(expectedJobs);
                const pending=typeof controller.inspect==="function"?await controller.inspect():[];
                const needsWrite=changed||pending.length>1;
                const commit=async verifiedStops=>{
                        if(JSON.stringify(await connection.request("workbookInbox"))!==JSON.stringify(JSON.parse(rawInbox)))
                            return review();
                        if ((verifiedStops?JSON.stringify(jobs)!==JSON.stringify(verifiedStops):jobs!==expectedJobs) || routeProjectionBusyReason() ||
                            (typeof pendingAddressDeletion !== "undefined" && pendingAddressDeletion) ||
                            (typeof sharedCorrectionQueue !== "undefined" && sharedCorrectionQueue?.count()) ||
                            workbookRouteRelation(readRouteHistory(localStorage,savedJobIds()),inbox.updatedAt,additionBase)!=="newer")
                            return review();
                        // Rebuild exact Order IDs against the acknowledged
                        // local identities, including interrupted creates.
                        const accepted=verifiedStops?applyAddressInbox(verifiedStops,inbox):imported;
                        if(verifiedStops&&JSON.stringify(accepted.stops)!==JSON.stringify(verifiedStops))return review();
                        const staged=globalThis.FMRRouteHistory.writeVerifiedPendingWorkbookRoute(
                            localStorage,accepted.routeIds,inbox.updatedAt,savedJobIds(),
                            accepted.orderIdsByStopId,accepted.workbookPayByStopId,inbox.planningDate||null,
                            allowDeletedReaddConfirmation?{ownerAction:"workbook-pending"}:{localOnly:true},additionBase);
                        if(staged.result!=="newer")return review();
                        routeHistory=staged.history;
                        routeIds=routeHistory[activeRouteSlot]?.routeIds.slice()||[];
                        // Pending availability only: do not render over a Home
                        // draft or unrelated editor awaiting review.
                        renderNewRouteAvailable();
                        if (els.googleDriveInboxStatus) els.googleDriveInboxStatus.textContent =
                            formatInboxImportStatus(inbox,accepted.importedCount)+(inbox.routeAddition?" New Job Available.":" New Route Available.")+" Existing routes kept; unrelated shared data still needs review.";
                        return staged.result;
                    };
                if(needsWrite){
                    if(typeof controller.withVerifiedWorkbookWrites!=="function")return review();
                    return await controller.withVerifiedWorkbookWrites(expectedJobs,imported.stops,imported.routeIds,commit,{currentReaddIds});
                }
                return await controller.withVerifiedWorkbookReferences(expectedJobs,imported.routeIds,commit,{currentReaddIds});
            } catch { return review(); }
        }
        if (sharedAddressController) {
            const existingIds = new Set(expectedJobs.map(stop => stop.id));
            const proposedIds = new Set(imported.stops.map(stop => stop.id));
            // Do not restore anything if this import would also remove a saved ID.
            // The normal shared save guard remains authoritative for deletions.
            if (expectedJobs.every(stop => proposedIds.has(stop.id))) {
                const returning = [];
                for (const stop of imported.stops) {
                    if (!existingIds.has(stop.id) && await sharedAddressController.wasDeleted(stop))
                        returning.push(stop);
                }
                if (returning.length) {
                    const review = message => {
                        if (els.googleDriveInboxStatus) els.googleDriveInboxStatus.textContent = message;
                        return "sync-review";
                    };
                    // Background refresh, retired exports and offline copies must
                    // not resurrect a deletion. Only a new export and explicit
                    // Check Workbook Route confirmation may restore these addresses.
                    if (inboxRelation !== "newer")
                        return review("Previously deleted addresses require a new workbook export. Saved work kept.");
                    if (!allowDeletedReaddConfirmation || globalThis.FMRRouteConnection?.isConnected?.() === false)
                        return review("Returning deleted addresses need review. Connect and tap Check for New Jobs. Saved work kept.");
                    const controller=sharedAddressController;
                    const connection=globalThis.FMRRouteConnection;
                    const sameInbox=async()=>typeof connection?.request==="function"&&
                        JSON.stringify(await connection.request("workbookInbox"))===JSON.stringify(JSON.parse(rawInbox));
                    const fallback=[];
                    const hasEvidence=JSON.parse(rawInbox).addresses.some(row=>Array.isArray(row.assignmentEvidence));
                    for(const stop of returning){
                        if(!hasEvidence||typeof controller.readdWorkbookStop!=="function"||
                            !(imported.orderIdsByStopId[stop.id]||[]).length){
                            fallback.push(stop);continue;
                        }
                        if(!await sameInbox()||jobs!==expectedJobs)
                            return review("Workbook export or saved addresses changed. Check for New Jobs again.");
                        if(!await controller.readdWorkbookStop(stop,rawInbox,inbox.updatedAt,imported.orderIdsByStopId[stop.id])){
                            fallback.push(stop);continue;
                        }
                        const result=await (controller.resumeAddresses?.()??controller.resume());
                        if(!result||result.paused||result.status==="paused"||result.pending||result.count||
                            !jobs.some(saved=>saved.addressKey===stop.addressKey))
                            return review("Returning address save needs shared data review. Saved work kept.");
                        expectedJobs=jobs;
                    }
                    if(fallback.length&&!confirm("This new workbook route includes "+fallback.length+
                        " previously deleted address(es) without verified new-assignment evidence:\n\n"+
                        fallback.map(stop=>stop.address).join("\n")+
                        "\n\nRestore these addresses to shared data and load the workbook route?"))
                        return review("Returning addresses were not restored. Saved work kept.");
                    if(jobs!==expectedJobs)return review("Saved addresses changed during review. Check for New Jobs again.");
                    for(const stop of fallback){
                        if(!await sameInbox()||jobs!==expectedJobs)
                            return review("Workbook export or saved addresses changed during review. Check for New Jobs again.");
                        await controller.readdStop(stop);
                        const result=await (controller.resumeAddresses?.()??controller.resume());
                        if(!result||result.paused||result.status==="paused"||result.pending||result.count||
                            !jobs.some(saved=>saved.addressKey===stop.addressKey))
                            return review("Returning address save needs shared data review. Saved work kept.");
                        expectedJobs=jobs;
                    }
                    if(!await sameInbox()||jobs!==expectedJobs)
                        return review("Workbook export changed during import. Saved addresses kept; check Workbook Route again.");
                    // The receipt assigns a new local ID. Rebuild all exact
                    // workbook order/pay mappings against the acknowledged IDs.
                    expectedJobs = jobs;
                    imported = applyAddressInbox(expectedJobs, inbox);
                }
            }
        }
        // Only the actual apply/stage interval protects the import from a
        // concurrent remote projection. A failed recovery leaves work intact
        // and releases this flag before the deferred synchronization retry.
        workbookInboxApplying = true;
        await saveSharedStopList(imported.stops, expectedJobs, {resumeAfter:false});
        if(sharedAddressController&&globalThis.FMRLocalWorkWriterGate){
            if(globalThis.FMRRouteConnection?.isConnected?.()===false){
                // Keep an offline preview local until its address intent settles.
                publishPreview=false;
            }else{
                const controller=sharedAddressController;
                const settled=await (controller.resumeAddresses?.({settleOnly:true})??
                    controller.resume({settleOnly:true}));
                if(!settled||settled.paused||settled.pending||settled.count)return review();
                if(globalThis.FMRRouteConnection?.isConnected?.()===false)publishPreview=false;
                // A receipt may change the local mapping. Never stage stale IDs.
                imported=applyAddressInbox(jobs,inbox);
                if(JSON.stringify(imported.stops)!==JSON.stringify(jobs))return review();
            }
        }
        const stagedRoute = stageWorkbookRoute(
            routeHistory,
            imported.routeIds,
            inbox.updatedAt,
            savedJobIds(),
            imported.orderIdsByStopId,
            imported.workbookPayByStopId,
            inbox.planningDate || null,
            additionBase,
        );
        routeHistory = writeRouteHistory(
            localStorage,
            stagedRoute.history,
            savedJobIds(),
            publishPreview?{ownerAction:"workbook-pending"}:{localOnly:true},
        );
        routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
        renderAll();
        if (els.googleDriveInboxStatus) {
            els.googleDriveInboxStatus.textContent =
                formatInboxImportStatus(
                    inbox,
                    imported.importedCount,
                ) + " " +
                (stagedRoute.result === "newer" ||
                stagedRoute.result === "pending"
                    ? (inbox.routeAddition ? "New Job Available. Existing route kept until Find Best Position." :
                        "New Route Available. Google Route and Basic Route were kept until Start New Route. Saved addresses were kept.")
                    : "Workbook route is already loaded. Google Route and Basic Route were kept. Saved addresses were kept.");
        }
        return stagedRoute.result;
    })();

    let stagedResult;
    try {
        stagedResult=await driveInboxSyncPromise;
        return stagedResult;
    } finally {
        const applied = workbookInboxApplying;
        workbookInboxApplying = false;
        driveInboxSyncPromise = null;
        let publicationUnconfirmed=false;
        if((stagedResult==="newer"||stagedResult==="pending")&&publishPreview&&globalThis.FMRLocalWorkWriterGate){
            try{
                const preview=JSON.stringify(routeHistory.pending);
                const result=await globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"workbook-pending"});
                publicationUnconfirmed=!["synced","unchanged"].includes(result?.status)||
                    JSON.stringify(routeHistory.pending)!==preview;
            }catch{publicationUnconfirmed=true;}
        }
        if (applied && sharedAddressController) {
            const controller = sharedAddressController;
            void (controller.resumeAfterImport?.() ?? controller.resume()).catch(() => {
                if (els.googleDriveStatus) els.googleDriveStatus.textContent = "Shared save pending. Local work is kept.";
            });
        }
        if(publicationUnconfirmed)return "local-pending";
    }
}

async function checkWorkbookRouteFromDrive() {
    if (!els.checkWorkbookRoute || els.checkWorkbookRoute.disabled) return null;

    els.checkWorkbookRoute.disabled = true;
    const checkStatus = els.workbookRouteCheckStatus || els.routeStatus;
    if (checkStatus) {
        checkStatus.textContent = "Checking Google Drive for the workbook route…";
    }

    try {
        let result;
        if (globalThis.FMRStartup) {
            const connection = globalThis.FMRRouteConnection;
            if (!connection) throw Error("Google connection is not ready. Check Settings.");
            result = await syncWorkbookInboxFrom(
                async () => JSON.stringify(await connection.request("workbookInbox")),
                { allowStaleConfirmation: true, allowDeletedReaddConfirmation: true },
            );
        } else {
            const token = await requestDriveToken();
            result = await syncWorkbookInboxFrom(
                () => loadAddressInboxFromDrive(token),
                { allowStaleConfirmation: true, allowDeletedReaddConfirmation: true },
            );
        }

        if (checkStatus) {
            if (result === "newer" || result === "pending") {
                checkStatus.textContent =
                    routeHistory.pending?.routeAddition ? "New Job Available — tap Find Best Position." : "New Route Available — tap Start New Route.";
            } else if (result === "local-pending") {
                checkStatus.textContent = "Workbook route checked. Shared publication not confirmed; check Shared data.";
            } else if (result === "older") {
                checkStatus.textContent = "Older workbook route ignored.";
            } else if (result === "empty") {
                checkStatus.textContent = "Workbook route has no jobs.";
            } else if (result === "sync-review") {
                checkStatus.textContent = "Workbook route waiting for shared data review. Saved work kept.";
            } else if (result === "not-approved") {
                checkStatus.textContent = "Workbook route was not loaded.";
            } else {
                checkStatus.textContent = "Workbook route is up to date.";
            }
        }
        return result;
    } catch (error) {
        if (checkStatus) {
            checkStatus.textContent =
                error?.message || "The workbook route could not be checked.";
        }
        return null;
    } finally {
        els.checkWorkbookRoute.disabled = false;
    }
}

if (els.checkWorkbookRoute) {
    els.checkWorkbookRoute.addEventListener("click", () => {
        void checkWorkbookRouteFromDrive();
    });
}

if (els.backupGoogleDrive) {
    els.backupGoogleDrive.addEventListener("click", async () => {
        try {
            await backUpNow();
        } catch (error) {
            if (els.googleDriveStatus) {
                els.googleDriveStatus.textContent =
                    error?.message || "Google Drive backup failed.";
            }
        }
    });
}

if (els.restoreGoogleDrive) {
    els.restoreGoogleDrive.addEventListener("click", async () => {
        try {
            if (globalThis.FMRStartup) {
                if (!rollingBackupController) throw Error("Shared backup is not ready. Refresh and retry.");
                await rollingBackupController.restore();
                return;
            }
            if (sharedAddressController) throw Error("Use the verified shared backup restore controls.");
            const token = await requestDriveToken();
            await driveSaveQueue.whenIdle();
            const backup = parseBackup(await loadBackupFromDrive(token));
            if (!backup.home) {
                throw new Error("The Google Drive backup has no Home address.");
            }
            if (
                !confirm(
                    "Replace the saved Home, addresses, pins, Google Route, Basic Route, and pending new route with the Google Drive backup?",
                )
            ) {
                return;
            }

            jobs = writeStops(localStorage, backup.stops);
            home = writeHome(localStorage, backup.home);
            restoreRoutes(backup.routes);
            renderAll();
            if (els.googleDriveStatus) {
                els.googleDriveStatus.textContent =
                    `Restored ${jobs.length} address${jobs.length === 1 ? "" : "es"} from Google Drive.`;
            }
        } catch (error) {
            if (els.googleDriveStatus) {
                els.googleDriveStatus.textContent =
                    error?.message || "Google Drive restore failed.";
            }
        }
    });
}

if (els.jobForm) {
    els.jobForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const guided = Boolean(els.manualRouteAddressDialog?.open);
        if (guided && (editingJobId || els.findLocation?.disabled || sharedAddressSaveBusy)) {
            alert("Finish the current address operation first.");
            return;
        }
        let guidedSavedId = null;

        const address = normalizeAddress(els.address?.value);
        const label = (els.label?.value ?? "").toString().trim();

        const lat = toNumberOrNull(els.latitude?.value);
        const lon = toNumberOrNull(els.longitude?.value);

        const notes = (els.notes?.value ?? "").toString();

        if (!address) {
            alert("Address is required.");
            return;
        }

        const latProvided =
            (els.latitude?.value ?? "").toString().trim() !== "";
        const lonProvided =
            (els.longitude?.value ?? "").toString().trim() !== "";

        if (latProvided || lonProvided) {
            if (lat == null || lon == null) {
                alert(
                    "If you enter coordinates, both Latitude and Longitude must be valid numbers.",
                );
                return;
            }
        }

        const draft = {
            address,
            label,
            latitude: latProvided && lonProvided ? lat : null,
            longitude: latProvided && lonProvided ? lon : null,
            notes: notes || "",
            pinStatus:
                latProvided && lonProvided
                    ? formPinStatus
                    : "unverified",
        };

        const returnToRouteStopId =
            editingJobId && routeEditReturnStopId === editingJobId
                ? editingJobId
                : null;

        const previousAddress = editingJobId
            ? jobs.find((job) => job.id === editingJobId)?.address || ""
            : "";
        if (guided && useExistingManualRouteAddress(address)) return;
        if (editingJobId) {
            try {
                const edited = applyStopEdit(jobs, editingJobId, draft);
                if (sharedAddressController) {
                    if (Object.keys(edited.idRemap).length) {
                        alert("Duplicate address merge needs review before a shared save.");
                        return;
                    }
                    const before = jobs.find(job => job.id === editingJobId);
                    const next = edited.stops.find(job => job.id === editingJobId);
                    if (!await saveSharedAddress(els.jobForm, () => sharedAddressController.saveStop(next, before))) return;
                } else {
                    jobs = writeStops(localStorage, edited.stops);
                    routeHistory = remapRouteStopIds(
                        routeHistory,
                        edited.idRemap,
                        savedJobIds(),
                    );
                    routeHistory = writeRouteHistory(
                        localStorage,
                        routeHistory,
                        savedJobIds(),
                    );
                    routeIds =
                        routeHistory[activeRouteSlot]?.routeIds.slice() || [];
                }
                // A changed address or resolved pin invalidates old local review history.
                globalThis.FMRAddressFilters.savePinReviewHistory(localStorage, jobs);
                const proposal = proposeStreetCorrection(previousAddress, address);
                const approvedRule = proposal && confirm(
                    "Also remember this street-name correction for other house numbers " +
                    "in " + proposal.town + ", " + proposal.state + "?\n" +
                    proposal.originalStreet + " → " + proposal.correctedStreet,
                ) ? proposal : null;
                if (sharedAddressController) {
                    void savePermanentAddressCorrections(jobs.filter(job => job.id === editingJobId), approvedRule);
                } else {
                    void savePermanentAddressCorrections(jobs, approvedRule);
                }
            } catch (error) {
                alert(error?.message || "The address could not be updated.");
                return;
            }
        } else {
            const job = normalizeStop({
                id: uid(),
                ...draft,
            });
            if (sharedAddressController) {
                if (!await saveSharedAddress(els.jobForm, async () => {
                    if (typeof sharedAddressController.wasDeleted === "function" && await sharedAddressController.wasDeleted(job)) {
                        if (!confirm("This address was removed from shared data. Explicitly add it again for all approved devices?"))
                            throw Error("Address was not re-added.");
                        await sharedAddressController.readdStop(job);
                    } else await sharedAddressController.saveStop(job, null);
                })) return;
            } else {
                jobs.push(job);
                writeJobs(jobs);
            }
            if (guided) guidedSavedId = job.id;
        }

        if (sharedAddressController && typeof globalThis.FMRSharedAddressSaved === "function") {
            globalThis.FMRSharedAddressSaved();
        }
        resetForm();
        renderAll();
        if (guidedSavedId) finishManualRouteAddress(guidedSavedId);
        if (returnToRouteStopId) {
            showPage("route");
            if (focusPlannerStop(returnToRouteStopId)) {
                const editedCard = Array.from(
                    document.querySelectorAll("#routeList > li[data-stop-id]"),
                ).find((card) => card.dataset.stopId === returnToRouteStopId);
                editedCard?.scrollIntoView?.({ block: "nearest" });
            }
        }
    });
}

if (els.address) {
    els.address.addEventListener("input", () => {
        refreshAddressSuggestions();
        if (els.latitude) els.latitude.value = "";
        if (els.longitude) els.longitude.value = "";
        if (els.locationPreview) {
            els.locationPreview.hidden = true;
            els.locationPreview.removeAttribute("href");
        }
        if (els.locationMap) els.locationMap.hidden = true;
        formPinStatus = "unverified";
    });
}

if (els.findLocation) {
    els.findLocation.addEventListener("click", findFormLocation);
}

for (const coordinateInput of [els.latitude, els.longitude]) {
    coordinateInput?.addEventListener("change", () => {
        formPinStatus = "manual";
    });
}

// Optimize / Export buttons
if (els.optimizeRoute) {
    els.optimizeRoute.addEventListener("click", optimizeSelectedRoute);
}

if (els.clearRoute) {
    els.clearRoute.addEventListener("click", clearRouteSelection);
}

if (els.exportRoute) {
    els.exportRoute.addEventListener("click", exportToGoogleMaps);
}

if (els.startRouteNavigation) {
    els.startRouteNavigation.addEventListener(
        "click",
        startCurrentStopNavigation,
    );
}

if (els.pauseRoute) els.pauseRoute.addEventListener("click", pauseCurrentRoute);
if (els.resumeRoute) els.resumeRoute.addEventListener("click", resumeCurrentRoute);

if (els.completeAndNavigateNext) {
    els.completeAndNavigateNext.addEventListener(
        "click",
        completeCurrentStopAndNavigate,
    );
}

// CSV import (file picker)
if (els.importCsvBtn) {
    els.importCsvBtn.addEventListener("click", async () => {
        const file = els.csvFile?.files?.[0];
        if (!file) {
            alert("Choose a CSV file first.");
            return;
        }
        const text = await file.text();
        importJobsFromCsvText(text);
    });
}

// CSV import (pasted text)
if (els.importCsvTextBtn) {
    els.importCsvTextBtn.addEventListener("click", () => {
        const text = els.csvText?.value || "";
        importJobsFromCsvText(text);
    });
}

// Drag & drop CSV (global)
window.addEventListener("dragover", (e) => {
    e.preventDefault();
});

window.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) {
        if (els.dropHint) {
            els.dropHint.textContent =
                "Drop a real CSV file from File Explorer. Dragging from Chrome/Sheets may not provide a file.";
        }
        return;
    }
    const name = (file.name || "").toLowerCase();
    if (!name.endsWith(".csv")) {
        alert("Please drop a .csv file.");
        return;
    }
    file.text().then(importJobsFromCsvText);
});

// ============================================================================
// SECTION 14 — Init
// ============================================================================
if (els.pageMenu) {
    els.pageMenu.addEventListener("change", () => {
        showPage(els.pageMenu.value);
    });
}

// GOOGLE ROAD ROUTE BRIDGE
// Narrow app-owned bridge for the authenticated test-only Google optimizer.
// It exposes copies of the current selection and applies only a fully validated
// order. Route rendering and routeIds remain owned by app.js.
if (!globalThis.FMRGoogleRouteContract) {
    throw new Error("Google route contract failed to load.");
}

globalThis.FMRRouteBridge = Object.freeze({
    // Inactive portable timing context. Use the exact reviewed work
    // bundle, not stale local planning, and never request GPS.
    timingContextForDay(day,work) {
        return {
            dayContext: day.dayContext,
            home: home ? {...home} : null,
            stops: jobs.map(job=>({...job})),
            homeByEnabled: globalThis.FMRWorkdayContext?.homeByRestrictionEnabled?.(document) === true,
            avoidTolls: tollOptions().avoidTolls,
            planning: work.planning.map(row=>({...row})),
            isVerifiedInteriorWorkbookItem: ()=>false,
        };
    },
    canProjectActiveRoute() {
        return !routeProjectionBusy() && !homeDraftChanged() &&
            (!pendingAddressDeletion||pendingAddressDeletion.running&&
                globalThis.FMRLocalWorkWriterGate?.readBoundary()?.kind==="compound-address-delete");
    },
    refreshProjectedRoute(expected) {
        const stored=readRouteHistory(localStorage,savedJobIds());
        if(JSON.stringify(stored)!==JSON.stringify(expected))
            throw Error("Shared route presentation could not be verified.");
        routeHistory=stored;
        routeIds=routeHistory[activeRouteSlot]?.routeIds.slice()||[];
        renderJobsList();
        renderNewRouteAvailable();
        renderRouteList();
        globalThis.FMRManualGigs?.render?.();
        return true;
    },
    isCurrentRoutePlanning(kind,workItemId) {
        const api=globalThis.FMRRouteWorkSync;
        if(typeof api?.refs!=="function")return false;
        return [...api.refs(readRouteHistory(localStorage,savedJobIds())).values()]
            .some(ref=>ref.kind===kind&&ref.workItemId===workItemId);
    },
    registerRemainingReplanOptimizer(calculate) {
        calculateRemainingGoogle = calculate;
    },

    fieldStartActive() {
        return readRouteHistory(localStorage, savedJobIds())[activeRouteSlot]?.fieldStart === true;
    },

    selectedRouteSnapshot() {
        return {
            home: home ? { ...home } : null,
            stops: selectedRouteJobs().map((job) => ({ ...job })),
        };
    },

    async prepareSelectedRouteSnapshot() {
        activateRouteSlot("google");
        if (home?.latitude == null || home?.longitude == null) {
            throw new Error("Verify the Home location before optimizing the route.");
        }

        return {
            home: home ? { ...home } : null,
            stops: selectedRouteJobs().map((job) => ({ ...job })),
        };
    },

    applyGoogleRouteResult(request, response, {atomicSchedule=false,schedule=null}={}) {
        const validated =
            globalThis.FMRGoogleRouteContract.validateBackendResponse(
                request,
                response,
            );
        const currentSelection = (routeHistory.google?.routeIds || [])
            .map((id) => jobs.find((job) => job.id === id))
            .filter(Boolean);
        const ordered = globalThis.FMRGoogleRouteContract.applyOrderedStopIds(
            currentSelection,
            validated.orderedStopIds,
        );

        const googleRouteIds = ordered.map((job) => job.id);
        if(atomicSchedule&&globalThis.FMRLocalWorkWriterGate){
            let next=replaceRoute(routeHistory,"google",googleRouteIds,savedJobIds(),{fromHome:true});
            next=setRouteOptimizationStatus(next,"google","google_optimized",savedJobIds());
            // Apply legacy compatibility rebase and schedule preparation
            // before the actual owner write, never between two writes.
            next=globalThis.FMRRouteHistory.prepareRouteHistoryWrite(localStorage,next,savedJobIds());
            if(schedule)next=globalThis.FMRRouteHistory.prepareGoogleSchedule(
                next,schedule,schedule.basisKey,googleRouteIds,savedJobIds());
            routeHistory=writeRouteHistory(localStorage,next,savedJobIds(),{ownerAction:"google-optimize"});
        }else persistRouteSlot("google", googleRouteIds, "google_optimized");
        activeRouteSlot = "google";
        routeIds = routeHistory.google?.routeIds.slice() || [];
        renderRouteList();
        renderJobsList();
        renderRouteChoice();

        return {
            orderedStopIds: routeIds.slice(),
            totalDistanceMeters: validated.totalDistanceMeters,
            totalDurationSeconds: validated.totalDurationSeconds,
        };
    },

    googleInsertionContext(newStopId, fieldOrigin = null) {
        return googleInsertionContext(newStopId, fieldOrigin);
    },

    chooseGoogleInsertionOrigin(newStopId) {
        return chooseGoogleInsertionOrigin(newStopId);
    },

    async prepareGoogleInsertionSnapshot(newStopId, fieldOrigin = null) {
        return prepareGoogleInsertionSnapshot(newStopId, fieldOrigin);
    },

    applyGoogleInsertionResult({ expected, request, response, schedule = null }) {
        const current = googleInsertionContext(expected?.newStopId, expected?.fieldOrigin);
        if (current.guard !== expected.guard) {
            throw new Error("The saved route or address changed during Google calculation. Nothing was inserted.");
        }
        if (routeOrderSendPromise) {
            throw new Error("A workbook route send is in progress. No new stop was inserted.");
        }
        const validated =
            globalThis.FMRGoogleRouteContract.validateBackendResponse(
                request,
                response,
            );
        const movingIds = current.movingIds;
        const insertion = movingIds.length === 1 ? { newStopId: movingIds[0] } : { newStopIds: movingIds };
        if (JSON.stringify(request.insertion) !== JSON.stringify(insertion)) {
            throw new Error("The Google insertion request does not match the chosen address.");
        }
        const expectedOrigin = expected.fieldOrigin
            ? globalThis.FMRRemainingReplan.point(expected.fieldOrigin.origin, "Starting location") : null;
        if (current.fieldStart !== Boolean(expectedOrigin) ||
            JSON.stringify(request.origin ?? null) !== JSON.stringify(expectedOrigin)) {
            throw new Error("The Google insertion starting location does not match the confirmed field origin.");
        }
        const insertionWrite = {
            planId: expected.planId,
            planRevision: expected.planRevision,
            dayId: expected.dayId,
            originalIds: expected.originalIds,
            newStopId: expected.newStopId,
            orderedIds: validated.orderedStopIds,
            schedule,
            fieldStart: current.fieldStart,
            confirmedAction: current.decision?.kind,
            movedPlan: current.move?.plan,
        };
        const routeApi = globalThis.FMRRouteHistory;
        let written;
        if (current.move) {
            const history = readRouteHistory(localStorage, savedJobIds());
            const next = routeApi.prepareGoogleInsertion(history, insertionWrite, savedJobIds());
            written = globalThis.FMRRoutePlanControls.commitPlanAndPlanning({
                expectedHistory: history, beforePlanning: current.beforePlanning,
                nextPlan: next.activePlan, nextPlanning: current.move.planningRecords,
                stops: readStops(localStorage).stops,
            });
        } else {
            written = routeApi.commitGoogleInsertion(localStorage, insertionWrite, savedJobIds(), {ownerAction:"google-insert"});
        }
        routeHistory = written;
        activeRouteSlot = "google";
        routeIds = written.google?.routeIds.slice() || [];
        appliedReplanOrigin = expected.fieldOrigin ? {
            basis: globalThis.FMRRemainingReplan.mapBasis(written, "google", home, selectedRouteJobs()),
            origin: expected.fieldOrigin.origin,
        } : null;
        renderAll();
        return { orderedStopIds: routeIds.slice() };
    },

    setGoogleInsertionBusy(value) {
        googleInsertionBusy = Boolean(value);
        renderGoogleInsertionChoices();
        renderNewRouteAvailable();
    },

    async applyWorkbookInboxFromBackend(
        inbox,
        { allowStaleConfirmation = true } = {},
    ) {
        return syncWorkbookInboxFrom(
            async () => JSON.stringify(inbox),
            { allowStaleConfirmation },
        );
    },

    setRouteStatus(message) {
        if (els.routeStatus) {
            els.routeStatus.textContent = String(message || "");
        }
    },

    setOptimizerFeedback(message) {
        writeOptimizationFeedback(message, "google");
    },
});

showPage("home");
renderAll();
refreshAddressSuggestions();

// ============================================================================
// PHASE 2H-C2 — Planner Map/List and Responsive Presentation
// ============================================================================
if (!globalThis.FMRPlannerModel) {
    throw new Error("Free Map Router planner model failed to load.");
}

const { buildPlannerModel, workItemKey: plannerWorkItemKey } =
    globalThis.FMRPlannerModel;

const plannerEls = {
    routePage: document.getElementById("routePage"),
    daySummary: document.getElementById("plannerDaySummary"),
    map: document.getElementById("plannerMap"),
    mapStatus: document.getElementById("plannerMapStatus"),
    mapEmpty: document.getElementById("plannerMapEmpty"),
    workspace: document.getElementById("plannerWorkspace"),
    viewToggle: document.getElementById("plannerViewToggle"),
};

let plannerMap = null;
let plannerMarkersByStopId = new Map();
let plannerFocusedStopId = null;
let plannerViewMode = "list";

function refreshPlannerRouteHistory() {
    routeHistory = readRouteHistory(localStorage, savedJobIds());
    routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
}

function plannerDayContext() {
    const workday = globalThis.FMRWorkdayContext;
    try {
        return (
            workday?.displayContext?.(localStorage)?.context ||
            routeHistory.dayContext ||
            null
        );
    } catch {
        return routeHistory.dayContext || null;
    }
}

function plannerWorkItemDetails(manualGigs) {
    const details = {};
    for (const gig of Array.isArray(manualGigs) ? manualGigs : []) {
        const gigId = String(gig?.id || "").trim();
        if (!gigId) continue;
        details[plannerWorkItemKey("gig", gigId)] = {
            source: String(gig?.source || "").trim(),
            workOrderId: String(gig?.workOrderId || "").trim() || null,
            expectedPay:
                gig?.expectedPay === null || gig?.expectedPay === undefined
                    ? null
                    : Number(gig.expectedPay),
            dueDate: String(gig?.dueDate || "").trim() || null,
            completedDate: String(gig?.completedDate || "").trim() || null,
            notes: String(gig?.notes || "").trim(),
        };
    }
    return details;
}

function plannerServiceByStopId(snapshot, projection) {
    if (!projection?.complete) return null;
    const serviceByStopId = {};
    for (const stop of projection.stops || []) {
        const minutes = Number(stop?.serviceMinutes);
        if (!Number.isFinite(minutes) || minutes < 0) return null;
        const seconds = minutes * 60;
        const rounded = Math.round(seconds);
        if (Math.abs(seconds - rounded) > 1e-9) return null;
        serviceByStopId[stop.stopId] = rounded;
    }
    for (const stopId of snapshot?.routeIds || []) {
        if (!Object.hasOwn(serviceByStopId, stopId)) {
            serviceByStopId[stopId] = 0;
        }
    }
    return serviceByStopId;
}

function currentPlannerScheduleBasis(snapshot, projection, dayContext) {
    if (
        activeRouteSlot !== "google" ||
        !snapshot?.schedule ||
        !home
    ) {
        return "";
    }
    if (
        globalThis.FMRWorkdayContext?.homeByRestrictionEnabled?.(document) ===
        false
    ) {
        return "";
    }
    const googleBrowser = globalThis.FMRGoogleRouteBrowser;
    if (
        typeof googleBrowser?.resolveLocalRouteInstant !== "function" ||
        typeof googleBrowser?.buildScheduleBasisKey !== "function"
    ) {
        return "";
    }
    const serviceByStopId = plannerServiceByStopId(snapshot, projection);
    if (!serviceByStopId || !dayContext) return "";
    try {
        const timing = {
            departureTime: googleBrowser.resolveLocalRouteInstant(
                dayContext.routeDate,
                dayContext.departureTime,
                dayContext.timeZone,
            ),
            homeByTime: googleBrowser.resolveLocalRouteInstant(
                dayContext.routeDate,
                dayContext.homeByTime,
                dayContext.timeZone,
            ),
        };
        return googleBrowser.buildScheduleBasisKey({
            routeIds: snapshot.routeIds || [],
            home,
            serviceByStopId,
            timing,
            ...tollOptions(),
        });
    } catch {
        return "";
    }
}

function activePlannerModel() {
    refreshPlannerRouteHistory();
    const snapshot = routeHistory[activeRouteSlot] || {
        routeIds: [],
        orderIdsByStopId: {},
        gigIdsByStopId: {},
        optimizationStatus: "not_optimized",
        schedule: null,
    };
    const manualGigs = readGigs(localStorage, savedJobIds());
    const paySummary = summarizeRouteExpectedPay(snapshot, manualGigs);
    const dayContext = plannerDayContext();
    let projection = null;
    let plannerError = "";
    try {
        projection =
            globalThis.FMRWorkItemPlanningRuntime?.projectRoute?.(snapshot) ||
            null;
    } catch (error) {
        plannerError =
            error?.message || "Route work could not be summarized safely.";
    }
    const currentScheduleBasisKey = currentPlannerScheduleBasis(
        snapshot,
        projection,
        dayContext,
    );
    const model = buildPlannerModel({
        routeSlot: activeRouteSlot,
        routeSnapshot: snapshot,
        savedStops: jobs,
        routePlanningProjection: projection,
        workItemDetails: plannerWorkItemDetails(manualGigs),
        currentScheduleBasisKey,
        paySummary,
        dayContext,
    });
    return { model, plannerError };
}

function plannerDurationText(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value < 0) return "Unavailable";
    const minutes = Math.round(value / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
}

function plannerMinutesText(value) {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes < 0) return "unknown";
    if (minutes < 60) return `${Math.round(minutes * 10) / 10} min`;
    const hours = Math.floor(minutes / 60);
    const remainder = Math.round((minutes - hours * 60) * 10) / 10;
    return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
}

function plannerClockText(instant, timeZone) {
    if (!instant) return "Unavailable";
    const date = new Date(instant);
    if (Number.isNaN(date.getTime())) return "Unavailable";
    try {
        return new Intl.DateTimeFormat("en-US", {
            timeZone: timeZone || "UTC",
            hour: "numeric",
            minute: "2-digit",
        }).format(date);
    } catch {
        return "Unavailable";
    }
}

function plannerOptimizationText(status) {
    return (
        {
            basic_optimized: "Basic Optimized",
            google_optimized: "Google Optimized",
            manually_changed: "Manually Changed",
            not_optimized: "Not Optimized",
        }[status] || "Not Optimized"
    );
}

function plannerSummaryItem(label, value) {
    const item = document.createElement("div");
    item.className = "plannerSummaryItem";
    const name = document.createElement("span");
    name.className = "plannerSummaryLabel";
    name.textContent = label;
    const content = document.createElement("span");
    content.className = "plannerSummaryValue";
    content.textContent = value;
    item.append(name, content);
    return item;
}

function renderPlannerDaySummary(model, plannerError = "") {
    if (!plannerEls.daySummary) return;
    const summary = model?.daySummary || {};
    const timeZone = plannerDayContext()?.timeZone || "UTC";
    const routeName =
        activeRouteSlot === "basic" ? "Basic Route" : "Google Route";
    const service = summary.serviceComplete
        ? plannerMinutesText(summary.serviceMinutes || 0)
        : `${plannerMinutesText(summary.knownServiceMinutes || 0)} known + incomplete`;
    const pay = summary.hasRepresentedWork
        ? `${moneyText(summary.expectedPayKnown)}${summary.payComplete ? "" : " + incomplete"}`
        : "No attached pay";
    const preferred =
        summary.preferredFinishStatus === "met"
            ? "Met"
            : summary.preferredFinishStatus === "overrun"
              ? `Over by ${summary.preferredFinishOverrunMinutes} min`
              : "Unavailable";
    const homeBy =
        summary.homeByStatus === "met"
            ? "Met"
            : summary.homeByStatus === "conflict"
              ? `Late by ${summary.homeByConflictMinutes} min`
              : "Unavailable";

    plannerEls.daySummary.innerHTML = "";
    const routeDateText =
        [summary.routeDate, summary.departureTime]
            .filter(Boolean)
            .join(" • ") || "Not set";
    const items = [
        [
            "Route",
            `${routeName} • ${plannerOptimizationText(summary.optimizationStatus)}`,
        ],
        ["Workday", routeDateText],
        [
            "Stops / work",
            `${summary.physicalStopCount || 0} stops • ${summary.workItemCount || 0} work items`,
        ],
        ["Expected pay", pay],
        ["Service", service],
        [
            "Traffic travel",
            summary.travelDurationSeconds === null
                ? "Unavailable"
                : plannerDurationText(summary.travelDurationSeconds),
        ],
        ["Field finish", plannerClockText(summary.fieldWorkFinishTime, timeZone)],
        ["Home", plannerClockText(summary.homeTime, timeZone)],
        ["Preferred finish", preferred],
        ["Home By", homeBy],
        [
            "Map",
            `${Math.max(
                0,
                (summary.physicalStopCount || 0) -
                    (summary.unplottableStopCount || 0),
            )} plotted • ${summary.unplottableStopCount || 0} unplottable`,
        ],
    ];
    for (const [label, value] of items) {
        plannerEls.daySummary.appendChild(plannerSummaryItem(label, value));
    }
    const message = document.createElement("p");
    message.className = "plannerSummaryMessage tiny muted";
    message.textContent =
        plannerError ||
        model?.timingConfidence?.reason ||
        "Planner facts are current for the displayed route.";
    plannerEls.daySummary.appendChild(message);
}

function plannerWorkIdentity(item, card) {
    if (item.kind === "workbook") {
        return `${card.source || item.source || "InspectorADE"} Order ${item.workItemId}`;
    }
    const source = item.source || "Manual";
    const workOrder = item.workOrderId ? ` • WO ${item.workOrderId}` : "";
    return `${source} Gig ${item.workItemId}${workOrder}`;
}

function plannerWorkFacts(item, omitService = false) {
    const facts = [];
    if (!omitService) facts.push(item.serviceMinutes === null
        ? "Service unknown"
        : `Service ${plannerMinutesText(item.serviceMinutes)}`);
    if (item.assignedDate) facts.push(`Assigned ${item.assignedDate}`);
    if (item.lockedDay) facts.push("Locked day");
    if (item.dueDate) facts.push(`Due ${item.dueDate}`);
    if (item.expectedPay !== null) facts.push(`Pay ${moneyText(item.expectedPay)}`);
    return facts.join(" • ");
}

function plannerStopHeader(card, timeZone) {
    const header = document.createElement("span");
    header.className = "plannerStopHeader";
    const number = document.createElement("span");
    number.className = "plannerStopNumber";
    number.textContent = String(card.routeNumber).padStart(2, "0");
    const address = document.createElement("span");
    address.className = "plannerStopAddress";
    address.textContent = card.address || card.stopId;
    const meta = document.createElement("span");
    meta.className = "plannerStopMeta";
    if (card.source) {
        const source = document.createElement("span");
        source.className = "plannerSourceTag";
        source.textContent = card.source;
        meta.appendChild(source);
    }
    if (card.etaTime) {
        const eta = document.createElement("span");
        eta.className = "plannerEtaTag";
        eta.textContent = `ETA ${plannerClockText(card.etaTime, timeZone)}`;
        meta.appendChild(eta);
    }
    const mapState = document.createElement("span");
    mapState.className = "plannerMapTag";
    mapState.textContent = card.mapPlottable ? "Mapped" : "No saved map pin";
    meta.appendChild(mapState);
    const service = document.createElement("span");
    service.dataset.fmrStopServiceTime = "true";
    service.className = "tiny muted";
    service.textContent = card.serviceComplete
        ? `Service: ${plannerMinutesText(card.serviceMinutes || 0)}`
        : `Service: ${plannerMinutesText(card.knownServiceMinutes || 0)} known + incomplete`;
    meta.appendChild(service);
    header.append(number, address, meta);
    appendStreetConflictWarning(
        header, card.address,
        jobs.find((job) => job.id === card.stopId)?.addressAliases || [],
    );
    return header;
}

function plannerWorkRows(card) {
    const list = document.createElement("div");
    list.className = "plannerWorkList";
    for (const item of card.workItems || []) {
        const row = document.createElement("div");
        row.className = "plannerWorkRow";
        row.dataset.workKind = item.kind;
        row.dataset.workItemId = item.workItemId;
        const identity = document.createElement("div");
        identity.className = "plannerWorkIdentity";
        identity.textContent = plannerWorkIdentity(item, card);
        const facts = document.createElement("div");
        facts.className = "plannerWorkFacts";
        // Only suppress a duplicate if the exact single-item and stop totals agree.
        facts.textContent = plannerWorkFacts(item, card.workItems.length === 1 &&
            card.serviceComplete === true && item.serviceMinutes !== null &&
            item.serviceMinutes === card.serviceMinutes);
        row.append(identity, facts);
        list.appendChild(row);
    }
    return list;
}

// Replan coordinates are not written to localStorage, backups or shared Drive.
function currentReplanMapOrigin() {
    const api = globalThis.FMRRemainingReplan;
    const applied = api.savedOriginIsCurrent(appliedReplanOrigin?.origin, jobs)
        ? appliedReplanOrigin : null;
    return api.mapOrigin(routeHistory, activeRouteSlot, home, selectedRouteJobs(), applied);
}

function renderRemainingReplanControl() {
    const button = document.getElementById("replanRemaining");
    if (button) button.disabled = !home || !routeIds.length || Boolean(routeOrderSendPromise);
}

function remainingReplanContext() {
    if (routeOrderSendPromise || workbookInboxApplying || sharedAddressSaveBusy ||
        editingJobId || googleInsertionBusy || pendingAssumedRouteLocation) {
        throw new Error("Finish the current route or address operation before replanning.");
    }
    const api = globalThis.FMRRemainingReplan;
    const routeApi = globalThis.FMRRouteHistory;
    const expected = routeApi.prepareRemainingReplan(localStorage, activeRouteSlot, savedJobIds());
    const history = readRouteHistory(localStorage, savedJobIds());
    const savedHome = readHome(localStorage);
    const saved = readStops(localStorage).stops;
    const stops = expected.originalIds.map(id => saved.find(stop => stop.id === id));
    const displayed = expected.originalIds.map(id => jobs.find(stop => stop.id === id));
    if (!savedHome || stops.some(stop => !stop) ||
        JSON.stringify(routeIds) !== JSON.stringify(expected.originalIds) ||
        JSON.stringify(history.activePlan) !== expected.planBasis ||
        JSON.stringify(savedHome) !== JSON.stringify(home) ||
        JSON.stringify(stops) !== JSON.stringify(displayed)) {
        throw new Error("Saved addresses or Home changed. Refresh and replan again.");
    }
    api.point(savedHome, "Home");
    const assumed = globalThis.FMRAssumedRouteLocation.read(localStorage, history, activeRouteSlot, saved);
    const assumedStop = assumed && saved.find(stop => stop.id === assumed.stopId);
    const startingAddresses = api.savedAddressOrigins(saved);
    const dayContext = history.dayContext;
    const enforceHomeBy = globalThis.FMRWorkdayContext?.homeByRestrictionEnabled?.(document) !== false;
    const serviceByStopId = activeRouteSlot === "google"
        ? plannerServiceByStopId(history.google, globalThis.FMRWorkItemPlanningRuntime?.projectRoute?.(history.google))
        : null;
    return {
        expected, slot: activeRouteSlot, home: savedHome, stops, dayContext,
        assumedStop, startingAddresses, enforceHomeBy, serviceByStopId,
        ...tollOptions(),
        guard: JSON.stringify({
            expected, home: savedHome, stops, assumed, assumedStop, startingAddresses,
            enforceHomeBy, serviceByStopId, ...tollOptions(),
        }),
    };
}

function replanElement(id) { return document.getElementById(id); }

function replanMatchingAddresses(state) {
    return globalThis.FMRRemainingReplan.nearbyStartingAddresses(
        state?.context.startingAddresses || [], replanElement("replanAddressSearch").value,
        state?.nearbyLocation || null, state?.radius || "5",
    );
}

function renderRemainingReplanDialog(state) {
    const ready = Boolean(state?.result);
    replanElement("replanGps").disabled = !state || state.calculating;
    replanElement("replanHeading").disabled = !state?.context.assumedStop || state.calculating;
    replanElement("replanHeading").textContent = state?.context.assumedStop
        ? "Use Saved Location — " + state.context.assumedStop.address : "Use Saved Location (not set)";
    const addresses = state?.context.startingAddresses || [];
    const search = replanElement("replanAddressSearch");
    search.disabled = !state || state.calculating || !addresses.length;
    const matches = replanMatchingAddresses(state);
    const radius = state?.radius || "5";
    replanElement("replanFindNearby").disabled = !state || state.calculating || !addresses.length;
    for (const value of globalThis.FMRRemainingReplan.RADIUS_OPTIONS) {
        const button = replanElement("replanRadius" + value);
        button.disabled = !state || state.calculating;
        button.setAttribute("aria-pressed", String(value === radius));
        button.style.fontWeight = value === radius ? "bold" : "";
        button.style.outline = value === radius ? "2px solid currentColor" : "";
    }
    replanElement("replanRadiusStatus").textContent = state?.nearbyLocation
        ? radius === "all" ? "All pinned addresses, nearest first." : "Within " + radius + " mi of GPS (straight-line distance)."
        : state?.nearbyError || "Find nearby to use GPS. Until then, all pinned addresses are searchable.";
    const selectedOrigin = matches.find(row => row.origin.savedStopId === state?.selectedAddressId)?.origin;
    replanElement("replanAddressSummary").textContent = selectedOrigin
        ? selectedOrigin.label.replace("Assumed start — ", "") : "Choose starting address";
    for (const button of replanElement("replanStartAddress").children) {
        button.disabled = !state || state.calculating;
        const selected = button.value === state?.selectedAddressId;
        button.setAttribute("aria-pressed", String(selected));
        button.style.fontWeight = selected ? "bold" : "";
        button.style.outline = selected ? "2px solid currentColor" : "";
    }
    replanElement("replanUseAddress").disabled = !state || state.calculating ||
        !matches.some(row => row.origin.savedStopId === state.selectedAddressId);
    replanElement("replanApply").disabled = !ready || state.calculating;
    replanElement("replanPreview").hidden = !ready;
    const status = replanElement("replanStatus");
    status.textContent = state?.message || "";
    status.setAttribute("aria-busy", String(Boolean(state?.calculating)));
    replanElement("replanPreview").textContent = "";
    if (ready) {
        replanElement("replanOriginSummary").textContent = "Starting from: " + state.origin.label.replace(/^(Heading Here|Assumed start) — /, "") + " • End: Home";
        const list = replanElement("replanPreview");
        for (const id of state.result.orderedIds) {
            const li = document.createElement("li");
            li.textContent = state.context.stops.find(stop => stop.id === id).address;
            list.appendChild(li);
        }
    } else {
        replanElement("replanOriginSummary").textContent = "";
    }
}

function populateReplanStartingAddresses(state) {
    const list = replanElement("replanStartAddress");
    const addresses = state.context.startingAddresses;
    const matches = replanMatchingAddresses(state);
    if (!matches.some(row => row.origin.savedStopId === state.selectedAddressId)) state.selectedAddressId = "";
    list.textContent = "";
    const query = replanElement("replanAddressSearch").value.trim();
    const nearby = state.nearbyLocation && state.radius !== "all";
    replanElement("replanAddressMatchCount").textContent = !addresses.length ? "No saved addresses with map pins."
        : matches.length ? matches.length + (query ? " matching" : nearby ? " nearby" : " saved") +
            " address" + (matches.length === 1 ? "" : "es")
        : nearby ? "No addresses found within this radius. Increase the radius or choose All."
            : "No matching addresses.";
    for (const {origin, miles} of matches) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btnSmall";
        button.style.cssText = "width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere;";
        button.value = origin.savedStopId;
        const address = origin.label.replace("Assumed start — ", "");
        button.textContent = address + (miles == null ? "" : " — " + miles.toFixed(1) + " mi");
        button.setAttribute("aria-pressed", String(origin.savedStopId === state.selectedAddressId));
        button.addEventListener("click", () => {
            if (pendingRemainingReplan !== state || state.calculating ||
                !replanMatchingAddresses(state).some(row => row.origin.savedStopId === origin.savedStopId)) return;
            state.selectedAddressId = origin.savedStopId;
            state.result = null;
            state.origin = null;
            state.message = "Selected: " + address + ". Press Use this address.";
            replanElement("replanAddressPicker").open = false;
            renderRemainingReplanDialog(state);
        });
        list.appendChild(button);
    }
}

function beginRemainingReplan() {
    if (pendingRemainingReplan) return;
    const dialog = replanElement("remainingReplanDialog");
    try {
        const context = remainingReplanContext();
        pendingRemainingReplan = {
            context, calculating: false, result: null, origin: null, selectedAddressId: "",
            radius: globalThis.FMRRemainingReplan.readRadiusPreference(localStorage),
            nearbyLocation: null, nearbyError: "",
            message: (context.slot === "basic" ? "Basic" : "Google") +
                " Route — " + context.stops.length + " remaining stops. Choose your starting location.",
        };
        replanElement("replanAddressSearch").value = "";
        replanElement("replanAddressPicker").open = false;
        populateReplanStartingAddresses(pendingRemainingReplan);
        renderRemainingReplanDialog(pendingRemainingReplan);
        dialog.showModal();
    } catch (error) {
        pendingRemainingReplan = null;
        els.routeStatus.textContent = error?.message || "Could not start replanning.";
    }
}

function closeRemainingReplan() {
    pendingRemainingReplan = null;
    const dialog = replanElement("remainingReplanDialog");
    if (dialog?.open) dialog.close();
}

async function calculateRemainingReplan(source) {
    const state = pendingRemainingReplan;
    if (!state || state.calculating) return;
    state.calculating = true;
    state.result = null;
    state.origin = null;
    state.message = source === "gps" ? "Getting your location…" : "Preparing assumed location…";
    renderRemainingReplanDialog(state);
    try {
        const api = globalThis.FMRRemainingReplan;
        const origin = source === "gps"
            ? await api.requestGps(globalThis.navigator?.geolocation)
            : source === "heading" ? api.headingOrigin(state.context.assumedStop)
                : replanMatchingAddresses(state).find(row => row.origin.savedStopId === state.selectedAddressId)?.origin;
        if (!origin) throw new Error("Choose a saved starting address with a map pin.");
        if (pendingRemainingReplan !== state) return;
        const current = remainingReplanContext();
        if (current.guard !== state.context.guard) {
            throw new Error("The route changed. Cancel and reopen replanning.");
        }
        state.message = "Calculating remaining stops…";
        renderRemainingReplanDialog(state);
        const result = await api.calculate(state.context, origin, calculateRemainingGoogle);
        if (pendingRemainingReplan !== state) return;
        if (remainingReplanContext().guard !== state.context.guard) {
            throw new Error("The route changed during calculation. Cancel and replan again.");
        }
        state.origin = origin;
        state.result = result;
        state.message = result.summary;
    } catch (error) {
        state.message = error?.message || "Replan failed. Existing route kept.";
    } finally {
        if (pendingRemainingReplan === state) {
            state.calculating = false;
            renderRemainingReplanDialog(state);
        }
    }
}

async function findNearbyReplanAddresses() {
    const state = pendingRemainingReplan;
    if (!state || state.calculating || !state.context.startingAddresses.length) return;
    state.calculating = true;
    state.result = null;
    state.origin = null;
    state.selectedAddressId = "";
    state.nearbyLocation = null;
    state.nearbyError = "";
    state.message = "Getting location for nearby addresses…";
    renderRemainingReplanDialog(state);
    try {
        const fix = await globalThis.FMRRemainingReplan.requestGps(globalThis.navigator?.geolocation);
        if (pendingRemainingReplan !== state) return;
        state.nearbyLocation = fix;
        state.message = "Choose a nearby saved address.";
    } catch {
        if (pendingRemainingReplan !== state) return;
        state.nearbyError = "GPS unavailable or inaccurate. Searching all pinned addresses instead.";
        state.message = state.nearbyError;
    } finally {
        if (pendingRemainingReplan === state) {
            state.calculating = false;
            replanElement("replanAddressPicker").open = true;
            populateReplanStartingAddresses(state);
            renderRemainingReplanDialog(state);
        }
    }
}

function changeReplanRadius(value) {
    const state = pendingRemainingReplan;
    if (!state || state.calculating) return;
    state.radius = globalThis.FMRRemainingReplan.writeRadiusPreference(localStorage, value);
    state.result = null;
    state.origin = null;
    state.message = state.nearbyLocation ? "Choose a starting address." : "Find nearby to apply the radius.";
    populateReplanStartingAddresses(state);
    renderRemainingReplanDialog(state);
}

function applyRemainingReplan() {
    const state = pendingRemainingReplan;
    if (!state?.result || state.calculating) return false;
    try {
        const current = remainingReplanContext();
        if (current.guard !== state.context.guard) {
            throw new Error("The route, starting address or work times changed. Cancel and replan again.");
        }
        const written = globalThis.FMRRouteHistory.commitRemainingReplan(
            localStorage, state.context.expected, state.result.orderedIds, savedJobIds(),
            {ownerAction:"remaining-replan"},
        );
        routeHistory = written;
        routeIds = written[activeRouteSlot]?.routeIds.slice() || [];
        appliedReplanOrigin = {
            basis: globalThis.FMRRemainingReplan.mapBasis(written, activeRouteSlot, home, selectedRouteJobs()),
            origin: state.origin,
        };
    } catch (error) {
        state.result = null;
        state.message = error?.message || "The proposed route could not be applied.";
        renderRemainingReplanDialog(state);
        return false;
    }
    closeRemainingReplan();
    try { globalThis.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"remaining-replan"}); } catch { /* keep committed local work */ }
    try {
        renderAll();
        els.routeStatus.textContent = "Remaining route applied. " + routeIds.length +
            " stops kept. " + state.result.summary + " Previous saved arrival estimates cleared.";
    } catch {
        els.routeStatus.textContent = "Route saved. Reload FNR to refresh the route display.";
    }
    return true;
}

replanElement("replanRemaining")?.addEventListener("click", beginRemainingReplan);
replanElement("replanGps")?.addEventListener("click", () => void calculateRemainingReplan("gps"));
replanElement("replanHeading")?.addEventListener("click", () => void calculateRemainingReplan("heading"));
replanElement("replanFindNearby")?.addEventListener("click", () => void findNearbyReplanAddresses());
for (const value of globalThis.FMRRemainingReplan.RADIUS_OPTIONS) {
    replanElement("replanRadius" + value)?.addEventListener("click", () => changeReplanRadius(value));
}
replanElement("replanAddressSearch")?.addEventListener("input", () => {
    const state = pendingRemainingReplan;
    if (!state || state.calculating) return;
    populateReplanStartingAddresses(state);
    state.result = null;
    state.origin = null;
    state.message = "Choose a matching saved address, then use this address.";
    renderRemainingReplanDialog(state);
});
replanElement("replanUseAddress")?.addEventListener("click", () => void calculateRemainingReplan("address"));
replanElement("replanApply")?.addEventListener("click", applyRemainingReplan);
replanElement("replanCancel")?.addEventListener("click", closeRemainingReplan);
replanElement("remainingReplanDialog")?.addEventListener("cancel", event => {
    event.preventDefault();
    closeRemainingReplan();
});
replanElement("remainingReplanDialog")?.addEventListener("close", () => {
    if (!replanElement("remainingReplanDialog").open) pendingRemainingReplan = null;
});

// Heading Here is a device-local assumption, not GPS, job completion or navigation.
function renderAssumedRouteLocationStatus() {
    const node = els.assumedRouteLocationStatus;
    if (!node) return;
    const selection = globalThis.FMRAssumedRouteLocation.read(
        localStorage, routeHistory, activeRouteSlot, jobs,
    );
    const stop = selection && jobs.find((job) => job.id === selection.stopId);
    node.hidden = !stop;
    node.textContent = stop
        ? `Assumed location: ${stop.address} (not GPS)`
        : "";
}

function beginAssumedRouteLocation(stopId) {
    const dialog = els.assumedRouteLocationDialog;
    if (!dialog) return false;
    const current = readRouteHistory(localStorage, savedJobIds());
    let proposed;
    try {
        proposed = globalThis.FMRAssumedRouteLocation.prepare(
            current, activeRouteSlot, stopId, jobs,
        );
    } catch (error) {
        if (els.routeStatus) {
            els.routeStatus.textContent = error?.message || "Could not select that route stop.";
        }
        return false;
    }
    pendingAssumedRouteLocation = proposed;
    const stop = jobs.find((job) => job.id === stopId);
    if (els.assumedRouteLocationAddress) {
        els.assumedRouteLocationAddress.textContent = stop?.address || stopId;
    }
    if (els.assumedRouteLocationDescription) {
        els.assumedRouteLocationDescription.textContent =
            "FMR will assume you're at this address, not use GPS. No jobs will be marked completed, and your route will not change.";
    }
    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        dialog.setAttribute("open", "");
    }
    return true;
}

function closeAssumedRouteLocationDialog() {
    pendingAssumedRouteLocation = null;
    if (typeof els.assumedRouteLocationDialog?.close === "function") {
        els.assumedRouteLocationDialog.close();
    } else {
        els.assumedRouteLocationDialog?.removeAttribute?.("open");
    }
}

function confirmAssumedRouteLocation() {
    const proposed = pendingAssumedRouteLocation;
    if (!proposed) return false;
    const current = readRouteHistory(localStorage, savedJobIds());
    try {
        globalThis.FMRAssumedRouteLocation.confirm(
            localStorage, proposed, current, activeRouteSlot, jobs,
        );
    } catch (error) {
        if (els.assumedRouteLocationDescription) {
            els.assumedRouteLocationDescription.textContent =
                error?.message || "The assumed location could not be saved.";
        }
        return false;
    }
    closeAssumedRouteLocationDialog();
    renderAssumedRouteLocationStatus();
    return true;
}

els.assumedRouteLocationContinue?.addEventListener(
    "click", confirmAssumedRouteLocation,
);
els.assumedRouteLocationCancel?.addEventListener(
    "click", closeAssumedRouteLocationDialog,
);
els.assumedRouteLocationDialog?.addEventListener("cancel", () => {
    pendingAssumedRouteLocation = null;
});
els.assumedRouteLocationDialog?.addEventListener("close", () => {
    pendingAssumedRouteLocation = null;
});

function focusPlannerStop(stopId) {
    const id = String(stopId || "").trim();
    if (!id || !routeIds.includes(id)) return false;
    plannerFocusedStopId = id;
    for (const card of document.querySelectorAll("#routeList > li[data-stop-id]")) {
        card.classList.toggle("isFocused", card.dataset.stopId === id);
    }
    const marker = plannerMarkersByStopId.get(id);
    if (marker) {
        marker.openTooltip?.();
        plannerMap?.panTo?.(marker.getLatLng());
    }
    return true;
}

function plannerCard(card, index, timeZone) {
    const li = document.createElement("li");
    li.className = "plannerStopCard";
    li.dataset.stopId = card.stopId;
    li.tabIndex = 0;
    if (plannerFocusedStopId === card.stopId) li.classList.add("isFocused");
    li.appendChild(plannerStopHeader(card, timeZone));
    li.appendChild(plannerWorkRows(card));
    const stopId = document.createElement("div");
    stopId.className = "plannerStopId";
    stopId.textContent = `Stop ID: ${card.stopId}`;
    const actions = document.createElement("div");
    actions.className = "plannerCardActions";
    const headingHereBtn = document.createElement("button");
    headingHereBtn.type = "button";
    headingHereBtn.textContent = "Set My Location";
    headingHereBtn.setAttribute("aria-label", `Set My Location: ${card.address || card.stopId}`);
    headingHereBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        beginAssumedRouteLocation(card.stopId);
    });
    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.textContent = "Up";
    upBtn.disabled = index === 0;
    upBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (index === 0) return;
        const tmp = routeIds[index - 1];
        routeIds[index - 1] = routeIds[index];
        routeIds[index] = tmp;
        persistActiveRoute("manually_changed",{publish:true});
        renderRouteList();
    });
    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.textContent = "Down";
    downBtn.disabled = index === routeIds.length - 1;
    downBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (index === routeIds.length - 1) return;
        const tmp = routeIds[index + 1];
        routeIds[index + 1] = routeIds[index];
        routeIds[index] = tmp;
        persistActiveRoute("manually_changed",{publish:true});
        renderRouteList();
    });
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        routeIds = routeIds.filter((id) => id !== card.stopId);
        persistActiveRoute(markRouteManuallyChanged(),{publish:true});
        if (plannerFocusedStopId === card.stopId) plannerFocusedStopId = null;
        renderRouteList();
        renderJobsList();
    });
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!jobs.some((job) => job.id === card.stopId)) return;
        const addEditView = document.getElementById("addressViewAddEdit");
        if (addEditView) addEditView.checked = true;
        showPage("addresses");
        startEditJob(card.stopId, true);
    });
    actions.appendChild(headingHereBtn);
    const manage = document.createElement("details");
    manage.className = "plannerManageStop frnDisclosure";
    const summary = document.createElement("summary");
    summary.textContent = "Manage Stop";
    const managementActions = document.createElement("div");
    managementActions.className = "plannerManagementActions";
    managementActions.append(upBtn, downBtn, editBtn, removeBtn);
    manage.append(summary, managementActions, stopId);
    // Reuse the existing completion control only on the current first stop.
    // Reparenting preserves its original Done & Navigate Next event handler.
    if (
        index === 0 &&
        card.stopId === routeIds[0] &&
        els.completeAndNavigateNext
    ) {
        actions.prepend(els.completeAndNavigateNext);
    }
    li.append(actions, manage);
    li.addEventListener("click", (event) => {
        if (event.target?.closest?.("button, summary")) return;
        focusPlannerStop(card.stopId);
    });
    li.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.target?.closest?.("button, summary")) return;
        event.preventDefault();
        focusPlannerStop(card.stopId);
    });
    return li;
}

function clearPlannerMarkers() {
    for (const marker of plannerMarkersByStopId.values()) marker.remove?.();
    plannerMarkersByStopId = new Map();
}

function plannerMapCanRender() {
    const mobile =
        globalThis.matchMedia?.("(max-width: 760px)")?.matches === true;
    return !mobile || plannerViewMode === "map";
}

function renderPlannerMap(model) {
    if (!plannerEls.mapStatus || !plannerEls.map || !plannerEls.mapEmpty) return;
    const plotted = model?.mapPlottableStopIds?.length || 0;
    const total = model?.stopCards?.length || 0;
    const unplottable = model?.unplottableStopIds?.length || 0;
    plannerEls.mapStatus.textContent =
        `${plotted} of ${total} route stop${total === 1 ? "" : "s"} plotted` +
        (unplottable
            ? ` • ${unplottable} without a saved display pin`
            : "");
    if (!plannerMapCanRender() || plannerEls.routePage?.hidden) return;
    clearPlannerMarkers();
    if (!globalThis.L || plotted === 0) {
        plannerEls.mapEmpty.hidden = false;
        plannerEls.mapEmpty.textContent = total
            ? "No route stops with saved display coordinates are available for this map. The full route remains in the list."
            : "Add route stops to see them on the map.";
        if (plannerMap) plannerMap.invalidateSize?.();
        return;
    }
    plannerEls.mapEmpty.hidden = true;
    if (!plannerMap) {
        plannerMap = globalThis.L.map(plannerEls.map, {
            zoomControl: true,
            attributionControl: true,
        });
        addFreeMapLayers(plannerMap);
    }
    const bounds = [];
    for (const card of model.stopCards || []) {
        if (!card.mapPlottable || !card.coordinates) continue;
        const point = [card.coordinates.latitude, card.coordinates.longitude];
        const marker = globalThis.L.marker(point, {
            draggable: false,
            title: `${card.routeNumber}. ${card.address}`,
            icon: globalThis.L.divIcon({
                className: "plannerMarkerHost",
                html: `<span class="plannerMarkerIcon">${String(card.routeNumber).padStart(2, "0")}</span>`,
                iconSize: [30, 30],
                iconAnchor: [15, 15],
            }),
        }).addTo(plannerMap);
        const tooltip = document.createElement("span");
        tooltip.textContent = `${card.routeNumber}. ${card.address}`;
        marker.bindTooltip(tooltip, { direction: "top" });
        marker.on("click", () => focusPlannerStop(card.stopId));
        plannerMarkersByStopId.set(card.stopId, marker);
        bounds.push(point);
    }
    plannerMap.invalidateSize?.();
    if (bounds.length === 1) plannerMap.setView(bounds[0], 15);
    else if (bounds.length > 1)
        plannerMap.fitBounds(bounds, { padding: [24, 24] });
    if (plannerFocusedStopId) focusPlannerStop(plannerFocusedStopId);
}

function renderPlannerRouteCards(model) {
    const list = els.routeList;
    if (!list) return;
    list.innerHTML = "";
    if (!home) {
        const li = document.createElement("li");
        li.className = "plannerEndpoint";
        li.textContent = "Save your Home Address first.";
        list.appendChild(li);
        return;
    }
    const start = document.createElement("li");
    start.className = "plannerEndpoint";
    start.textContent = `Starting from — ${(currentReplanMapOrigin()?.label || home.address).replace(/^(Heading Here|Assumed start) — /, "")}`;
    list.appendChild(start);
    if (!model.stopCards.length) {
        const li = document.createElement("li");
        li.className = "plannerEndpoint";
        li.textContent = "No addresses selected for route.";
        list.appendChild(li);
    } else {
        if (
            plannerFocusedStopId &&
            !model.stopCards.some((card) => card.stopId === plannerFocusedStopId)
        ) {
            plannerFocusedStopId = null;
        }
        const timeZone = plannerDayContext()?.timeZone || "UTC";
        model.stopCards.forEach((card, index) =>
            list.appendChild(plannerCard(card, index, timeZone)),
        );
    }
    const finish = document.createElement("li");
    finish.className = "plannerEndpoint";
    finish.textContent = `Finish — ${home.address}`;
    list.appendChild(finish);
}

function positionCurrentCompletionControl() {
    const button = els.completeAndNavigateNext;
    if (!button) return;
    const firstCard = document.querySelector("#routeList > li.plannerStopCard");
    const currentActions =
        firstCard && firstCard.dataset.stopId === routeIds[0]
            ? firstCard.querySelector(".plannerCardActions")
            : null;
    const mapOnlyOnPhone =
        plannerViewMode === "map" &&
        globalThis.matchMedia?.("(max-width: 760px)")?.matches === true;
    if (!mapOnlyOnPhone && currentActions) {
        currentActions.prepend(button);
    } else {
        document.querySelector("#routePage .plannerExecutionActions")
            ?.appendChild(button);
    }
}

function renderPlannerPresentation() {
    const { model, plannerError } = activePlannerModel();
    renderAssumedRouteLocationStatus();
    renderPlannerDaySummary(model, plannerError);
    renderPlannerRouteCards(model);
    positionCurrentCompletionControl();
    renderPlannerMap(model);
    return model;
}

function setPlannerView(mode) {
    plannerViewMode = mode === "map" ? "map" : "list";
    if (plannerEls.workspace) {
        plannerEls.workspace.dataset.plannerView = plannerViewMode;
    }
    for (const button of
        plannerEls.viewToggle?.querySelectorAll?.("[data-planner-view]") || []) {
        button.setAttribute(
            "aria-pressed",
            button.dataset.plannerView === plannerViewMode ? "true" : "false",
        );
    }
    positionCurrentCompletionControl();
    if (plannerViewMode === "map") {
        const { model } = activePlannerModel();
        renderPlannerMap(model);
    }
}

renderRouteList = function plannerAwareRenderRouteList() {
    refreshPlannerRouteHistory();
    const paused = navigationRoutePaused(routeHistory);
    renderNavigationPauseStatus();
    renderRouteChoice();
    renderGoogleInsertionChoices();
    renderRouteOptimizationStatus();
    renderRoutePaySummary();
    renderGoogleMapsActions();
    renderRemainingReplanControl();
    if (els.completeAndNavigateNext) {
        els.completeAndNavigateNext.disabled = paused || !home || routeIds.length === 0;
    }
    if (els.startRouteNavigation) {
        els.startRouteNavigation.disabled = paused || !home || routeIds.length === 0;
    }
    if (els.pauseRoute) els.pauseRoute.disabled = paused || !home || routeIds.length === 0;
    if (els.resumeRoute) els.resumeRoute.disabled = !paused;
    if (els.sendRouteOrder) {
        els.sendRouteOrder.disabled =
            routeIds.length === 0 || Boolean(routeOrderSendPromise);
    }
    if (els.reverseRoute) {
        els.reverseRoute.disabled =
            routeIds.length < 2 || Boolean(routeOrderSendPromise);
    }
    return renderPlannerPresentation();
};

const originalShowPageForC2 = showPage;
showPage = function plannerAwareShowPage(pageName) {
    const result = originalShowPageForC2(pageName);
    const resolved = ["home", "addresses", "import", "route", "settings"].includes(
        pageName,
    )
        ? pageName
        : "home";
    if (resolved === "route") {
        renderRouteList();
        plannerMap?.invalidateSize?.();
    }
    return result;
};

plannerEls.viewToggle?.addEventListener("click", (event) => {
    const button = event.target?.closest?.("[data-planner-view]");
    if (!button) return;
    setPlannerView(button.dataset.plannerView);
});

for (const inputId of [
    "routeDate",
    "routeDepartureTime",
    "routePreferredFinishTime",
    "routeHomeByTime",
    "routeHomeByEnabled",
]) {
    document.getElementById(inputId)?.addEventListener("change", () => {
        refreshPlannerRouteHistory();
        renderRouteList();
    });
}

document.addEventListener("submit", (event) => {
    if (event.target?.id !== "workItemPlanningForm") return;
    queueMicrotask(() => renderRouteList());
});

const routeBridgeBeforePlanner = globalThis.FMRRouteBridge;
globalThis.FMRRouteBridge = Object.freeze({
    ...routeBridgeBeforePlanner,
    setRouteStatus(message) {
        refreshPlannerRouteHistory();
        renderRouteList();
        const text = String(message || "");
        if (
            (text.startsWith("Tap Check for New Jobs to connect Google Drive") || text.startsWith("Tap Check Workbook Route to connect Google Drive")) &&
            els.workbookRouteCheckStatus
        ) {
            els.workbookRouteCheckStatus.textContent = text;
        } else if (els.routeStatus) {
            els.routeStatus.textContent = text;
        }
    },
});

setPlannerView("list");
renderRouteList();


if (globalThis.FMRStartup) {
    globalThis.FMRStartup.onReady(() => {
        const api = globalThis.FMRRollingBackupUI;
        if (!api) throw Error("Rolling backup controls unavailable.");
        const show = message => { if (els.googleDriveStatus) els.googleDriveStatus.textContent = message; };
        const showRoute = message => {
            show(message);
            if (els.routeStatus) els.routeStatus.textContent = message;
        };
        rollingBackupController = api.createController({
            storage: localStorage, sessionStorage: globalThis.sessionStorage,
            connection: () => globalThis.FMRRollingBackupConnection,
            capture: () => createBackup({ home, stops: jobs, routeIds, routes: routeHistory }),
            captureRouteIdentity: sharedAddressController
                ? record => sharedAddressController.captureRouteIdentity(record.stops, record.routes, record.gigs)
                : null,
            clearLocal: slot => {
                if (slot !== activeRouteSlot) return false;
                clearLocalRouteSelection();
                return true;
            },
            confirm: message => confirm(message), prompt: message => prompt(message),
            crypto: globalThis.crypto, online: () => navigator.onLine !== false,
            stageReload: () => globalThis.FMRStartup.enterSharedRestore(),
            status: show, routeStatus: showRoute,
        });
        const resume = () => { void rollingBackupController.resume().catch(error => showRoute(error?.message || "Pending shared clear needs review.")); };
        globalThis.addEventListener("online", resume);
        globalThis.FMRRouteConnection?.subscribe(connected => { if (connected) resume(); });
        resume();
    });
}
