"use strict";

// Server-only role policy. Not a complete business endpoint gate: device
// authorization, entitlements, fresh administrator proof, target record
// ownership, and transactional mutation checks must also be enforced.
const { createWorkspaceAccess } = require("./fmr-workspace-access.js");
const { CATEGORIES, PRIVATE_CATEGORIES, SHARED_CATEGORIES } = (() => {
    const shared = ["addresses", "pins", "corrections", "streetRules"];
    return {
        SHARED_CATEGORIES: Object.freeze(shared),
        CATEGORIES: Object.freeze([...shared, "propertyNotes", "manualWork", "recurringSchedules", "expectedPay"]),
        PRIVATE_CATEGORIES: Object.freeze(["home", "preferences"]),
    };
})();
const GRANTS = Object.freeze([...CATEGORIES.flatMap(category => ["read:" + category, "write:" + category]),
    "export:shared", "workbook:read", "workbook:send"]);
const ADMIN_ACTIONS = Object.freeze(["member.invite", "member.revoke", "device.list", "device.approve",
    "device.revoke", "device.replace", "sharing.manage", "sync.manage"]);
const ACTIONS = Object.freeze([...ADMIN_ACTIONS, "subscription.manage", "member.assignRole",
    "shared.read", "shared.write", "shared.delete", "shared.deleteAll", "shared.export",
    "private.read", "private.write", "route.build", "route.optimize", "workbook.read", "workbook.send"]);

const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const validSubject = v => typeof v === "string" && v.length > 0 && v.length <= 255 &&
    v.trim() === v && !/[\x00-\x20\x7f]/.test(v);
const denied = () => Object.assign(Error("Workspace action is not authorized."), { code: "WORKSPACE_ACTION_DENIED" });
const unavailable = () => Object.assign(Error("Workspace policy is temporarily unavailable."), { code: "WORKSPACE_POLICY_UNAVAILABLE" });
const isGrantList = list => Array.isArray(list) && list.length <= GRANTS.length &&
    Array.from(list).every(grant => GRANTS.includes(grant)) && new Set(list).size === list.length;

