"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGovernedDriveReader, MAX_BYTES } = require("../fmr-drive-records.js");
const { WORKBOOK_FOLDER_ID, DRIVE_CORRECTIONS_NAME } = require("../google-drive.js");
const { createCorrectionRecord } = require("../address-corrections.js");
const contents = JSON.stringify(createCorrectionRecord([], new Date("2026-11-29T12:00:00Z")));
const metadata = { id: "record", name: DRIVE_CORRECTIONS_NAME, mimeType: "application/json",
    parents: [WORKBOOK_FOLDER_ID], trashed: false, version: "7", size: String(Buffer.byteLength(contents)) };
function fixture({ folder = {}, pages = [{ files: [metadata] }], media = contents, after = metadata, failure = null } = {}) {
    const calls = [];
    let listCount = 0;
    const reader = createGovernedDriveReader({ fetchImpl: async (target, options) => {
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
