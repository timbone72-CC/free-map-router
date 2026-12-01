"use strict";

// Execute only as a private one-shot operator job under the approved Google
// Cloud identity. No HTTP route, automatic retries or secret output.
const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const { validEntitlements } = require("./fmr-workspace-entitlements.js");
const { GRANTS } = require("./fmr-workspace-role-policy.js");
const { WORKBOOK_FOLDER_ID } = require("./workbook-inbox-reader.js");
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(key => Object.hasOwn(v, key));
const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const subject = value => typeof value === "string" && value.length > 0 && value.length <= 255 &&
    value.trim() === value && !/[\x00-\x20\x7f]/.test(value);
const file = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
function settings(env, clock) {
    if (env.FMR_AUTH_MODE !== "candidate" || env.FMR_WORKSPACE_AUTH_MODE !== "candidate" ||
        env.FMR_WORKSPACE_ADMIN_JOB !== "confirmed" || env.FMR_WORKSPACE_BUSINESS_MODE && env.FMR_WORKSPACE_BUSINESS_MODE !== "disabled" ||
        env.FMR_WORKSPACE_ROUTING_UI && env.FMR_WORKSPACE_ROUTING_UI !== "disabled")
        throw Error("CANDIDATE_PRIVATE_ACCOUNT_ONLY_REQUIRED");
    let config;
    try { config = JSON.parse(env.FMR_WORKSPACE_PROVISIONING); } catch { throw Error("PROVISIONING_CONFIG_INVALID"); }
    if (!exact(config, ["workspaceId","ownerSubject","folderId","fileIds","entitlements","ownerGrants","operatorId"]) ||
        !id(config.workspaceId) || config.workspaceId !== env.FMR_WORKSPACE_ID ||
        !subject(config.ownerSubject) || !subject(config.operatorId) ||
        !file(config.folderId) || config.folderId === WORKBOOK_FOLDER_ID ||
        !exact(config.fileIds, FILE_KINDS) || FILE_KINDS.some(k => !file(config.fileIds[k]) ||
            config.fileIds[k] === config.folderId || config.fileIds[k] === WORKBOOK_FOLDER_ID) ||
        new Set(Object.values(config.fileIds)).size !== FILE_KINDS.length ||
        !validEntitlements(config.entitlements) || config.entitlements.status !== "active" || config.entitlements.expiresAt <= clock() ||
        !Array.isArray(config.ownerGrants) || !config.ownerGrants.every(g => GRANTS.includes(g)) ||
        new Set(config.ownerGrants).size !== config.ownerGrants.length)
        throw Error("PROVISIONING_CONFIG_INVALID");
    return config;
}
async function run(args, env, { request, clock = Date.now } = {}) {
    if (!Array.isArray(args) || args.length !== 1 || !["inspect","provision"].includes(args[0])) throw Error("ADMIN_INVALID_COMMAND");
    const command = args[0], config = settings(env, clock);
    const { workspaceId, ownerSubject, folderId, fileIds, entitlements, ownerGrants, operatorId } = config;
    const input = { workspaceId, ownerSubject, folderId, fileIds };
    if (command === "provision" && (env.FMR_WORKSPACE_PROVISION_APPROVED !== "confirmed" ||
        env.FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED !== "confirmed" || env.FMR_ADMIN_QUIESCENT !== "confirmed"))
        throw Error("PRIVATE_PROVISION_APPROVAL_REQUIRED");
    const store = createFirestoreWorkspaceStore({ environment: "candidate", request, clock, allowProvisioning: true });
    if (command === "inspect") return { environment: "candidate", command, ...await store.inspectCandidateProvisioning(input) };
    // Never overwrite, repair, adopt or retry existing workspace/claims.
    // Each write uses exists:false in the atomic store transaction.
    if (!await store.createInitialOwnerWorkspace(input, { entitlements, ownerGrants, operatorId }))
        throw Error("PROVISIONING_COLLISION_INSPECT");
    return { environment: "candidate", command, created: true };
}
async function main(args = process.argv.slice(2), env = process.env, io = console, execute = run) {
    try { io.log(JSON.stringify(await execute(args, env))); return 0; }
    catch { io.error("Candidate workspace operation not confirmed. Inspect privately before retrying."); return 1; }
}
if (require.main === module) void main().then(code => { process.exitCode = code; });
module.exports = { run, main };
