"use strict";

const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME, DRIVE_ROUTE_ORDER_NAME, DRIVE_BACKUP_NAME } = require("./google-drive.js");
const { DRIVE_GIG_HANDOFF_NAME, buildGigHandoff } = require("./gig-handoff.js");
const { DRIVE_MANUAL_WORK_NAME } = require("./manual-work-drive.js");
const { createHash, randomUUID } = require("node:crypto");
const { WORKBOOK_INBOX_NAME, MAX_INBOX_BYTES } = require("./workbook-inbox-reader.js");
const { parseAddressInbox } = require("./inbox.js");
const { isDeepStrictEqual } = require("node:util");
const { parseCorrectionRecord, mergeCorrectionRecords } = require("./address-corrections.js");
const { parseManualWorkRecord, mergeManualWorkLibraries } = require("./manual-work-library.js");

const BASE = "https://www.googleapis.com/drive/v3/files";
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 20;
const FIELDS = "id,name,mimeType,parents,trashed,size,version";
const TYPES = Object.freeze({
    corrections: Object.freeze({ name: DRIVE_CORRECTIONS_NAME, parse: parseCorrectionRecord, merge: mergeCorrectionRecords }),
    manualWork: Object.freeze({ name: DRIVE_MANUAL_WORK_NAME, parse: parseManualWorkRecord, merge: mergeManualWorkLibraries }),
});

class DriveRecordError extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const unavailable = () => new DriveRecordError(503, "DRIVE_UNAVAILABLE", "Google Drive is temporarily unavailable. Saved work is unchanged.");
const accessRequired = () => new DriveRecordError(403, "DRIVE_ACCESS_REQUIRED", "The approved Google connection cannot access the existing Free Map Router folder or file. Check access in Settings.");
const invalid = () => new DriveRecordError(409, "DRIVE_RECORD_INVALID", "The governed Drive record is invalid or outside its approved location. No replacement was attempted.");
const incomplete = () => new DriveRecordError(503, "DRIVE_SEARCH_INCOMPLETE", "Google Drive could not verify a unique file. Try again.");
const duplicate = () => new DriveRecordError(409, "DRIVE_RECORD_DUPLICATE", "More than one copy of the governed Drive record exists. No file was selected.");
const changed = () => new DriveRecordError(409, "DRIVE_RECORD_CHANGED", "The Drive record changed during the read. Try again.");
const tooLarge = () => new DriveRecordError(413, "DRIVE_RECORD_TOO_LARGE", "The Drive record exceeds the supported size.");

function urlFor(id, query) {
    const url = new URL(BASE + (id ? "/" + encodeURIComponent(id) : ""));
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    return url.toString();
}
async function readText(response, max) {
    if (!response.body || typeof response.body[Symbol.asyncIterator] !== "function") throw unavailable();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > max) throw tooLarge();
        chunks.push(Buffer.from(chunk));
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { throw invalid(); }
}
function metadataValid(file, type, folderId = WORKBOOK_FOLDER_ID) {
    return typeof file?.id === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(file.id) &&
        file.id !== folderId && file.id !== WORKBOOK_FOLDER_ID && file.name === type.name &&
        file.mimeType === "application/json" && file.trashed === false &&
        Array.isArray(file.parents) && file.parents.length === 1 && file.parents[0] === folderId &&
        typeof file.version === "string" && /^[1-9]\d{0,39}$/.test(file.version) &&
        typeof file.size === "string" && /^\d{1,20}$/.test(file.size);
}

