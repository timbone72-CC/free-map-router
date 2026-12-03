"use strict";
const { createHmac, timingSafeEqual } = require("node:crypto");
const { validateRecord, validateOperation, SyncError } = require("./fmr-shared-sync.js");

const HEX = /^[0-9a-f]{64}$/;
const FIELDS = ["identity","pin","label","source","notes"];
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const fail = code => { throw new SyncError(code); };

// Stable server-only key. Bind proof to the exact owner, device, epoch,
// snapshot revision, record identity/generation and observed field revision.
// Proof of server issuance, not proof of a human viewing the field.
function createSharedSyncProof({ key, workspaceId, subject, fileId, allowRemoval = false } = {}) {
    if (typeof key !== "string" || !HEX.test(key) ||
        ![workspaceId,subject,fileId].every(v => typeof v === "string" && v.length > 0))
        throw Error("Pinned shared sync proof configuration required.");
    const secret = Buffer.from(key, "hex");
    const mac = (deviceId, epoch, revision, selector) => createHmac("sha256", secret)
        .update(JSON.stringify(["fnr-shared-baseline-v1","candidate",workspaceId,subject,fileId,
            deviceId,epoch,revision,selector])).digest("hex");
    const matches = (given, expected) => typeof given === "string" && HEX.test(given) &&
        timingSafeEqual(Buffer.from(given,"hex"), Buffer.from(expected,"hex"));
    function issue(record, deviceId) {
        // The storage read intentionally omits the receipt ledger.
        validateRecord({ ...record, receipts: {} });
        if (record.workspaceId !== workspaceId || record.ownerPrivate.subject !== subject ||
            typeof deviceId !== "string" || !deviceId) fail("BASELINE_INVALID");
        const sign = selector => mac(deviceId, record.epoch, record.revision, selector);
        return {
            root: sign(["root"]),
            home: sign(["home",record.ownerPrivate.home.revision]),
            preferences: { homeByEnabled: sign(["preference","homeByEnabled",record.ownerPrivate.preferences.homeByEnabled?.revision??0]) },
            removals: {
                deletes: Object.fromEntries(Object.values(record.stops).map(s => [s.id,
                    sign(["delete",s.id,s.generation,Math.max(...FIELDS.map(f=>s[f].revision))])])),
                readds: Object.fromEntries(Object.entries(record.tombstones).map(([k,t])=>[k,
                    sign(["readd",t.id,t.generation,t.deletedRevision])]))
            },
            stops: Object.fromEntries(Object.values(record.stops).map(s => [s.id,
                Object.fromEntries(FIELDS.map(f => [f,sign(["stop",s.id,s.generation,f,s[f].revision])]))])),
        };
    }
    function verify(operation, proof, deviceId) {
        validateOperation(operation);
        if (operation.changes.some(c => c.kind === "delete" || c.kind === "readd") &&
            (!allowRemoval || (operation.changes.length !== 1 && !operation.changes.every(c => c.kind === "delete")))) fail("SHARED_REFERENCE_CHECK_REQUIRED");
        if (!exact(proof, ["root","changes"]) || !Array.isArray(proof.changes) ||
            proof.changes.length !== operation.changes.length) fail("BASELINE_INVALID");
        const sign = selector => mac(deviceId,operation.epoch,operation.baseRevision,selector);
        if (!matches(proof.root,sign(["root"]))) fail("BASELINE_INVALID");
        for (const [i,c] of operation.changes.entries()) {
            const p = proof.changes[i];
            if (c.kind === "delete" || c.kind === "readd") {
                if (!exact(p,["removal"]) || !matches(p.removal,sign([c.kind,c.id,c.generation,
                    c.kind === "delete" ? c.baseRecordRevision : c.deletedRevision]))) fail("BASELINE_INVALID");
            } else if (c.kind === "create") {
                if (!exact(p,[])) fail("BASELINE_INVALID");
            } else if (c.kind === "private") {
                if(c.field==="home"){
                    if (!exact(p,["home"]) || !matches(p.home,sign(["home",c.baseFieldRevision]))) fail("BASELINE_INVALID");
                }else if(!exact(p,["homeByEnabled"])||!matches(p.homeByEnabled,sign(["preference","homeByEnabled",c.baseFieldRevision])))
                    fail("BASELINE_INVALID");
            } else {
                const fields = Object.keys(c.fields);
                if (!exact(p,fields)) fail("BASELINE_INVALID");
                for (const f of fields)
                    if (!matches(p[f],sign(["stop",c.id,c.generation,f,c.fields[f].baseFieldRevision])))
                        fail("BASELINE_INVALID");
            }
        }
        return true;
    }
    return Object.freeze({ issue, verify });
}
module.exports = { createSharedSyncProof };
