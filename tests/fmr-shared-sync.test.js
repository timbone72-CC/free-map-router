"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createRecord, validateRecord, validateOperation, applyOperation, LIMITS } = require("../fmr-shared-sync.js");

const ctx = { workspaceId: "workspace-a", subject: "owner-a", deviceId: "device-a",
    authorize: () => true, canDelete: () => true };
const empty = () => createRecord({ workspaceId: ctx.workspaceId, subject: ctx.subject });
const noPin = { latitude: null, longitude: null, placeId: "", pinStatus: "unverified" };
const manual = { latitude: 35.1, longitude: -99.1, placeId: "", pinStatus: "manual" };
const ident = (address, addressAliases = []) => ({ address, addressAliases });
const address = "1 Example St, Test, OK 00000";
const create = (localId = "local-a", overrides = {}) => ({ kind: "create", localId,
    identity: ident(address), pin: manual, label: "", source: "", notes: "", ...overrides });
const op = (r, changes, baseRevision = r.revision) => ({ schemaVersion: 1, epoch: r.epoch,
    operationId: randomUUID(), baseRevision, changes });
const apply = (r, changes, base = r.revision, context = ctx) => applyOperation(r, op(r, changes, base), context);
const code = (fn, expected) => assert.throws(fn, { code: expected });
function fixture() {
    const r = empty(), result = apply(r, [create()]);
    return { r: result.record, id: result.receipt.idRemap["local-a"] };
}
const edit = (id, fields, generation = 1) => ({ kind: "edit", id, generation, fields });
const delta = (baseFieldRevision, value) => ({ baseFieldRevision, value });
const remove = (id, baseRecordRevision = 1, generation = 1) =>
    ({ kind: "delete", id, generation, baseRecordRevision });
function readd(id, deletedRevision, generation = 1, overrides = {}) {
    const { localId, kind, ...rest } = create();
    return { kind: "readd", id, generation, deletedRevision, ...rest, ...overrides };
}

test("create assigns stable canonical ID and atomically records receipt without mutating input", () => {
    const r = empty(), before = structuredClone(r), request = op(r, [create()]);
    const result = applyOperation(r, request, ctx);
    assert.deepEqual(r, before);
    const id = result.receipt.idRemap["local-a"];
    assert.match(id, /^stop_/);
    assert.equal(result.record.revision, 1);
    assert.equal(result.record.stops[id].pin.revision, 1);
    assert.equal(result.record.stops[id].generation, 1);
    assert.equal(result.receipt.outcome, "applied");
    assert.deepEqual(validateRecord(result.record), result.record);
    const again = applyOperation(result.record, request, ctx);
    assert.equal(again.replay, true);
    assert.deepEqual(again.receipt, result.receipt);
    assert.deepEqual(again.record, result.record);
});

test("same operation ID with changed contents or revoked authorization cannot replay", () => {
    const r = empty(), request = op(r, [create()]);
    const result = applyOperation(r, request, ctx);
    code(() => applyOperation(result.record, { ...request, changes: [create("local-b")] }, ctx), "OPERATION_ID_REUSED");
    code(() => applyOperation(result.record, request, { ...ctx, authorize: () => false }), "FORBIDDEN");
    code(() => applyOperation(result.record, request, { ...ctx, subject: "other" }), "FORBIDDEN");
    code(() => applyOperation(result.record, request, { ...ctx, workspaceId: "other" }), "FORBIDDEN");
});

test("stale disjoint edits merge; same-field different value rejects entire batch", () => {
    const { r, id } = fixture();
    const a = apply(r, [edit(id, { notes: delta(1, "first") })]).record;
    const b = apply(a, [edit(id, { label: delta(1, "label") })], 1).record;
    assert.equal(b.revision, 3);
    assert.equal(b.stops[id].notes.value, "first");
    assert.equal(b.stops[id].label.value, "label");
    const before = structuredClone(b);
    code(() => apply(b, [create("new", { identity: ident("2 Example St") }), edit(id, { notes: delta(1, "second") })], 1), "FIELD_CONFLICT");
    assert.deepEqual(b, before);
    const same = apply(b, [edit(id, { notes: delta(1, "first") })], 1);
    assert.equal(same.receipt.outcome, "unchanged");
    assert.equal(same.record.revision, 3);
});

