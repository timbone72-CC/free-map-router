"use strict";

const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME } = require("./google-drive.js");
const { DRIVE_MANUAL_WORK_NAME } = require("./manual-work-drive.js");
const { parseCorrectionRecord } = require("./address-corrections.js");
const { parseManualWorkRecord } = require("./manual-work-library.js");

const BASE = "https://www.googleapis.com/drive/v3/files";
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 20;
const FIELDS = "id,name,mimeType,parents,trashed,size,version";
const TYPES = Object.freeze({
    corrections: Object.freeze({ name: DRIVE_CORRECTIONS_NAME, parse: parseCorrectionRecord }),
    manualWork: Object.freeze({ name: DRIVE_MANUAL_WORK_NAME, parse: parseManualWorkRecord }),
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
function createGovernedDriveReader({ fetchImpl = globalThis.fetch } = {}) {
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
        if (!selected) return { contents: null };
        if (Number(selected.size) > MAX_BYTES) throw tooLarge();
        const contents = await get(urlFor(selected.id, { alt: "media" }), MAX_BYTES, false);
        const after = await get(urlFor(selected.id, { fields: FIELDS }));
        if (!metadataValid(after, type) || after.id !== selected.id) throw invalid();
        if (after.version !== selected.version || after.size !== selected.size || Buffer.byteLength(contents, "utf8") !== Number(after.size)) throw changed();
        // Preserve the original compatible document; use the existing parser
        // to reject unsupported versions and malformed records.
        try { type.parse(contents); } catch { throw invalid(); }
        return { contents };
    }
    return Object.freeze({
        corrections: token => read("corrections", token),
        manualWork: token => read("manualWork", token),
    });
}

module.exports = { createGovernedDriveReader, DriveRecordError, MAX_BYTES, MAX_PAGES };
