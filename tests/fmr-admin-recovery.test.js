"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { run, main } = require("../fmr-admin-recovery.js");
const { createConfiguredPermanentWriter, createConfiguredPermanentWrites, createConfiguredHandoffWriter,
    createConfiguredHandoffOperations, createConfiguredBackupOperations } = require("../fmr-auth-http.js");
const op = "00000000-0000-4000-8000-000000000001", grantOp = "a".repeat(43);
const env = { FMR_AUTH_MODE: "candidate", FMR_ALLOWED_EMAIL: "company@example.com",
    FMR_AUTH_CLIENT_SECRET_VERSION: "2", FMR_ADMIN_QUIESCENT: "confirmed" };
function fixture() {
    const calls = [], rows = { grant: { state: { active: { email: "private@example.com", version: "15" }, reconnect: false, pending: null } },
        backup: null, corrections: { pending: { id: op } }, manualWork: { pending: { id: op } }, handoff: { pending: { id: op } } };
    const token = "private-access-token", binding = { subject: "private-subject" };
    const check = options => assert.deepEqual(options, { operationId: op, confirmedQuiescent: true });
    const services = {
        grantStore: { async read() { return rows.grant; } },
        backupStore: { async read() { return rows.backup; } },
        driveStore: { async read(kind) { return rows[kind]; } },
        grants() { return {
            async currentBinding() { calls.push("binding"); return binding; },
            async access(value) { assert.equal(value, binding); calls.push("access"); return { accessToken: token }; },
            async recoverInterrupted(input) { calls.push("recover"); assert.deepEqual(input, { operationId: grantOp, secretVersion: "12", confirmedQuiescent: true }); return binding; },
            async abandonInterrupted(input) { calls.push("abandon"); assert.deepEqual(input, { operationId: grantOp, confirmedQuiescent: true }); },
        }; },
        permanent() { return { async reconcile(kind, value, options) { assert.equal(value, token); check(options); calls.push(kind); return { saved: true, contents: "private-record" }; } }; },
        handoff() { return { async reconcile(value, options) { assert.equal(value, token); check(options); calls.push("handoff"); return { saved: false, kind: "routeOrder" }; } }; },
        backup() { return {
            async initialize(value, options) { assert.equal(value, token); assert.deepEqual(options, { confirmedQuiescent: true }); calls.push("init"); return { revision: 1, digest: "private-digest" }; },
            async reconcile(value, options) { assert.equal(value, token); check(options); calls.push("backup"); return { saved: true, revision: 2, digest: "private-digest" }; },
        }; },
    };
    return { calls, rows, services, make: (_, settings) => { assert.equal(settings.environment, "candidate"); return services; } };
}
test("admin commands reject invalid input, missing readiness and missing quiescence before creating services", async () => {
    const never = () => assert.fail("service construction");
    for (const args of [[], ["unknown"], ["inspect", "extra"], ["backup-reconcile", "bad"], ["grant-recover", grantOp, "latest"], ["grant-abandon", "short"]]) {
        await assert.rejects(run(args, env, never), /ADMIN_INVALID_COMMAND/);
    }
    await assert.rejects(run(["inspect"], {}, never), /UNIFIED_MODE/);
    await assert.rejects(run(["inspect"], { ...env, FMR_AUTH_MODE: "production" }, never), /readiness/);
    await assert.rejects(run(["inspect"], { ...env, FMR_AUTH_CLIENT_SECRET_VERSION: "1" }, never), /replacement credential/);
    await assert.rejects(run(["backup-initialize"], { ...env, FMR_ADMIN_QUIESCENT: "false" }, never), /QUIESCENCE/);
});
test("inspection is read-only and exposes only pending identities and summary metadata", async () => {
    const f = fixture();
    f.rows.grant.state.pending = { id: grantOp, phase: "running", kind: "refresh", next: "private" };
    const result = await run(["inspect"], { ...env, FMR_ADMIN_QUIESCENT: undefined }, f.make);
    assert.deepEqual(result.grant, { grantPresent: true, reconnectRequired: false, pending: { id: grantOp, phase: "running", kind: "refresh" } });
    assert.deepEqual(result.backup, { initialized: false, revision: null, pending: null });
    assert.equal(result.handoff, op);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.deepEqual(f.calls, []);
});
test("backup adoption and reconciliation use verified provider and exact pending ID; receipts redact contents", async () => {
    const f = fixture();
    assert.deepEqual(await run(["backup-initialize"], env, f.make), { environment: "candidate", command: "backup-initialize", completed: true, revision: 1 });
    f.rows.backup = { state: { revision: 1, pending: { id: op } } };
    await assert.rejects(run(["backup-initialize"], env, f.make), /OPERATION_MISMATCH/);
    for (const command of ["backup-reconcile", "corrections-reconcile", "manual-work-reconcile", "handoff-reconcile"]) {
        const result = await run([command, op], env, f.make);
        assert.equal(result.completed, true);
        assert.equal(result.saved, command !== "handoff-reconcile");
        assert.doesNotMatch(JSON.stringify(result), /private/);
    }
    assert.deepEqual(f.calls, ["binding","access","init","binding","access","backup","binding","access","corrections","binding","access","manualWork","binding","access","handoff"]);
});
test("wrong reservation or pending grant prevents Drive access; disabled provider fails closed", async () => {
    const f = fixture();
    await assert.rejects(run(["backup-reconcile", op], env, f.make), /OPERATION_MISMATCH/);
    f.rows.grant.state.pending = { id: grantOp };
    await assert.rejects(run(["corrections-reconcile", op], env, f.make), /GRANT_RECOVERY/);
    f.services.handoff = () => null;
    await assert.rejects(run(["handoff-reconcile", op], env, f.make), /PROVIDER_DISABLED/);
    assert.deepEqual(f.calls, []);
});
test("grant recovery requires exact operation and phase; explicit abandon never obtains token", async () => {
    const f = fixture();
    f.rows.grant.state.pending = { id: grantOp, phase: "running" };
    await assert.rejects(run(["grant-finalize", grantOp], env, f.make), /OPERATION_MISMATCH/);
    await assert.rejects(run(["grant-recover", "b".repeat(43), "12"], env, f.make), /OPERATION_MISMATCH/);
    assert.equal((await run(["grant-recover", grantOp, "12"], env, f.make)).reconnectRequired, false);
    assert.equal((await run(["grant-abandon", grantOp], env, f.make)).reconnectRequired, true);
    f.rows.grant.state.pending.phase = "staged";
    assert.equal((await run(["grant-finalize", grantOp], env, f.make)).completed, true);
    assert.deepEqual(f.calls, ["recover","abandon","binding"]);
});
test("CLI returns nonzero and never prints provider exception or secret", async () => {
    const output = [], io = { log: x => output.push(x), error: x => output.push(x) };
    assert.equal(await main(["inspect"], env, io, async () => { throw Error("private-token"); }), 1);
    assert.doesNotMatch(output.join(" "), /private-token/);
    assert.equal(await main(["inspect"], env, io, async () => ({ completed: true })), 0);
    assert.equal(output.at(-1), '{"completed":true}');
});
test("trusted writer factories retain recovery but HTTP factories expose only normal operations", () => {
    const config = { ...env, FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed",
        FMR_AUTH_PERMANENT_READS: "read-only", FMR_AUTH_PERMANENT_WRITES: "exclusive-writer",
        FMR_AUTH_WORKBOOK_INBOX: "read-only", FMR_AUTH_WORKBOOK_HANDOFF: "exclusive-writer",
        FMR_AUTH_ROLLING_BACKUP: "exclusive-writer", FMR_AUTH_CORRECTIONS_FILE_ID: "corrections",
        FMR_AUTH_MANUAL_WORK_FILE_ID: "library", FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox",
        FMR_AUTH_ROUTE_ORDER_FILE_ID: "route", FMR_AUTH_GIG_HANDOFF_FILE_ID: "gig", FMR_AUTH_BACKUP_FILE_ID: "backup" };
    const deps = { createStore: () => ({}) };
    assert.equal(typeof createConfiguredPermanentWriter(config, deps).reconcile, "function");
    assert.equal(typeof createConfiguredHandoffWriter(config, deps).reconcile, "function");
    assert.deepEqual(Object.keys(createConfiguredPermanentWrites(config, deps)), ["corrections","manualWork"]);
    assert.deepEqual(Object.keys(createConfiguredHandoffOperations(config, deps)), ["routeOrder","gigHandoff"]);
    assert.deepEqual(Object.keys(createConfiguredBackupOperations(config, deps)), ["read","save","clear"]);
});

test("administrative inspection honors the same explicit pinned credential acceptance", async () => {
    const f = fixture();
    const result = await run(["inspect"], { ...env, FMR_AUTH_CLIENT_SECRET_VERSION: "1", FMR_AUTH_RETAIN_EXPOSED_V1: "accepted" }, f.make);
    assert.equal(result.environment, "candidate");
    assert.deepEqual(f.calls, []);
});
