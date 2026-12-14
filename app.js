Warning: truncated output (original token count: 63749)
Total output lines: 6036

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
    startNewRoute: document.getElementById("startNewRoute"),
    routeStatus: document.getElementById("routeStatus"),
    routeOptimizeFeedback: document.getElementById("routeOptimizeFeedback"),
    routeMapLinks: document.getElementById("routeMapLinks"),
    clearRoute: document.getElementById("clearRoute"),
    clearEntireLocalPlan: document.getElementById("clearEntireLocalPlan"),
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
function clearRouteSelection() {
    if (globalThis.FMRStartup) {
        if (!rollingBackupController) {
            if (els.routeStatus) els.routeStatus.textContent = "Shared backup is not ready. Refresh and retry.";
            return;
        }
        return rollingBackupController.clear(activeRouteSlot);
    }
    return clearLocalRouteSelection();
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
            +(routed.length||gigCount?" Local gig and route removals happen before shared address deletion and remain removed if sync fails.":"");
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
    btnSelectAll.textContent = "Select All";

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
        description.textContent = "Select addresses, clear the route or delete saved addresses.";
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
 …33749 tokens truncated…ress.addEventListener("input", () => {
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
        return !routeProjectionBusy() && !homeDraftChanged() && !pendingAddressDeletion;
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
        if (!request.insertion ||
            request.insertion.newStopId !== expected.newStopId) {
            throw new Error("The Google insertion request does not match the chosen address.");
        }
        const expectedOrigin = expected.fieldOrigin
            ? globalThis.FMRRemainingReplan.point(expected.fieldOrigin.origin, "Starting location") : null;
        if (current.fieldStart !== Boolean(expectedOrigin) ||
            JSON.stringify(request.origin ?? null) !== JSON.stringify(expectedOrigin)) {
            throw new Error("The Google insertion starting location does not match the confirmed field origin.");
        }
        const written = globalThis.FMRRouteHistory.commitGoogleInsertion(
            localStorage,
            {
                planId: expected.planId,
                planRevision: expected.planRevision,
                dayId: expected.dayId,
                originalIds: expected.originalIds,
                newStopId: expected.newStopId,
                orderedIds: validated.orderedStopIds,
                schedule,
                fieldStart: current.fieldStart,
            },
            savedJobIds(),
            {ownerAction:"google-insert"},
        );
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
