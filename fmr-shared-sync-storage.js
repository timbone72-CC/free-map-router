"use strict";

// Server-only candidate storage boundary. Not an HTTP handler. Caller must
// obtain a fresh full-owner decision and verify the current Google grant on
// every gate; a bearer is required whenever provider I/O follows the gate.
const { createHash, randomUUID } = require("node:crypto");
const { createSharedSyncTransport, createFirestoreDriveSaveStore, DriveRecordError, validWorkbookFence } = require("./fmr-drive-records.js");
const {observation,verifyWorkbookReadd,validWorkbookIntent}=require("./fmr-workbook-readd-proof.js");
const { validateRecord, validateOperation, applyOperation } = require("./fmr-shared-sync.js");

const KIND = "sharedSync";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9-]{36}$/;
const digest = text => createHash("sha256").update(text, "utf8").digest("hex");
const error = (status, code) => new DriveRecordError(status, code, "Shared data operation could not be confirmed. Keep local work.");
const deny = () => error(403, "SHARED_ACCESS_DENIED");
const uncertain = () => error(503, "SHARED_RECOVERY_REQUIRED");
const stale = () => error(409, "SHARED_RECORD_CHANGED");
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const text = v => typeof v === "string" && v.length > 0;
function validPending(p, fileId) {
    return p === null || (exact(p, ["id","fileId","baseVersion","baseDigest","targetDigest","startedAt"]) &&
        typeof p.id === "string" && UUID.test(p.id) && p.fileId === fileId &&
        typeof p.baseVersion === "string" && /^[1-9]\d{0,39}$/.test(p.baseVersion) &&
        typeof p.baseDigest === "string" && HASH.test(p.baseDigest) &&
        typeof p.targetDigest === "string" && HASH.test(p.targetDigest) &&
        Number.isSafeInteger(p.startedAt) && p.startedAt >= 0);
}

