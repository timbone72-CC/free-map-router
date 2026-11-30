"use strict";

// Server-only, one-shot administrative commands. Run under an authorized
// Google Cloud identity, never from a public HTTP endpoint or browser.
const { configuredCredentialSettings, createConfiguredPermanentWriter,
    createConfiguredHandoffWriter, createConfiguredBackupCoordinator } = require("./fmr-auth-http.js");
const { createCredentialVault, createGoogleAuthorization } = require("./fmr-google-authorization.js");
const { createGrantCoordinator, createFirestoreGrantStore } = require("./fmr-grant-coordinator.js");
const { createFirestoreDriveSaveStore } = require("./fmr-drive-records.js");
const { createFirestoreRollingBackupStore } = require("./fmr-rolling-backup.js");

const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const VERSION = /^[1-9][0-9]{0,19}$/;
const COMMANDS = Object.freeze({
    inspect: 0, "backup-initialize": 0, "backup-reconcile": 1,
    "corrections-reconcile": 1, "manual-work-reconcile": 1, "handoff-reconcile": 1,
    "grant-recover": 2, "grant-abandon": 1, "grant-finalize": 1,
});

function parseCommand(args) {
    const [command, ...values] = args;
    if (!Object.hasOwn(COMMANDS, command) || values.length !== COMMANDS[command]) throw Error("ADMIN_INVALID_COMMAND");
    if (command.startsWith("grant-")) {
        if (!OPAQUE.test(values[0]) || (command === "grant-recover" && !VERSION.test(values[1]))) throw Error("ADMIN_INVALID_COMMAND");
    } else if (values.length && !UUID.test(values[0])) throw Error("ADMIN_INVALID_COMMAND");
    return { command, operationId: values[0], secretVersion: values[1] };
}

function createServices(env, settings) {
    const { environment, allowedEmail, clientSecretVersion } = settings;
    const grantStore = createFirestoreGrantStore({ environment });
    const driveStore = createFirestoreDriveSaveStore({ environment });
    const backupStore = createFirestoreRollingBackupStore({ environment });
    return {
        grantStore, driveStore, backupStore,
        grants() {
            const vault = createCredentialVault({ environment, clientSecretVersion });
            const authorization = createGoogleAuthorization({ environment, allowedEmail, readClientSecret: () => vault.readClientSecret() });
            return createGrantCoordinator({ store: grantStore, vault, authorization, allowedEmail });
        },
        permanent: () => createConfiguredPermanentWriter(env, { createStore: () => driveStore }),
        handoff: () => createConfiguredHandoffWriter(env, { createStore: () => driveStore }),
        backup: () => createConfiguredBackupCoordinator(env, { createStore: () => backupStore }),
    };
}

async function run(args, env, makeServices = createServices) {
    const { command, operationId, secretVersion } = parseCommand(args);
    const settings = configuredCredentialSettings(env);
    if (!settings) throw Error("ADMIN_UNIFIED_MODE_REQUIRED");
    // An attestation is not a technical fence. Operators must actually stop
    // competing workers and old browser writers before changing metadata.
    if (command !== "inspect" && env.FMR_ADMIN_QUIESCENT !== "confirmed") throw Error("ADMIN_QUIESCENCE_REQUIRED");
    const services = makeServices(env, settings);
    const { environment } = settings;
    const result = { environment, command };
    if (command === "inspect") {
        // Only reservation identity and phase, never credential pointers,
        // Google subject/email, file contents or route/record payloads.
        const grant = (await services.grantStore.read())?.state;
        const backup = (await services.backupStore.read())?.state;
        const pendingId = row => row?.pending?.id ?? null;
        return { ...result, grant: { grantPresent: Boolean(grant?.active), reconnectRequired: Boolean(grant?.reconnect),
            pending: grant?.pending ? { id: grant.pending.id, phase: grant.pending.phase, kind: grant.pending.kind } : null },
            backup: { initialized: Boolean(backup), revision: backup?.revision ?? null, pending: pendingId(backup) },
            corrections: pendingId(await services.driveStore.read("corrections")),
            manualWork: pendingId(await services.driveStore.read("manualWork")),
            handoff: pendingId(await services.driveStore.read("handoff")) };
    }
    if (command.startsWith("grant-")) {
        const pending = (await services.grantStore.read())?.state?.pending;
        const phase = command === "grant-finalize" ? "staged" : "running";
        if (pending?.id !== operationId || pending.phase !== phase) throw Error("ADMIN_OPERATION_MISMATCH");
        const grants = services.grants();
        if (command === "grant-recover") await grants.recoverInterrupted({ operationId, secretVersion, confirmedQuiescent: true });
        else if (command === "grant-abandon") await grants.abandonInterrupted({ operationId, confirmedQuiescent: true });
        else if (!await grants.currentBinding()) throw Error("ADMIN_OPERATION_UNCONFIRMED");
        return { ...result, completed: true, reconnectRequired: command === "grant-abandon" };
    }
    // Validate the exact configured provider and requested reservation before
    // obtaining a renewable business access token.
    const backupCommand = command.startsWith("backup-");
    const kind = command === "corrections-reconcile" ? "corrections" : command === "manual-work-reconcile" ? "manualWork" : "handoff";
    const provider = backupCommand ? services.backup() : kind === "handoff" ? services.handoff() : services.permanent();
    if (!provider) throw Error("ADMIN_PROVIDER_DISABLED");
    const row = backupCommand ? await services.backupStore.read() : await services.driveStore.read(kind);
    const pending = backupCommand ? row?.state?.pending : row?.pending;
    if (command === "backup-initialize" ? row !== null : pending?.id !== operationId) throw Error("ADMIN_OPERATION_MISMATCH");
    if ((await services.grantStore.read())?.state?.pending) throw Error("ADMIN_GRANT_RECOVERY_REQUIRED");
    const grants = services.grants();
    const binding = await grants.currentBinding();
    if (!binding) throw Error("ADMIN_CONNECTION_REQUIRED");
    const { accessToken } = await grants.access(binding);
    const options = { operationId, confirmedQuiescent: true };
    if (command === "backup-initialize") {
        const receipt = await provider.initialize(accessToken, { confirmedQuiescent: true });
        return { ...result, completed: true, revision: receipt.revision };
    }
    const receipt = backupCommand || kind === "handoff" ? await provider.reconcile(accessToken, options) :
        await provider.reconcile(kind, accessToken, options);
    if (typeof receipt.saved !== "boolean") throw Error("ADMIN_OPERATION_UNCONFIRMED");
    return { ...result, completed: true, saved: receipt.saved,
        ...(backupCommand ? { revision: receipt.revision } : {}),
        ...(kind === "handoff" && !backupCommand ? { file: receipt.kind } : {}) };
}

// Never print arbitrary provider errors, exception stacks, response bodies,
// tokens or secrets to job logs. A failed execution must stop for inspection.
async function main(args = process.argv.slice(2), env = process.env, io = console, execute = run) {
    try {
        const receipt = await execute(args, env);
        io.log(JSON.stringify(receipt));
        return 0;
    } catch {
        io.error("FNR administrative operation not confirmed. Inspect the configured environment and reservation before retrying.");
        return 1;
    }
}

if (require.main === module) void main().then(code => { process.exitCode = code; });
module.exports = { parseCommand, run, main };
