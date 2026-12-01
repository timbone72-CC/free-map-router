"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceEnrollment } = require("../fmr-workspace-enrollment.js");
const actor = { environment: "candidate", workspaceId: "first", subject: "owner" };
const loginProof = "A".repeat(43);
function fixture(enabled = true, verified = actor) {
    let calls = 0;
    const service = createWorkspaceEnrollment({ environment: "candidate", enabled,
        identity: { async verifyIdentity() { return verified; } },
        passkeys: { async registrationOptions() {}, async verifyRegistration() {}, async verifyNewAssertion() {}, async verifyAssertion() {} },
        challengeStore: { async create() {}, async read() {}, async consume() {} },
        request: async () => { calls++; throw Error("unexpected storage"); },
    });
    return { call: (path, input) => service.handle(path, { actor, loginProof, input }), count: () => calls };
}
test("enrollment service fails closed when disabled, foreign identity or client-supplied authority", async () => {
    for (const f of [fixture(false), fixture(true, { ...actor, subject: "other" })]) {
        await assert.rejects(f.call("/workspace-auth/device/register", { label: "Phone" }), { code: "ENROLLMENT_DENIED" });
        assert.equal(f.count(), 0);
    }
    const f = fixture();
    await assert.rejects(f.call("/workspace-auth/device/register", { label: "Phone", subject: "owner" }), { code: "ENROLLMENT_DENIED" });
    await assert.rejects(f.call("/workspace-auth/owner/recovery/begin", { version: "2026-11-30T12:00:00Z", loginProof }), { code: "ENROLLMENT_DENIED" });
    assert.equal(f.count(), 0);
});
test("owner bootstrap cannot start without trusted pinned approval and no generic provisioning route exists", async () => {
    const f = fixture();
    await assert.rejects(f.call("/workspace-auth/owner/bootstrap/begin", { version: "2026-11-30T12:00:00Z", approvalSecret: loginProof }), { code: "ENROLLMENT_DENIED" });
    await assert.rejects(f.call("/workspace-auth/owner/provision", {}), { code: "ENROLLMENT_DENIED" });
    assert.equal(f.count(), 0);
});
