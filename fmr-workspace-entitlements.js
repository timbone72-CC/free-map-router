"use strict";

// License settings are trusted workspace metadata. No payment, billing,
// provider credentials or workspace membership changes are handled here.
const FEATURES = Object.freeze(["routing", "googleOptimize", "permanentSync", "workbook", "sharedExport"]);
const MAX_USERS = 100;
const MAX_DEVICES = 256;
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const limit = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
function validEntitlements(value) {
    return exact(value, ["schemaVersion", "status", "userAllowance", "deviceAllowance", "expiresAt", "features"]) &&
        value.schemaVersion === 1 && ["active", "suspended"].includes(value.status) &&
        limit(value.userAllowance, MAX_USERS) && limit(value.deviceAllowance, MAX_DEVICES) &&
        (value.status !== "active" || (value.userAllowance > 0 && value.deviceAllowance > 0)) &&
        Number.isSafeInteger(value.expiresAt) && value.expiresAt > 0 && value.expiresAt <= 8640000000000000 &&
        Array.isArray(value.features) && value.features.length <= FEATURES.length &&
        Array.from(value.features).every(feature => FEATURES.includes(feature)) &&
        new Set(value.features).size === value.features.length;
}

const ACTION_FEATURE = Object.freeze({
    "route.build": "routing", "route.optimize": "googleOptimize",
    "shared.read": "permanentSync", "shared.write": "permanentSync",
    "shared.delete": "permanentSync", "shared.deleteAll": "permanentSync",
    "private.read": "permanentSync", "private.write": "permanentSync",
    "workbook.read": "workbook", "workbook.send": "workbook",
    "shared.export": "sharedExport",
});
const rejected = code => Object.assign(Error("Workspace entitlement does not authorize this operation."), { code });

function usage(state) {
    return {
        users: state.memberships.filter(member => member.status === "active").length,
        devices: (state.devices ?? []).filter(device => device.status === "approved").length,
    };
}

// Input must be a validated, consistent server-side workspace snapshot.
// This decision is not a reusable credential or a transactional write gate.
function requireCapacity(state, time, { addedUsers = 0, addedDevices = 0 } = {}) {
    const config = state.entitlements;
    if (!validEntitlements(config) || state.workspace.status !== "active" ||
        config.status !== "active" || !Number.isSafeInteger(time) || time < 0 || time >= config.expiresAt) {
        throw rejected("ENTITLEMENT_INACTIVE");
    }
    const current = usage(state);
    if (![addedUsers, addedDevices].every(n => n === 0 || n === 1) ||
        current.users + addedUsers > config.userAllowance || current.devices + addedDevices > config.deviceAllowance) {
        throw rejected("ENTITLEMENT_LIMIT");
    }
    return config;
}

function requireFeature(state, time, action) {
    const config = requireCapacity(state, time);
    if (!Object.hasOwn(ACTION_FEATURE, action) || !config.features.includes(ACTION_FEATURE[action]) ||
        (action === "route.optimize" && !config.features.includes("routing")) ||
        (action === "shared.export" && !config.features.includes("permanentSync"))) {
        throw rejected("ENTITLEMENT_FEATURE");
    }
}

module.exports = { FEATURES, MAX_USERS, MAX_DEVICES, validEntitlements, usage, requireCapacity, requireFeature };
