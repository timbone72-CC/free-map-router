"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceDelivery, createFirestoreWorkspaceDeliveryStore } = require("../fmr-workspace-delivery.js");
const { ORIGINS } = require("../fmr-google-authorization.js");
const start = Date.parse("2026-11-30T12:00:00Z"), version = new Date(start).toISOString();
const identity = { environment: "candidate", workspaceId: "first", subject: "owner" };
const target = { ...identity, subject: "target" };
const actorDeviceId = "00000000-0000-4000-8000-000000000001", deviceId = "00000000-0000-4000-8000-000000000002";
const context = { identity, actorDeviceId, intent: { action: "member.invite", targetSubject: target.subject }, version };
const rpID = new URL(ORIGINS.candidate).hostname;
const ceremony = { registrationOptions: { challenge: "A".repeat(43), rp: { id: rpID },
    authenticatorSelection: { userVerification: "required" } }, possessionChallenge: "B".repeat(42) + "A",
    ownerDeviceId: actorDeviceId, version, rpID, expiresAt: start + 300000 };
function fixture() {
    const rows = new Map(); let time = start, n = 0;
    const store = {
        async read(key) { return structuredClone(rows.get(key) ?? null); },
        async write(key, record, prior) {
            if ((rows.get(key)?.version ?? null) !== prior) return false;
            rows.set(key, { record: structuredClone(record), version: new Date(start + ++n).toISOString() }); return true;
        },
        async consume(key, prior) { return rows.get(key)?.version === prior && rows.delete(key); },
    };
    return { service: () => createWorkspaceDelivery({ environment: "candidate", store, clock: () => time }),
        advance: ms => { time += ms; }, rows };
}
test("invitation requires target acceptance, exact approving device and revision, and one-time consumption", async () => {
    const f = fixture(), s = f.service();
    assert.equal((await s.issue(context)).accepted, false);
    await assert.rejects(s.consume(context));
    assert.equal(await s.canAccept({ ...target, subject: "other" }), false);
    assert.deepEqual(await f.service().accept(target), { accepted: true });
    await assert.rejects(s.consume({ ...context, actorDeviceId: deviceId }));
    await assert.rejects(s.consume({ ...context, version: new Date(start + 1).toISOString() }));
    const results = await Promise.allSettled([s.consume(context), f.service().consume(context)]);
    assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
    assert.equal(await s.canAccept(target), false);
});
test("new workspace revision requires new target consent; expired invitations deny", async () => {
    const f = fixture(), s = f.service();
    await s.issue(context); await s.accept(target);
    assert.equal((await s.issue(context)).accepted, true);
    const next = { ...context, version: new Date(start + 1).toISOString() };
    assert.equal((await s.issue(next)).accepted, false);
    await assert.rejects(s.consume(context)); await assert.rejects(s.consume(next));
    f.advance(86400000); assert.equal(await s.canAccept(target), false);
    await assert.rejects(s.accept(target));
});
test("administrator enrollment mailbox is exact target device/version, one claim, no replay", async () => {
    const f = fixture(), s = f.service();
    assert.equal(await s.deliver({ identity: target, deviceId, ceremony }), true);
    await assert.rejects(s.take({ identity: target, deviceId: actorDeviceId, version }));
    await assert.rejects(s.take({ identity, deviceId, version }));
    await assert.rejects(s.take({ identity: target, deviceId, version: new Date(start + 1).toISOString() }));
    const results = await Promise.allSettled([s.take({ identity: target, deviceId, version }), f.service().take({ identity: target, deviceId, version })]);
    assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
    assert.deepEqual(results.find(x => x.status === "fulfilled").value, ceremony);
});
test("expired enrollment cannot be claimed, and wrong RP is rejected", async () => {
    const f = fixture(), s = f.service();
    await assert.rejects(s.deliver({ identity: target, deviceId, ceremony: { ...ceremony, rpID: "wrong.example" } }));
    await s.deliver({ identity: target, deviceId, ceremony });
    f.advance(300000); await assert.rejects(s.take({ identity: target, deviceId, version }));
});
test("Firestore mailbox uses environment collection and exact CAS writes/deletes", async () => {
    const key = "a".repeat(64), calls = [];
    const name = "projects/free-map-router/databases/fmr-auth/documents/fmr_workspace_candidate_delivery/" + key;
    const record = { kind: "invite", identity: target, actorSubject: identity.subject, actorDeviceId, version,
        createdAt: start, expiresAt: start + 86400000, acceptedAt: null };
    const store = createFirestoreWorkspaceDeliveryStore({ environment: "candidate", request: async options => {
        calls.push(options);
        return { name, updateTime: version, fields: { record: { stringValue: JSON.stringify(record) },
            expiresAt: { timestampValue: new Date(record.expiresAt).toISOString() } } };
    } });
    assert.equal(await store.write(key, record, null), true);
    assert.deepEqual(await store.read(key), { record, version });
    assert.equal(await store.write(key, record, version), true);
    assert.equal(await store.consume(key, version), true);
    assert.match(calls[0].url, /candidate_delivery\?documentId=/);
    for (const c of calls.slice(2)) assert.ok(c.url.endsWith("currentDocument.updateTime=" + encodeURIComponent(version)));
});
