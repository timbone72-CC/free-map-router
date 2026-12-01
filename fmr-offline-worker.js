"use strict";

// Generated manifest supplied by the unified asset server. No dynamic data
// requests are ever intercepted or cached by this worker.
(function attach(root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else api.mount(root, FMR_OFFLINE_MANIFEST);
})(typeof globalThis !== "undefined" ? globalThis : self, function build() {
    const PREFIX = "fmr-offline-shell-";
    const HEX = /^[a-f0-9]{64}$/;
    function cacheKey(manifest) {
        const entryPath = manifest?.entryPath ?? "/";
        if (!["/","/app"].includes(entryPath) || !HEX.test(manifest?.version) || !Array.isArray(manifest.entries) ||
            manifest.entries.length < 1 || manifest.entries.length > 100 ||
            manifest.entries.some(entry => !HEX.test(entry.digest) ||
                !(entry.path === entryPath || /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.(?:js|css|svg|webmanifest)(?:\?v=[A-Za-z0-9._-]+)?$/.test(entry.path)) ||
                entry.path.includes("..")) ||
            new Set(manifest.entries.map(entry => entry.path)).size !== manifest.entries.length ||
            !manifest.entries.some(entry => entry.path === entryPath)) throw Error("Invalid offline shell manifest.");
        return (entryPath === "/app" ? "fmr-workspace-offline-shell-" : PREFIX) + manifest.version;
    }
    async function digest(response, crypto) {
        const bytes = await response.clone().arrayBuffer();
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
    }
    function createShell({ manifest, origin, caches, fetch, crypto }) {
        const name = cacheKey(manifest), entryPath = manifest.entryPath ?? "/";
        const prefix = entryPath === "/app" ? "fmr-workspace-offline-shell-" : PREFIX;
        const urls = new Map(manifest.entries.map(entry => [new URL(entry.path, origin).href, entry.digest]));
        function match(request) {
            if (request.method !== "GET") return null;
            const url = new URL(request.url);
            if (url.origin !== origin) return null;
            if (request.mode === "navigate") {
                // Explicit Update App stays network-only. Never cache OAuth
                // callback URLs, query strings, or other navigation targets.
                return (url.pathname === entryPath || entryPath === "/" && url.pathname === "/index.html") && !url.search
                    ? new URL(entryPath, origin).href : null;
            }
            return urls.has(url.href) && url.pathname !== entryPath ? url.href : null;
        }
        async function install() {
            // Verify the complete release before publishing it to CacheStorage.
            // A partial download cannot replace the active release.
            const entries = [];
            for (const entry of manifest.entries) {
                const url = new URL(entry.path, origin).href;
                const response = await fetch(url, { method: "GET", cache: "no-store", credentials: "omit", redirect: "error" });
                if (response.status !== 200 || response.redirected || response.url !== url ||
                    await digest(response, crypto) !== entry.digest) throw Error("Offline shell release mismatch.");
                entries.push([url, response]);
            }
            const existed = (await caches.keys()).includes(name);
            try {
                const cache = await caches.open(name);
                for (const [url, response] of entries) await cache.put(url, response);
            } catch (error) {
                if (!existed) await caches.delete(name);
                throw error;
            }
        }
        async function activate() {
            // Never skip waiting or force control of an open writing tab.
            for (const key of await caches.keys()) {
                if (key.startsWith(prefix) && key !== name) await caches.delete(key);
            }
        }
        async function serve(request, key) {
            // Read only this complete version. Do not open a deleted cache or
            // populate it from the network after an explicit Update App.
            const cached = await caches.match(key, { cacheName: name });
            if (cached) return cached;
            if (!(await caches.keys()).includes(name)) return fetch(request);
            // If an individual entry was evicted, never mix a newer response
            // into this otherwise old release. Verify before returning it.
            const response = await fetch(key, { method: "GET", cache: "no-store", credentials: "omit", redirect: "error" });
            if (response.status !== 200 || response.redirected || response.url !== key ||
                await digest(response, crypto) !== urls.get(key)) throw Error("Offline shell release mismatch.");
            return response;
        }
        return Object.freeze({ name, match, install, activate, serve });
    }
    function mount(root, manifest) {
        const shell = createShell({ manifest, origin: root.location.origin, caches: root.caches,
            fetch: root.fetch.bind(root), crypto: root.crypto });
        root.addEventListener("install", event => event.waitUntil(shell.install()));
        root.addEventListener("activate", event => event.waitUntil(shell.activate()));
        root.addEventListener("fetch", event => {
            const key = shell.match(event.request);
            if (key) event.respondWith(shell.serve(event.request, key));
        });
    }
    return Object.freeze({ PREFIX, createShell, mount });
});
