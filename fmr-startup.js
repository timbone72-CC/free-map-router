(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else api.mount(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const LOCK = "fmr-device-recovery-storage-v1";
    const MARKER = "fmr_device_recovery_pending_v1";
    const RECOVERY_HASH = "#device-recovery";
    const SHARED_RESTORE_HASH = "#shared-backup-restore";
    const DEPENDENCIES = Object.freeze([
        "contract.js", "gig-contract.js", "work-item-planning.js",
        "manual-work-library.js", "route-plan.js", "route-history.js", "fmr-device-recovery.js",
    ]);
    // Activation requires separate reviewed authorization.
    const ACTIVE_ROUTE_SYNC_ENABLED = false;
    const hold = () => new Promise(() => {});
    // All new-origin documents retain an exclusive lock until destroyed.
    // Shared restore and device recovery must not coexist with a writing tab.
    async function coordinate({ locks, storage, recovery, start, recover, unavailable, failed, retain = hold }) {
        if (!locks?.request) {
            unavailable("This browser does not support safe device recovery. Update the browser before using this hosting address.");
            return;
        }
        const run = async (mode, action) => locks.request(LOCK, { mode, ifAvailable: true }, async lock => {
            if (!lock) {
                unavailable("Close other Free Map Router tabs on this hosting address, then retry.");
                return;
            }
            let held=true;
            try {
                try {
                    await action(()=>held);
                } catch (error) {
                    failed(error);
                }
                // Retain the existing exclusive startup lock.
                await retain();
            } finally {
                held=false;
            }
        });
        try {
            await run("exclusive", ownsStorage =>
                recovery ? recover(true,ownsStorage) :
                storage.getItem(MARKER) !== null
                    ? recover(false,ownsStorage) : start(ownsStorage));
        } catch (error) {
            failed(error);
        }
    }
    function workspaceDiagnostic(code) {
        const account = (message, action) => ({ message, action, account: true });
        const retry = message => ({ message, action: "Retry verification", account: false });
        const rows = {
            DEVICE_UNREGISTERED: account("This browser has no device registration. Sign in and register this device.", "Register device"),
            DEVICE_PENDING: account("Device registration is waiting for administrator approval.", "Check approval"),
            DEVICE_APPROVED: account("Device approved. Connect this device to continue.", "Connect device"),
            DEVICE_REVOKED: account("Device access was revoked. Contact your administrator.", "View workspace account"),
            DEVICE_EXPIRED: account("Device registration expired. Contact your administrator.", "View workspace account"),
            DEVICE_SETUP_REQUIRED: account("Device setup is incomplete. Finish setup in the workspace.", "Continue setup"),
            DEVICE_REQUIRED: account("The device credential was not accepted. Check device status before registering again.", "Check device status"),
            REGISTERED_SIGN_IN_REQUIRED: account("This browser has a device registration. Google verification is required to check its current status.", "Sign in to check device"),
            IDENTITY_REQUIRED: account("Google verification is required.", "Sign in"),
            SESSION_REQUIRED: account("The workspace session is no longer verified.", "Reconnect device"),
            APP_UPDATE_REQUIRED: account("An older app version is preventing verification. Open the workspace to update.", "Open workspace account"),
            INSTALLATION_STORAGE_UNAVAILABLE: retry("Browser device storage is unavailable. Do not register again or clear site data."),
            INSTALLATION_STORAGE_INVALID: retry("The stored device credential is invalid. Contact your administrator before registering again."),
            OFFLINE_VERIFICATION_REQUIRED: retry("Offline access is unavailable. Connect to the internet to verify this device."),
            OFFLINE_STORAGE_UNAVAILABLE: retry("Offline authorization storage could not be verified."),
            AUTH_RATE_LIMITED: retry("Too many verification requests. Try again later."),
            BUSINESS_DENIED: retry("The workspace denied routing access. Check permissions with your administrator."),
            MANAGEMENT_DENIED: retry("The workspace denied this operation."),
            ENTITLEMENT_FEATURE: retry("Routing or required workspace access is not enabled."),
            ENTITLEMENT_INACTIVE: retry("Workspace access is inactive. Contact your administrator."),
            ENTITLEMENT_LIMIT: retry("The workspace has reached an access limit. Contact your administrator."),
            WORKSPACE_POLICY_STALE: retry("Workspace permissions changed. Verify again."),
            CANDIDATE_DATA_DISABLED: retry("Routing access is not enabled in this environment."),
            APP_ENTRY_DENIED: retry("The server did not authorize entry to FNR."),
            APP_SCOPE_CHANGED: retry("Workspace access changed. Reload to verify the current workspace."),
            APP_STARTUP_UNAVAILABLE: retry("The application could not initialize its secure connection."),
            AUTH_UNAVAILABLE: retry("Device verification could not be completed. Try again.")
        };
        const key = Object.hasOwn(rows, code) ? code : "AUTH_UNAVAILABLE";
        return { ...rows[key], code: key };
    }
    function mount(root) {
        const doc = root.document;
        const panel = doc.getElementById("fmrStartupPanel");
        if (!panel) return;
        const status = doc.getElementById("fmrStartupStatus");
        const retry = doc.getElementById("fmrStartupRetry");
        const main = doc.querySelector("main");
        const header = doc.querySelector("header");
        const registered=[
            ...doc.querySelectorAll("script[data-fmr-src]")
        ];
        const sources=registered
            .filter(el=>el.dataset.fmrActiveRoute!=="true")
            .map(el=>el.dataset.fmrSrc);
        const activeRouteSources=registered
            .filter(el=>el.dataset.fmrActiveRoute==="true")
            .map(el=>el.dataset.fmrSrc);
        const workspaceRouting = root.FMRWorkspaceRouting;
        const ownerShell=doc.querySelector('meta[name="fmr-owner-active-route"]')?.content==="enabled";
        const testShell=doc.querySelector('meta[name="fmr-isolated-route-test"]')?.content==="frn-284-isolated-acceptance";
        function routeEnabled(){
            if(ACTIVE_ROUTE_SYNC_ENABLED===true)return true;
            if(!testShell&&!ownerShell)return false;
            const connection=root.FMRRouteConnection;
            if(ownerShell){
                if(testShell||!workspaceRouting||connection?.activeRouteEnabled?.()!==true||
                    !connection.sharedScope?.()||connection.sharedScope().workspaceId==="frn-284-isolated-acceptance")
                    throw Error("Owner route authorization unavailable.");
                return true;
            }
            if(!workspaceRouting||connection?.activeRouteTestEnabled?.()!==true||
                connection.sharedScope?.()?.workspaceId!=="frn-284-isolated-acceptance")
                throw Error("Isolated route test authorization unavailable.");
            return true;
        }
        const loaded = new Set();
        const readyCallbacks = [];
        let failedScript = false, workspaceBlocked = false;
        const recovery = root.location.hash === RECOVERY_HASH;
        const sharedRestore = root.location.hash === SHARED_RESTORE_HASH;
        function reloadNormal() {
            root.history.replaceState(null, "", root.location.pathname + root.location.search);
            root.location.reload();
        }
        function blocked(message) {
            status.textContent = message;
            retry.hidden = false; retry.style.removeProperty("display");
            retry.textContent = "Retry";
            retry.onclick = () => root.location.reload();
        }
        function conceal() {
            for (const el of [header, main]) { el.hidden = true; el.inert = true; el.style.display = "none"; }
            panel.hidden = false; panel.style.removeProperty("display");
        }
        conceal();
        let storageOwner=()=>false,preparedRoute=null;
        root.FMRStartup = Object.freeze({
            ownsStorage:()=>storageOwner(),
            async prepareActiveRoute(addressController,onState){
                if(!routeEnabled())return null;

                if(!workspaceRouting||!storageOwner()||
                    activeRouteSources.length!==10)
                    throw Error("Active route startup unavailable.");

                for(const src of activeRouteSources)await load(src);

                return root.FMRActiveRouteRuntime.createConfiguredUnified({
                    root,addressController,enabled:true,onState,prepared:preparedRoute
                });
            },
            onReady(fn) { readyCallbacks.push(fn); },
            enterSharedRestore() {
                conceal();
                root.history.replaceState(null, "", root.location.pathname + root.location.search + SHARED_RESTORE_HASH);
                root.location.reload();
            },
            enterRecovery() {
                if (!root.confirm("Finish any pending saves, close other FMR tabs on this hosting address, then open device recovery?")) return;
                conceal();
                root.history.replaceState(null, "", root.location.pathname + root.location.search + RECOVERY_HASH);
                root.location.reload();
            },
        });
        async function load(src) {
            if (loaded.has(src)) return;
            if (!/^[a-z0-9/-]+\.js\?v=[A-Za-z0-9._-]+$/.test(src)) throw Error("Invalid startup script.");
            await new Promise((resolve, reject) => {
                const script = doc.createElement("script");
                script.src = src;
                script.async = false;
                script.onload = resolve;
                script.onerror = () => reject(Error("Application script unavailable."));
                doc.head.appendChild(script);
            });
            if (failedScript) throw Error("Application script failed.");
            loaded.add(src);
        }
        async function loadRecovery() {
            for (const name of DEPENDENCIES) {
                const src = sources.find(s => s.split("?")[0] === name);
                if (!src) throw Error("Recovery dependency missing.");
                await load(src);
            }
            if (!root.FMRDeviceRecovery || root.FMRDeviceRecovery.MARKER !== MARKER) throw Error("Recovery module unavailable.");
            return root.FMRDeviceRecovery;
        }
        function reveal() {
            if (workspaceBlocked) return;
            panel.hidden = true; panel.style.display = "none";
            for (const el of [header, main]) { el.hidden = false; el.inert = false; el.style.removeProperty("display"); }
        }
        async function prepareRouteStorage(){
            if(!routeEnabled()||!workspaceRouting)return null;
            if(preparedRoute)return preparedRoute;
            const queue=sources.find(s=>s.startsWith("fmr-shared-sync-queue.js?"));
            const gate=activeRouteSources.find(s=>s.startsWith("fmr-local-work-writer-gate.js?"));
            if(!queue||!gate||!storageOwner())throw Error("Route recovery storage unavailable.");
            await load(queue);
            await load(gate);
            preparedRoute=await root.FMRLocalWorkWriterGuard.prepareLocalWriter(root);
            root.FMRLocalWorkWriterGate=preparedRoute.gate;
            return preparedRoute;
        }
        async function start() {
            const captureError = () => { failedScript = true; };
            root.addEventListener("error", captureError);
            try {
                await prepareRouteStorage();
                for (const src of sources) await load(src);
                for (const fn of readyCallbacks) fn();
                if (failedScript) throw Error("Application initialization failed.");
            } finally {
                root.removeEventListener("error", captureError);
            }
            // Register only from unified hosting, after successful local startup.
            // A registration failure must never prevent use of saved work.
            if (!workspaceRouting && root.navigator.serviceWorker && root.navigator.onLine !== false) {
                void root.navigator.serviceWorker.register("/fmr-offline-worker.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
            }
            // Update App is network-only for the refresh, not future reopens.
            if (root.location.search && /^\?update=\d{1,16}$/.test(root.location.search)) {
                root.history.replaceState(null, "", root.location.pathname + root.location.hash);
            }
            if (workspaceRouting) {
                if (!root.FMRSharedSyncUI) throw Error("Shared sync startup unavailable.");
                if (!await root.FMRSharedSyncUI.mount(root,{blocked,opened:reveal})) return;
            }
            reveal();
        }
        async function recover(manual) {
            const api = await loadRecovery();
            const rolledBack = api.rollback(root.localStorage);
            if (!manual) {
                status.textContent = "Interrupted restore rolled back. Open Free Map Router to verify your saved work.";
                retry.hidden = false; retry.style.removeProperty("display");
                retry.textContent = "Open Field Route Navigator";
                retry.onclick = reloadNormal;
                return;
            }
            const section = doc.getElementById("fmrLocalBackup");
            const input = doc.getElementById("backupFile");
            const restore = doc.getElementById("restoreBackup");
            const download = doc.getElementById("downloadBackup");
            const choice = doc.getElementById("fmrDeviceRecoveryChoice");
            const detail = doc.getElementById("backupStatus");
            panel.appendChild(section);
            download.hidden = true; download.style.display = "none";
            choice.hidden = true; choice.style.display = "none";
            status.textContent = (rolledBack ? "Interrupted restore rolled back. " : "") +
                "Restore the recovery file for this device. The existing site and Google Drive are not changed.";
            detail.textContent = "Select the device recovery JSON file, not the shared Drive backup.";
            retry.hidden = false; retry.style.removeProperty("display");
            retry.textContent = "Cancel and open app";
            retry.onclick = reloadNormal;
            restore.addEventListener("click", () => input.click());
            let busy = false, finished = false;
            input.addEventListener("change", async () => {
                const file = input.files?.[0];
                if (!file || busy || finished) return;
                busy = true;
                restore.disabled = true;
                retry.disabled = true;
                try {
                    if (file.size > api.MAX_BYTES) throw Error("Device recovery file is too large.");
                    const text = await file.text();
                    const info = api.inspect(text);
                    const when = new Date(info.createdAt).toLocaleString();
                    if (!root.confirm("Restore " + info.deviceLabel + " (" + when + ") to this browser? This replaces its saved addresses, routes, gigs, library, Home and applicable preferences. Other devices and Drive are unchanged.")) return;
                    const result = api.restore(root.localStorage, text, { confirmed: true });
                    finished = true;
                    detail.textContent = "Restored " + result.addressCount + " saved addresses and device recovery data. Keep the original file and old site until verified.";
                    retry.textContent = "Open Field Route Navigator";
                } catch (error) {
                    detail.textContent = error?.message || "Device recovery failed.";
                    if (root.localStorage.getItem(MARKER) !== null) {
                        finished = true;
                        retry.textContent = "Retry interrupted recovery";
                        retry.onclick = () => root.location.reload();
                    }
                } finally {
                    input.value = "";
                    busy = false;
                    restore.disabled = finished;
                    retry.disabled = false;
                }
            });
        }
        async function recoverShared() {
            const api = await loadRecovery();
            status.textContent = "Verifying the reviewed shared backup before restoring…";
            retry.hidden = true;
            try {
                if (api.rollback(root.localStorage)) throw Error("Interrupted restore rolled back. Review the shared backup again.");
                for (const name of ["backup.js", "fmr-rolling-backup-ui.js", ...(api.sharedManaged(root.localStorage)
                    ? ["fmr-shared-sync-queue.js","fmr-shared-address-sync.js","fmr-shared-sync-ui.js"] : [])]) {
                    const src = sources.find(s => s.split("?")[0] === name);
                    if (!src) throw Error("Shared restore dependency missing.");
                    await load(src);
                }
                const rolling = root.FMRRollingBackupUI;
                if (!rolling || rolling.HASH !== SHARED_RESTORE_HASH) throw Error("Shared restore unavailable.");
                await rolling.applyReviewedRestore({
                    storage: root.localStorage, sessionStorage: root.sessionStorage, crypto: root.crypto,
                    // The authenticated startup composition supplies this
                    // scoped verifier; without it managed restore fails closed.
                    verifyPermanent: api.sharedManaged(root.localStorage) ? root.FMRSharedSyncUI.restoreVerifier(root) : undefined,
                    async read() {
                        if (workspaceRouting) return root.FMRRouteConnection.request("backupRead");
                        const response = await root.fetch("/api/drive/backup", {
                            credentials: "same-origin", cache: "no-store", redirect: "error",
                            signal: AbortSignal.timeout(30000),
                        });
                        if (!response.ok) throw Error("Shared backup is unavailable. Check the Google connection and review again.");
                        return response.json();
                    },
                });
                status.textContent = "Shared backup restored. Opening Free Map Router…";
                reloadNormal();
            } catch (error) {
                try { root.sessionStorage.removeItem("fmr_shared_restore_review_v1"); } catch {}
                status.textContent = error?.message || "Shared restore was not confirmed. Keep local work and review again.";
                retry.hidden = false; retry.style.removeProperty("display");
                retry.textContent = "Open Free Map Router";
                retry.onclick = reloadNormal;
            }
        }
        // Do not resume a frozen document's stale in-memory state on navigation back.
        root.addEventListener("pagehide", event => { if (event.persisted) conceal(); });
        root.addEventListener("pageshow", event => { if (event.persisted) { conceal(); root.location.reload(); } });
        async function gated(action) {
            if (root.location.pathname === "/app" && !workspaceRouting) {
                conceal(); blocked("Workspace startup is unavailable. Saved work was not changed."); return;
            }
            if (workspaceRouting) {
                let diagnosed = false;
                const report = code => {
                    diagnosed = true; workspaceBlocked = true; conceal();
                    const result = workspaceDiagnostic(code);
                    blocked(result.message + " Saved work is kept. (" + result.code + ")");
                    retry.textContent = result.action;
                    retry.onclick = result.account ? () => root.location.assign("/") : () => root.location.reload();
                };
                if (!await workspaceRouting.prepare(root, report)) {
                    if (!diagnosed) report("APP_STARTUP_UNAVAILABLE");
                    return;
                }
            }
            await action();
        }
        try {
            void coordinate({
                locks: root.navigator.locks, storage: root.localStorage, recovery: recovery || sharedRestore,
                start: ownsStorage=>{
                    storageOwner=ownsStorage;
                    return gated(start);
                },
                recover: (manual,ownsStorage) => {
                    storageOwner=ownsStorage;
                    return gated(async() => {
                        if (workspaceRouting && root.navigator.onLine === false) {
                            blocked("Connect online to restore a backup. Saved work is unchanged."); return;
                        }
                        const prepared=await prepareRouteStorage();
                        if(prepared){
                            try{
                                await root.FMRLocalWorkWriterGuard.verifyRestoreBoundary(prepared);
                            }catch{
                                blocked("Route or gig synchronization needs recovery before restoring a backup. Open the app and review synchronization. Saved work is kept.");
                                retry.textContent="Open Field Route Navigator";
                                retry.onclick=reloadNormal;
                                return;
                            }
                        }
                        return sharedRestore ? recoverShared() : recover(manual);
                    });
                },
                unavailable: blocked,
                failed(error) {
                    if(error?.name==="QuotaExceededError"||error?.code==="SYNC_STORAGE_QUOTA")
                        blocked("Browser storage capacity is exhausted. Saved data was not cleared. Do not clear site data. Keep your recovery file and contact the administrator if retry fails.");
                    else if(error?.name==="SecurityError"||error?.code==="SYNC_STORAGE_UNAVAILABLE")
                        blocked("Browser storage is unavailable. Do not clear it. Retry when storage is available.");
                    else blocked("Startup or recovery could not finish. Saved data was not cleared. Retry; if the problem remains, keep the original recovery file and contact the administrator.");
                },
            });
        } catch {
            blocked("Browser storage is unavailable. Do not clear it. Retry after allowing browser storage.");
        }
    }
    return Object.freeze({ LOCK, MARKER, RECOVERY_HASH, DEPENDENCIES, coordinate, workspaceDiagnostic, mount });
});