function createSharedSyncStorage({ environment, workspaceId, subject, folderId, fileId,
    existingFileIds, exclusiveWriter, fetchImpl, request, store, clock = Date.now, protectedCheck = null,
    workbookRead=null, workbookCorrections=null } = {}) {
    if (environment !== "candidate" || exclusiveWriter !== true ||
        typeof workspaceId !== "string" || !ID.test(workspaceId) ||
        typeof subject !== "string" || !ID.test(subject))
        throw Error("Verified isolated candidate owner and exclusive writer required.");
    const parse = contents => {
        const r = validateRecord(JSON.parse(contents));
        if (r.workspaceId !== workspaceId || r.ownerPrivate.subject !== subject) throw deny();
        return r;
    };
    if (protectedCheck !== null && typeof protectedCheck !== "function") throw Error("Invalid protected-reference checker.");
    if((workbookRead!==null||workbookCorrections!==null)&&
        (typeof workbookRead!=="function"||typeof workbookCorrections!=="function"||!protectedCheck))throw Error("Verified workbook owners required.");
    const transport = createSharedSyncTransport({ fetchImpl, folderId, fileId, existingFileIds, parse });
    const reservations = store ?? createFirestoreDriveSaveStore({ environment, workspaceId, request });
    if (typeof reservations.read !== "function" || typeof reservations.compareAndSet !== "function")
        throw Error("Durable reservation store required.");

    // authorize is a trusted per-request closure, never supplied by a browser.
    // It verifies full owner read/write scope, device session, resource claims,
    // current grant and (for mutations) observed bases and protected references.
    async function gate(authorize, action, operation, previous = null, confirmOnly = false) {
        if (typeof authorize !== "function" || (confirmOnly && (action !== "read" || !previous || operation))) throw deny();
        const g = await authorize({ action, ...(operation ? { operation: structuredClone(operation) } : {}),
            ...(confirmOnly ? { confirmOnly: true } : {}) });
        if (!g || g.environment !== environment || g.workspaceId !== workspaceId ||
            g.subject !== subject || g.role !== "owner" || g.fullOwnerScope !== true ||
            g.folderId !== folderId || g.fileId !== fileId || g.grantSubject !== subject ||
            typeof g.deviceId !== "string" || !ID.test(g.deviceId) ||
            !text(g.policyVersion) || !text(g.grantGeneration) ||
            (!confirmOnly && (!text(g.accessToken) || /[\r\n]/.test(g.accessToken))) ||
            (action === "write" && (g.observedBasesVerified !== true ||
                (operation.changes.some(c => ["delete","readd"].includes(c.kind)) && protectedCheck === null && g.protectedReferencesClear !== true))) ||
            (action === "reconcile" && g.recoveryAuthorized !== true)) throw deny();
        if (previous && ["deviceId","policyVersion","grantGeneration"].some(k => g[k] !== previous[k])) throw deny();
        // Capture scalar decision values; do not keep a mutable caller object.
        return { deviceId: g.deviceId, policyVersion: g.policyVersion, grantGeneration: g.grantGeneration,
            ...(confirmOnly ? {} : { accessToken: g.accessToken }) };
    }
    async function current() {
        const row = await reservations.read(KIND);
        if (row !== null && (!(exact(row, ["version","pending"])||
            exact(row,["version","pending","workbookFence"])&&validWorkbookFence(row.workbookFence)) || !text(row.version) ||
            !validPending(row.pending, fileId))) throw uncertain();
        return row;
    }
    async function snapshot(token) {
        const raw = await transport.read(token);
        if (!raw.file || raw.file.id !== fileId || typeof raw.contents !== "string") throw uncertain();
        return { file: raw.file, record: parse(raw.contents), digest: digest(raw.contents) };
    }
    async function release(id,fence=undefined) {
        const row = await current();
        if (row?.pending?.id !== id || !await reservations.compareAndSet(KIND, row.version, null,fence))
            throw uncertain();
    }
    const stable = (a, b) => a.file.version === b.file.version && a.digest === b.digest;
    async function read(authorize) {
        const first = await gate(authorize, "read");
        const before = await current();
        if (before?.pending) throw uncertain();
        const data = await snapshot(first.accessToken);
        const after = await current();
        if (after?.pending || (before?.version ?? null) !== (after?.version ?? null)) throw stale();
        await gate(authorize, "read", null, first, true);
        // Receipt history is internal; owner-only data projection.
        const { receipts, ...record } = data.record;
        return { record };
    }
    async function verifyWorkbook(token,record,fence,operation,workbook){
        if(!workbookRead||!validWorkbookIntent(workbook)||!validWorkbookFence(fence))
            throw error(409,"WORKBOOK_FRESHNESS_REQUIRED");
        const raw=await workbookRead(token);
        const corrections=await workbookCorrections(token);
        return verifyWorkbookReadd(record,fence,operation,workbook,raw,corrections.contents,clock);
    }
    // Read-only preflight through the same write authorization; never grants
    // a bearer capability or permits a write on an uncertain reservation.
    async function checkWorkbook(authorize,operation,workbook){
        validateOperation(operation);
        const first=await gate(authorize,"write",operation),row=await current();
        if(row?.pending)throw uncertain();
        const before=await snapshot(first.accessToken);
        try{
            await verifyWorkbook(first.accessToken,before.record,row?.workbookFence,operation,workbook);
            if(!protectedCheck||await protectedCheck(first.accessToken,before.record,operation)!==true)throw error(409,"PROTECTED_REFERENCE");
            const after=await current();
            if(after?.pending||(after?.version??null)!==(row?.version??null))throw stale();
            await gate(authorize,"write",operation,first);
            return {eligible:true};
        }catch(e){if(e?.code==="WORKBOOK_FRESHNESS_REQUIRED")return {eligible:false};throw e;}
    }
    async function save(authorize, operation, workbook=null) {
        validateOperation(operation);
        operation = structuredClone(operation);
        const first = await gate(authorize, "write", operation);
        const row = await current();
        if (row?.pending) throw uncertain();
        const before = await snapshot(first.accessToken);
        const removal = operation.changes.some(c=>["delete","readd"].includes(c.kind));
        async function checkProtected(token, record) {
            if (removal && protectedCheck && await protectedCheck(token, record, operation) !== true)
                throw error(409,"PROTECTED_REFERENCE");
        }
        // The configured library writer and this shared writer reserve the
        // same workspace row. Check again while holding it before dispatch.
        const result = applyOperation(before.record, operation, { workspaceId, subject, deviceId: first.deviceId,
            authorize: () => true, canDelete: () => true }); // entire request explicitly checked by gate
        if (result.replay) {
            const after = await current();
            if (after?.pending || (row?.version ?? null) !== (after?.version ?? null)) throw stale();
            await gate(authorize, "write", operation, first);
            return { receipt: result.receipt, replay: true };
        }
        await checkProtected(first.accessToken,before.record);
        const contents = JSON.stringify(result.record);
        const pending = { id: randomUUID(), fileId, baseVersion: before.file.version, baseDigest: before.digest,
            targetDigest: digest(contents), startedAt: clock() };
        if (!validPending(pending, fileId)) throw uncertain();
        if (!await reservations.compareAndSet(KIND, row?.version ?? null, pending)) throw stale();
        let dispatched = false;
        try {
            const verified = await snapshot(first.accessToken);
            if (!stable(before, verified)) throw stale();
            const ready = await gate(authorize, "write", operation, first);
            const held = await current();
            if (held?.pending?.id !== pending.id) throw uncertain();
            // Recheck authorization as the final async step before dispatch.
            await checkProtected(ready.accessToken,verified.record);
            if(workbook!==null){
                // Exact current pinned artifact and post-delete fence are
                // rechecked while the existing writer reservation is held.
                await verifyWorkbook(ready.accessToken,verified.record,held.workbookFence,operation,workbook);
            }
            const dispatch = await gate(authorize, "write", operation, ready);
            dispatched = true;
            let confirmationStage = "update";
            try {
                const updated = await transport.update(dispatch.accessToken, verified.file, contents);
                confirmationStage = "readback";
                const after = await snapshot(dispatch.accessToken);
                if (after.file.version !== updated.version || after.digest !== pending.targetDigest) throw uncertain();
            } catch {
                // Only the current reservation holder may make one additional
                // pinned read. The unique operation receipt is part of the
                // target digest. Never retry the PATCH or take over old locks.
                console.warn("FNR_SHARED_CONFIRMATION_RECHECK", confirmationStage);
                try {
                    const confirmed = await snapshot(dispatch.accessToken);
                    if (confirmed.digest !== pending.targetDigest || confirmed.file.version === pending.baseVersion) throw uncertain();
                } catch {
                    console.warn("FNR_SHARED_CONFIRMATION_UNVERIFIED", confirmationStage);
                    throw uncertain();
                }
            }
            confirmationStage = "release";
            let fence;
            if(workbookRead&&operation.changes.every(c=>c.kind==="delete")){
                // Observe the inbox strictly AFTER verified canonical deletion.
                // If the read fails, deletion still succeeds; the old fence
                // cannot cover its newer revision. No fabricated evidence.
                try{
                    const observed=await gate(authorize,"write",operation,dispatch);
                    fence=observation(result.record,await workbookRead(observed.accessToken),clock);
                }catch{console.warn("FNR_WORKBOOK_FENCE_UNAVAILABLE");}
            }
            try { await release(pending.id,fence); }
            catch { console.warn("FNR_SHARED_CONFIRMATION_UNVERIFIED", confirmationStage); throw uncertain(); }
        } catch (e) {
            if (dispatched) throw uncertain();
            try { await release(pending.id); } catch { throw uncertain(); }
            throw e;
        }
        // If authorization changed after a verified write, deny disclosure.
        // Durable receipt remains for a later authorized retry.
        await gate(authorize, "write", operation, first);
        return { receipt: result.receipt, replay: false };
    }

    // Trusted operator only, after proof that all possible prior writers
    // are quiescent. No timer takeover; no repair write; no public endpoint.
    async function reconcile(authorize, { operationId, confirmedQuiescent = false } = {}) {
        if (confirmedQuiescent !== true) throw uncertain();
        const first = await gate(authorize, "reconcile");
        const row = await current(), p = row?.pending;
        if (!p || p.id !== operationId) throw uncertain();
        const actual = await snapshot(first.accessToken);
        const saved = actual.digest === p.targetDigest;
        if (!saved && !(actual.digest === p.baseDigest && actual.file.version === p.baseVersion)) throw uncertain();
        await gate(authorize, "reconcile", null, first);
        await release(p.id);
        return { saved };
    }
    return Object.freeze({ read, save, checkWorkbook, reconcile });
}
module.exports = { createSharedSyncStorage };
