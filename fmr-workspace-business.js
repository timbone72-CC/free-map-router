"use strict";
const { buildBackendRequest, validateBackendResponse, RouteContractError } = require("./google-route-contract.js");
const { parseAddressInbox } = require("./inbox.js");
const { MAX_INBOX_BYTES, WORKBOOK_FOLDER_ID, WorkbookInboxError } = require("./workbook-inbox-reader.js");
const { GoogleRouteProviderError } = require("./google-route-provider.js");
const { DriveRecordError, MAX_BYTES, validateHandoff, createFirestoreDriveSaveStore, createGovernedDriveReader,
    createGovernedDriveWriter, createGovernedHandoffWriter, createIsolatedWorkbookInboxReader } = require("./fmr-drive-records.js");
const { validateMutation, validateReceipt, createFirestoreRollingBackupStore, createRollingBackupCoordinator } = require("./fmr-rolling-backup.js");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const { CATEGORIES } = require("./fmr-workspace-role-policy.js");
const { createGoogleAuthorization } = require("./fmr-google-authorization.js");
const { createGrantCoordinator, createFirestoreGrantStore } = require("./fmr-grant-coordinator.js");
const { createSharedSyncService } = require("./fmr-shared-sync-http.js");
const { createSharedLibraryGuard } = require("./fmr-shared-library-guard.js");

class BusinessError extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message = "Business operation could not be confirmed.") => new BusinessError(status, code, message);
const deny = () => fail(403, "BUSINESS_DENIED", "This workspace or device is not authorized for this operation.");
const disabled = () => fail(403, "CANDIDATE_DATA_DISABLED", "This operation is not enabled on the candidate.");
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const hash = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const fileId = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(v) && v !== WORKBOOK_FOLDER_ID;
const action = name => ({ action: name });
const shared = (categories, write) => categories.flatMap(category => [{ action: "shared.read", category },
    ...(write ? [{ action: "shared.write", category }] : [])]);
