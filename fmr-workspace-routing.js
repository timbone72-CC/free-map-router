(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceRouting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const origin = "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app";
    const operation = (kind, payload) => {
        const names = { corrections: payload === undefined ? "readCorrections" : "saveCorrections",
            manualWork: payload === undefined ? "readManualWork" : "saveManualWork",
            optimize: "optimize", workbookInbox: "inbox", routeOrder: "routeOrder", gigHandoff: "gigHandoff",
            backupRead: "readBackup", backupSave: "saveBackup", backupClear: "clearBackup" };
        if (!Object.hasOwn(names, kind) ||
            (["optimize","routeOrder","gigHandoff","backupSave","backupClear"].includes(kind) && payload === undefined) ||
            (["workbookInbox","backupRead"].includes(kind) && payload !== undefined)) throw Error("Unknown workspace operation.");
        return names[kind];
    };
    const messages = {
        SESSION_REQUIRED: "Open the workspace account to reconnect. Saved work is kept.",
        BUSINESS_DENIED: "This device is not authorized for this operation.",
        MANAGEMENT_DENIED: "This operation is not authorized.",
        WORKSPACE_POLICY_STALE: "Workspace permissions changed. Review before retrying.",
        ENTITLEMENT_FEATURE: "This feature is not enabled for the workspace.",
        ENTITLEMENT_INACTIVE: "Workspace access is inactive.",
        CANDIDATE_DATA_DISABLED: "This operation is not enabled on the candidate.",
        DRIVE_SAVE_STALE: "The shared record changed. Reload and review before saving again.",
        DRIVE_SAVE_RECOVERY_REQUIRED: "A previous save needs verification. Keep local work.",
        BACKUP_STALE: "The backup changed. Review the latest backup before replacing it.",
        BACKUP_RECOVERY_REQUIRED: "The shared backup needs verification. Keep local work.",
        HANDOFF_PARTIAL: "The gig handoff may be saved; verify the route order before retrying.",
        HANDOFF_UNCONFIRMED: "The workbook send could not be confirmed. Verify before retrying.",
        HOME_BY_CONFLICT: "The route cannot meet the selected Home by time.",
        AUTH_RATE_LIMITED: "Too many requests. Try again later.",
    };
    function createBridge({ controller, online, onUnavailable = () => {}, clock = Date.now } = {}) {
        let active = true, verified = false, expiresAt = 0, queue = Promise.resolve();
        const listeners = new Set();
        const isConnected = () => active && verified && online() && clock() < expiresAt;
        function publish() { for (const fn of listeners) { try { fn(isConnected()); } catch {} } }
        function suspend() {
            if (!active) return;
            verified = false; publish(); onUnavailable();
        }
        async function verify() {
            if (!active || !online()) return false;
            try {
                const status = await controller.status();
                if (!status.connected || !Number.isSafeInteger(status.expiresAt) || status.expiresAt <= clock() ||
                    (await controller.businessOperation("appEntry")).authorized !== true || !active || !online()) {
                    suspend(); return false;
                }
                verified = true; expiresAt = status.expiresAt; publish(); return true;
            } catch { suspend(); return false; }
        }
        function enqueue(fn) {
            const next = queue.catch(() => {}).then(fn); queue = next; return next;
        }
        function request(kind, payload) {
            const name = operation(kind, payload);
            const input = payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
            return enqueue(async () => {
                if (!isConnected()) { suspend(); throw Object.assign(Error(messages.SESSION_REQUIRED), { code: "SESSION_REQUIRED" }); }
                try { return await controller.businessOperation(name, input); }
                catch (e) {
                    if (["SESSION_REQUIRED","IDENTITY_REQUIRED","DEVICE_REQUIRED","ENTITLEMENT_INACTIVE"].includes(e?.code)) suspend();
                    throw Object.assign(Error(Object.hasOwn(messages, e?.code) ? messages[e.code] :
                        "Operation could not be confirmed. Keep local work and verify before retrying."), { code: e?.code, statusCode: e?.statusCode });
                }
            });
        }
        function dispose() { active = false; verified = false; listeners.clear(); controller.dispose(); }
        return Object.freeze({ request, isConnected, subscribe(fn) { listeners.add(fn); fn(isConnected()); return () => listeners.delete(fn); },
            verify: () => enqueue(verify), suspend, dispose });
    }
    async function prepare(root, onUnavailable) {
        if (root.location.origin !== origin || root.location.pathname !== "/app" || root.navigator.onLine === false ||
            root.navigator.serviceWorker?.controller || !root.FMRConnectionUI || !root.FMRWorkspaceBrowser) return false;
        let controller, bridge;
        try {
            const api = root.FMRWorkspaceBrowser, adapters = root.FMRConnectionUI;
            controller = api.createWorkspaceBrowserAuth({ origin, fetchImpl: root.fetch.bind(root),
                vault: api.createInstallationVault(root.indexedDB), locks: root.navigator.locks,
                navigate: url => root.location.assign(url),
                passkeys: api.createNativePasskeys({ credentials: root.navigator.credentials,
                    PublicKeyCredential: root.PublicKeyCredential, hostname: root.location.hostname }) });
            bridge = createBridge({ controller, online: () => root.navigator.onLine !== false, onUnavailable });
            if (!await bridge.verify()) { bridge.dispose(); return false; }
            root.FMRRouteConnection = Object.freeze({ request: bridge.request, isConnected: bridge.isConnected, subscribe: bridge.subscribe });
            root.FMRPermanentRecords = adapters.createPermanentRecords({ request: bridge.request, crypto: root.crypto });
            root.FMRWorkbookHandoff = adapters.createWorkbookHandoff({ request: bridge.request });
            root.FMRRollingBackupConnection = adapters.createRollingBackupConnection({ request: bridge.request, crypto: root.crypto });
            const status = root.document.getElementById("fmrWorkspaceRouteStatus");
            if (status) status.textContent = "Connected — routine work uses this approved device.";
            // No offline lease is issued in this stage. A lost connection
            // conceals the app without deleting any local work.
            root.addEventListener("offline", bridge.suspend);
            root.addEventListener("pagehide", bridge.dispose, { once: true });
            root.document.addEventListener("visibilitychange", () => {
                if (root.document.visibilityState === "visible" && bridge.isConnected()) void bridge.verify();
                else if (root.document.visibilityState === "visible") bridge.suspend();
            });
            return true;
        } catch { if (bridge) bridge.dispose(); else controller?.dispose(); return false; }
    }
    return Object.freeze({ prepare, createBridge });
});
