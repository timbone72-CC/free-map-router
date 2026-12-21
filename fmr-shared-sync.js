"use strict";

// Pure owner-only merge engine. Never attach directly to an HTTP handler:
// the caller must resolve trusted workspace/device context and authorization.
const { createHash, randomUUID } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");
const { addressKey, normalizeAddress, normalizeAddressAliases, latestAddressTombstones } = require("./contract.js");

const LIMITS = Object.freeze({ recordBytes: 10 * 1024 * 1024, operationBytes: 64 * 1024,
    changes: 100, stops: 5000, tombstones: 10000, receipts: 10000, aliases: 64 });
const FIELDS = Object.freeze(["identity", "pin", "label", "source", "notes"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const badKey = key => key === "prototype" || Object.hasOwn(Object.prototype, key);
class SyncError extends Error {
    constructor(code) { super(code); this.code = code; }
}
function requireValid(ok, code = "INVALID_SHARED_DATA") { if (!ok) throw new SyncError(code); }
const plain = value => value !== null && typeof value === "object" &&
    !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function exact(value, keys, optional = []) {
    requireValid(plain(value) && keys.every(k => Object.hasOwn(value, k)) &&
        Object.keys(value).every(k => !badKey(k) && (keys.includes(k) || optional.includes(k))));
}
const id = value => typeof value === "string" && ID.test(value) && !badKey(value);
const rev = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => rev(value) && value > 0;
const str = (value, max, nonempty = false) => typeof value === "string" &&
    value.length <= max && value === value.trim() && (!nonempty || value.length > 0);
function size(value, limit) {
    requireValid(Buffer.byteLength(JSON.stringify(value), "utf8") <= limit, "SHARED_LIMIT");
}
function map(value, limit, keyCheck, check) {
    requireValid(plain(value));
    requireValid(Object.keys(value).length <= limit, "SHARED_LIMIT");
    for (const [k, v] of Object.entries(value)) {
        requireValid(!badKey(k) && keyCheck(k));
        check(v, k);
    }
}
function keysFor(identity) {
    return [identity.address, ...identity.addressAliases].map(addressKey);
}
function identity(value) {
    exact(value, ["address", "addressAliases"]);
    requireValid(str(value.address, 512, true) && normalizeAddress(value.address) === value.address);
    requireValid(Array.isArray(value.addressAliases) && value.addressAliases.length <= LIMITS.aliases &&
        value.addressAliases.every(a => str(a, 512, true) && normalizeAddress(a) === a));
    requireValid(equal(value.addressAliases, normalizeAddressAliases(value.addressAliases, value.address)));
}
function pin(value) {
    exact(value, ["latitude", "longitude", "placeId", "pinStatus"]);
    const empty = value.latitude === null && value.longitude === null;
    const pair = Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90 &&
        Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180;
    requireValid(str(value.placeId, 512) && (empty || pair) &&
        ["unverified", "geocoded", "manual"].includes(value.pinStatus) &&
        (!empty || value.pinStatus === "unverified"));
}
function home(value) {
    if (value === null) return;
    exact(value, ["identity", "pin"]);
    identity(value.identity); pin(value.pin);
}
function field(name, value) {
    if (name === "identity") return identity(value);
    if (name === "pin") return pin(value);
    if (name === "source") return requireValid(["", "GIS", "DCFS"].includes(value));
    requireValid(["label", "notes"].includes(name) && str(value, name === "notes" ? 4096 : 512));
}
function versioned(value, current, check, min = 0) {
    exact(value, ["value", "revision"]);
    requireValid(rev(value.revision) && value.revision >= min && value.revision <= current);
    check(value.value);
}
const tombKey = (id, generation) => id + ":" + generation;
function claims(record) {
    const owners = new Map();
    const claim = (key, stopId) => {
        requireValid(!owners.has(key) || owners.get(key) === stopId, "IDENTITY_CONFLICT");
        owners.set(key, stopId);
    };
    for (const stop of Object.values(record.stops))
        for (const key of keysFor(stop.identity.value)) claim(key, stop.id);
    // Deleted identities reserve unclaimed keys, not a second live owner.
    // A later authorized alias edit can own the key without rewriting history.
    const history = latestAddressTombstones(record);
    for (const tomb of Object.values(record.tombstones))
        for (const key of tomb.addressKeys) {
            const latest = history.get(key);
            requireValid(latest.deletedRevision !== tomb.deletedRevision || latest.id === tomb.id,
                "IDENTITY_CONFLICT");
        }
    for (const [key, tomb] of history) {
        const owner = owners.get(key);
        if (!owner) owners.set(key, tomb.id);
        else if (owner !== tomb.id) {
            requireValid(!record.stops[tomb.id] &&
                record.stops[owner].identity.revision > tomb.deletedRevision, "IDENTITY_CONFLICT");
        }
    }
    return owners;
}
function validateRecord(record) {
    exact(record, ["schemaVersion", "workspaceId", "epoch", "revision", "stops", "tombstones", "ownerPrivate", "receipts"]);
    requireValid(record.schemaVersion === 1 && id(record.workspaceId) && typeof record.epoch === "string" &&
        UUID.test(record.epoch) && rev(record.revision));
    map(record.stops, LIMITS.stops, id, (stop, key) => {
        exact(stop, ["id", "generation", ...FIELDS]);
        requireValid(stop.id === key && positive(stop.generation));
        for (const name of FIELDS) versioned(stop[name], record.revision, v => field(name, v), 1);
    });
    const latest = new Map();
    map(record.tombstones, LIMITS.tombstones, k => k.length <= 145, (t, key) => {
        exact(t, ["id", "generation", "addressKeys", "deletedRevision"]);
        requireValid(id(t.id) && positive(t.generation) && key === tombKey(t.id, t.generation) &&
            positive(t.deletedRevision) && t.deletedRevision <= record.revision &&
            Array.isArray(t.addressKeys) && t.addressKeys.length > 0 && t.addressKeys.length <= LIMITS.aliases + 1 &&
            t.addressKeys.every(k => str(k, 512, true) && addressKey(k) === k) &&
            new Set(t.addressKeys).size === t.addressKeys.length);
        if (!latest.has(t.id) || latest.get(t.id).generation < t.generation) latest.set(t.id, t);
    });
    for (const t of Object.values(record.tombstones)) {
        if (t.generation > 1) {
            const prev = record.tombstones[tombKey(t.id, t.generation - 1)];
            requireValid(prev && prev.deletedRevision < t.deletedRevision);
        }
    }
    for (const stop of Object.values(record.stops)) {
        const prior = latest.get(stop.id);
        requireValid(stop.generation === (prior ? prior.generation + 1 : 1));
        if (prior) requireValid(FIELDS.every(f => stop[f].revision > prior.deletedRevision));
    }
    exact(record.ownerPrivate, ["subject", "home", "preferences"]);
    requireValid(id(record.ownerPrivate.subject));
    versioned(record.ownerPrivate.home, record.revision, home);
    exact(record.ownerPrivate.preferences, [], ["homeByEnabled"]);
    if (Object.hasOwn(record.ownerPrivate.preferences, "homeByEnabled"))
        versioned(record.ownerPrivate.preferences.homeByEnabled, record.revision,
            value => requireValid(typeof value === "boolean"), 1);
    map(record.receipts, LIMITS.receipts, k => HASH.test(k), r => {
        exact(r, ["requestDigest", "revision", "outcome"], ["idRemap"]);
        requireValid(typeof r.requestDigest === "string" && HASH.test(r.requestDigest) &&
            rev(r.revision) && r.revision <= record.revision && ["applied", "unchanged"].includes(r.outcome));
        if (Object.hasOwn(r, "idRemap")) map(r.idRemap, LIMITS.changes, id, v => requireValid(id(v)));
    });
    claims(record);
    size(record, LIMITS.recordBytes);
    return record;
}
function createRecord({ workspaceId, subject, epoch = randomUUID() }) {
    return validateRecord({ schemaVersion: 1, workspaceId, epoch, revision: 0, stops: {}, tombstones: {},
        ownerPrivate: { subject, home: { value: null, revision: 0 }, preferences: {} }, receipts: {} });
}
function validateOperation(op) {
    exact(op, ["schemaVersion", "epoch", "operationId", "baseRevision", "changes"]);
    requireValid(op.schemaVersion === 1 && typeof op.epoch === "string" && UUID.test(op.epoch) &&
        typeof op.operationId === "string" && UUID.test(op.operationId) && rev(op.baseRevision) &&
        Array.isArray(op.changes) && op.changes.length > 0 && op.changes.length <= LIMITS.changes);
    for (const c of op.changes) {
        requireValid(plain(c));
        switch (c.kind) {
        case "create":
            exact(c, ["kind", "localId", ...FIELDS]); requireValid(id(c.localId));
            for (const f of FIELDS) field(f, c[f]); break;
        case "readd":
            exact(c, ["kind", "id", "generation", "deletedRevision", ...FIELDS]);
            requireValid(id(c.id) && positive(c.generation) && positive(c.deletedRevision) && c.deletedRevision <= op.baseRevision);
            for (const f of FIELDS) field(f, c[f]); break;
        case "edit":
            exact(c, ["kind", "id", "generation", "fields"]);
            requireValid(id(c.id) && positive(c.generation) && plain(c.fields) && Object.keys(c.fields).length > 0);
            map(c.fields, FIELDS.length, k => FIELDS.includes(k), (v, k) => {
                exact(v, ["baseFieldRevision", "value"]);
                requireValid(positive(v.baseFieldRevision) && v.baseFieldRevision <= op.baseRevision);
                field(k, v.value);
            }); break;
        case "delete":
            exact(c, ["kind", "id", "generation", "baseRecordRevision"]);
            requireValid(id(c.id) && positive(c.generation) && positive(c.baseRecordRevision) &&
                c.baseRecordRevision <= op.baseRevision); break;
        case "private":
            exact(c, ["kind", "field", "baseFieldRevision", "value"]);
            requireValid(["home","homeByEnabled"].includes(c.field) && rev(c.baseFieldRevision) && c.baseFieldRevision <= op.baseRevision);
            if(c.field==="home")home(c.value);
            else requireValid(typeof c.value==="boolean");
            break;
        default: throw new SyncError("INVALID_SHARED_DATA");
        }
    }
    if (op.changes.some(c => c.kind === "delete")) {
        requireValid(op.changes.every(c => c.kind === "delete") &&
            new Set(op.changes.map(c => c.id)).size === op.changes.length, "BULK_DELETE_UNSUPPORTED");
    }
    if (op.changes.some(c => c.kind === "readd"))
        requireValid(op.changes.length === 1, "BULK_DELETE_UNSUPPORTED");
    size(op, LIMITS.operationBytes);
}
function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!plain(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
}
const digest = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
function stopFrom(c, id, generation, revision) {
    return { id, generation, ...Object.fromEntries(FIELDS.map(f => [f, { value: structuredClone(c[f]), revision }])) };
}
function protectedPin(old, next) {
    requireValid(old.pinStatus !== "manual" || next.pinStatus === "manual" || equal(old, next), "MANUAL_PIN_PROTECTED");
}
function applyOperation(record, op, context) {
    validateRecord(record); validateOperation(op);
    requireValid(context && context.workspaceId === record.workspaceId &&
        context.subject === record.ownerPrivate.subject && id(context.deviceId) &&
        typeof context.authorize === "function" && typeof context.canDelete === "function", "FORBIDDEN");
    requireValid(op.epoch === record.epoch && op.baseRevision <= record.revision, "STALE_EPOCH_OR_REVISION");
    // Authorize every change, including duplicate receipts, before disclosure.
    for (const c of op.changes) requireValid(context.authorize(c) === true, "FORBIDDEN");
    const receiptKey = digest([record.workspaceId, context.subject, context.deviceId, op.operationId]);
    const requestDigest = digest(op);
    if (Object.hasOwn(record.receipts, receiptKey)) {
        const receipt = record.receipts[receiptKey];
        requireValid(receipt.requestDigest === requestDigest, "OPERATION_ID_REUSED");
        return { record: structuredClone(record), receipt: structuredClone(receipt), replay: true };
    }
    const next = structuredClone(record);
    const revision = record.revision + 1;
    requireValid(rev(revision), "SHARED_LIMIT");
    let changed = false;
    const touched = new Set(), localIds = new Set(), idRemap = {};
    const touch = key => { requireValid(!touched.has(key), "DUPLICATE_CHANGE"); touched.add(key); };
    const version = (old, observed, value) => {
        requireValid(observed <= old.revision, "INVALID_BASE");
        if (equal(old.value, value)) return old;
        requireValid(observed === old.revision, "FIELD_CONFLICT");
        changed = true;
        return { value: structuredClone(value), revision };
    };
    for (const c of op.changes) {
        if (c.kind === "private") {
            touch("private:"+c.field);
            if(c.field==="home"){
                const old = next.ownerPrivate.home;
                // A manual pin protects its physical Home, not a different
                // explicitly saved Home. Keep geocoded provenance and require
                // disjoint normalized identities (including aliases).
                const differentLocatedHome = old.value && c.value &&
                    c.value.pin.pinStatus === "geocoded" &&
                    !keysFor(old.value.identity).some(k => keysFor(c.value.identity).includes(k));
                if (old.value && c.value && !differentLocatedHome) protectedPin(old.value.pin, c.value.pin);
                next.ownerPrivate.home = version(old, c.baseFieldRevision, c.value);
            }else{
                // Missing value is uninitialized, not the browser default.
                const old=next.ownerPrivate.preferences.homeByEnabled??{value:null,revision:0};
                next.ownerPrivate.preferences.homeByEnabled=version(old,c.baseFieldRevision,c.value);
            }
            continue;
        }
        if (c.kind === "create") {
            requireValid(!localIds.has(c.localId), "DUPLICATE_CHANGE"); localIds.add(c.localId);
            const owners = claims(next);
            const matches = new Set(keysFor(c.identity).map(k => owners.get(k)).filter(Boolean));
            requireValid(matches.size <= 1, "IDENTITY_CONFLICT");
            if (matches.size) {
                const existingId = [...matches][0], existing = next.stops[existingId];
                requireValid(!Object.values(next.tombstones).some(t =>
                    (t.id === existingId || t.addressKeys.some(k => keysFor(c.identity).includes(k))) &&
                    t.deletedRevision > op.baseRevision), "STALE_DELETION");
                requireValid(existing && keysFor(c.identity).every(k => keysFor(existing.identity.value).includes(k)),
                    "DELETED_OR_CONFLICTING_IDENTITY");
                touch(existingId);
                for (const f of ["label", "source", "notes"])
                    requireValid(!c[f] || equal(c[f], existing[f].value), "FIELD_CONFLICT");
                const oldPin = existing.pin.value;
                const compatible = equal(c.pin, oldPin) || (c.pin.latitude === null && !c.pin.placeId) ||
                    (oldPin.pinStatus === "manual" && c.pin.pinStatus !== "manual" &&
                     c.pin.latitude === oldPin.latitude && c.pin.longitude === oldPin.longitude);
                requireValid(compatible, "FIELD_CONFLICT");
                idRemap[c.localId] = existingId;
            } else {
                const newId = "stop_" + randomUUID();
                requireValid(!Object.hasOwn(next.stops, newId) && !Object.values(next.tombstones).some(t => t.id === newId));
                touch(newId);
                next.stops[newId] = stopFrom(c, newId, 1, revision);
                idRemap[c.localId] = newId; changed = true;
            }
            continue;
        }
        touch(c.id);
        const existing = next.stops[c.id];
        if (c.kind === "readd") {
            const t = next.tombstones[tombKey(c.id, c.generation)];
            requireValid(!existing && t && t.deletedRevision === c.deletedRevision &&
                !Object.values(next.tombstones).some(other => other.id === c.id && other.generation > c.generation) &&
                keysFor(c.identity).some(k => t.addressKeys.includes(k)), "STALE_DELETION");
            // A former duplicate cannot reappear after one of its exact
            // keys was adopted by a surviving identity, even if omitted here.
            const owners = claims(next);
            requireValid(t.addressKeys.every(k => owners.get(k) === c.id) &&
                keysFor(c.identity).every(k => !owners.has(k) || owners.get(k) === c.id), "IDENTITY_CONFLICT");
            requireValid(context.canDelete(c.id, c) === true, "PROTECTED_REFERENCE");
            requireValid(positive(c.generation + 1), "SHARED_LIMIT");
            next.stops[c.id] = stopFrom(c, c.id, c.generation + 1, revision);
            changed = true; claims(next); continue;
        }
        requireValid(existing && existing.generation === c.generation, "STALE_GENERATION");
        if (c.kind === "delete") {
            requireValid(Math.max(...FIELDS.map(f => existing[f].revision)) === c.baseRecordRevision, "FIELD_CONFLICT");
            requireValid(context.canDelete(c.id, c) === true, "PROTECTED_REFERENCE");
            next.tombstones[tombKey(c.id, c.generation)] = { id: c.id, generation: c.generation,
                addressKeys: keysFor(existing.identity.value), deletedRevision: revision };
            delete next.stops[c.id]; changed = true; continue;
        }
        for (const [f, delta] of Object.entries(c.fields)) {
            const old = existing[f];
            if (f === "pin") protectedPin(old.value, delta.value);
            if (f === "identity") {
                const previous = keysFor(old.value);
                requireValid(previous.every(k => keysFor(delta.value).includes(k)), "ALIAS_HISTORY_REQUIRED");
                const history = latestAddressTombstones(next);
                for (const key of keysFor(delta.value).filter(k => !previous.includes(k))) {
                    const tomb = history.get(key);
                    if (!tomb || tomb.id === c.id) continue;
                    // Only an alias addition to an already live exact property
                    // may adopt a retired duplicate's key. Never rename into it
                    // or accept intent that predates the observed deletion.
                    requireValid(addressKey(old.value.address) === addressKey(delta.value.address) &&
                        !next.stops[tomb.id], "IDENTITY_CONFLICT");
                    requireValid(tomb.deletedRevision <= op.baseRevision, "STALE_DELETION");
                }
            }
            existing[f] = version(old, delta.baseFieldRevision, delta.value);
        }
        claims(next);
    }
    if (changed) next.revision = revision;
    const receipt = { requestDigest, revision: next.revision, outcome: changed ? "applied" : "unchanged",
        ...(Object.keys(idRemap).length ? { idRemap } : {}) };
    next.receipts[receiptKey] = receipt;
    validateRecord(next);
    return { record: next, receipt: structuredClone(receipt), replay: false };
}
module.exports = Object.freeze({ LIMITS, SyncError, createRecord, validateRecord, validateOperation, applyOperation });