const {WRITE_BODY_MAX,createActiveRouteHttpService}=require("./fmr-active-route-http.js");
const {createActiveRouteDeletionGuard}=require("./fmr-active-route-deletion-guard.js");
const {settings:routeTestSettings}=require("./fmr-active-route-test-scope.js");
const specs = Object.freeze({
    "GET active-route": { kind: "activeRouteRead", activeRoute: true },
    "GET active-route/combined": { kind: "activeRouteCombinedRead", activeRoute: true },
    "POST active-route/intent": { kind: "activeRouteIntent", maxBytes: WRITE_BODY_MAX, activeRoute: true },
    "POST active-route": { kind: "activeRouteSave", maxBytes: WRITE_BODY_MAX, activeRoute: true },
    "POST active-route/retire": { kind: "activeRouteRetire", maxBytes: 1024, activeRoute: true },
    "GET shared-sync": { kind: "sharedSyncRead", sharedSync: true },
    "POST shared-sync": { kind: "sharedSyncWrite", maxBytes: 128 * 1024, sharedSync: true },
    "GET app-entry": { kind: "appEntry", intents: [action("route.build"), ...shared(CATEGORIES, false)], ownerOnly: true },
    "GET app-entry/isolated-route-test": { kind: "appEntry", intents: [action("route.build"), ...shared(CATEGORIES, false)], ownerOnly: true, routeTestEntry:true },
    "POST optimize": { kind: "optimize", maxBytes: 256 * 1024, intents: [action("route.optimize")] },
    "GET workbook-inbox": { kind: "inbox", intents: [action("workbook.read")], files: true },
    "GET address-corrections": { kind: "corrections", intents: shared(["addresses","pins","corrections","streetRules"], false), files: true, ownerOnly: true },
    "POST address-corrections": { kind: "saveCorrections", maxBytes: MAX_BYTES, intents: shared(["addresses","pins","corrections","streetRules"], true), files: true, ownerOnly: true },
    "GET manual-work": { kind: "manualWork", intents: shared(["manualWork","propertyNotes","recurringSchedules","expectedPay","addresses","pins"], false), files: true, ownerOnly: true },
    "POST manual-work": { kind: "saveManualWork", maxBytes: MAX_BYTES, intents: shared(["manualWork","propertyNotes","recurringSchedules","expectedPay","addresses","pins"], true), files: true, ownerOnly: true },
    "POST route-order": { kind: "routeOrder", maxBytes: MAX_BYTES, intents: [action("workbook.send"), ...shared(["manualWork","expectedPay","recurringSchedules"], false)], files: true, ownerOnly: true },
    "POST gig-handoff": { kind: "gigHandoff", maxBytes: MAX_BYTES, intents: [action("workbook.send"), ...shared(["manualWork","expectedPay","recurringSchedules"], false)], files: true, ownerOnly: true },
    "GET backup": { kind: "readBackup", intents: [action("route.build"), ...shared(CATEGORIES, false)], files: true, ownerOnly: true },
    "POST backup": { kind: "saveBackup", maxBytes: MAX_BYTES, intents: [action("route.build"), ...shared(CATEGORIES, true)], files: true, ownerOnly: true },
    "POST backup/clear": { kind: "clearBackup", maxBytes: 16384, intents: [action("route.build"), ...shared(CATEGORIES, true)], files: true, ownerOnly: true },
});
function businessSpec(path, method) {
    if (typeof path !== "string" || !path.startsWith("/workspace-auth/business/")) return null;
    const key = method + " " + path.slice("/workspace-auth/business/".length);
    return Object.hasOwn(specs, key) ? specs[key] : null;
}
function createWorkspaceBusiness({ workspaceId, workspaceStore, operations, pins = null, folderId = null, grant = null, offlineSigner = null, sharedSync = null, activeRoute = null, routeTest = null, clock = Date.now } = {}) {
    if (typeof workspaceId !== "string" || typeof workspaceStore?.authorizeBusiness !== "function" ||
        !operations || typeof operations !== "object" || Object.keys(operations).some(k =>
            !Object.values(specs).some(s => s.kind === k) || typeof operations[k] !== "function"))
        throw Error("Business configuration incomplete.");
    if (Object.keys(operations).some(k => Object.values(specs).some(s => s.kind === k && s.files)) &&
        (!fileId(folderId) || !exact(pins, FILE_KINDS) || !FILE_KINDS.every(k => fileId(pins[k]) && pins[k] !== folderId) || new Set(Object.values(pins)).size !== FILE_KINDS.length ||
            typeof grant?.currentBinding !== "function" || typeof grant?.access !== "function")) throw Error("Business resource configuration incomplete.");
    if (sharedSync !== null && typeof sharedSync.handle !== "function") throw Error("Shared sync configuration incomplete.");
    if (activeRoute !== null && (!sharedSync || typeof activeRoute.handle !== "function"))
        throw Error("Active route requires the existing shared writer.");
    if(routeTest!==null&&(!activeRoute||!sharedSync||!offlineSigner||
        typeof workspaceStore.authorizeActiveRoute!=="function"||routeTest.workspaceId!==workspaceId))
        throw Error("Isolated route test composition incomplete.");
    const fixedPins = pins ? Object.freeze({ ...pins }) : null;
    function checkTestWindow(){
        if(routeTest&&!routeTest.ownerMode&&clock()>=routeTest.until)throw disabled();
    }
    async function verifyTestEntry(actor,credential,dispatch){
        checkTestWindow();
        const d=await workspaceStore.authorizeActiveRoute(actor,credential,"read");
        checkTestWindow();
        if(d?.environment!=="candidate"||d.workspaceId!==workspaceId||d.subject!==routeTest.subject||
            d.role!=="owner"||d.deviceId!==credential.deviceId||d.grantSubject!==routeTest.subject||
            d.folderId!==routeTest.folderId||d.sharedSyncFileId!==routeTest.sharedFileId||
            d.activeRouteFileId!==routeTest.fileId||d.version!==dispatch.version||
            !exact(d.fileIds,FILE_KINDS)||FILE_KINDS.some(k=>d.fileIds[k]!==routeTest.fileIds[k])||
            !Number.isSafeInteger(d.entitlementExpiresAt)||d.entitlementExpiresAt<=clock()||
            (!routeTest.ownerMode&&d.entitlementExpiresAt<routeTest.until))throw deny();
    }
    async function handle(path, method, { actor, credential, input, sessionExpiresAt, revalidateSession } = {}) {
        const spec = businessSpec(path, method);
        if (!spec) throw disabled();
        if(spec.kind==="appEntry"&&Boolean(spec.routeTestEntry)!==Boolean(routeTest&&!routeTest.ownerMode))throw disabled();
        if(routeTest){
            checkTestWindow();
            if(actor?.environment!=="candidate"||actor.workspaceId!==workspaceId||actor.subject!==routeTest.subject)throw deny();
            if(typeof revalidateSession==="function"){
                const existing=revalidateSession;
                revalidateSession=async (...args)=>{checkTestWindow();const result=await existing(...args);checkTestWindow();return result;};
            }
        }
        if (spec.activeRoute) {
            if (!activeRoute) throw disabled();
            if (!exact(actor, ["environment","workspaceId","subject"]) || actor.environment !== "candidate" ||
                actor.workspaceId !== workspaceId || typeof revalidateSession !== "function") throw deny();
            try { return await activeRoute.handle(spec.kind,{actor,credential,input,sessionExpiresAt,revalidateSession}); }
            catch (e) {
                if (e instanceof DriveRecordError) throw fail(e.status,e.code,"Active route operation could not be confirmed. Keep local work.");
                throw fail(503,"ROUTE_SYNC_UNCONFIRMED","Active route operation could not be confirmed. Keep local work.");
            }
        }
        if (spec.sharedSync) {
            if (!sharedSync) throw disabled();
            try { return await sharedSync.handle(method, { actor, credential, input, sessionExpiresAt, revalidateSession }); }
            catch (e) {
                if (e instanceof DriveRecordError) throw fail(e.status,e.code,"Shared data operation could not be confirmed. Keep local work.");
                throw e;
            }
        }
        if (!Object.hasOwn(operations, spec.kind)) throw disabled();
        if (!exact(actor, ["environment", "workspaceId", "subject"]) || actor.environment !== "candidate" || actor.workspaceId !== workspaceId) throw deny();
        const authorize = async () => {
            const decision = await workspaceStore.authorizeBusiness(actor, credential, spec.intents, !!spec.ownerOnly);
            if (decision.environment !== actor.environment || decision.workspaceId !== workspaceId || decision.subject !== actor.subject ||
                decision.deviceId !== credential.deviceId || (spec.ownerOnly && decision.role !== "owner")) throw deny();
            if (spec.files && (decision.folderId !== folderId || !exact(decision.fileIds, FILE_KINDS) ||
                FILE_KINDS.some(k => fixedPins[k] !== decision.fileIds[k]))) throw deny();
            return decision;
        };
        try {
            const initial = await authorize();
            let validated = input, entries, token;
            if (spec.kind === "optimize") validated = buildBackendRequest(input);
            else if (["saveCorrections", "saveManualWork"].includes(spec.kind)) {
                if (!exact(input, ["record", "expectedDigest"]) || !hash(input.expectedDigest) || !input.record ||
                    typeof input.record !== "object" || Array.isArray(input.record)) throw fail(400, "INVALID_SAVE", "A record and its last observed digest are required.");
            } else if (["routeOrder","gigHandoff"].includes(spec.kind)) {
                try { entries = validateHandoff(spec.kind, input); } catch { throw fail(400, "HANDOFF_INVALID", "The workbook send has invalid or mismatched data."); }
            } else if (["saveBackup","clearBackup"].includes(spec.kind)) validateMutation(spec.kind === "saveBackup" ? "save" : "clear", input);
            if (spec.files) {
                const binding = await grant.currentBinding();
                if (!binding || binding.subject !== initial.grantSubject) throw deny();
                const access = await grant.access(binding);
                if (!access || access.subject !== initial.grantSubject || access.generation !== binding.generation ||
                    typeof access.accessToken !== "string" || !access.accessToken) throw deny();
                token = access.accessToken;
            }
            const dispatch = await authorize();
            if (dispatch.version !== initial.version || dispatch.grantSubject !== initial.grantSubject) throw fail(409, "WORKSPACE_POLICY_STALE", "Workspace permissions changed. Reload before retrying.");
            const operation = operations[spec.kind];
            let result;
            if (spec.kind === "appEntry") {
                result = { authorized: true };
                if (sharedSync) result.sharedSyncScope = { environment: actor.environment,
                    workspaceId: actor.workspaceId, subject: actor.subject, deviceId: credential.deviceId };
                if(routeTest){
                    await verifyTestEntry(actor,credential,dispatch);
                    if(routeTest.ownerMode)result.activeRouteEnabled=true;
                    else result.activeRouteTestUntil=routeTest.until;
                }
                if (offlineSigner) result.offlineLease = offlineSigner.issue({ actor, credential, decision: dispatch, sessionExpiresAt,
                    ...(routeTest?(routeTest.ownerMode?{activeRouteEnabled:true}:{activeRouteTestUntil:routeTest.until}):{}) });
            } else if (spec.kind === "optimize") {
                result = await operation(validated); validateBackendResponse(validated, result);
            } else if (spec.kind === "inbox") {
                result = await operation(token);
                const raw = JSON.stringify(result);
                if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_INBOX_BYTES) throw fail(413, "WORKBOOK_INBOX_TOO_LARGE");
                try { parseAddressInbox(raw); } catch { throw fail(502, "WORKBOOK_INBOX_INVALID"); }
            } else if (["corrections","manualWork","saveCorrections","saveManualWork"].includes(spec.kind)) {
                const value = await operation(token, input);
                if (!value || (value.contents !== null && typeof value.contents !== "string")) throw fail(503, "DRIVE_UNAVAILABLE");
                if (method === "POST" && (typeof value.contents !== "string" || !hash(value.digest))) throw fail(503, "DRIVE_SAVE_RECOVERY_REQUIRED");
                result = method === "POST" ? { contents: value.contents, digest: value.digest } : { contents: value.contents };
            } else if (["routeOrder","gigHandoff"].includes(spec.kind)) {
                const value = await operation(token, input);
                result = { ok: true, updatedAt: entries.at(-1).record.updatedAt, routeOrderSaved: spec.kind === "routeOrder",
                    gigHandoffSaved: entries.some(entry => entry.kind === "gigHandoff") };
                if (!value || Object.keys(result).some(k => value[k] !== result[k])) throw fail(503, "HANDOFF_UNCONFIRMED");
            } else {
                const kind = spec.kind === "readBackup" ? "read" : spec.kind === "saveBackup" ? "save" : "clear";
                result = validateReceipt(kind, await operation(token, input), input);
            }
            // Do not disclose fetched data if the membership/device or policy
            // changed during provider I/O. Writes may already have dispatched;
            // retain the existing receipt/reconciliation behavior, no retry.
            if (method === "GET" || spec.kind === "optimize") {
                if ((await authorize()).version !== dispatch.version) throw fail(409, "WORKSPACE_POLICY_STALE", "Workspace permissions changed. Reload before retrying.");
            }
            return result;
        } catch (e) {
            if (e instanceof BusinessError) throw e;
            if (e instanceof RouteContractError) throw fail(e.code === "HOME_BY_CONFLICT" ? 422 : 400, e.code, e.message);
            if (e instanceof DriveRecordError || e instanceof WorkbookInboxError || e instanceof GoogleRouteProviderError)
                throw fail(e.status ?? e.statusCode, e.code, "Provider operation could not be confirmed. Keep local work and verify before retrying.");
            if (["WORKSPACE_ACTION_DENIED","DEVICE_DENIED","WORKSPACE_DENIED","WORKSPACE_POLICY_STALE",
                "ENTITLEMENT_INACTIVE","ENTITLEMENT_LIMIT","ENTITLEMENT_FEATURE"].includes(e?.code)) throw e;
            throw fail(503, "BUSINESS_UNAVAILABLE", "Operation could not be confirmed. Keep local work and verify before retrying.");
        }
    }
    return Object.freeze({ handle, routeTest:routeTest!==null&&!routeTest.ownerMode, routeOwner:routeTest?.ownerMode===true });
}
function createConfiguredWorkspaceBusiness(env, { workspaceStore, workspaceId, vault, request, fetchImpl, providers = {}, clock = Date.now, offlineSigner = null } = {}) {
    // Explicit owner mode reuses the same scoped writer, authorization and
    // deletion guard. Disabled and finite isolated test modes remain intact.
    const routeTest=routeTestSettings(env,workspaceId,clock);
    const mode = env.FMR_WORKSPACE_BUSINESS_MODE ?? "disabled";
    const syncMode = env.FMR_WORKSPACE_SHARED_SYNC_MODE ?? "disabled";
    if (!["disabled","owner-sync"].includes(syncMode)) throw Error("Unknown shared synchronization mode.");
    if (mode === "disabled") {
        if (syncMode !== "disabled") throw Error("Shared synchronization requires candidate owner migration.");
        return null;
    }
    if (mode !== "owner-migration" || env.FMR_WORKSPACE_AUTH_MODE !== "candidate" || env.FMR_AUTH_MODE !== "candidate")
        throw Error("Candidate owner migration mode required.");
    const operations = {};
    const modes = [
        ["FMR_AUTH_PERMANENT_READS","read-only"], ["FMR_AUTH_PERMANENT_WRITES","exclusive-writer"],
        ["FMR_AUTH_WORKBOOK_INBOX","read-only"], ["FMR_AUTH_WORKBOOK_HANDOFF","exclusive-writer"],
        ["FMR_AUTH_ROLLING_BACKUP","exclusive-writer"], ["FMR_AUTH_ROUTE_OPTIMIZE","enabled"],
    ];
    for (const [key, enabled] of modes) if (!["disabled",enabled].includes(env[key] ?? "disabled"))
        throw Error("Unknown candidate provider mode.");
    const on = key => (env[key] ?? "disabled") !== "disabled";
    if (on("FMR_AUTH_ROUTE_OPTIMIZE")) {
        if (env.GOOGLE_CLOUD_PROJECT !== "free-map-router" || typeof providers.optimize !== "function") throw Error("Approved optimizer required.");
        operations.optimize = providers.optimize;
    }
    let pins = null, folderId = null, grant = null, sharedSync = null, activeRoute = null;
    if (modes.slice(0,5).some(([key]) => on(key)) || syncMode === "owner-sync") {
        if (env.FMR_WORKSPACE_LEGACY_RESOURCE_ISOLATION !== "confirmed") throw Error("Single-workspace resource isolation must be verified.");
        folderId = env.FMR_WORKSPACE_DRIVE_FOLDER_ID;
        pins = { corrections: env.FMR_AUTH_CORRECTIONS_FILE_ID, manualWork: env.FMR_AUTH_MANUAL_WORK_FILE_ID,
            workbookInbox: env.FMR_AUTH_WORKBOOK_INBOX_FILE_ID, routeOrder: env.FMR_AUTH_ROUTE_ORDER_FILE_ID,
            gigHandoff: env.FMR_AUTH_GIG_HANDOFF_FILE_ID, backup: env.FMR_AUTH_BACKUP_FILE_ID };
        if (!fileId(folderId) || !FILE_KINDS.every(k => fileId(pins[k]) && pins[k] !== folderId) ||
            new Set(Object.values(pins)).size !== FILE_KINDS.length) throw Error("Distinct isolated candidate pins required.");
        if ((on("FMR_AUTH_PERMANENT_WRITES") || on("FMR_AUTH_WORKBOOK_INBOX") || on("FMR_AUTH_WORKBOOK_HANDOFF")) &&
            !on("FMR_AUTH_PERMANENT_READS")) throw Error("Verified permanent reads required.");
        if (on("FMR_AUTH_WORKBOOK_HANDOFF") && !on("FMR_AUTH_WORKBOOK_INBOX")) throw Error("Verified inbox required.");
        if (["FMR_AUTH_PERMANENT_WRITES","FMR_AUTH_WORKBOOK_HANDOFF","FMR_AUTH_ROLLING_BACKUP"].some(on) &&
            env.FMR_AUTH_LEGACY_WRITERS_QUIESCED !== "confirmed") throw Error("Exclusive writer isolation required.");
        const common = { fetchImpl, folderId };
        const records = { corrections: pins.corrections, manualWork: pins.manualWork };
        const createStore = () => createFirestoreDriveSaveStore({ environment: "candidate", workspaceId, request });
        const routeProtectedCheck=routeTest?createActiveRouteDeletionGuard({
            workspaceId,subject:routeTest.subject,folderId,fileId:routeTest.fileId,
            sharedFileId:routeTest.sharedFileId,existingFileIds:Object.values(pins),fetchImpl}):null;
        const syncGuard = syncMode === "owner-sync"
            ? createSharedLibraryGuard({workspaceId,subject:env.FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT,
                folderId,fileId:env.FMR_WORKSPACE_SHARED_SYNC_FILE_ID,existingFileIds:pins,fetchImpl,reservations:createStore(),
                activeRouteProtectedCheck:routeProtectedCheck})
            : null;
        if (syncGuard && (!on("FMR_AUTH_PERMANENT_READS") || !on("FMR_AUTH_PERMANENT_WRITES")))
            throw Error("Shared sync requires exclusive governed library reads and writes.");
        if (on("FMR_AUTH_PERMANENT_READS")) {
            const reads = createGovernedDriveReader({ ...common, fileIds: records });
            operations.corrections = reads.corrections; operations.manualWork = reads.manualWork;
        }
        if (on("FMR_AUTH_PERMANENT_WRITES")) {
            const writes = createGovernedDriveWriter({ ...common, fileIds: records, store: syncGuard?.store ?? createStore(), clock, validateTarget: syncGuard?.validateTarget ?? null });
            operations.saveCorrections = writes.corrections; operations.saveManualWork = writes.manualWork;
        }
        if (on("FMR_AUTH_WORKBOOK_INBOX")) operations.inbox = createIsolatedWorkbookInboxReader({ ...common, fileId: pins.workbookInbox });
        if (on("FMR_AUTH_WORKBOOK_HANDOFF")) {
            const handoff = createGovernedHandoffWriter({ ...common, fileIds: { routeOrder: pins.routeOrder, gigHandoff: pins.gigHandoff }, store: createStore(), clock });
            operations.routeOrder = handoff.routeOrder; operations.gigHandoff = handoff.gigHandoff;
        }
        if (on("FMR_AUTH_ROLLING_BACKUP")) {
            const backup = createRollingBackupCoordinator({ ...common, fileId: pins.backup, clock, allowIdenticalVersionAdvance: true,
                store: createFirestoreRollingBackupStore({ environment: "candidate", workspaceId, request }) });
            operations.readBackup = backup.read; operations.saveBackup = backup.save; operations.clearBackup = backup.clear;
        }
        const allowedEmail = String(env.FMR_ALLOWED_EMAIL ?? "").trim().toLowerCase();
        const authorization = createGoogleAuthorization({ environment: "candidate", allowedEmail, fetchImpl,
            readClientSecret: () => vault.readClientSecret() });
        grant = createGrantCoordinator({ environment: "candidate", allowedEmail, vault, authorization, clock,
            store: createFirestoreGrantStore({ environment: "candidate", request }) });
        if (syncMode === "owner-sync") {
            if (env.FMR_AUTH_LEGACY_WRITERS_QUIESCED !== "confirmed" ||
                env.FMR_WORKSPACE_SHARED_SYNC_ISOLATION !== "confirmed") throw Error("Shared record writer isolation required.");
            sharedSync = createSharedSyncService({ workspaceId, subject: env.FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT,
                folderId, fileId: env.FMR_WORKSPACE_SHARED_SYNC_FILE_ID, existingFileIds: pins,
                key: env.FMR_WORKSPACE_SHARED_SYNC_KEY, workspaceStore, grant, fetchImpl, request, clock,
                store:syncGuard.store,protectedCheck:syncGuard.protectedCheck,workbookEnabled:on("FMR_AUTH_WORKBOOK_INBOX") });
            if(routeTest)activeRoute=createActiveRouteHttpService({
                workspaceId,subject:routeTest.subject,folderId,fileId:routeTest.fileId,
                sharedFileId:routeTest.sharedFileId,existingFileIds:pins,key:env.FMR_WORKSPACE_SHARED_SYNC_KEY,
                workspaceStore,grant,fetchImpl,store:syncGuard.store,clock,exclusiveWriter:true,sharedSync});
        }
    }
    if (!Object.keys(operations).length && !sharedSync) throw Error("At least one explicitly configured business operation required.");
    if (["owner-online","owner-offline"].includes(env.FMR_WORKSPACE_ROUTING_UI) && env.FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED === "confirmed")
        operations.appEntry = () => ({ authorized: true });
    return createWorkspaceBusiness({ workspaceId, workspaceStore, operations, pins, folderId, grant, offlineSigner, sharedSync, activeRoute, routeTest, clock });
}
module.exports = { businessSpec, BusinessError, createWorkspaceBusiness, createConfiguredWorkspaceBusiness };
