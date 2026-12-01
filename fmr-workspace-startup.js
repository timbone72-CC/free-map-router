(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else api.mount(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const callback = "#workspace-identity=VERIFIED";
    function mount(root) {
        const doc = root.document, status = doc.getElementById("workspaceStartupStatus"),
            connection = doc.getElementById("workspaceConnection"), management = doc.getElementById("workspaceManagement");
        if (!status || !connection || !management) return;
        if (root.location.origin !== "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app") {
            status.textContent = "This workspace connection is not available on this address."; return;
        }
        // Old offline shells are not authority for workspace mode. An
        // existing controlling worker must be retired by the cutover
        // procedure, not silently removed from an active writing tab.
        if (root.navigator.serviceWorker?.controller) {
            status.textContent = "An older offline application is still controlling this address. Complete the approved application update before connecting.";
            return;
        }
        let controller, panel, admin, active = true, generation = 0;
        function disconnected() { generation++; admin?.dispose(); admin = null; management.replaceChildren(); }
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
                onSignOut: () => root.localStorage.removeItem("fmr_workspace_offline_lease_v1"),
                onDisconnected: () => {
                    try { root.localStorage.removeItem("fmr_workspace_offline_lease_v1"); } catch {}
                    disconnected();
                },
                onConnected: () => {
                    disconnected();
                    const ticket = generation;
                    // Read-only server role discovery. Non-admins get no
                    // management UI, no fresh Google login, no fallback.
                    void controller.managementOverview().then(() => {
                        if (!active || ticket !== generation) return;
                        admin = root.FMRWorkspaceAdmin.mountWorkspaceAdmin({ document: doc, container: management, controller, window: root });
                    }).catch(() => {});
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
