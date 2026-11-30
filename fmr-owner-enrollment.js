"use strict";

// Server-only initial owner enrollment for the existing owner workspace.
// A trusted private operator must independently establish and pin the owner
// subject before enabling this service. A Google login alone is NOT approval.
const { createWorkspaceAccess, FILE_KINDS } = require("./fmr-workspace-access.js");
const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME,
    DRIVE_INBOX_NAME, DRIVE_ROUTE_ORDER_NAME, DRIVE_BACKUP_NAME } = require("./google-drive.js");
const { DRIVE_MANUAL_WORK_NAME } = require("./manual-work-drive.js");
const { DRIVE_GIG_HANDOFF_NAME } = require("./gig-handoff.js");

const NAMES = Object.freeze({
    corrections: DRIVE_CORRECTIONS_NAME, manualWork: DRIVE_MANUAL_WORK_NAME,
    workbookInbox: DRIVE_INBOX_NAME, routeOrder: DRIVE_ROUTE_ORDER_NAME,
    gigHandoff: DRIVE_GIG_HANDOFF_NAME, backup: DRIVE_BACKUP_NAME,
});
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const emailValid = value => typeof value === "string" && value.length <= 254 &&
    /^[^\s@]+@[^\s@]+$/.test(value) && value === value.toLowerCase();
const tokenValid = value => typeof value === "string" && value.length > 0 &&
    value.length <= 16384 && !/[\x00-\x20\x7f]/.test(value);
const fail = code => Object.assign(Error("Owner enrollment was not confirmed."), { code });

function sameBinding(a, b) {
    return Boolean(a && b && a.subject === b.subject && a.email === b.email &&
        a.generation === b.generation && typeof a.generation === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(a.generation));
}

