"use strict";

// Stage 1: pure preparation only. No storage, network, browser or backup
// access. A future server adapter must authenticate and atomically commit
// against BOTH the observed route revision and shared-address snapshot.
const { createHash, randomUUID } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");
const routes = require("./route-history.js");
const shared = require("./fmr-shared-sync.js");
const work = require("./fmr-route-work-sync.js");
const independent = require("./fmr-independent-gig-sync.js");
const membership = require("./fmr-gig-membership.js");
const portable = require("./fmr-portable-route-state.js");

const MAX_BYTES = 1024 * 1024;
const MAX_REFS = shared.LIMITS.stops;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const plain = v => v !== null && typeof v === "object" &&
    !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const badKey = k => k === "prototype" || Object.hasOwn(Object.prototype, k);
const id = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) && !badKey(v);
const uuid = v => typeof v === "string" && UUID.test(v);
const revision = v => Number.isSafeInteger(v) && v >= 0;
const positive = v => revision(v) && v > 0;
class RouteSyncError extends Error {
    constructor(code) { super(code); this.code = code; }
}
function requireOk(ok, code = "ROUTE_SYNC_INVALID") {
    if (!ok) throw new RouteSyncError(code);
}
function exact(v, keys) {
    requireOk(plain(v) && Object.keys(v).length === keys.length &&
        keys.every(k => Object.hasOwn(v, k)));
}
// Only bounded JSON data is supported. Reject prototype keys, non-JSON
// values and cycles before invoking the existing tolerant normalizer.
function jsonData(value) {
    let count = 0;
    const visit = (v, depth) => {
        requireOk(++count <= 200000 && depth <= 32, "ROUTE_SYNC_LIMIT");
        if (v === null || typeof v === "boolean" || typeof v === "string") return;
        if (typeof v === "number") { requireOk(Number.isFinite(v)); return; }
        requireOk(Array.isArray(v) || plain(v));
        for (const [k, item] of Object.entries(v)) {
            requireOk(!badKey(k));
            visit(item, depth + 1);
        }
    };
    visit(value, 0);
    const raw = JSON.stringify(value);
    requireOk(Buffer.byteLength(raw, "utf8") <= MAX_BYTES, "ROUTE_SYNC_LIMIT");
    return raw;
}
const copy = value => JSON.parse(jsonData(value));
const hash = raw => createHash("sha256").update(raw).digest("hex");
const operationId = (v, base) => typeof v === "string" &&
    v.startsWith(String(base) + ":") && uuid(v.slice(String(base).length + 1));

