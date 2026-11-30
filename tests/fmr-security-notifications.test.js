"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createSecurityNotificationDelivery, createFirestoreSecurityNotificationStore } = require("../fmr-security-notifications.js");
const id = "00000000-0000-4000-8000-000000000001";
const start = Date.parse("2026-11-30T12:00:00Z");
const identity = { environment: "candidate", workspaceId: "first", subject: "owner" };
const pending = { schemaVersion: 1, ...identity, eventId: id, action: "owner.recover", status: "pending", createdAt: start };
function fixture({ deliver = async () => true, resolveChannel = async who => ({ identity: who, channelId: "pinned" }) } = {}) {
    let record = structuredClone(pending), seq = 0, failFinish = false;
    const calls = [];
    const version = () => new Date(start + seq).toISOString();
    const store = {
        async read() { return { record: structuredClone(record), version: version() }; },
        async transition(key, expected, before, after) {
            if (expected !== version()) return false;
            assert.deepEqual(before, record);
            if (failFinish && after.status !== "sending") throw Error("ambiguous write");
            record = structuredClone(after); seq++;
            return version();
        },
    };
    const make = () => createSecurityNotificationDelivery({ environment: "candidate", store, resolveChannel, clock: () => start + seq,
        deliver: async args => { calls.push(args); return deliver(args); } });
    return { make, calls, record: () => record, failFinish: () => { failFinish = true; } };
}
test("recovery notification is durably claimed and sent once across worker reconstruction", async () => {
    const f = fixture();
    assert.deepEqual(await f.make().run(id), { status: "sent", changed: true });
    assert.deepEqual(await f.make().run(id), { status: "sent", changed: false });
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].channelId, "pinned");
    assert.equal(f.calls[0].eventId, id);
    assert.ok(!JSON.stringify(f.record()).includes("pinned"));
    assert.ok(!f.calls[0].message.includes(identity.subject + "@"));
});
test("concurrent workers cannot both send the same event", async () => {
    const f = fixture();
    await Promise.all(Array.from({ length: 8 }, () => f.make().run(id)));
    assert.equal(f.calls.length, 1);
    assert.equal(f.record().status, "sent");
});
test("unverified, foreign or unavailable destination never claims or sends", async () => {
    for (const resolveChannel of [async () => null, async () => ({ identity: { ...identity, environment: "production" }, channelId: "pinned" }),
        async () => { throw Error("private contact"); }]) {
        const f = fixture({ resolveChannel });
        await assert.rejects(f.make().run(id), /not authorized|unavailable/);
        assert.equal(f.record().status, "pending");
        assert.equal(f.calls.length, 0);
    }
});
test("provider rejection or uncertain delivery is review required and never automatically retried", async () => {
    for (const deliver of [async () => false, async () => { throw Error("secret provider details"); }]) {
        const f = fixture({ deliver });
        assert.deepEqual(await f.make().run(id), { status: "reviewRequired", changed: true });
        assert.equal((await f.make().run(id)).changed, false);
        assert.equal(f.calls.length, 1);
    }
});
test("unconfirmed final write leaves claimed event nonretryable", async () => {
    const f = fixture();
    f.failFinish();
    await assert.rejects(f.make().run(id), { code: "SECURITY_NOTICE_UNAVAILABLE" });
    assert.equal((await f.make().run(id)).status, "sending");
    assert.equal(f.calls.length, 1);
});
test("Firestore store validates environment, fixed path, transitions and exact version preconditions", async () => {
    const calls = [], version = new Date(start).toISOString();
    const sending = { ...pending, status: "sending", claimedAt: start };
    const store = createFirestoreSecurityNotificationStore({ environment: "candidate", request: async options => {
        calls.push(options);
        return { name: options.url.split("/v1/")[1].split("?")[0], updateTime: version,
            fields: options.data?.fields ?? { notification: { stringValue: JSON.stringify(pending) } } };
    } });
    assert.deepEqual((await store.read(id)).record, pending);
    assert.equal(await store.transition(id, version, pending, sending), version);
    assert.ok(calls[1].url.includes("/fmr_owner_security_notifications/" + id + "?currentDocument.updateTime="));
    await assert.rejects(store.transition(id, version, pending, { ...sending, subject: "other" }), { code: "SECURITY_NOTICE_DENIED" });
    await assert.rejects(store.transition(id, version, sending, pending), { code: "SECURITY_NOTICE_DENIED" });
    const foreign = createFirestoreSecurityNotificationStore({ environment: "production", request: async () => ({
        name: "projects/free-map-router/databases/fmr-auth/documents/fmr_owner_security_notifications/" + id,
        updateTime: version, fields: { notification: { stringValue: JSON.stringify(pending) } },
    }) });
    await assert.rejects(foreign.read(id), { code: "SECURITY_NOTICE_DENIED" });
});