test("manual pins cannot be weakened; conflicting manual edits need review", () => {
    const { r, id } = fixture();
    code(() => apply(r, [edit(id, { pin: delta(1, { ...manual, pinStatus: "geocoded" }) })]), "MANUAL_PIN_PROTECTED");
    const a = apply(r, [edit(id, { pin: delta(1, { ...manual, latitude: 35.2 }) })]).record;
    code(() => apply(a, [edit(id, { pin: delta(1, { ...manual, latitude: 35.3 }) })], 1), "FIELD_CONFLICT");
    assert.equal(a.stops[id].pin.value.latitude, 35.2);
});

test("exact duplicate maps without overwrite; incompatible details or aliases fail", () => {
    const { r, id } = fixture();
    const d = apply(r, [create("local-b", { pin: noPin })]);
    assert.equal(d.receipt.idRemap["local-b"], id);
    assert.equal(d.record.revision, 1);
    assert.equal(d.record.stops[id].pin.value.pinStatus, "manual");
    code(() => apply(r, [create("b", { notes: "different" })]), "FIELD_CONFLICT");
    code(() => apply(r, [create("b", { identity: ident(address, ["Other address"]) })]), "DELETED_OR_CONFLICTING_IDENTITY");
    const b = apply(r, [create("b", { identity: ident("2 Example St") })]).record;
    assert.equal(Object.keys(b.stops).length, 2);
    code(() => apply(b, [edit(id, { identity: delta(1, ident("2 Example St", [address])) })]), "IDENTITY_CONFLICT");
});

test("identity edit preserves old exact alias, duplicate alias resolves canonical ID", () => {
    const { r, id } = fixture();
    code(() => apply(r, [edit(id, { identity: delta(1, ident("Corrected")) })]), "ALIAS_HISTORY_REQUIRED");
    const a = apply(r, [edit(id, { identity: delta(1, ident("Corrected", [address])) })]).record;
    const duplicate = apply(a, [create("old-copy")]);
    assert.equal(duplicate.receipt.idRemap["old-copy"], id);
    assert.equal(duplicate.record.stops[id].identity.value.address, "Corrected");
});

test("delete protects active references and stale edits; tombstones prevent resurrection", () => {
    const { r, id } = fixture();
    code(() => apply(r, [remove(id)], 1, { ...ctx, canDelete: () => false }), "PROTECTED_REFERENCE");
    const a = apply(r, [edit(id, { notes: delta(1, "new") })]).record;
    code(() => apply(a, [remove(id)], 1), "FIELD_CONFLICT");
    const deleted = apply(a, [remove(id, 2)]).record;
    assert.equal(Object.keys(deleted.stops).length, 0);
    assert.equal(deleted.tombstones[id + ":1"].deletedRevision, 3);
    code(() => apply(deleted, [create("stale")], 1), "STALE_DELETION");
    code(() => apply(deleted, [edit(id, { notes: delta(1, "stale") })], 1), "STALE_GENERATION");
    const restored = apply(deleted, [readd(id, 3)]).record;
    assert.equal(restored.stops[id].generation, 2);
    assert.ok(restored.tombstones[id + ":1"]);
    code(() => apply(restored, [edit(id, { notes: delta(1, "stale") })], 1), "STALE_GENERATION");
    code(() => apply(restored, [create("stale")], 1), "STALE_DELETION");
    const again = apply(restored, [remove(id, 4, 2)]).record;
    assert.equal(again.tombstones[id + ":2"].deletedRevision, 5);
    code(() => apply(again, [readd(id, 3)]), "STALE_DELETION");
    const final = apply(again, [readd(id, 5, 2)]).record;
    assert.equal(final.stops[id].generation, 3);
});

test("private Home stays scoped and only explicitly allowed fields are accepted", () => {
    const r = empty();
    const c = { kind: "private", field: "home", baseFieldRevision: 0, value: { identity: ident("Home"), pin: manual } };
    const a = apply(r, [c]).record;
    assert.equal(a.ownerPrivate.home.value.identity.address, "Home");
    assert.equal(Object.keys(a.stops).length, 0);
    code(() => apply(a, [{ ...c, value: { ...c.value, identity: ident("Other") } }], 0), "FIELD_CONFLICT");
    code(() => apply(a, [{ ...c, field: "apiKey", value: "secret" }]), "INVALID_SHARED_DATA");
    code(() => apply(a, [c], 0, { ...ctx, authorize: () => false }), "FORBIDDEN");
});