function createWorkspaceRolePolicy({ environment, readPolicySnapshot } = {}) {
    if (!["candidate", "production"].includes(environment) || typeof readPolicySnapshot !== "function") {
        throw Error("Invalid workspace policy configuration.");
    }

    // identity is derived from a verified server session. intent contains only
    // an allowlisted action and selectors; never trust a caller-supplied role,
    // permission list, owner ID, or confirmation flag as authorization.
    async function authorize(identity, intent) {
        if (!exact(identity, ["environment", "workspaceId", "subject"]) ||
            identity.environment !== environment || typeof identity.workspaceId !== "string" ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(identity.workspaceId) || !validSubject(identity.subject) ||
            !intent || !ACTIONS.includes(intent.action)) throw denied();
        const action = intent.action;
        let keys = ["action"];
        if (["shared.read", "shared.write", "shared.delete"].includes(action)) keys.push("category");
        if (["private.read", "private.write"].includes(action)) keys.push("category", "targetSubject");
        if (["member.invite", "member.revoke", "device.approve", "device.revoke", "device.replace"].includes(action)) keys.push("targetSubject");
        if (action === "member.assignRole") keys.push("targetSubject", "role");
        if (action === "sharing.manage") keys.push("targetSubject", "grants");
        if (!exact(intent, keys) || (keys.includes("targetSubject") && !validSubject(intent.targetSubject)) ||
            (keys.includes("category") && !(action.startsWith("private.") ? PRIVATE_CATEGORIES : CATEGORIES).includes(intent.category)) ||
            (action === "member.assignRole" && !["admin", "user"].includes(intent.role)) ||
            (action === "sharing.manage" && !isGrantList(intent.grants))) throw denied();
        const request = Object.freeze({ ...intent, ...(action === "sharing.manage" ? { grants: Object.freeze([...intent.grants]) } : {}) });
        const trustedIdentity = Object.freeze({ ...identity });
        let snapshot;
        try {
            // One consistent trusted snapshot: workspace, actor, requested
            // target membership, explicit actor grants and owner-set delegation
            // ceiling for that target. Missing policy never becomes permission.
            snapshot = await readPolicySnapshot({ ...trustedIdentity, targetSubject: request.targetSubject ?? null });
        } catch { throw unavailable(); }
        if (snapshot === null) throw denied();
        if (!exact(snapshot, ["workspace", "membership", "targetMembership", "grants", "targetCeiling"]) ||
            !isGrantList(snapshot.grants) || !isGrantList(snapshot.targetCeiling)) throw unavailable();
        const resolver = createWorkspaceAccess({ environment, readAccessSnapshot: async () => ({
            workspace: snapshot.workspace, membership: snapshot.membership, resources: null,
        }) });
        let actor;
        try { actor = await resolver.resolveMembership(trustedIdentity); } catch { throw denied(); }
        const owner = actor.role === "owner", admin = actor.role === "admin";
        const target = snapshot.targetMembership;
        if (target !== null && (!request.targetSubject ||
            !exact(target, ["workspaceId", "subject", "role", "status"]) ||
            target.workspaceId !== actor.workspaceId || target.subject !== request.targetSubject ||
            !["owner", "admin", "user"].includes(target.role) ||
            !["active", "revoked"].includes(target.status) ||
            (target.role === "owner") !== (target.subject === snapshot.workspace.ownerSubject))) throw unavailable();
        const activeTarget = target?.status === "active";
        const ownTarget = request.targetSubject === actor.subject;
        const manageableTarget = activeTarget && (owner || (admin && (target.role === "user" || ownTarget)));
        const grants = new Set(snapshot.grants);
        const category = request.category;
        const canRead = category => (owner && SHARED_CATEGORIES.includes(category)) || grants.has("read:" + category);
        const canWrite = category => canRead(category) &&
            ((owner && SHARED_CATEGORIES.includes(category)) || grants.has("write:" + category));

        let allowed = false;
        switch (action) {
            case "subscription.manage": // Does not set platform license limits.
            case "shared.deleteAll": // Independent explicit impact confirmation required at execution.
                allowed = owner;
                break;
            case "member.invite":
                // Invite named new regular users only; role assignment is separate.
                allowed = (owner || admin) && target === null && !ownTarget;
                break;
            case "member.revoke":
                allowed = activeTarget && !ownTarget && target.role !== "owner" &&
                    (owner || (admin && target.role === "user"));
                break;
            case "member.assignRole":
                allowed = owner && activeTarget && !ownTarget && target.role !== "owner";
                break;
            case "device.list":
            case "sync.manage":
                allowed = owner || admin;
                break;
            case "device.approve":
            case "device.revoke":
            case "device.replace":
                allowed = manageableTarget;
                break;
            case "sharing.manage":
                // Admin may delegate to regular users only, within both the
                // owner's ceiling and admin's explicit own grants. Owner can
                // configure category policy; neither may grant unknown rights.
                allowed = activeTarget && (owner || (admin && !ownTarget && target.role === "user" &&
                    request.grants.every(grant => grants.has(grant) && snapshot.targetCeiling.includes(grant))));
                break;
            case "shared.read":
                allowed = canRead(category);
                break;
            case "shared.write":
                allowed = canWrite(category);
                break;
            case "shared.delete":
                // Individual permanent deletion is owner-only for initial rollout.
                allowed = owner && canWrite(category);
                break;
            case "shared.export":
                allowed = grants.has("export:shared");
                break;
            case "private.read":
            case "private.write":
                allowed = ownTarget && activeTarget;
                break;
            case "route.build":
            case "route.optimize":
                allowed = true;
                break;
            case "workbook.read":
                allowed = grants.has("workbook:read");
                break;
            case "workbook.send":
                allowed = grants.has("workbook:send") && grants.has("workbook:read");
                break;
        }
        if (!allowed) throw denied();
        // Internal decision only, not a reusable token or complete authorization.
        return Object.freeze({ ...actor, action });
    }
    return Object.freeze({ authorize });
}

module.exports = { createWorkspaceRolePolicy, CATEGORIES, PRIVATE_CATEGORIES, GRANTS };