function validatePayload(payload) {
    jsonData(payload);
    exact(payload, ["history", "generations", ...(Object.hasOwn(payload,"work")?["work"]:[]),
        ...(Object.hasOwn(payload,"independentGigs")?["independentGigs"]:[]),
        ...(Object.hasOwn(payload,"timing")?["timing"]:[])]);
    exact(payload.history, ["version", "activePlan", "pending"]);
    requireOk(payload.history.version === routes.ROUTE_HISTORY_VERSION);
    let normalized;
    try { normalized = JSON.parse(JSON.stringify(routes.normalizeRouteHistory(payload.history))); }
    catch { throw new RouteSyncError("ROUTE_SYNC_INVALID_HISTORY"); }
    // Never silently normalize away invalid, missing or unknown route data.
    requireOk(equal(normalized, payload.history), "ROUTE_SYNC_INVALID_HISTORY");
    const ids = new Set();
    const add = s => {
        if (!s) return;
        // Timing basis can embed device-local coordinates. Its projection and
        // revalidation belong to a later stage. No implicit stripping here.
        requireOk(s.schedule === null, "ROUTE_SYNC_TIMING_REVIEW");
        for (const ref of s.routeIds) ids.add(ref);
    };
    const plan = normalized.activePlan;
    add(normalized.pending);
    for (const item of [...(plan?.workItems || []), ...(plan?.standaloneStops || [])]) ids.add(item.stopId);
    for (const day of plan?.days || []) {
        add(day.google); add(day.basic);
        for (const item of [...(day.completedWorkItems || []), ...(day.completedStandaloneStops || [])]) ids.add(item.stopId);
    }
    requireOk(ids.size <= MAX_REFS, "ROUTE_SYNC_LIMIT");
    requireOk(plain(payload.generations) && Object.keys(payload.generations).length === ids.size);
    for (const ref of ids) requireOk(id(ref) && Object.hasOwn(payload.generations, ref) &&
        positive(payload.generations[ref]), "ROUTE_SYNC_REFERENCE_INVALID");
    if(Object.hasOwn(payload,"work"))work.validate(payload.history,payload.work);
    if(Object.hasOwn(payload,"independentGigs")){
        independent.validateCollection(payload.independentGigs);
        const protectedIds=new Set([...work.refs(payload.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
        requireOk(payload.independentGigs.every(r=>!protectedIds.has(r.gig.id)),"GIG_SYNC_ROUTE_REVIEW");
    }
    if(Object.hasOwn(payload,"timing"))portable.validate(payload);
    return payload;
}
function validateRecord(record) {
    jsonData(record);
    exact(record, ["schemaVersion","workspaceId","subject","epoch","addressEpoch","revision","payload","lastOperation"]);
    requireOk(record.schemaVersion === 1 && id(record.workspaceId) && id(record.subject) &&
        uuid(record.epoch) && uuid(record.addressEpoch) && revision(record.revision));
    validatePayload(record.payload);
    if (record.revision === 0) {
        requireOk(record.lastOperation === null && record.payload.history.activePlan === null &&
            record.payload.history.pending === null && !record.payload.independentGigs?.length);
    } else {
        const last = record.lastOperation;
        exact(last, ["id","deviceId","digest"]);
        requireOk(operationId(last.id, record.revision - 1) && uuid(last.deviceId) &&
            typeof last.digest === "string" && HASH.test(last.digest));
    }
    return record;
}
// Creation is not a migration or a grant. The future owner-reviewed
// provisioning path must never overwrite an existing record.
function createRecord({ workspaceId, subject, addressEpoch, epoch = randomUUID() }) {
    return validateRecord({schemaVersion:1, workspaceId, subject, epoch, addressEpoch, revision:0,
        payload:{history:JSON.parse(JSON.stringify(routes.normalizeRouteHistory(null))), generations:{}},
        lastOperation:null});
}
// Only authoritative canonical tombstones may remove independent occurrences
// during address retirement. A fresh address generation never inherits a gig.
function retainedIndependentGigs(payload,address){
    const rows=payload.independentGigs??[];
    return rows.filter(r=>{
        const {stopId}=r.gig,live=address.stops[stopId];
        if(live?.generation===r.generation)return true;
        const tomb=address.tombstones[stopId+":"+r.generation];
        requireOk(tomb?.id===stopId&&tomb.generation===r.generation&&
            (!live||live.generation>r.generation),"ROUTE_SYNC_REFERENCE_CONFLICT");
        return false;
    });
}
function validateOperationShape(operation){
    jsonData(operation);
    const gig=Object.hasOwn(operation,"gigIntent");
    exact(operation, ["schemaVersion","epoch","baseRevision","operationId",gig?"gigIntent":"payload",
        ...(!gig&&Object.hasOwn(operation,"transfers")?["transfers"]:[])]);
    requireOk(operation.schemaVersion===1&&uuid(operation.epoch)&&revision(operation.baseRevision)&&
        operationId(operation.operationId,operation.baseRevision));
    if(gig){
        const i=operation.gigIntent;
        exact(i,["kind","id","before","after","observedRevision"]);
        requireOk(i.observedRevision===operation.baseRevision&&id(i.id)&&["create","edit","delete","move"].includes(i.kind));
        for(const row of [i.before,i.after])if(row!==null)independent.validateCollection([row]);
    }else{
        validatePayload(operation.payload);
        if(Object.hasOwn(operation,"transfers"))membership.validateTransfers(operation.transfers);
        // The collection has a distinct mutation owner; a normal route
        // replacement or clear may not supply or delete it.
        requireOk(!Object.hasOwn(operation.payload,"independentGigs"),"GIG_SYNC_SCOPE");
    }
    return operation;
}
function prepareRouteUpdate(record, operation, context) {
    validateRecord(record);
    const {workspaceId, subject, deviceId, environment, role, sharedRecord, authorize} = context || {};
    requireOk(environment === "candidate" && role === "owner" &&
        workspaceId === record.workspaceId && subject === record.subject && uuid(deviceId) &&
        typeof authorize === "function" && authorize({action:"routeWrite",workspaceId,subject,deviceId}) === true,
        "ROUTE_SYNC_ACCESS_DENIED");
    // The adapter must supply an authoritative, server-verified address
    // record, not a device snapshot or client-supplied generation map.
    shared.validateRecord(sharedRecord);
    requireOk(sharedRecord.workspaceId === workspaceId && sharedRecord.ownerPrivate.subject === subject &&
        sharedRecord.epoch === record.addressEpoch, "ROUTE_SYNC_ADDRESS_SCOPE");
    const raw = jsonData(operation);
    validateOperationShape(operation);
    requireOk(operation.epoch === record.epoch, "ROUTE_SYNC_EPOCH_CONFLICT");

    const digest = hash(JSON.stringify([deviceId, raw]));
    const last = record.lastOperation;
    if (last?.id === operation.operationId) {
        requireOk(last.deviceId === deviceId && last.digest === digest, "ROUTE_SYNC_OPERATION_CONFLICT");
        return {record:copy(record),receipt:{operationId:last.id,revision:record.revision,outcome:"replay"},
            expectedRevision:record.revision,addressRevision:sharedRecord.revision,writeRequired:false};
    }
    requireOk(operation.baseRevision === record.revision, "ROUTE_SYNC_STALE");
    const isGig=Object.hasOwn(operation,"gigIntent");
    let payload;
    if(isGig){
        const protectedGigIds=new Set([...work.refs(record.payload.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
        const generations=Object.fromEntries(Object.entries(sharedRecord.stops).map(([id,stop])=>[id,stop.generation]));
        const result=independent.prepare({addressEpoch:record.addressEpoch,revision:record.revision,
            gigs:record.payload.independentGigs??[]},operation.gigIntent,{
            addressEpoch:sharedRecord.epoch,generations,protectedGigIds,
            // Trusted storage sets this only after exact signed intent checks.
            approvedDeletion:context.independentDeletionAuthorized===true});
        payload={...record.payload,...(result.changed||Object.hasOwn(record.payload,"independentGigs")?{independentGigs:result.gigs}:{})};
    }else{
        payload=copy(operation.payload);
        if(context.retireCanonicalReferences===true){
            requireOk(!Object.hasOwn(operation,"transfers"),"GIG_SYNC_SCOPE");
            if(Object.hasOwn(record.payload,"independentGigs"))
                payload.independentGigs=retainedIndependentGigs(record.payload,sharedRecord);
        }else{
            // Legacy route-only payloads that refer to gigs without exact
            // work metadata cannot authorize a membership transfer.
            const oldRefs=work.refs(record.payload.history),newRefs=work.refs(payload.history);
            const hasGig=[...oldRefs.values(),...newRefs.values()].some(r=>r.kind==="gig");
            if(hasGig&&(!record.payload.work&&[...oldRefs.values()].some(r=>r.kind==="gig")||!payload.work)){
                requireOk(!Object.hasOwn(operation,"transfers")&&
                    [...oldRefs].every(([k,r])=>r.kind!=="gig"||newRefs.has(k))&&
                    !(record.payload.independentGigs??[]).some(r=>[...newRefs.values()].some(x=>x.kind==="gig"&&x.workItemId===r.gig.id)),
                    "GIG_SYNC_ROUTE_REVIEW");
                if(Object.hasOwn(record.payload,"independentGigs"))payload.independentGigs=copy(record.payload.independentGigs);
            }else{
                for(const t of operation.transfers??[]){
                    if(t.direction!=="move")continue;
                    const old=record.payload.work?.gigs.find(g=>g.id===t.id);
                    requireOk(old&&sharedRecord.stops[old.stopId]?.generation===
                        record.payload.generations[old.stopId],"ROUTE_SYNC_REFERENCE_CONFLICT");
                }
                const rows=membership.apply(record.payload,payload,operation.transfers??[]);
                if(rows.length||Object.hasOwn(record.payload,"independentGigs")||
                    operation.transfers?.some(t=>t.direction==="delete"))payload.independentGigs=rows;
            }
        }
    }
    validatePayload(payload);
    requireOk(!Object.hasOwn(record.payload,"timing")||Object.hasOwn(payload,"timing"),
        "ROUTE_SYNC_TIMING_REVIEW");
    // An older route-only client must not silently erase acknowledged
    // work metadata. Explicit clear in the new shape uses an empty bundle.
    requireOk(!Object.hasOwn(record.payload,"work")||Object.hasOwn(payload,"work"),"ROUTE_SYNC_WORK_REVIEW");
    for (const [ref, generation] of Object.entries(payload.generations)) {
        requireOk(Object.hasOwn(sharedRecord.stops, ref) && sharedRecord.stops[ref].generation === generation,
            "ROUTE_SYNC_REFERENCE_CONFLICT");
    }
    requireOk(retainedIndependentGigs(payload,sharedRecord).length===(payload.independentGigs??[]).length,
        "ROUTE_SYNC_REFERENCE_CONFLICT");
    const common = {expectedRevision:record.revision,addressRevision:sharedRecord.revision};
    if (equal(payload, record.payload)) return {record:copy(record),
        receipt:{operationId:operation.operationId,revision:record.revision,outcome:"unchanged"},...common,writeRequired:false};
    requireOk(positive(record.revision + 1), "ROUTE_SYNC_LIMIT");
    const next = validateRecord({...copy(record),revision:record.revision+1,payload:copy(payload),
        lastOperation:{id:operation.operationId,deviceId,digest}});
    return {record:next,receipt:{operationId:operation.operationId,revision:next.revision,outcome:"prepared"},
        ...common,writeRequired:true};
}

module.exports = Object.freeze({MAX_BYTES, RouteSyncError, createRecord, validateRecord, validatePayload, validateOperationShape, retainedIndependentGigs, prepareRouteUpdate});