test("a current explicit Home replacement accepts a different geocoded identity without weakening the old manual pin rule", () => {
    const r = empty();
    const initial = { kind: "private", field: "home", baseFieldRevision: 0,
        value: { identity: ident("10 Example St", ["10 Former St"]), pin: manual } };
    const a = apply(r, [initial]).record;
    const located = { ...manual, latitude: 35.2, pinStatus: "geocoded" };
    const move = { ...initial, baseFieldRevision: 1, value: { identity: ident("20 Example St"), pin: located } };
    const request = op(a, [move]);
    const moved = applyOperation(a, request, ctx);
    assert.deepEqual(moved.record.ownerPrivate.home.value, move.value);
    assert.deepEqual(a.ownerPrivate.home.value, initial.value);
    assert.deepEqual(moved.record.stops, a.stops);
    assert.equal(applyOperation(moved.record, request, ctx).replay, true);
    code(() => apply(a, [{ ...move, value: { identity: initial.value.identity, pin: located } }]), "MANUAL_PIN_PROTECTED");
    code(() => apply(a, [{ ...move, value: { identity: ident("10 Former St"), pin: located } }]), "MANUAL_PIN_PROTECTED");
    code(() => apply(a, [{ ...move, value: { identity: ident("20 Example St", ["10 Example St"]), pin: located } }]), "MANUAL_PIN_PROTECTED");
    code(() => apply(a, [{ ...move, value: { identity: move.value.identity, pin: noPin } }]), "MANUAL_PIN_PROTECTED");
    code(() => apply(a, [{ ...move, baseFieldRevision: 0 }], 0), "FIELD_CONFLICT");
    code(() => apply(a, [move], a.revision, { ...ctx, authorize: () => false }), "FORBIDDEN");
    const manualCorrection = { ...initial, baseFieldRevision: 1,
        value: { ...initial.value, pin: { ...manual, latitude: 35.3 } } };
    assert.equal(apply(a, [manualCorrection]).record.ownerPrivate.home.value.pin.latitude, 35.3);
});

test("invalid shapes, partial coordinates, unknown preference fields and prototype keys fail closed", () => {
    const r = empty();
    for (const c of [create("x", { route: {} }), create("x", { pin: { ...noPin, latitude: 1 } }),
        create("x", { pin: { ...noPin, pinStatus: "manual" } }), create("constructor"), create("toString"),
        create("x", { identity: ident(" x") }), create("x", { identity: ident("A", ["a"]) })])
        code(() => apply(r, [c]), "INVALID_SHARED_DATA");
    code(() => validateRecord({ ...r, schemaVersion: 2 }), "INVALID_SHARED_DATA");
    code(() => validateRecord({ ...r, ownerPrivate: { ...r.ownerPrivate, preferences: { apiKey: {} } } }), "INVALID_SHARED_DATA");
    code(() => validateOperation({ ...op(r,[create()]), workspaceId: "another" }), "INVALID_SHARED_DATA");
    code(() => applyOperation(r, { ...op(r,[create()]), epoch: randomUUID() }, ctx), "STALE_EPOCH_OR_REVISION");
    code(() => apply(r, [create()], 1), "STALE_EPOCH_OR_REVISION");
});

test("bounds, duplicate mutations and bulk delete reject without discarding records", () => {
    const { r, id } = fixture();
    code(() => apply(r, [edit(id, { notes: delta(1, "a") }), edit(id, { label: delta(1, "b") })]), "DUPLICATE_CHANGE");
    code(() => apply(r, [remove(id), remove(id)]), "BULK_DELETE_UNSUPPORTED");
    code(() => apply(r, [create("a"), create("a")]), "DUPLICATE_CHANGE");
    code(() => apply(r, Array.from({ length: LIMITS.changes + 1 }, (_, i) => create("x" + i))), "INVALID_SHARED_DATA");
    code(() => apply(r, Array.from({ length: 20 }, (_, i) => create("x" + i, { notes: "x".repeat(4096) }))), "SHARED_LIMIT");
    code(() => apply(r, [edit(id, { notes: delta(1, "x".repeat(4097)) })]), "INVALID_SHARED_DATA");
    assert.equal(r.revision, 1);
});

test("record validator rejects duplicate identities and broken tombstone chains", () => {
    const { r, id } = fixture();
    const duplicate = structuredClone(r);
    duplicate.stops.other = { ...duplicate.stops[id], id: "other" };
    code(() => validateRecord(duplicate), "IDENTITY_CONFLICT");
    const deleted = apply(r, [remove(id)]).record;
    const broken = structuredClone(deleted);
    broken.tombstones[id + ":2"] = { ...broken.tombstones[id + ":1"], generation: 2 };
    code(() => validateRecord(broken), "INVALID_SHARED_DATA");
});

