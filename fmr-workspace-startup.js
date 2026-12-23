(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else api.mount(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const callback = "#workspace-identity=VERIFIED";
    async function mount(root) {
        const doc = root.document, status = doc.getElementById("workspaceStartupStatus"),
            connection = doc.getElementById("workspaceConnection"), management = doc.getElementById("workspaceManagement");
        if (!status || !connection || !management) return;
        const openApp = doc.getElementById("workspaceOpenApp");
        if (openApp) openApp.hidden = true;
        if (!["https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app",
            "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app"].includes(root.location.origin)) {
            status.textContent = "This workspace connection is not available on this address."; return;
        }
        // Hard reload can be uncontrolled while an older root worker remains
        // registered. Detect that registration too, before any sign-in.
        const sw = root.navigator.serviceWorker, legacyURL = root.location.origin + "/fmr-offline-worker.js";
        let registration;
        try { if (sw?.getRegistration) registration = await sw.getRegistration(root.location.origin + "/"); }
        catch { status.textContent = "Could not check the older offline application. Reload before connecting."; return; }
        const workers = registration ? [registration.active, registration.waiting, registration.installing].filter(Boolean) : [];
        if (sw?.controller || registration) {
            status.textContent = "An older offline application must be updated before connecting.";
            const known = (!sw?.controller || sw.controller.scriptURL === legacyURL) &&
                (!registration || registration.scope === root.location.origin + "/" &&
                    workers.length > 0 && workers.every(w => w.scriptURL === legacyURL));
            if (!known || typeof doc.createElement !== "function") return;
            const updateButton = doc.createElement("button");
            updateButton.type = "button"; updateButton.className = "btn btnSmall";
            updateButton.textContent = "Update App (keep saved work)";
            connection.append(updateButton);
            updateButton.addEventListener("click", async () => {
                if (updateButton.disabled || !root.confirm("Finish pending saves and close other FNR tabs before updating. Saved work will stay on this device. Continue?")) return;
                updateButton.disabled = true;
                try {
                    if (registration && !await registration.unregister()) throw Error("Worker removal not confirmed");
                    // No cache or site-data clearing; the legacy cache is left
                    // inert, and only this exact origin registration retires.
                    root.location.replace("/?update=1" + (root.location.hash === callback ? callback : ""));
                } catch {
                    status.textContent = "Update could not be confirmed. Close other FNR tabs and try again.";
                    updateButton.disabled = false;
                }
            });
            return;
        }
        let controller, panel, admin, active = true, generation = 0;
        function disconnected() { generation++; admin?.dispose(); admin = null; management.replaceChildren(); if (openApp) { openApp.hidden = true; status.textContent = ""; } }
        try {
            const verified = root.location.hash === callback;
            const update = /^\?update=[0-9]{1,16}$/.test(root.location.search);
            if (verified || update) root.history.replaceState(null, "", root.location.pathname + (update ? "" : root.location.search) + (verified ? "" : root.location.hash));
            const api = root.FMRWorkspaceBrowser;
            controller = api.createWorkspaceBrowserAuth({
                origin: root.location.origin, fetchImpl: root.fetch.bind(root),
                vault: api.createInstallationVault(root.indexedDB), locks: root.navigator.locks,
                navigate: url => root.location.assign(url),
                passkeys: api.createNativePasskeys({ credentials: root.navigator.credentials,
                    PublicKeyCredential: root.PublicKeyCredential, hostname: root.location.hostname }),
            });
            panel = root.FMRWorkspaceControls.mountWorkspaceControls({ document: doc, container: connection, controller,
                window: root, resumeVerifiedIdentity: verified,
                onChecking: () => { if (openApp) { openApp.hidden = true; status.textContent = ""; } },
                onSignOut: () => root.localStorage.removeItem("fmr_workspace_offline_lease_v1"),
                onDisconnected: () => {
                    try { root.localStorage.removeItem("fmr_workspace_offline_lease_v1"); } catch {}
                    disconnected();
                },
                onConnected: async () => {
                    disconnected();
                    const ticket = generation;
                    if (openApp) {
                        status.textContent = "Device connected. Checking routing access…";
                        try {
                            const entry = await controller.businessOperation("appEntry");
                            if (!active || ticket !== generation) return;
                            if (entry.authorized !== true) throw Object.assign(Error(), { code: "APP_ENTRY_DENIED" });
                            openApp.hidden = false;
                            status.textContent = "Device approved and routing access verified. Open Field Route Navigator.";
                        } catch (e) {
                            if (!active || ticket !== generation) return;
                            const known = new Set(["APP_ENTRY_DENIED", "BUSINESS_DENIED", "SESSION_REQUIRED", "DEVICE_REQUIRED",
                                "IDENTITY_REQUIRED", "ENTITLEMENT_FEATURE", "ENTITLEMENT_INACTIVE", "ENTITLEMENT_LIMIT",
                                "WORKSPACE_POLICY_STALE", "CANDIDATE_DATA_DISABLED", "AUTH_RATE_LIMITED", "AUTH_UNAVAILABLE"]);
                            const code = known.has(e?.code) ? e.code : "AUTH_UNAVAILABLE";
                            status.textContent = "Device session exists, but routing access could not be verified. Use Check status to retry or contact your administrator. (" + code + ")";
                        }
                    }
                    // Role discovery is independent of routing permission.
                    try {
                        await controller.managementOverview();
                        if (!active || ticket !== generation) return;
                        admin = root.FMRWorkspaceAdmin.mountWorkspaceAdmin({ document: doc, container: management, controller, window: root });
                    } catch {}
                } });
            status.textContent = "";
        } catch {
            controller?.dispose();
            status.textContent = "Secure connection could not be initialized. Check browser support and reload.";
        }
        root.addEventListener("pagehide", () => {
            active = false; disconnected(); panel?.dispose(); controller?.dispose();
        }, { once: true });
        root.addEventListener("pageshow", event => { if (event.persisted) root.location.reload(); });
    }
    return Object.freeze({ mount });
});