// The caller supplies the server-owned user grant. No caller-selected folder,
// file ID, URL, arbitrary query or write method is accepted.
function createTransport({ fetchImpl = globalThis.fetch, types = TYPES, fileIds = null, folderId = WORKBOOK_FOLDER_ID } = {}) {
    if (typeof fetchImpl !== "function" || typeof folderId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(folderId) ||
        (folderId !== WORKBOOK_FOLDER_ID && (!fileIds || Object.keys(types).some(k =>
            typeof fileIds[k] !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(fileIds[k]) ||
            fileIds[k] === folderId || fileIds[k] === WORKBOOK_FOLDER_ID))))
        throw Error("Verified Drive folder and file pins required.");
    async function readRecords(kinds, token) {
        if (!Array.isArray(kinds) || !kinds.length || kinds.length > 2 ||
            new Set(kinds).size !== kinds.length || !kinds.every(kind => Object.hasOwn(types, kind)))
            throw Error("Unknown governed Drive record.");
        const paired = kinds.length === 2;
        if (typeof token !== "string" || !token || /[\r\n]/.test(token)) throw unavailable();
        const signal = AbortSignal.timeout(paired ? 20000 : 10000);
        async function get(url, max = 128 * 1024, json = true) {
            try {
                const response = await fetchImpl(url, {
                    method: "GET", headers: { authorization: "Bearer " + token },
                    redirect: "error", signal,
                });
                if (!response.ok) {
                    await response.body?.cancel?.().catch(() => {});
                    if ([403, 404].includes(response.status)) throw accessRequired();
                    if (response.status === 401) throw new DriveRecordError(503, "DRIVE_TOKEN_REJECTED", "Google Drive rejected the current connection. Check the connection in Settings and try again.");
                    throw unavailable();
                }
                const text = await readText(response, max);
                if (!json) return text;
                try { return JSON.parse(text); } catch { throw invalid(); }
            } catch (e) {
                if (e instanceof DriveRecordError) throw e;
                throw unavailable();
            }
        }
        async function verifyFolder() {
            const folder = await get(urlFor(folderId, { fields: "id,name,mimeType,trashed" }));
            if (folder?.id !== folderId || folder.name !== DRIVE_FOLDER_NAME ||
                folder.mimeType !== "application/vnd.google-apps.folder" || folder.trashed !== false) throw accessRequired();
        }
        await verifyFolder();
        // Both names are server-owned constants. Search the same pinned folder
        // once, but establish uniqueness and exact identity for each record.
        const names = kinds.map(kind => "name = '" + types[kind].name + "'").join(" or ");
        const nameQuery = paired ? "(" + names + ")" : names;
        const selected = new Map();
        let pageToken = "", finished = false;
        const seen = new Set();
        for (let page = 0; page < MAX_PAGES; page++) {
            const list = await get(urlFor(null, {
                q: nameQuery + " and '" + folderId + "' in parents and trashed = false",
                spaces: "drive", fields: "nextPageToken,incompleteSearch,files(" + FIELDS + ")",
                pageSize: "100", ...(pageToken ? { pageToken } : {}),
            }));
            if (list?.incompleteSearch === true || !Array.isArray(list?.files)) throw incomplete();
            for (const file of list.files) {
                const kind = kinds.find(k => types[k].name === file?.name);
                if (!kind || !metadataValid(file, types[kind], folderId)) throw invalid();
                if (selected.has(kind)) throw duplicate();
                selected.set(kind, file);
            }
            if (list.nextPageToken === undefined || list.nextPageToken === "") { finished = true; break; }
            if (typeof list.nextPageToken !== "string" || list.nextPageToken.length > 4096 || seen.has(list.nextPageToken)) throw incomplete();
            pageToken = list.nextPageToken;
            seen.add(pageToken);
        }
        if (!finished) throw incomplete();
        // Validate every selected pin before downloading either record.
        for (const kind of kinds) {
            const file = selected.get(kind);
            if (!file && fileIds) throw accessRequired();
            if (file && fileIds && file.id !== fileIds[kind]) throw invalid();
            if (file && Number(file.size) > (types[kind].maxBytes ?? MAX_BYTES)) throw tooLarge();
        }
        async function download(kind) {
            const file = selected.get(kind), type = types[kind];
            if (!file) return { contents: null, file: null };
            const contents = await get(urlFor(file.id, { alt: "media" }), type.maxBytes ?? MAX_BYTES, false);
            const after = await get(urlFor(file.id, { fields: FIELDS }));
            if (!metadataValid(after, type, folderId) || after.id !== file.id) throw invalid();
            if (after.version !== file.version || after.size !== file.size || Buffer.byteLength(contents, "utf8") !== Number(after.size)) throw changed();
            try { type.parse(contents); } catch { throw invalid(); }
            return { contents, file: after };
        }
        const result = {};
        for (const kind of kinds) result[kind] = await download(kind);
        // Preserve two folder checks for a paired read, now bracketing both
        // downloads. No permission, file metadata or content is cached.
        if (paired) await verifyFolder();
        return result;
    }
    async function read(kind, token) {
        return (await readRecords([kind], token))[kind];
    }
    async function update(kind, token, file, contents) {
        if (!metadataValid(file, types[kind], folderId) || (fileIds && file.id !== fileIds[kind])) throw invalid();
        const url = new URL("https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(file.id));
        url.searchParams.set("uploadType", "media");
        url.searchParams.set("fields", FIELDS);
        const response = await fetchImpl(url.toString(), {
            method: "PATCH", headers: { authorization: "Bearer " + token, "content-type": "application/json; charset=utf-8" },
            body: contents, redirect: "error", signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) { await response.body?.cancel?.().catch(() => {}); throw recoveryRequired(); }
        const result = JSON.parse(await readText(response, 128 * 1024));
        if (!metadataValid(result, types[kind], folderId) || result.id !== file.id || result.version === file.version || Number(result.size) !== Buffer.byteLength(contents)) throw recoveryRequired();
        return result;
    }
    return Object.freeze({ read, readRecords, update });
}

function createGovernedDriveReader({ fetchImpl, fileIds = null, folderId = WORKBOOK_FOLDER_ID } = {}) {
    // Live connections pin both existing identities. Fixture and legacy callers
    // that omit pins retain the original unique-name read behavior.
    if (fileIds !== null) {
        if (!fileIds || Object.keys(fileIds).length !== 2 ||
            !Object.keys(TYPES).every(kind => typeof fileIds[kind] === "string" &&
                /^[A-Za-z0-9_-]{1,256}$/.test(fileIds[kind]) && fileIds[kind] !== WORKBOOK_FOLDER_ID) ||
            fileIds.corrections === fileIds.manualWork) {
            throw Error("Verified distinct permanent record file IDs are required.");
        }
        fileIds = Object.freeze({ ...fileIds });
    }
    const transport = createTransport({ fetchImpl, fileIds, folderId });
    const read = async (kind, token) => ({ contents: (await transport.read(kind, token)).contents });
    return Object.freeze({ corrections: token => read("corrections", token), manualWork: token => read("manualWork", token) });
}

const digest = contents => createHash("sha256").update(contents, "utf8").digest("hex");
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,256}$/;
const recoveryRequired = () => new DriveRecordError(503, "DRIVE_SAVE_RECOVERY_REQUIRED", "A previous Drive save needs verification. Keep local work; no new save will start until recovery is complete.");
const stale = () => new DriveRecordError(409, "DRIVE_SAVE_STALE", "The permanent record changed on another device. Reload and review before saving again.");
const missing = () => new DriveRecordError(409, "DRIVE_RECORD_NOT_VERIFIED", "The existing permanent file could not be verified. No duplicate file will be created.");
const busy = () => new DriveRecordError(409, "DRIVE_SAVE_BUSY", "Another permanent record save is in progress. Reload before trying again.");

function canonical(kind, text) {
    try {
        const raw = JSON.parse(text);
        const parsed = TYPES[kind].parse(text);
        // The existing v1 library can be upgraded without losing properties.
        const comparable = kind === "manualWork" && raw.manualWorkVersion === 1
            ? { ...raw, manualWorkVersion: 2, templates: [] } : raw;
        if (!isDeepStrictEqual(comparable, parsed)) throw invalid();
        return parsed;
    } catch { throw invalid(); }
}
function validPending(p) {
    return p === null || (p && Object.keys(p).length === 6 &&
        typeof p.id === "string" && /^[a-f0-9-]{36}$/.test(p.id) &&
        typeof p.fileId === "string" && ID.test(p.fileId) &&
        typeof p.baseVersion === "string" && /^[1-9]\d{0,39}$/.test(p.baseVersion) &&
        typeof p.baseDigest === "string" && HASH.test(p.baseDigest) &&
        typeof p.targetDigest === "string" && HASH.test(p.targetDigest) &&
        Number.isSafeInteger(p.startedAt) && p.startedAt >= 0);
}

// Requires verified, operator-pinned existing file IDs and exclusive ownership
// of the Drive writer path. This is cooperative serialization, not Drive CAS.
// No creation on an empty drive.file search, no automatic lease takeover.
function createGovernedDriveWriter({ fetchImpl, store, fileIds, folderId = WORKBOOK_FOLDER_ID, clock = Date.now, validateTarget = null } = {}) {
    if (validateTarget !== null && typeof validateTarget !== "function") throw Error("Invalid target guard.");
    if (!store || !fileIds || Object.keys(TYPES).some(k =>
        typeof fileIds[k] !== "string" || !ID.test(fileIds[k]) || fileIds[k] === WORKBOOK_FOLDER_ID) ||
        fileIds.corrections === fileIds.manualWork) throw Error("Verified permanent file IDs and save store are required.");
    const pins = Object.freeze({ corrections: fileIds.corrections, manualWork: fileIds.manualWork });
    const transport = createTransport({ fetchImpl, folderId, ...(folderId === WORKBOOK_FOLDER_ID ? {} : { fileIds: pins }) });
    async function current(kind) {
        const row = await store.read(kind);
        if (row !== null && (!row || typeof row.version !== "string" || !row.version || !validPending(row.pending))) throw recoveryRequired();
        return row;
    }
    async function snapshot(kind, token) {
        const result = await transport.read(kind, token);
        if (!result.file || result.file.id !== pins[kind]) throw missing();
        return { ...result, digest: digest(result.contents) };
    }
    async function release(kind, id) {
        const row = await current(kind);
        if (row?.pending?.id !== id || !await store.compareAndSet(kind, row.version, null)) throw recoveryRequired();
    }
    async function save(kind, token, input) {
        if (!input || Object.keys(input).length !== 2 || typeof input.expectedDigest !== "string" ||
            !HASH.test(input.expectedDigest) || !input.record || typeof input.record !== "object" ||
            Array.isArray(input.record)) throw new DriveRecordError(400, "INVALID_SAVE", "A record and its last observed digest are required.");
        const localText = JSON.stringify(input.record);
        if (Buffer.byteLength(localText) > MAX_BYTES) throw tooLarge();
        const local = canonical(kind, localText);
        const row = await current(kind);
        if (row?.pending) throw recoveryRequired();
        const before = await snapshot(kind, token);
        if (before.digest !== input.expectedDigest) throw stale();
        const remote = canonical(kind, before.contents);
        const merged = TYPES[kind].merge(remote, local, new Date(clock()));
        const contents = JSON.stringify(merged, null, 2);
        if (Buffer.byteLength(contents) > MAX_BYTES) throw tooLarge();
        canonical(kind, contents);
        const targetDigest = digest(contents);
        // Even a no-op goes through the reservation/recheck to avoid a stale success.
        const pending = { id: randomUUID(), fileId: before.file.id, baseVersion: before.file.version,
            baseDigest: before.digest, targetDigest, startedAt: clock() };
        if (!validPending(pending)) throw recoveryRequired();
        if (!await store.compareAndSet(kind, row?.version ?? null, pending)) throw busy();
        let attempted = false;
        try {
            const verified = await snapshot(kind, token);
            if (verified.file.version !== pending.baseVersion || verified.digest !== pending.baseDigest) throw stale();
            if (validateTarget) await validateTarget(kind, token, merged);
            if (targetDigest !== pending.baseDigest) {
                // Once dispatch is possible, even a timeout or rejected response
                // may be ambiguous. Keep the durable reservation until verified.
                attempted = true;
                const updated = await transport.update(kind, token, verified.file, contents);
                const after = await snapshot(kind, token);
                if (after.file.version !== updated.version || after.digest !== targetDigest) throw recoveryRequired();
            }
            await release(kind, pending.id);
            return { contents, digest: targetDigest };
        } catch (error) {
            if (attempted) throw recoveryRequired();
            try { await release(kind, pending.id); } catch { throw recoveryRequired(); }
            throw error;
        }
    }
    // Trusted internal recovery only, after all possible previous writers are
    // proven quiescent. Never expose this as an HTTP operation or infer that
    // elapsed time proves quiescence.
    async function reconcile(kind, token, { operationId, confirmedQuiescent = false } = {}) {
        if (!Object.hasOwn(TYPES, kind) || confirmedQuiescent !== true) throw recoveryRequired();
        const row = await current(kind);
        const p = row?.pending;
        if (!p || p.id !== operationId || p.fileId !== pins[kind]) throw recoveryRequired();
        const actual = await snapshot(kind, token);
        if (actual.digest !== p.targetDigest &&
            !(actual.digest === p.baseDigest && actual.file.version === p.baseVersion)) throw recoveryRequired();
        await release(kind, p.id);
        return { saved: actual.digest === p.targetDigest, contents: actual.contents, digest: actual.digest };
    }
    return Object.freeze({
        corrections: (token, input) => save("corrections", token, input),
        manualWork: (token, input) => save("manualWork", token, input),
        reconcile,
    });
}

// One bounded, server-owned post-deletion observation in the existing
// workspace reservation. It contains no address, order or route history.
function validWorkbookFence(f) {
    return f && typeof f==="object" && !Array.isArray(f) &&
        Object.keys(f).length===6 && ["epoch","revision","fileId","inboxVersion","exportTime","observedAt"].every(k=>Object.hasOwn(f,k)) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(f.epoch) &&
        Number.isSafeInteger(f.revision)&&f.revision>0&&typeof f.fileId==="string"&&ID.test(f.fileId)&&
        typeof f.inboxVersion==="string"&&/^[1-9]\d{0,39}$/.test(f.inboxVersion)&&
        (f.exportTime===null||typeof f.exportTime==="string"&&Number.isFinite(Date.parse(f.exportTime))&&new Date(f.exportTime).toISOString()===f.exportTime)&&
        Number.isSafeInteger(f.observedAt)&&f.observedAt>=0;
}
function createFirestoreDriveSaveStore({ environment, request, workspaceId = null } = {}) {
    if (workspaceId !== null && (environment !== "candidate" || typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)))
        throw Error("Candidate workspace reservation scope required.");
    const scope = workspaceId === null ? environment : "candidate-workspace-" + createHash("sha256").update(workspaceId).digest("hex");
    if (!["candidate", "production"].includes(environment)) throw Error("Drive save environment is required.");
    if (!request) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        request = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    function path(kind) {
        if (!Object.hasOwn(TYPES, kind) && kind !== "handoff" && !(kind === "sharedSync" && workspaceId !== null)) throw Error("Unknown governed write reservation.");
        return "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_drive_saves/" + scope + "-" + kind;
    }
    async function call(options, conflicts) {
        try { return { data: await request(options) }; }
        catch (e) {
            if (conflicts.includes(e?.response?.data?.error?.status)) return null;
            throw recoveryRequired();
        }
    }
    return Object.freeze({
        async read(kind) {
            const result = await call({ method: "GET", url: path(kind) }, ["NOT_FOUND"]);
            if (!result) return null;
            try {
                const raw = result.data.fields.pending.stringValue;
                if (typeof raw !== "string" || raw.length > 2048 || typeof result.data.updateTime !== "string") throw Error();
                const pending = JSON.parse(raw);
                if (!validPending(pending)) throw Error();
                const scoped=workspaceId!==null&&["manualWork","sharedSync"].includes(kind);
                const field=scoped?result.data.fields.workbookFence:undefined;
                const fence=field===undefined?undefined:JSON.parse(field.stringValue);
                if(fence!==undefined&&!validWorkbookFence(fence))throw Error();
                return { version: result.data.updateTime, pending, ...(fence===undefined?{}:{workbookFence:fence}) };
            } catch { throw recoveryRequired(); }
        },
        async compareAndSet(kind, version, pending, workbookFence=undefined) {
            if (!validPending(pending) || (version !== null && (typeof version !== "string" || !version))) throw recoveryRequired();
            const scoped=workspaceId!==null&&["manualWork","sharedSync"].includes(kind);
            if(workbookFence!==undefined&&(!scoped||pending!==null||!validWorkbookFence(workbookFence)))throw recoveryRequired();
            const condition = (version === null ? "currentDocument.exists=false" : "currentDocument.updateTime=" + encodeURIComponent(version))+
                (scoped?"&updateMask.fieldPaths=pending"+(workbookFence===undefined?"":"&updateMask.fieldPaths=workbookFence"):"");
            const clean = pending === null ? null : { id: pending.id, fileId: pending.fileId, baseVersion: pending.baseVersion,
                baseDigest: pending.baseDigest, targetDigest: pending.targetDigest, startedAt: pending.startedAt };
            return Boolean(await call({ method: "PATCH", url: path(kind) + "?" + condition,
                data: { fields: { pending: { stringValue: JSON.stringify(clean) },
                    ...(workbookFence===undefined?{}:{workbookFence:{stringValue:JSON.stringify(workbookFence)}}) } } },
                ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]));
        },
    });
}


