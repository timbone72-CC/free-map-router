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
    const DEPENDENCIES = Object.freeze([
        "contract.js", "gig-contract.js", "work-item-planning.js",
        "manual-work-library.js", "route-plan.js", "route-history.js", "fmr-device-recovery.js",
    ]);
    const hold = () => new Promise(() => {});
    // Normal documents retain a shared lock until destroyed. Recovery takes an
    // exclusive lock before reading the journal or loading any writing runtime.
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
            try {
                if (mode === "shared" && storage.getItem(MARKER) !== null) return "rollback";
                await action();
            } catch (error) {
                failed(error);
            }
            // Even on a partial script-load failure, never release the lock
            // while loaded application code could still write to storage.
            await retain();
        });
        try {
            if (recovery) await run("exclusive", () => recover(true));
            else if (await run("shared", start) === "rollback") {
                await run("exclusive", () => recover(false));
            }
        } catch (error) {
            failed(error);
        }
    }
    function mount(root) {
        const doc = root.document;
        const panel = doc.getElementById("fmrStartupPanel");
        if (!panel) return;
        const status = doc.getElementById("fmrStartupStatus");
        const retry = doc.getElementById("fmrStartupRetry");
        const main = doc.querySelector("main");
        const header = doc.querySelector("header");
        const sources = [...doc.querySelectorAll("script[data-fmr-src]")].map(el => el.dataset.fmrSrc);
        const loaded = new Set();
        const readyCallbacks = [];
        let failedScript = false;
        const recovery = root.location.hash === RECOVERY_HASH;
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
        root.FMRStartup = Object.freeze({
            onReady(fn) { readyCallbacks.push(fn); },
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
        async function start() {
            const captureError = () => { failedScript = true; };
            root.addEventListener("error", captureError);
            try {
                for (const src of sources) await load(src);
                for (const fn of readyCallbacks) fn();
                if (failedScript) throw Error("Application initialization failed.");
            } finally {
                root.removeEventListener("error", captureError);
            }
            panel.hidden = true; panel.style.display = "none";
            for (const el of [header, main]) { el.hidden = false; el.inert = false; el.style.removeProperty("display"); }
        }
        async function recover(manual) {
            const api = await loadRecovery();
            const rolledBack = api.rollback(root.localStorage);
            if (!manual) {
                status.textContent = "Interrupted restore rolled back. Open Free Map Router to verify your saved work.";
                retry.hidden = false;
                retry.textContent = "Open Free Map Router";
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
            retry.hidden = false;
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
                    retry.textContent = "Open Free Map Router";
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
        // Do not resume a frozen document's stale in-memory state on navigation back.
        root.addEventListener("pagehide", event => { if (event.persisted) conceal(); });
        root.addEventListener("pageshow", event => { if (event.persisted) { conceal(); root.location.reload(); } });
        try {
            void coordinate({
                locks: root.navigator.locks, storage: root.localStorage, recovery, start, recover,
                unavailable: blocked,
                failed() { blocked("Startup or recovery could not finish. Saved data was not cleared. Retry; if the problem remains, keep the original recovery file and contact the administrator."); },
            });
        } catch {
            blocked("Browser storage is unavailable. Do not clear it. Retry after allowing browser storage.");
        }
    }
    return Object.freeze({ LOCK, MARKER, RECOVERY_HASH, DEPENDENCIES, coordinate, mount });
});
