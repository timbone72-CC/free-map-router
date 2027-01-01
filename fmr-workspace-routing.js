(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceRouting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const origins = Object.freeze(["https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app",
        "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app"]);
    const operation = (kind, payload) => {
        const names = { activeRouteRead: "readActiveRoute", activeRouteCombinedRead: "readActiveRouteCombined", activeRouteIntent: "prepareActiveRoute",
            activeRouteSave: "saveActiveRoute", activeRouteRetire: "retireActiveRoute", sharedSync: payload === undefined ? "readSharedSync" : "saveSharedSync", corrections: payload === undefined ? "readCorrections" : "saveCorrections",
            manualWork: payload === undefined ? "readManualWork" : "saveManualWork",
            optimize: "optimize", workbookInbox: "inbox", routeOrder: "routeOrder", gigHandoff: "gigHandoff",
            backupRead: "readBackup", backupSave: "saveBackup", backupClear: "clearBackup" };
        if (!Object.hasOwn(names, kind) ||
            (["activeRouteIntent","activeRouteSave","activeRouteRetire","optimize","routeOrder","gigHandoff","backupSave","backupClear"].includes(kind) && payload === undefined) ||
            (["activeRouteRead","activeRouteCombinedRead","workbookInbox","backupRead"].includes(kind) && payload !== undefined)) throw Error("Unknown workspace operation.");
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
        SHARED_RECOVERY_REQUIRED: "A previous shared-data save needs server verification. Keep local work; do not clear it.",
        SHARED_RECORD_CHANGED: "Shared data changed during verification. Keep local work and review before retrying.",
        BACKUP_EXTERNAL_CHANGE: "The shared backup contents or verified version changed. Keep local work and contact the administrator.",
        BACKUP_STALE: "The backup changed. Review the latest backup before replacing it.",
        BACKUP_RECOVERY_REQUIRED: "The shared backup needs verification. Keep local work.",
        HANDOFF_PARTIAL: "The gig handoff may be saved; verify the route order before retrying.",
        HANDOFF_UNCONFIRMED: "The workbook send could not be confirmed. Verify before retrying.",
        HOME_BY_CONFLICT: "The route cannot meet the selected Home by time.",
        AUTH_RATE_LIMITED: "Too many requests. Try again later.",
    };
    const offlineMessages = Object.freeze({
        OFFLINE_LEASE_INVALID: "The offline authorization was invalid.",
        OFFLINE_SIGNATURE_INVALID: "The offline signature could not be verified.",
        OFFLINE_DEVICE_STORAGE_UNAVAILABLE: "This device's registration could not be read.",
        OFFLINE_CLOCK_BEHIND: "This device's clock is behind the server. Check automatic date and time.",
        OFFLINE_LEASE_EXPIRED: "The offline authorization has expired.",
        OFFLINE_DEVICE_MISMATCH: "The offline authorization does not match this device.",
        OFFLINE_STORAGE_UNAVAILABLE: "The browser could not save offline authorization.",
        OFFLINE_SCOPE_MISMATCH: "The offline authorization does not match this workspace.",
        OFFLINE_VERIFICATION_REQUIRED: "Offline verification failed."
    });
    const offlineCode = code => Object.hasOwn(offlineMessages,code) ? code : "OFFLINE_VERIFICATION_REQUIRED";
    const diagnosticCodes = new Set(["DEVICE_UNREGISTERED","DEVICE_PENDING","DEVICE_APPROVED","DEVICE_REVOKED","DEVICE_EXPIRED",
        "DEVICE_SETUP_REQUIRED","DEVICE_REQUIRED","IDENTITY_REQUIRED","SESSION_REQUIRED","REGISTERED_SIGN_IN_REQUIRED",
        "INSTALLATION_STORAGE_UNAVAILABLE","INSTALLATION_STORAGE_INVALID","AUTH_RATE_LIMITED","AUTH_UNAVAILABLE",
        "BUSINESS_DENIED","MANAGEMENT_DENIED","ENTITLEMENT_FEATURE","ENTITLEMENT_INACTIVE","ENTITLEMENT_LIMIT",
        "WORKSPACE_POLICY_STALE","CANDIDATE_DATA_DISABLED","OFFLINE_VERIFICATION_REQUIRED","APP_ENTRY_DENIED",
        "APP_SCOPE_CHANGED","APP_STARTUP_UNAVAILABLE","APP_UPDATE_REQUIRED","OFFLINE_STORAGE_UNAVAILABLE"]);
    function diagnosticCode(code) { return diagnosticCodes.has(code) ? code : "AUTH_UNAVAILABLE"; }
    async function disconnectedCode(controller, status) {
        if (status.installationRegistered === false) return "DEVICE_UNREGISTERED";
        if (status.installationRegistered !== true) return "SESSION_REQUIRED";
        if (typeof controller.inspectInstallation !== "function") return "REGISTERED_SIGN_IN_REQUIRED";
        try {
            const result = await controller.inspectInstallation();
            return ({ pending: "DEVICE_PENDING", approved: "DEVICE_APPROVED", revoked: "DEVICE_REVOKED",
                expired: "DEVICE_EXPIRED", bootstrap: "DEVICE_SETUP_REQUIRED", recovery: "DEVICE_SETUP_REQUIRED",
                codes: "DEVICE_SETUP_REQUIRED" })[result.stage] || "AUTH_UNAVAILABLE";
        } catch (e) {
            return e?.code === "IDENTITY_REQUIRED" ? "REGISTERED_SIGN_IN_REQUIRED" : diagnosticCode(e?.code);
        }
    }
    function createBridge({ controller, online, leaseStore = null, managed = false, routeTest=false, routeOwner=false, onUnavailable = () => {}, clock = Date.now } = {}) {
        let active = true, blocked = false, verified = false, expiresAt = 0, offlineExpiresAt = 0,
            renewAt = 0, queue = Promise.resolve(), checking = null, offlineLeaseUnavailable = false;
        if(routeTest&&routeOwner)throw Error("Conflicting route modes.");
        let syncScope = null, onlineVerifiedOnce = false, offlineDiagnostic = null, testUntil=null;
        // These are the existing server syncRead/syncWrite operations. A
        // read/write sequence must not hammer either lane during a 429.
        const syncOperations = new Set(["readSharedSync","saveSharedSync","readActiveRoute","readActiveRouteCombined",
            "prepareActiveRoute","saveActiveRoute","retireActiveRoute","readCorrections",
            "saveCorrections","readManualWork","saveManualWork","inbox"]);
        let syncBlockedUntil = 0;
        const syncRetryDelay = () => Math.max(0, syncBlockedUntil - clock());
        const rateError = () => Object.assign(Error(messages.AUTH_RATE_LIMITED),
            {code:"AUTH_RATE_LIMITED",statusCode:429,retryAfterSeconds:Math.max(1,Math.ceil(syncRetryDelay()/1000))});
        const sameScope = (a,b) => a && b && ["environment","workspaceId","subject","deviceId"].every(k=>a[k]===b[k]);
        const validScope = s => s && Object.keys(s).length===4 && s.environment==="candidate" &&
            ["workspaceId","subject","deviceId"].every(k=>typeof s[k]==="string"&&s[k].length>0);
        const listeners = new Set();
        const validTest=(until,scope)=>Number.isSafeInteger(until)&&until>clock()&&
            validScope(scope)&&scope.workspaceId==="frn-284-isolated-acceptance";
        const validOwner=scope=>validScope(scope)&&scope.workspaceId!=="frn-284-isolated-acceptance";
        const testValid=()=> (!routeTest||validTest(testUntil,syncScope))&&(!routeOwner||validOwner(syncScope));
        const isConnected = () => active && verified && online() && clock() < expiresAt && testValid();
        function publish() { for (const fn of listeners) { try { fn(isConnected()); } catch {} } }
        function suspend(code = "SESSION_REQUIRED") {
            if (!active || blocked) return false;
            blocked = true; verified = false; offlineExpiresAt = 0; syncScope = null; testUntil=null;
            try { leaseStore?.clear(); } catch {}
            publish(); onUnavailable(diagnosticCode(code));
            return true;
        }
        const canUseLocal = () => active && !blocked && testValid() && (isConnected() || !online() && clock() < offlineExpiresAt);
        async function offline() {
            verified = false; publish();
            if (!active || blocked) return false;
            // Connectivity may have returned while an offline event was
            // queued behind a business operation. Reverify, do not revoke.
            if (online()) return verify();
            if (!leaseStore || offlineLeaseUnavailable) { suspend("OFFLINE_VERIFICATION_REQUIRED"); return false; }
            try { offlineExpiresAt = await leaseStore.read() ?? 0; } catch { offlineExpiresAt = 0; }
            if (!active || blocked) return false;
            if (online()) return verify();
            const leaseScope = leaseStore?.scope?.();
            const leaseUntil=leaseStore?.activeRouteTestUntil?.()??null;
            if((leaseStore?.activeRouteEnabled?.()===true)!==routeOwner||
                (routeOwner&&(!validOwner(leaseScope)||!managed&&!onlineVerifiedOnce))){suspend("APP_SCOPE_CHANGED");return false;}
            if(routeOwner&&!syncScope)syncScope=Object.freeze({...leaseScope});
            if(routeTest?(!managed&&!onlineVerifiedOnce||!validTest(leaseUntil,leaseScope)||
                testUntil!==null&&testUntil!==leaseUntil):leaseUntil!==null){
                suspend("APP_SCOPE_CHANGED");return false;
            }
            if(routeTest){testUntil=leaseUntil;if(!syncScope)syncScope=Object.freeze({...leaseScope});}
            if (!canUseLocal()) { suspend("OFFLINE_VERIFICATION_REQUIRED"); return false; }
            if (syncScope && !sameScope(syncScope,leaseScope)) { suspend("APP_SCOPE_CHANGED"); return false; }
            if (!onlineVerifiedOnce) {
                if (managed&&!validScope(leaseScope)) { suspend("APP_SCOPE_CHANGED"); return false; }
                syncScope=managed?Object.freeze({...leaseScope}):null;
                onlineVerifiedOnce=true;
            }
            publish(); return true;
        }
        async function verify() {
            if (!active || blocked) return false;
            if (!online()) return offline();
            try {
                const status = await controller.status();
                if (!status.connected) {
                    // Denial is final for this document. Conceal the app, clear
                    // the lease and invalidate local/cloud authority BEFORE any
                    // asynchronous inspection. Inspection can only refine text.
                    const registered = status.installationRegistered;
                    const inspect = registered === true && typeof controller.inspectInstallation === "function";
                    const immediate = registered === false ? "DEVICE_UNREGISTERED" :
                        registered === true && !inspect ? "REGISTERED_SIGN_IN_REQUIRED" : "SESSION_REQUIRED";
                    if (!suspend(immediate)) return false;
                    if (inspect && active) {
                        const code = await disconnectedCode(controller, status);
                        if (active && code !== immediate) onUnavailable(diagnosticCode(code));
                    }
                    return false;
                }
                if (!Number.isSafeInteger(status.expiresAt) || status.expiresAt <= clock()) { suspend("SESSION_REQUIRED"); return false; }
                const entry = await controller.businessOperation(routeTest?"isolatedRouteTestEntry":"appEntry");
                if (entry.authorized !== true || !active || blocked) { suspend("APP_ENTRY_DENIED"); return false; }
                const nextScope=entry.sharedSyncScope??null;
                const nextUntil=entry.activeRouteTestUntil??null;
                if((entry.activeRouteEnabled===true)!==routeOwner||(routeOwner&&!validOwner(nextScope))){suspend("APP_SCOPE_CHANGED");return false;}
                if(routeTest?(!validTest(nextUntil,nextScope)||testUntil!==null&&testUntil!==nextUntil):nextUntil!==null){
                    suspend("APP_SCOPE_CHANGED");return false;
                }
                testUntil=nextUntil;
                if ((nextScope!==null&&!validScope(nextScope)) || (onlineVerifiedOnce&&((syncScope===null)!==(nextScope===null)||syncScope&&!sameScope(syncScope,nextScope)))) {
                    suspend("APP_SCOPE_CHANGED"); return false;
                }
                syncScope=nextScope===null?null:Object.freeze({...nextScope});
                if (leaseStore) {
                    try {
                        offlineExpiresAt = await leaseStore.save(entry.offlineLease);
                        if (!Number.isSafeInteger(offlineExpiresAt) || offlineExpiresAt <= clock())
                            throw Object.assign(Error("Offline lease expired."),{code:"OFFLINE_LEASE_EXPIRED"});
                        if(syncScope&&!sameScope(syncScope,leaseStore.scope?.()))throw Object.assign(Error("Offline scope mismatch."),{code:"OFFLINE_SCOPE_MISMATCH"});
                        if((leaseStore.activeRouteEnabled?.()===true)!==routeOwner||(leaseStore.activeRouteTestUntil?.()??null)!==testUntil)throw Object.assign(Error("Offline test scope mismatch."),{code:"OFFLINE_SCOPE_MISMATCH"});
                        offlineLeaseUnavailable = false;
                        offlineDiagnostic = null;
                    } catch (error) {
                        offlineDiagnostic = offlineCode(error?.code);
                        // A verified online owner session is not an offline lease.
                        // Discard any previous lease before permitting online-only work.
                        // If removal fails, the outer failure path still blocks entry.
                        offlineExpiresAt = 0;
                        offlineLeaseUnavailable = true;
                        try { leaseStore.clear(); } catch { suspend("OFFLINE_STORAGE_UNAVAILABLE"); return false; }
                    }
                }
                if((routeTest||routeOwner)&&(!leaseStore||offlineLeaseUnavailable)){suspend("OFFLINE_VERIFICATION_REQUIRED");return false;}
                if (!active || blocked) { try { leaseStore?.clear(); } catch {} return false; }
                if (!online()) return offline();
                const time = clock();
                expiresAt = status.expiresAt;
                const deadline = leaseStore && !offlineLeaseUnavailable ? Math.min(expiresAt, offlineExpiresAt) : expiresAt;
                if (!Number.isSafeInteger(deadline) || deadline <= time) { suspend(); return false; }
                // Renew halfway through short leases, at most five minutes
                // before long ones expire. No OAuth interaction is involved.
                renewAt = deadline - Math.min(300000, Math.floor((deadline - time) / 2));
                if (offlineLeaseUnavailable) renewAt = Math.min(renewAt, time + 300000);
                onlineVerifiedOnce = true; verified = true; publish(); return true;
            } catch (e) {
                // Explicit server denial never falls back to offline. Only an
                // actually offline network failure can use an existing lease.
                if (!online() && !e?.statusCode && leaseStore) return offline();
                suspend(diagnosticCode(e?.code)); return false;
            }
        }
        function enqueue(fn) {
            const next = queue.catch(() => {}).then(fn); queue = next; return next;
        }
        function check(force = false) {
            if (!active || blocked) return Promise.resolve(false);
            if (checking) return checking;
            if (!force && online() && isConnected() && clock() < renewAt) return Promise.resolve(true);
            checking = enqueue(() => online() ? verify() : offline()).finally(() => { checking = null; });
            return checking;
        }
        function request(kind, payload) {
            const name = operation(kind, payload);
            const input = payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
            return enqueue(async () => {
                if (!isConnected()) {
                    if (!online()) {
                        const available = await offline();
                        if (available && !online()) throw Object.assign(Error("Offline. Saved work stays on this device."), { code: "OFFLINE" });
                    } else if (active && !blocked) await verify();
                    if (!isConnected()) {
                        suspend(); throw Object.assign(Error(messages.SESSION_REQUIRED), { code: "SESSION_REQUIRED" });
                    }
                } else if (clock() >= renewAt) {
                    await verify();
                }
                // A renewal may succeed with an offline lease after the
                // network drops. That is local authority, never cloud authority.
                if (!isConnected()) {
                    if (!online() && canUseLocal()) throw Object.assign(Error("Offline. Saved work stays on this device."), { code: "OFFLINE" });
                    suspend(); throw Object.assign(Error(messages.SESSION_REQUIRED), { code: "SESSION_REQUIRED" });
                }
                const sync = syncOperations.has(name);
                if (sync && syncRetryDelay() > 0) throw rateError();
                try { return await controller.businessOperation(name, input); }
                catch (e) {
                    if (sync && e?.code === "AUTH_RATE_LIMITED" && e.statusCode === 429) {
                        const seconds=Number.isSafeInteger(e.retryAfterSeconds)&&e.retryAfterSeconds>0&&e.retryAfterSeconds<=900
                            ?e.retryAfterSeconds:60;
                        syncBlockedUntil=Math.max(syncBlockedUntil,clock()+seconds*1000);
                        throw rateError();
                    }
                    if (["SESSION_REQUIRED","IDENTITY_REQUIRED","DEVICE_REQUIRED","ENTITLEMENT_INACTIVE"].includes(e?.code)) suspend(e.code);
                    throw Object.assign(Error(Object.hasOwn(messages, e?.code) ? messages[e.code] :
                        "Operation could not be confirmed. Keep local work and verify before retrying."), { code: e?.code, statusCode: e?.statusCode });
                }
            });
        }
        function dispose() { active = false; verified = false; listeners.clear(); controller.dispose(); }
        return Object.freeze({ request, isConnected, subscribe(fn) { listeners.add(fn); fn(isConnected()); return () => listeners.delete(fn); },
            verify: () => check(true), offline: () => check(true), maintain: () => check(), canUseLocal, syncRetryDelay,
            offlineLeaseUnavailable: () => offlineLeaseUnavailable,
            offlineLeaseDiagnostic: () => offlineDiagnostic,
            sharedScope: () => canUseLocal() ? (isConnected()?syncScope:leaseStore?.scope?.()??null) : null,
            activeRouteTestEnabled:()=>routeTest&&canUseLocal()&&testValid(),
            activeRouteEnabled:()=>routeOwner&&canUseLocal()&&testValid(), suspend, dispose });
    }
    async function prepare(root, onUnavailable) {
        const publicKey = root.document.querySelector('meta[name="fmr-offline-public-key"]')?.content;
        const routeOwner=root.document.querySelector('meta[name="fmr-owner-active-route"]')?.content==="enabled";
        const routeTest=root.document.querySelector('meta[name="fmr-isolated-route-test"]')?.content==="frn-284-isolated-acceptance";
        const worker = root.navigator.serviceWorker?.controller;
        const origin = root.location.origin;
        const workerUrl = origin + "/fmr-workspace-offline-worker.js";
        const unavailable = code => { onUnavailable(diagnosticCode(code)); return false; };
        if (!origins.includes(origin) || root.location.pathname !== "/app" ||
            !root.FMRConnectionUI || !root.FMRWorkspaceBrowser) return unavailable("APP_STARTUP_UNAVAILABLE");
        if (worker && (!publicKey || worker.scriptURL !== workerUrl)) return unavailable("APP_UPDATE_REQUIRED");
        if (!publicKey && root.navigator.onLine === false) return unavailable("OFFLINE_VERIFICATION_REQUIRED");
        let controller, bridge;
        try {
            const api = root.FMRWorkspaceBrowser, adapters = root.FMRConnectionUI;
            const vault = api.createInstallationVault(root.indexedDB);
            const leaseStore = publicKey ? root.FMRWorkspaceOffline.createLeaseStore({ storage: root.localStorage,
                vault, crypto: root.crypto, origin, publicKey }) : null;
            controller = api.createWorkspaceBrowserAuth({ origin, fetchImpl: root.fetch.bind(root),
                vault, locks: root.navigator.locks,
                navigate: url => root.location.assign(url),
                passkeys: api.createNativePasskeys({ credentials: root.navigator.credentials,
                    PublicKeyCredential: root.PublicKeyCredential, hostname: root.location.hostname }) });
            bridge = createBridge({ controller, online: () => root.navigator.onLine !== false, leaseStore, managed:root.localStorage.getItem("fmr_shared_sync_managed_v1")!==null, routeTest, routeOwner, onUnavailable });
            if (!await bridge.verify()) { bridge.dispose(); return false; }
            root.FMRRouteConnection = Object.freeze({ request: bridge.request, isConnected: bridge.isConnected, subscribe: bridge.subscribe,
                canUseLocal: bridge.canUseLocal, syncRetryDelay: bridge.syncRetryDelay, sharedScope: bridge.sharedScope, activeRouteTestEnabled:bridge.activeRouteTestEnabled, activeRouteEnabled:bridge.activeRouteEnabled, suspend: bridge.suspend });
            root.FMRPermanentRecords = adapters.createPermanentRecords({ request: bridge.request, crypto: root.crypto });
            root.FMRWorkbookHandoff = adapters.createWorkbookHandoff({ request: bridge.request });
            root.FMRRollingBackupConnection = adapters.createRollingBackupConnection({ request: bridge.request, crypto: root.crypto });
            const status = root.document.getElementById("fmrWorkspaceRouteStatus");
            const display = () => { if (status) status.textContent = bridge.isConnected() ?
                (bridge.offlineLeaseUnavailable() ? "Connected — online work only; offline authorization unavailable. " +
                    offlineMessages[bridge.offlineLeaseDiagnostic()] + " (" + bridge.offlineLeaseDiagnostic() + ")" :
                    "Connected — routine work uses this approved device.") : "Offline — local work only."; };
            bridge.subscribe(display);
            if (leaseStore && bridge.isConnected() && !bridge.offlineLeaseUnavailable() && root.navigator.serviceWorker) {
                void root.navigator.serviceWorker.register("/fmr-workspace-offline-worker.js", {
                    scope: "/app", updateViaCache: "none" }).catch(() => {});
            }
            root.addEventListener("offline", () => void bridge.offline());
            root.addEventListener("online", () => void bridge.verify());
            root.addEventListener("storage", event => {
                if (event.key === root.FMRWorkspaceOffline?.KEY && event.newValue === null) bridge.suspend();
            });
            const timer = root.setInterval(() => { void bridge.maintain(); }, 15000);
            root.addEventListener("pagehide", () => { root.clearInterval(timer); bridge.dispose(); }, { once: true });
            root.document.addEventListener("visibilitychange", () => {
                if (root.document.visibilityState === "visible") void bridge.verify();
            });
            return true;
        } catch (e) { if (bridge) bridge.dispose(); else controller?.dispose(); return unavailable(e?.code || "APP_STARTUP_UNAVAILABLE"); }
    }
    return Object.freeze({ prepare, createBridge, disconnectedCode });
});