const textId = value => typeof value === "string" && value.length > 0 && value === value.trim();
const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const whole = value => Number.isSafeInteger(value) && value > 0;
function dateOnly(value) {
    if (value === null) return true;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function keys(value, required, optional = []) {
    return value && typeof value === "object" && !Array.isArray(value) &&
        required.every(key => Object.hasOwn(value, key)) &&
        Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
function parseRouteOrder(raw) {
    const order = JSON.parse(raw);
    if (!keys(order, ["app","routeOrderVersion","target","updatedAt","routeSlot","optimizationStatus","sourceUpdatedAt","stops"], ["routeScope","routePlan"]) ||
        order.app !== "free-map-router" || order.target !== "InspectorADE Repeat Job Predictor - LIVE" ||
        ![1,2].includes(order.routeOrderVersion) || !timestamp(order.updatedAt) ||
        !["basic","google"].includes(order.routeSlot) ||
        !["not_optimized","basic_optimized","google_optimized","manually_changed"].includes(order.optimizationStatus) ||
        !(order.sourceUpdatedAt === null || timestamp(order.sourceUpdatedAt)) ||
        !Array.isArray(order.stops) || !order.stops.length) throw invalid();
    if (order.routeOrderVersion === 2) {
        const plan = order.routePlan;
        if (order.routeScope !== "active_day" || !keys(plan, ["planId","planRevision","dayId","dayRevision","dayNumber","dayCount","routeDate"]) ||
            !textId(plan.planId) || !textId(plan.dayId) || ![plan.planRevision,plan.dayRevision,plan.dayNumber,plan.dayCount].every(whole) ||
            plan.dayNumber > plan.dayCount || !dateOnly(plan.routeDate)) throw invalid();
    } else if (Object.hasOwn(order,"routeScope") || Object.hasOwn(order,"routePlan")) throw invalid();
    const orderIds = new Set(), gigIds = new Set();
    let previous = 0;
    for (const stop of order.stops) {
        if (!keys(stop, ["stopNumber","address","orderIds"], ["gigIds"]) ||
            !whole(stop.stopNumber) || stop.stopNumber <= previous || !textId(stop.address) ||
            !Array.isArray(stop.orderIds) || (Object.hasOwn(stop,"gigIds") && !Array.isArray(stop.gigIds)) ||
            (order.routeOrderVersion === 2 && stop.stopNumber !== previous + 1) ||
            (order.routeOrderVersion === 1 && !stop.orderIds.length && !stop.gigIds?.length)) throw invalid();
        previous = stop.stopNumber;
        for (const [values, seen] of [[stop.orderIds,orderIds],[stop.gigIds || [],gigIds]]) {
            for (const id of values) {
                if (!textId(id) || seen.has(id)) throw invalid();
                seen.add(id);
            }
        }
    }
    if (orderIds.size && (!order.sourceUpdatedAt || Date.parse(order.updatedAt) < Date.parse(order.sourceUpdatedAt))) throw invalid();
    return order;
}
function parseGigHandoff(raw) {
    const value = JSON.parse(raw);
    if (!keys(value, ["app","gigHandoffVersion","updatedAt","gigs"]) ||
        value.app !== "free-map-router" || value.gigHandoffVersion !== 1 || !timestamp(value.updatedAt) ||
        !Array.isArray(value.gigs)) throw invalid();
    const gigs = [], stops = [];
    for (const row of value.gigs) {
        if (!keys(row, ["gigId","source","address","workOrderId","expectedPay","dueDate","completedDate","notes","updatedAt"]) ||
            !["HNP","OTHER"].includes(row.source) || !timestamp(row.updatedAt) ||
            !dateOnly(row.dueDate) || !dateOnly(row.completedDate)) throw invalid();
        gigs.push({ ...row, id: row.gigId, stopId: row.gigId });
        stops.push({ id: row.gigId, address: row.address });
    }
    try {
        if (!isDeepStrictEqual(buildGigHandoff(gigs, stops, value.updatedAt), value)) throw invalid();
    } catch { throw invalid(); }
    return value;
}
const HANDOFF_TYPES = Object.freeze({
    routeOrder: Object.freeze({ name: DRIVE_ROUTE_ORDER_NAME, parse: parseRouteOrder }),
    gigHandoff: Object.freeze({ name: DRIVE_GIG_HANDOFF_NAME, parse: parseGigHandoff }),
});
function validateHandoff(kind, payload) {
    if (kind === "gigHandoff") return [{ kind, record: parseGigHandoff(JSON.stringify(payload)) }];
    if (kind !== "routeOrder" || !keys(payload, ["routeOrder","gigHandoff"])) throw invalid();
    const order = parseRouteOrder(JSON.stringify(payload.routeOrder));
    if (order.routeOrderVersion !== 2) throw invalid();
    const ids = order.stops.flatMap(stop => stop.gigIds || []);
    if (!ids.length) {
        if (payload.gigHandoff !== null) throw invalid();
        return [{ kind, record: order }];
    }
    const handoff = parseGigHandoff(JSON.stringify(payload.gigHandoff));
    const byId = new Set(handoff.gigs.map(row => row.gigId));
    if (handoff.updatedAt !== order.updatedAt || ids.some(id => !byId.has(id))) throw invalid();
    return [{ kind: "gigHandoff", record: handoff }, { kind, record: order }];
}

// Both standalone and paired sends share one durable reservation. Pair
// completion is ordered, not atomic: a verified gig write can survive a failed
// route write. Never claim the pair succeeded in that case.
function createGovernedHandoffWriter({ fetchImpl, store, fileIds, folderId = WORKBOOK_FOLDER_ID, clock = Date.now } = {}) {
    if (!store || !fileIds || Object.keys(HANDOFF_TYPES).some(k => typeof fileIds[k] !== "string" ||
        !ID.test(fileIds[k]) || fileIds[k] === WORKBOOK_FOLDER_ID) || fileIds.routeOrder === fileIds.gigHandoff) {
        throw Error("Verified handoff file IDs and save store are required.");
    }
    const pins = Object.freeze({ routeOrder: fileIds.routeOrder, gigHandoff: fileIds.gigHandoff });
    const transport = createTransport({ fetchImpl, types: HANDOFF_TYPES, folderId,
        ...(folderId === WORKBOOK_FOLDER_ID ? {} : { fileIds: pins }) });
    const key = "handoff";
    async function current() {
        const row = await store.read(key);
        if (row !== null && (!row || typeof row.version !== "string" || !row.version || !validPending(row.pending))) throw recoveryRequired();
        return row;
    }
    async function snapshot(kind, token) {
        const result = await transport.read(kind, token);
        if (!result.file || result.file.id !== pins[kind]) throw missing();
        return { ...result, digest: digest(result.contents) };
    }
    async function transition(id, pending) {
        const row = await current();
        if (row?.pending?.id !== id || !await store.compareAndSet(key, row.version, pending)) throw recoveryRequired();
    }
    async function send(kind, token, payload) {
        let entries;
        try { entries = validateHandoff(kind, payload); } catch { throw new DriveRecordError(400, "HANDOFF_INVALID", "The workbook send has invalid or mismatched data. Nothing was sent."); }
        const row = await current();
        if (row?.pending) throw recoveryRequired();
        const prepared = [];
        for (const entry of entries) {
            const contents = JSON.stringify(entry.record, null, 2);
            if (Buffer.byteLength(contents) > MAX_BYTES) throw tooLarge();
            const base = await snapshot(entry.kind, token);
            const remote = HANDOFF_TYPES[entry.kind].parse(base.contents);
            if (Date.parse(remote.updatedAt) > Date.parse(entry.record.updatedAt) ||
                (remote.updatedAt === entry.record.updatedAt && !isDeepStrictEqual(remote, entry.record))) throw stale();
            prepared.push({ ...entry, contents, base, targetDigest: digest(contents) });
        }
        const id = randomUUID();
        const reservation = item => ({ id, fileId: item.base.file.id, baseVersion: item.base.file.version,
            baseDigest: item.base.digest, targetDigest: item.targetDigest, startedAt: clock() });
        let pending = reservation(prepared[0]);
        if (!validPending(pending)) throw recoveryRequired();
        if (!await store.compareAndSet(key, row?.version ?? null, pending)) throw busy();
        let attempted = false, gigVerified = false;
        try {
            for (const [index,item] of prepared.entries()) {
                if (index) {
                    pending = reservation(item);
                    if (!validPending(pending)) throw recoveryRequired();
                    await transition(id, pending);
                }
                const fresh = await snapshot(item.kind, token);
                if (fresh.file.version !== pending.baseVersion || fresh.digest !== pending.baseDigest) throw stale();
                if (fresh.digest !== item.targetDigest) {
                    attempted = true;
                    const updated = await transport.update(item.kind, token, fresh.file, item.contents);
                    const after = await snapshot(item.kind, token);
                    if (after.file.version !== updated.version || after.digest !== item.targetDigest) throw recoveryRequired();
                }
                if (item.kind === "gigHandoff") gigVerified = true;
            }
            await transition(id, null);
            return { ok: true, updatedAt: entries.at(-1).record.updatedAt,
                routeOrderSaved: kind === "routeOrder", gigHandoffSaved: gigVerified };
        } catch (error) {
            if (attempted) {
                if (kind === "routeOrder" && gigVerified) throw new DriveRecordError(503, "HANDOFF_PARTIAL", "Gig handoff saved, but the route order was not confirmed. Keep local work; the send needs verification before retrying.");
                throw recoveryRequired();
            }
            try { await transition(id, null); } catch { throw recoveryRequired(); }
            throw error;
        }
    }
    async function reconcile(token, { operationId, confirmedQuiescent = false } = {}) {
        const row = await current(), p = row?.pending;
        if (confirmedQuiescent !== true || !p || p.id !== operationId) throw recoveryRequired();
        const kind = Object.keys(pins).find(k => pins[k] === p.fileId);
        if (!kind) throw recoveryRequired();
        const actual = await snapshot(kind, token);
        if (actual.digest !== p.targetDigest &&
            !(actual.digest === p.baseDigest && actual.file.version === p.baseVersion)) throw recoveryRequired();
        await transition(p.id, null);
        return { kind, saved: actual.digest === p.targetDigest };
    }
    return Object.freeze({ routeOrder: (token,payload) => send("routeOrder",token,payload),
        gigHandoff: (token,payload) => send("gigHandoff",token,payload), reconcile });
}

// Internal fixed-file transport for the rolling backup coordinator. It does not
// expose a caller-selected filename or a public generic Drive operation.
function createRollingBackupTransport({ fetchImpl, parse, folderId = WORKBOOK_FOLDER_ID, fileId } = {}) {
    if (typeof parse !== "function") throw Error("Backup parser required.");
    const transport = createTransport({ fetchImpl, folderId,
        ...(folderId === WORKBOOK_FOLDER_ID ? {} : { fileIds: { backup: fileId } }), types: Object.freeze({
        backup: Object.freeze({ name: DRIVE_BACKUP_NAME, parse }),
    }) });
    return Object.freeze({
        read: token => transport.read("backup", token),
        update: (token, file, contents) => transport.update("backup", token, file, contents),
    });
}

// Fixed candidate shared-record transport. The new file is never discovered
// or created by a browser, and cannot alias one of the six existing files.
function createSharedSyncTransport({ fetchImpl, folderId, fileId, existingFileIds, parse } = {}) {
    if (typeof parse !== "function" || typeof folderId !== "string" || typeof fileId !== "string" || !ID.test(folderId) || !ID.test(fileId) ||
        folderId === WORKBOOK_FOLDER_ID || fileId === WORKBOOK_FOLDER_ID || fileId === folderId ||
        !Array.isArray(existingFileIds) || existingFileIds.length !== 6 ||
        new Set(existingFileIds).size !== 6 || existingFileIds.some(id =>
            typeof id !== "string" || !ID.test(id) || id === folderId || id === WORKBOOK_FOLDER_ID || id === fileId))
        throw Error("Distinct isolated shared record and existing file pins required.");
    const transport = createTransport({ fetchImpl, folderId, fileIds: { sharedSync: fileId },
        types: Object.freeze({ sharedSync: Object.freeze({ name: "Field Route Navigator Shared Data.json", parse }) }) });
    return Object.freeze({
        read: token => transport.read("sharedSync", token),
        update: (token, file, contents) => transport.update("sharedSync", token, file, contents),
    });
}

// Separate, pinned candidate active-route resource. Never use the rolling
// backup or permanent record as an automatic route synchronization target.
function createActiveRouteTransport({ fetchImpl, folderId, fileId, sharedFileId, existingFileIds, parse, maxBytes, parseShared = null } = {}) {
    const all = Array.isArray(existingFileIds) ? [...existingFileIds, sharedFileId, fileId] : [];
    if (typeof parse !== "function" || !Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_BYTES ||
        typeof folderId !== "string" || !ID.test(folderId) || folderId === WORKBOOK_FOLDER_ID ||
        all.length !== 8 || new Set(all).size !== 8 || all.some(id =>
            typeof id !== "string" || !ID.test(id) || id === folderId || id === WORKBOOK_FOLDER_ID))
        throw Error("Distinct isolated route and seven existing resource pins required.");
    if (parseShared !== null && typeof parseShared !== "function") throw Error("Shared record parser required.");
    const transport = createTransport({ fetchImpl, folderId, fileIds: {
        activeRoute: fileId, ...(parseShared ? { sharedSync: sharedFileId } : {}) },
        types: Object.freeze({ activeRoute: Object.freeze({ name: "Field Route Navigator Active Route.json", parse, maxBytes }),
            ...(parseShared ? { sharedSync: Object.freeze({ name: "Field Route Navigator Shared Data.json", parse: parseShared }) } : {}) }) });
    return Object.freeze({
        read: token => transport.read("activeRoute", token),
        ...(parseShared ? { readPair: token => transport.readRecords(["activeRoute","sharedSync"], token) } : {}),
        update: (token, file, contents) => transport.update("activeRoute", token, file, contents),
    });
}

// Candidate inbox uses the verified folder/file transport and owner token.
function createIsolatedWorkbookInboxReader({ fetchImpl, folderId, fileId, evidence=false } = {}) {
    if (folderId === WORKBOOK_FOLDER_ID || !folderId) throw Error("Isolated candidate folder required.");
    const transport = createTransport({ fetchImpl, folderId, fileIds: { inbox: fileId },
        types: Object.freeze({ inbox: Object.freeze({ name: WORKBOOK_INBOX_NAME, parse: parseAddressInbox, maxBytes: MAX_INBOX_BYTES }) }) });
    return async token => {
        const result=await transport.read("inbox",token);
        return evidence?result:JSON.parse(result.contents);
    };
}

module.exports = { readText, createActiveRouteTransport, validWorkbookFence, createSharedSyncTransport, createIsolatedWorkbookInboxReader, createRollingBackupTransport, createGovernedHandoffWriter, validateHandoff, createGovernedDriveReader, createGovernedDriveWriter, createFirestoreDriveSaveStore, DriveRecordError, MAX_BYTES, MAX_PAGES };
