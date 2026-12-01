"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGovernedDriveReader, MAX_BYTES } = require("../fmr-drive-records.js");
const { WORKBOOK_FOLDER_ID, DRIVE_CORRECTIONS_NAME } = require("../google-drive.js");
const { createCorrectionRecord } = require("../address-corrections.js");
const contents = JSON.stringify(createCorrectionRecord([], new Date("2026-11-29T12:00:00Z")));
const metadata = { id: "record", name: DRIVE_CORRECTIONS_NAME, mimeType: "application/json",
    parents: [WORKBOOK_FOLDER_ID], trashed: false, version: "7", size: String(Buffer.byteLength(contents)) };
function fixture({ folder = {}, pages = [{ files: [metadata] }], media = contents, after = metadata, failure = null, fileIds = null } = {}) {
    const calls = [];
    let listCount = 0;
    const reader = createGovernedDriveReader({ fileIds, fetchImpl: async (target, options) => {
        const u = new URL(target);
        calls.push(u);
        assert.equal(u.origin, "https://www.googleapis.com");
        assert.equal(options.method, "GET");
        assert.equal(options.headers.authorization, "Bearer fixture-token");
        assert.equal(options.redirect, "error");
        if (failure) return new Response("private provider message", { status: failure });
        if (u.pathname.endsWith("/" + WORKBOOK_FOLDER_ID)) return Response.json({
            id: WORKBOOK_FOLDER_ID, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false, ...folder,
        });
        if (u.pathname === "/drive/v3/files") {
            assert.equal(u.searchParams.get("q"), "name = '" + DRIVE_CORRECTIONS_NAME + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false");
            return Response.json(pages[listCount++]);
        }
        assert.equal(u.pathname, "/drive/v3/files/record");
        return u.searchParams.get("alt") === "media" ? new Response(media) : Response.json(after);
    } });
    return { calls, read: () => reader.corrections("fixture-token") };
}
test("read completes pagination before selecting a unique governed file", async () => {
    const f = fixture({ pages: [{ files: [], nextPageToken: "page-two" }, { files: [metadata] }] });
    assert.deepEqual(await f.read(), { contents });
    assert.equal(f.calls[2].searchParams.get("pageToken"), "page-two");
    assert.equal(f.calls.length, 5);
    const absent = fixture({ pages: [{ files: [] }] });
    assert.deepEqual(await absent.read(), { contents: null });
    assert.equal(absent.calls.length, 2);
});
test("duplicate, incomplete search and repeated page tokens stop before content access", async () => {
    for (const [pages, code] of [
        [[{ files: [metadata], nextPageToken: "two" }, { files: [{ ...metadata, id: "duplicate" }] }], "DRIVE_RECORD_DUPLICATE"],
        [[{ files: [metadata], incompleteSearch: true }], "DRIVE_SEARCH_INCOMPLETE"],
        [[{ files: [], nextPageToken: "same" }, { files: [], nextPageToken: "same" }], "DRIVE_SEARCH_INCOMPLETE"],
    ]) {
        const f = fixture({ pages });
        await assert.rejects(f.read(), { code });
        assert.ok(f.calls.every(u => !u.searchParams.has("alt")));
    }
});
test("wrong folder, wrong parent, unexpected MIME and moved file fail closed", async () => {
    const folder = fixture({ folder: { name: "Other" } });
    await assert.rejects(folder.read(), { code: "DRIVE_ACCESS_REQUIRED" });
    assert.equal(folder.calls.length, 1);
    for (const changed of [{ parents: ["other"] }, { mimeType: "application/vnd.google-apps.shortcut" }, { trashed: true }]) {
        const f = fixture({ pages: [{ files: [{ ...metadata, ...changed }] }] });
        await assert.rejects(f.read(), { code: "DRIVE_RECORD_INVALID" });
        assert.equal(f.calls.length, 2);
    }
    await assert.rejects(fixture({ after: { ...metadata, parents: ["other"] } }).read(), { code: "DRIVE_RECORD_INVALID" });
});
test("changed version, unsupported schema and oversized data never return contents", async () => {
    await assert.rejects(fixture({ after: { ...metadata, version: "8" } }).read(), { code: "DRIVE_RECORD_CHANGED" });
    const malformed = '{"app":"wrong"}', meta = { ...metadata, size: String(Buffer.byteLength(malformed)) };
    await assert.rejects(fixture({ pages: [{ files: [meta] }], media: malformed, after: meta }).read(), { code: "DRIVE_RECORD_INVALID" });
    const f = fixture({ pages: [{ files: [{ ...metadata, size: String(MAX_BYTES + 1) }] }] });
    await assert.rejects(f.read(), { code: "DRIVE_RECORD_TOO_LARGE" });
    assert.equal(f.calls.length, 2);
    await assert.rejects(fixture({ media: " ".repeat(MAX_BYTES + 1) }).read(), { code: "DRIVE_RECORD_TOO_LARGE" });
});
test("provider errors are sanitized, not mistaken for missing records", async () => {
    for (const [status, code] of [[401, "DRIVE_TOKEN_REJECTED"], [403, "DRIVE_ACCESS_REQUIRED"], [404, "DRIVE_ACCESS_REQUIRED"], [429, "DRIVE_UNAVAILABLE"], [500, "DRIVE_UNAVAILABLE"]]) {
        await assert.rejects(fixture({ failure: status }).read(), e => e.code === code && !e.message.includes("private provider message"));
    }
});


const { createHash } = require("node:crypto");
const { createGovernedDriveWriter, createFirestoreDriveSaveStore } = require("../fmr-drive-records.js");
const { DRIVE_MANUAL_WORK_NAME } = require("../manual-work-drive.js");
const { emptyLibrary, upsertPropertyFromStop, setPropertyArchived } = require("../manual-work-library.js");
const hash = s => createHash("sha256").update(s).digest("hex");
const now = new Date("2026-11-29T12:00:00Z");
function saveFixture() {
    const files = {
        corrections: { id: "record", name: DRIVE_CORRECTIONS_NAME, version: "1", contents },
        manualWork: { id: "library", name: DRIVE_MANUAL_WORK_NAME, version: "1", contents: JSON.stringify(emptyLibrary(now)) },
    };
    const rows = new Map();
    let rev = 0, writes = 0, fail = "", beforePatch = null;
    const store = {
        async read(k) { return structuredClone(rows.get(k) ?? null); },
        async compareAndSet(k, version, pending) {
            if ((rows.get(k)?.version ?? null) !== version) return false;
            rows.set(k, { version: String(++rev), pending: structuredClone(pending) });
            return true;
        },
    };
    const meta = f => ({ id: f.id, name: f.name, mimeType: "application/json", parents: [WORKBOOK_FOLDER_ID],
        trashed: false, version: f.version, size: String(Buffer.byteLength(f.contents)) });
    const fetchImpl = async (target, options) => {
        const u = new URL(target);
        assert.equal(u.origin, "https://www.googleapis.com");
        assert.equal(options.redirect, "error");
        assert.equal(options.headers.authorization, "Bearer fixture-token");
        if (u.pathname === "/drive/v3/files/" + WORKBOOK_FOLDER_ID) return Response.json({
            id: WORKBOOK_FOLDER_ID, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false,
        });
        if (u.pathname === "/drive/v3/files") return Response.json({
            files: Object.values(files).filter(f => u.searchParams.get("q") === "name = '" + f.name + "' and '" + WORKBOOK_FOLDER_ID + "' in parents and trashed = false").map(meta),
        });
        const f = Object.values(files).find(f => u.pathname.endsWith("/" + f.id));
        assert.ok(f);
        if (options.method === "PATCH") {
            assert.equal(u.pathname, "/upload/drive/v3/files/" + f.id);
            assert.equal(u.searchParams.get("uploadType"), "media");
            writes++;
            if (beforePatch) await beforePatch();
            if (fail === "before") throw Error("ambiguous transport");
            f.contents = options.body;
            f.version = String(Number(f.version) + 1);
            if (fail === "after") throw Error("response lost");
            return Response.json(meta(f));
        }
        assert.equal(options.method, "GET");
        return u.searchParams.get("alt") === "media" ? new Response(f.contents) : Response.json(meta(f));
    };
    const writer = () => createGovernedDriveWriter({ fetchImpl, store, fileIds: { corrections: "record", manualWork: "library" }, clock: () => now.getTime() + 1000 });
    return { files, store, writer, writes: () => writes, fail: v => { fail = v; }, pause: fn => { beforePatch = fn; } };
}
const correction = (address, alias) => createCorrectionRecord([{ id: "a", address, addressAliases: [alias] }], now);
const saveInput = (f, kind, record) => ({ expectedDigest: hash(f.files[kind].contents), record });
test("permanent saves merge, verify and reject an outdated digest without overwriting", async () => {
    const f = saveFixture(), a = f.writer(), b = f.writer();
    const old = saveInput(f, "corrections", correction("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
    const first = await a.corrections("fixture-token", old);
    assert.equal(first.digest, hash(f.files.corrections.contents));
    assert.equal(JSON.parse(first.contents).corrections.length, 1);
    await assert.rejects(b.corrections("fixture-token", old), { code: "DRIVE_SAVE_STALE" });
    const second = await b.corrections("fixture-token", saveInput(f, "corrections",
        correction("200 Main St, Elk City, OK", "200 Mane St, Elk City, OK")));
    assert.equal(JSON.parse(second.contents).corrections.length, 2);
    assert.equal(f.writes(), 2);
    assert.equal((await f.store.read("corrections")).pending, null);
});
test("manual work server merge retains a newer archive against an older property", async () => {
    const f = saveFixture(), writer = f.writer();
    const local = upsertPropertyFromStop(emptyLibrary(now), { id: "a", address: "100 Main St, Elk City, OK" }, { now, idFactory: () => "property-1" });
    const archived = setPropertyArchived(local, "property-1", true, new Date(now.getTime() + 500));
    f.files.manualWork.contents = JSON.stringify(archived);
    const result = await writer.manualWork("fixture-token", saveInput(f, "manualWork", local));
    assert.equal(JSON.parse(result.contents).properties[0].archived, true);
    assert.equal(f.writes(), 1);
});
test("concurrent instances share a reservation and cannot send competing writes", async () => {
    const f = saveFixture(), a = f.writer(), b = f.writer();
    let entered, resume;
    const waiting = new Promise(r => { entered = r; });
    f.pause(() => { entered(); return new Promise(r => { resume = r; }); });
    const input = saveInput(f, "corrections", correction("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
    const first = a.corrections("fixture-token", input);
    await waiting;
    await assert.rejects(b.corrections("fixture-token", input), { code: "DRIVE_SAVE_RECOVERY_REQUIRED" });
    assert.equal(f.writes(), 1);
    resume();
    await first;
    assert.equal((await f.store.read("corrections")).pending, null);
});
test("uncertain response blocks later saves until trusted reconciliation, whether committed or not", async () => {
    for (const outcome of ["before", "after"]) {
        const f = saveFixture(), a = f.writer(), b = f.writer();
        const input = saveInput(f, "corrections", correction("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
        f.fail(outcome);
        await assert.rejects(a.corrections("fixture-token", input), { code: "DRIVE_SAVE_RECOVERY_REQUIRED" });
        const p = (await f.store.read("corrections")).pending;
        assert.ok(p);
        assert.doesNotMatch(JSON.stringify(p), /Mane St|fixture-token/);
        await assert.rejects(b.corrections("fixture-token", input), { code: "DRIVE_SAVE_RECOVERY_REQUIRED" });
        await assert.rejects(b.reconcile("corrections", "fixture-token", { operationId: p.id }), { code: "DRIVE_SAVE_RECOVERY_REQUIRED" });
        const recovered = await b.reconcile("corrections", "fixture-token", { operationId: p.id, confirmedQuiescent: true });
        assert.equal(recovered.saved, outcome === "after");
        assert.equal((await f.store.read("corrections")).pending, null);
        assert.equal(f.writes(), 1);
    }
});
test("unverified existing file and noncanonical input stop without a write", async () => {
    const f = saveFixture(), writer = f.writer();
    const input = saveInput(f, "corrections", correction("100 Main St, Elk City, OK", "100 Mane St, Elk City, OK"));
    await assert.rejects(writer.corrections("fixture-token", { ...input, record: { ...input.record, extra: "unexpected" } }), { code: "DRIVE_RECORD_INVALID" });
    f.files.corrections.id = "other-file";
    await assert.rejects(writer.corrections("fixture-token", input), { code: "DRIVE_RECORD_NOT_VERIFIED" });
    delete f.files.corrections;
    await assert.rejects(writer.corrections("fixture-token", input), { code: "DRIVE_RECORD_NOT_VERIFIED" });
    assert.equal(f.writes(), 0);
});
test("Firestore reservation stores only allowlisted metadata with conditional writes", async () => {
    let doc = null, rev = 0;
    const store = createFirestoreDriveSaveStore({ environment: "candidate", request: async options => {
        assert.match(options.url, /\/databases\/fmr-auth\/documents\/fmr_drive_saves\/candidate-corrections/);
        if (options.method === "GET") {
            if (!doc) throw { response: { data: { error: { status: "NOT_FOUND" } } } };
            return doc;
        }
        assert.match(options.url, doc ? /currentDocument.updateTime=/ : /currentDocument.exists=false/);
        doc = { ...options.data, updateTime: String(++rev) };
        return doc;
    } });
    assert.equal(await store.read("corrections"), null);
    const pending = { id: "11111111-1111-1111-1111-111111111111", fileId: "record", baseVersion: "1", baseDigest: "a".repeat(64), targetDigest: "b".repeat(64), startedAt: 1 };
    assert.equal(await store.compareAndSet("corrections", null, pending), true);
    assert.deepEqual(await store.read("corrections"), { version: "1", pending });
    assert.equal(await store.compareAndSet("corrections", "1", null), true);
    assert.deepEqual(await store.read("corrections"), { version: "2", pending: null });
});


test("pinned permanent reads reject absent or substituted records before media access", async () => {
    const fileIds = { corrections: "record", manualWork: "library" };
    const good = fixture({ fileIds });
    assert.deepEqual(await good.read(), { contents });
    const absent = fixture({ fileIds, pages: [{ files: [] }] });
    await assert.rejects(absent.read(), { code: "DRIVE_ACCESS_REQUIRED" });
    const wrong = fixture({ fileIds, pages: [{ files: [{ ...metadata, id: "substitute" }] }] });
    await assert.rejects(wrong.read(), { code: "DRIVE_RECORD_INVALID" });
    for (const f of [absent, wrong]) assert.ok(f.calls.every(u => !u.searchParams.has("alt")));
    for (const ids of [{}, { corrections: "record", manualWork: "record" },
        { corrections: WORKBOOK_FOLDER_ID, manualWork: "library" }, { corrections: "record/other", manualWork: "library" }]) {
        assert.throws(() => createGovernedDriveReader({ fileIds: ids }), /file IDs/);
    }
});

test("isolated inbox verifies folder and exact file before media, rejects moved/live parent and never uses ambient credentials", async () => {
    const { createIsolatedWorkbookInboxReader } = require("../fmr-drive-records.js");
    const { WORKBOOK_INBOX_NAME } = require("../workbook-inbox-reader.js");
    const folderId = "isolated-folder", fileId = "isolated-inbox";
    const payload = { app: "free-map-router", inboxVersion: 1, source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-11-30T12:00:00Z", addresses: [{ address: "300 Third St, Elk City, OK 73644", source: "GIS" }] };
    const raw = JSON.stringify(payload);
    let calls = [], wrong = false;
    const meta = { id: fileId, name: WORKBOOK_INBOX_NAME, mimeType: "application/json", parents: [folderId],
        trashed: false, version: "1", size: String(Buffer.byteLength(raw)) };
    const read = createIsolatedWorkbookInboxReader({ folderId, fileId, fetchImpl: async (url, options) => {
        const u = new URL(url); calls.push(u);
        assert.equal(options.headers.authorization, "Bearer owner-token");
        assert.equal(options.method, "GET");
        assert.ok(!url.includes(WORKBOOK_FOLDER_ID));
        if (u.pathname.endsWith("/" + folderId)) return Response.json({ id: folderId, name: "Free Map Router", mimeType: "application/vnd.google-apps.folder", trashed: false });
        if (u.pathname === "/drive/v3/files") { assert.match(u.searchParams.get("q"), /isolated-folder/);
            return Response.json({ files: [{ ...meta, ...(wrong ? { parents: [WORKBOOK_FOLDER_ID] } : {}) }] }); }
        assert.ok(u.pathname.endsWith("/" + fileId));
        return u.searchParams.has("alt") ? new Response(raw) : Response.json(meta);
    } });
    assert.deepEqual(await read("owner-token"), payload); assert.equal(calls.length, 4);
    calls = []; wrong = true;
    await assert.rejects(read("owner-token"), { code: "DRIVE_RECORD_INVALID" });
    assert.equal(calls.length, 2);
    assert.throws(() => createIsolatedWorkbookInboxReader({ folderId: WORKBOOK_FOLDER_ID, fileId }));
});
test("candidate reservation scopes are separate from existing candidate and production records", async () => {
    const { createFirestoreDriveSaveStore } = require("../fmr-drive-records.js");
    const { createFirestoreRollingBackupStore } = require("../fmr-rolling-backup.js");
    const calls = [], request = async o => { calls.push(o.url); throw Object.assign(Error(), { response: { data: { error: { status: "NOT_FOUND" } } } }); };
    for (const workspaceId of [null,"first","second"]) {
        await createFirestoreDriveSaveStore({ environment: "candidate", workspaceId, request }).read("corrections");
        await createFirestoreRollingBackupStore({ environment: "candidate", workspaceId, request }).read();
    }
    assert.equal(new Set(calls).size, 6);
    assert.throws(() => createFirestoreDriveSaveStore({ environment: "production", workspaceId: "first", request }));
    assert.throws(() => createFirestoreRollingBackupStore({ environment: "production", workspaceId: "first", request }));
});
