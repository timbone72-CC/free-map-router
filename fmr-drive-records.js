"use strict";

const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME } = require("./google-drive.js");
const { DRIVE_MANUAL_WORK_NAME } = require("./manual-work-drive.js");
const { createHash, randomUUID } = require("node:crypto");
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
function metadataValid(file, type) {
    return typeof file?.id === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(file.id) &&
        file.id !== WORKBOOK_FOLDER_ID && file.name === type.name &&
        file.mimeType === "application/json" && file.trashed === false &&
        Array.isArray(file.parents) && file.parents.length === 1 && file.parents[0] === WORKBOOK_FOLDER_ID &&
        typeof file.version === "string" && /^[1-9]\d{0,39}$/.test(file.version) &&
        typeof file.size === "string" && /^\d{1,20}$/.test(file.size);
}

// The caller supplies the server-owned user grant. No caller-selected folder,
// file ID, URL, arbitrary query or write method is accepted.
function createTransport({ fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== "function") throw Error("Drive transport unavailable.");
    async function read(kind, token) {
        if (!Object.hasOwn(TYPES, kind)) throw Error("Unknown governed Drive record.");
        const type = TYPES[kind];
        if (typeof token !== "string" || !token || /[\r\n]/.test(token)) throw unavailable();
        const signal = AbortSignal.timeout(10000);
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
        const folder = await get(urlFor(WORKBOOK_FOLDER_ID, { fields: "id,name,mimeType,trashed" }));
        if (folder?.id !== WORKBOOK_FOLDER_ID || folder.name !== DRIVE_FOLDER_NAME ||
            folder.mimeType !== "application/vnd.google-apps.folder" || folder.trashed !== false) throw accessRequired();
        let selected = null, pageToken = "", finished = false;
        const seen = new Set();
        for (let page = 0; page < MAX_PAGES; page++) {
            const list = await get(urlFor(null, {
                q: "name = '" + type.name + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false",
                spaces: "drive", fields: "nextPageToken,incompleteSearch,files(" + FIELDS + ")",
                pageSize: "100", ...(pageToken ? { pageToken } : {}),
            }));
            if (list?.incompleteSearch === true || !Array.isArray(list?.files)) throw incomplete();
            for (const file of list.files) {
                if (!metadataValid(file, type)) throw invalid();
                if (selected) throw duplicate();
                selected = file;
            }
            if (list.nextPageToken === undefined || list.nextPageToken === "") { finished = true; break; }
            if (typeof list.nextPageToken !== "string" || list.nextPageToken.length > 4096 || seen.has(list.nextPageToken)) throw incomplete();
            pageToken = list.nextPageToken;
            seen.add(pageToken);
        }
        if (!finished) throw incomplete();
        if (!selected) return { contents: null, file: null };
        if (Number(selected.size) > MAX_BYTES) throw tooLarge();
        const contents = await get(urlFor(selected.id, { alt: "media" }), MAX_BYTES, false);
        const after = await get(urlFor(selected.id, { fields: FIELDS }));
        if (!metadataValid(after, type) || after.id !== selected.id) throw invalid();
        if (after.version !== selected.version || after.size !== selected.size || Buffer.byteLength(contents, "utf8") !== Number(after.size)) throw changed();
        // Preserve the original compatible document; use the existing parser
        // to reject unsupported versions and malformed records.
        try { type.parse(contents); } catch { throw invalid(); }
        return { contents, file: after };
    }
    async function update(kind, token, file, contents) {
        if (!metadataValid(file, TYPES[kind])) throw invalid();
        const url = new URL("https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(file.id));
        url.searchParams.set("uploadType", "media");
        url.searchParams.set("fields", FIELDS);
        const response = await fetchImpl(url.toString(), {
            method: "PATCH", headers: { authorization: "Bearer " + token, "content-type": "application/json; charset=utf-8" },
            body: contents, redirect: "error", signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) { await response.body?.cancel?.().catch(() => {}); throw recoveryRequired(); }
        const result = JSON.parse(await readText(response, 128 * 1024));
        if (!metadataValid(result, TYPES[kind]) || result.id !== file.id || result.version === file.version || Number(result.size) !== Buffer.byteLength(contents)) throw recoveryRequired();
        return result;
    }
    return Object.freeze({ read, update });
}

function createGovernedDriveReader(options) {
    const transport = createTransport(options);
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
function createGovernedDriveWriter({ fetchImpl, store, fileIds, clock = Date.now } = {}) {
    if (!store || !fileIds || Object.keys(TYPES).some(k =>
        typeof fileIds[k] !== "string" || !ID.test(fileIds[k]) || fileIds[k] === WORKBOOK_FOLDER_ID) ||
        fileIds.corrections === fileIds.manualWork) throw Error("Verified permanent file IDs and save store are required.");
    const pins = Object.freeze({ corrections: fileIds.corrections, manualWork: fileIds.manualWork });
    const transport = createTransport({ fetchImpl });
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

function createFirestoreDriveSaveStore({ environment, request } = {}) {
    if (!["candidate", "production"].includes(environment)) throw Error("Drive save environment is required.");
    if (!request) {
        const { GoogleAuth } = require("google-auth-library");
        const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
        request = async options => (await auth.request({ ...options, timeout: 10000, retry: false })).data;
    }
    function path(kind) {
        if (!Object.hasOwn(TYPES, kind)) throw Error("Unknown permanent record.");
        return "https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_drive_saves/" + environment + "-" + kind;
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
                return { version: result.data.updateTime, pending };
            } catch { throw recoveryRequired(); }
        },
        async compareAndSet(kind, version, pending) {
            if (!validPending(pending) || (version !== null && (typeof version !== "string" || !version))) throw recoveryRequired();
            const condition = version === null ? "currentDocument.exists=false" : "currentDocument.updateTime=" + encodeURIComponent(version);
            const clean = pending === null ? null : { id: pending.id, fileId: pending.fileId, baseVersion: pending.baseVersion,
                baseDigest: pending.baseDigest, targetDigest: pending.targetDigest, startedAt: pending.startedAt };
            return Boolean(await call({ method: "PATCH", url: path(kind) + "?" + condition,
                data: { fields: { pending: { stringValue: JSON.stringify(clean) } } } },
                ["ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND", "ABORTED"]));
        },
    });
}

module.exports = { createGovernedDriveReader, createGovernedDriveWriter, createFirestoreDriveSaveStore, DriveRecordError, MAX_BYTES, MAX_PAGES };