test("receipt identity is device-scoped and canonical request order does not change a retry", () => {
    const r = empty(), request = op(r, [create()]);
    const first = applyOperation(r, request, ctx);
    const reordered = { changes: request.changes.map(c => Object.fromEntries(Object.entries(c).reverse())),
        baseRevision: request.baseRevision, operationId: request.operationId,
        epoch: request.epoch, schemaVersion: request.schemaVersion };
    assert.equal(applyOperation(first.record, reordered, ctx).replay, true);
    const second = applyOperation(first.record, request, { ...ctx, deviceId: "device-b" });
    assert.equal(second.replay, false);
    assert.equal(second.receipt.outcome, "unchanged");
    assert.deepEqual(second.receipt.idRemap, first.receipt.idRemap);
    assert.equal(Object.keys(second.record.receipts).length, 2);
});

test("receipt capacity rejects new operations rather than evicting acknowledged history", () => {
    const r = empty();
    for (let i = 0; i < LIMITS.receipts; i++) {
        const key = i.toString(16).padStart(64, "0");
        r.receipts[key] = { requestDigest: key, revision: 0, outcome: "unchanged" };
    }
    validateRecord(r);
    const before = structuredClone(r);
    code(() => apply(r, [create()]), "SHARED_LIMIT");
    assert.deepEqual(r, before);
});

test("alias-only edit on surviving address settles a mixed batch without reviving the deleted duplicate", () => {
    const raw = "10 SWH Ave, Test, OK 00000", alternate = "10 S WH Ave, Test, OK 00000";
    const canonical = "10 SW H Ave, Test, OK 00000", retiredAddress="10 S W H Ave, Test, OK 00000";
    const seeded = apply(empty(), [
        create("retired", {identity:ident(retiredAddress,[raw,alternate])}),
        create("survivor", {identity:ident(canonical)}),
    ]);
    const retired = seeded.receipt.idRemap.retired, survivor = seeded.receipt.idRemap.survivor;
    let r=apply(seeded.record,[remove(retired)]).record;
    r=apply(r,[readd(retired,2,1,{identity:ident(retiredAddress,[raw,alternate])})]).record;
    r=apply(r,[remove(retired,3,2)]).record;
    const history=structuredClone(r.tombstones);
    code(()=>apply(r,[edit(survivor,{identity:delta(1,ident(raw,[canonical]))})]),"IDENTITY_CONFLICT");
    const changes=[edit(survivor,{identity:delta(1,ident(canonical,[raw,alternate]))}),
        ...[11,12,13].map(n=>create("new-"+n,{identity:ident(n+" Example St")}))];
    const request=op(r,changes);
    const result=applyOperation(r,request,ctx);
    const next=result.record;
    // A stale alias adoption is not a fresh, observed correction.
    code(()=>apply(r,changes,3),"STALE_DELETION");
    assert.deepEqual(next.tombstones,history);
    assert.deepEqual(next.stops[survivor].identity.value,ident(canonical,[raw,alternate]));
    assert.deepEqual(next.stops[survivor].pin.value,manual);
    assert.equal(Object.keys(next.stops).length,4);
    assert.equal(applyOperation(next,request,ctx).replay,true);
    code(()=>apply(next,[create("stale",{identity:ident(raw)})],3),"STALE_DELETION");
    assert.equal(apply(next,[create("fresh",{identity:ident(raw)})]).receipt.idRemap.fresh,survivor);
    code(()=>apply(next,[readd(retired,4,2,{identity:ident(retiredAddress)})]),"IDENTITY_CONFLICT");
    const deleted=apply(next,[remove(survivor,5)]).record;
    assert.deepEqual(Object.fromEntries(Object.entries(deleted.tombstones).filter(([k])=>Object.hasOwn(history,k))),history);
    code(()=>apply(deleted,[readd(retired,4,2,{identity:ident(retiredAddress)})]),"IDENTITY_CONFLICT");
    const restored=apply(deleted,[readd(survivor,6,1,{identity:ident(canonical,[raw,alternate])})]).record;
    assert.equal(restored.stops[survivor].generation,2);
    assert.deepEqual(restored.tombstones,deleted.tombstones);
});
