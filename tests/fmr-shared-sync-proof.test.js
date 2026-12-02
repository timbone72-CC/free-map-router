"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createSharedSyncProof } = require("../fmr-shared-sync-proof.js");
const { createRecord, applyOperation } = require("../fmr-shared-sync.js");
const scope = { workspaceId: "workspace", subject: "owner", fileId: "shared" };
const deviceId = "device-a";
const context = { workspaceId: scope.workspaceId, subject: scope.subject, deviceId,
    authorize: () => true, canDelete: () => true };
const signing = createSharedSyncProof({ ...scope, key: "a".repeat(64) });
const create = { kind: "create", localId: "local", identity: { address: "1 Example St", addressAliases: [] },
    pin: { latitude: null, longitude: null, placeId: "", pinStatus: "unverified" }, label: "", source: "", notes: "" };
const operation = (r, changes) => ({ schemaVersion: 1, epoch: r.epoch, operationId: randomUUID(),
    baseRevision: r.revision, changes });
function fixture() {
    const r = createRecord(scope), request = operation(r, [create]);
    const saved = applyOperation(r, request, context);
    const id = saved.receipt.idRemap.local;
    return { r, request, record: saved.record, id };
}
test("issued root and field proof allow exact observed edits and private Home changes", () => {
    const { r, request, record, id } = fixture();
    const initial = signing.issue(r, deviceId);
    assert.equal(signing.verify(request, { root: initial.root, changes: [{}] }, deviceId), true);
    const p = signing.issue(record, deviceId);
    const changes = [{ kind: "edit", id, generation: 1, fields: { notes: { baseFieldRevision: 1, value: "note" } } },
        { kind: "private", field: "home", baseFieldRevision: 0, value: { identity: create.identity, pin: create.pin } }];
    assert.equal(signing.verify(operation(record, changes), { root: p.root,
        changes: [{ notes: p.stops[id].notes }, { home: p.home }] }, deviceId), true);
});
test("proof cannot be reused across owner, device, epoch, base revision, record, field or generation", () => {
    const { record, id } = fixture();
    const p = signing.issue(record, deviceId);
    const change = { kind: "edit", id, generation: 1, fields: { notes: { baseFieldRevision: 1, value: "note" } } };
    const request = operation(record, [change]);
    const proof = { root: p.root, changes: [{ notes: p.stops[id].notes }] };
    for (const [op, evidence, device] of [
        [request, proof, "device-b"], [{ ...request, epoch: randomUUID() }, proof, deviceId],
        [{ ...request, baseRevision: 2 }, proof, deviceId],
        [{ ...request, changes: [{ ...change, generation: 2 }] }, proof, deviceId],
        [{ ...request, changes: [{ ...change, id: "different" }] }, proof, deviceId],
        [request, { ...proof, changes: [{ notes: p.stops[id].label }] }, deviceId],
        [request, { ...proof, changes: [{ notes: p.stops[id].notes, extra: p.home }] }, deviceId],
    ]) assert.throws(() => signing.verify(op, evidence, device), { code: "BASELINE_INVALID" });
    const other = createSharedSyncProof({ ...scope, subject: "different", key: "a".repeat(64) });
    assert.throws(() => other.verify(request, proof, deviceId), { code: "BASELINE_INVALID" });
});
test("delete and readd cannot pass the public proof gate before protected-reference integration", () => {
    const { record, id } = fixture();
    const p = signing.issue(record, deviceId);
    const { kind, localId, ...fields } = create;
    for (const change of [{ kind: "delete", id, generation: 1, baseRecordRevision: 1 },
        { kind: "readd", id, generation: 1, deletedRevision: 1, ...fields }])
        assert.throws(() => signing.verify(operation(record,[change]), { root:p.root,changes:[{}] },deviceId),
            { code: "SHARED_REFERENCE_CHECK_REQUIRED" });
});