// Read only exact pinned metadata. No file contents, discovery fallback,
// permission changes, creation or broader OAuth scope. This is the existing
// fixed-folder migration path, NOT a multi-tenant storage provider.
function createOwnerResourceVerifier({ fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== "function") throw Error("Invalid enrollment resource provider.");
    return async function verifyResources({ folderId, fileIds, accessToken }) {
        if (folderId !== WORKBOOK_FOLDER_ID || !tokenValid(accessToken) ||
            !exact(fileIds, FILE_KINDS) ||
            FILE_KINDS.some(kind => typeof fileIds[kind] !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(fileIds[kind]) ||
                fileIds[kind] === folderId) || new Set(Object.values(fileIds)).size !== FILE_KINDS.length) {
            throw fail("ENROLLMENT_RESOURCES_INVALID");
        }
        async function read(id, fields) {
            const url = new URL("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id));
            url.searchParams.set("fields", fields);
            try {
                const response = await fetchImpl(url.toString(), { method: "GET",
                    headers: { authorization: "Bearer " + accessToken },
                    redirect: "error", signal: AbortSignal.timeout(10000) });
                if (!response.ok) {
                    await response.body?.cancel?.().catch(() => {});
                    throw Error();
                }
                const chunks = [];
                let count = 0;
                if (!response.body || typeof response.body[Symbol.asyncIterator] !== "function") throw Error();
                for await (const chunk of response.body) {
                    count += chunk.byteLength;
                    if (count > 128 * 1024) throw Error();
                    chunks.push(Buffer.from(chunk));
                }
                return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
            } catch { throw fail("ENROLLMENT_RESOURCE_UNAVAILABLE"); }
        }
        const folder = await read(folderId, "id,name,mimeType,trashed");
        if (folder?.id !== folderId || folder.name !== DRIVE_FOLDER_NAME ||
            folder.mimeType !== "application/vnd.google-apps.folder" || folder.trashed !== false) {
            throw fail("ENROLLMENT_RESOURCES_INVALID");
        }
        for (const kind of FILE_KINDS) {
            const file = await read(fileIds[kind], "id,name,mimeType,parents,trashed,capabilities(canEdit)");
            if (file?.id !== fileIds[kind] || file.name !== NAMES[kind] ||
                file.mimeType !== "application/json" || file.trashed !== false ||
                !Array.isArray(file.parents) || file.parents.length !== 1 || file.parents[0] !== folderId ||
                (kind !== "workbookInbox" && file.capabilities?.canEdit !== true)) {
                throw fail("ENROLLMENT_RESOURCES_INVALID");
            }
        }
        return true;
    };
}

function createOwnerEnrollment({ environment, approval = null, grants, store, verifyResources } = {}) {
    if (!["candidate", "production"].includes(environment) ||
        typeof grants?.currentBinding !== "function" || typeof grants?.access !== "function" ||
        typeof store?.createInitialOwnerWorkspace !== "function" || typeof verifyResources !== "function") {
        throw Error("Invalid owner enrollment configuration.");
    }
    // Null is disabled. Actual existing Drive resources are claimed only in
    // production; candidate fixture enrollment cannot claim these live IDs.
    if (approval !== null && (environment !== "production" ||
        !exact(approval, ["workspaceId", "ownerSubject", "ownerEmail", "folderId", "fileIds"]) ||
        !emailValid(approval.ownerEmail) || approval.folderId !== WORKBOOK_FOLDER_ID ||
        !exact(approval.fileIds, FILE_KINDS))) throw Error("Invalid owner enrollment approval.");
    const pinned = approval === null ? null : Object.freeze({
        workspaceId: approval.workspaceId, ownerSubject: approval.ownerSubject,
        ownerEmail: approval.ownerEmail, folderId: approval.folderId,
        fileIds: Object.freeze({ ...approval.fileIds }),
    });

    async function enroll() {
        if (!pinned) throw fail("ENROLLMENT_DISABLED");
        const { workspaceId, ownerSubject, ownerEmail, folderId, fileIds } = pinned;
        // Strictly validate the entire pinned mapping before accessing credentials.
        const validator = createWorkspaceAccess({ environment, readAccessSnapshot: async () => ({
            workspace: { schemaVersion: 1, environment, workspaceId, ownerSubject, status: "active" },
            membership: { workspaceId, subject: ownerSubject, role: "owner", status: "active" },
            resources: { environment, workspaceId, grantSubject: ownerSubject, folderId, fileIds },
        }) });
        try { await validator.resolveOwnerResources({ environment, workspaceId, subject: ownerSubject }); }
        catch { throw fail("ENROLLMENT_APPROVAL_INVALID"); }
        try {
            const binding = await grants.currentBinding();
            if (!binding || binding.subject !== ownerSubject || binding.email !== ownerEmail ||
                !sameBinding(binding, binding)) throw fail("ENROLLMENT_OWNER_MISMATCH");
            const expected = Object.freeze({ subject: binding.subject, email: binding.email, generation: binding.generation });
            const access = await grants.access(expected);
            if (!sameBinding(access, expected) || !tokenValid(access.accessToken)) throw fail("ENROLLMENT_OWNER_MISMATCH");
            if (await verifyResources({ folderId, fileIds, accessToken: access.accessToken }) !== true) {
                throw fail("ENROLLMENT_RESOURCES_INVALID");
            }
            if (!sameBinding(await grants.currentBinding(), expected)) throw fail("ENROLLMENT_OWNER_MISMATCH");
            // Trusted operator must establish quiescence before calling.
            // The second binding check is not a transactional grant fence.
            const created = await store.createInitialOwnerWorkspace({ workspaceId, ownerSubject, folderId, fileIds });
            if (created === false) throw fail("ENROLLMENT_CONFLICT");
            if (created !== true) throw fail("ENROLLMENT_UNCONFIRMED");
            return Object.freeze({ enrolled: true });
        } catch (error) {
            // Only fixed codes, never provider error messages or credential data.
            const known = new Set(["ENROLLMENT_OWNER_MISMATCH", "ENROLLMENT_RESOURCES_INVALID",
                "ENROLLMENT_RESOURCE_UNAVAILABLE", "ENROLLMENT_CONFLICT", "ENROLLMENT_UNCONFIRMED"]);
            throw fail(known.has(error?.code) ? error.code : "ENROLLMENT_UNCONFIRMED");
        }
    }
    return Object.freeze({ enroll });
}

module.exports = { createOwnerEnrollment, createOwnerResourceVerifier };
