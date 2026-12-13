"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const { PREFIX, createShell, mount } = require("../fmr-offline-worker.js");
const origin = "https://example.test";
const hash = value => createHash("sha256").update(value).digest("hex");
const request = (path, options = {}) => ({ url: new URL(path, origin).href, method: "GET", mode: "cors", ...options });
function fixture(version = "first") {
    const assets = { "/": "<html>Offline shell " + version + "</html>", "/app.js?v=1": "/* app " + version + " */",
        "/styles.css?v=1": "/* styles */" };
    const manifest = { version: hash(version), entries: Object.entries(assets).map(([path, body]) => ({ path, digest: hash(body) })) };
    const rows = new Map(), calls = [];
    const caches = {
        async keys() { return [...rows.keys()]; },
        async open(name) {
            if (!rows.has(name)) rows.set(name, new Map());
            return { async put(key, response) { rows.get(name).set(key, response.clone()); } };
        },
        async match(key, { cacheName }) { return rows.get(cacheName)?.get(key)?.clone(); },
        async delete(name) { return rows.delete(name); },
    };
    let offline = false, corrupt = null;
    const fetch = async (target, options) => {
        const url = typeof target === "string" ? target : target.url;
        calls.push({ url, options });
        if (offline) throw Error("network unavailable");
        const path = url.slice(origin.length);
        const response = new Response(path === corrupt ? "wrong release" : assets[path] ?? "network-only", { status: 200 });
        Object.defineProperty(response, "url", { value: url });
        return response;
    };
    const dependencies = { origin, caches, fetch, crypto: webcrypto };
    return { assets, manifest, dependencies, rows, calls, caches, setOffline(value) { offline = value; },
        corrupt(path) { corrupt = path; }, shell: createShell({ manifest, ...dependencies }) };
}
test("complete verified shell reopens offline with exact scripts and no network", async () => {
    const f = fixture();
    await f.shell.install();
    assert.equal(f.rows.get(f.shell.name).size, f.manifest.entries.length);
    assert.equal(f.calls.length, f.manifest.entries.length);
    for (const call of f.calls) assert.deepEqual(call.options, { method: "GET", cache: "no-store", credentials: "omit", redirect: "error" });
    f.setOffline(true);
    for (const path of ["/", "/index.html", "/#device-recovery"]) {
        const req = request(path, { mode: "navigate" });
        const response = await f.shell.serve(req, f.shell.match(req));
        assert.equal(await response.text(), f.assets["/"]);
    }
    const req = request("/app.js?v=1");
    assert.equal(await (await f.shell.serve(req, f.shell.match(req))).text(), f.assets["/app.js?v=1"]);
    assert.equal(f.calls.length, f.manifest.entries.length);
});
test("dynamic requests, arbitrary versions, cross-origin and explicit update are never intercepted", () => {
    const f = fixture();
    for (const path of ["/auth/status", "/auth/start", "/auth/callback?code=secret", "/api/drive/backup",
        "/api/drive/backup/clear", "/workbook-inbox", "/optimize", "/app.js?v=unknown",
        "/?update=123", "/index.html?anything=1", "https://foreign.test/app.js?v=1", "/package.json"]) {
        for (const mode of ["navigate", "cors"]) assert.equal(f.shell.match(request(path, { mode })), null, path);
    }
    assert.equal(f.shell.match(request("/app.js?v=1", { method: "POST" })), null);
    assert.equal(f.shell.match(request("/app.js?v=1", { method: "HEAD" })), null);
    assert.throws(() => createShell({ ...f.dependencies, manifest: { ...f.manifest, entries: [...f.manifest.entries, { path: "/auth/status", digest: hash("x") }] } }), /manifest/);
    assert.throws(() => createShell({ ...f.dependencies, manifest: { ...f.manifest, entries: [...f.manifest.entries, { path: "//evil.test/app.js", digest: hash("x") }] } }), /manifest/);
});
test("failed installation leaves previous release intact and activation deletes only obsolete shell caches", async () => {
    const f = fixture(), previous = PREFIX + hash("old");
    f.rows.set(previous, new Map([["old", new Response("working")]]));
    f.rows.set("unrelated-cache", new Map());
    f.corrupt("/app.js?v=1");
    await assert.rejects(f.shell.install(), /release mismatch/);
    assert.equal(f.rows.has(previous), true);
    assert.equal(f.rows.has(f.shell.name), false);
    f.corrupt(null);
    await f.shell.install();
    assert.equal(f.rows.has(previous), true);
    await f.shell.activate();
    assert.deepEqual([...f.rows.keys()].sort(), [f.shell.name, "unrelated-cache"].sort());
});
test("missing cached entry cannot mix a different version and deleted cache is not recreated", async () => {
    const f = fixture();
    await f.shell.install();
    const req = request("/app.js?v=1"), key = f.shell.match(req);
    f.rows.get(f.shell.name).delete(key);
    f.corrupt("/app.js?v=1");
    await assert.rejects(f.shell.serve(req, key), /release mismatch/);
    f.corrupt(null);
    assert.equal(await (await f.shell.serve(req,key)).text(), f.assets["/app.js?v=1"]);
    assert.equal(f.rows.get(f.shell.name).has(key), false);
    await f.caches.delete(f.shell.name);
    assert.equal(await (await f.shell.serve(req,key)).text(), f.assets["/app.js?v=1"]);
    assert.equal(f.rows.has(f.shell.name), false);
});
test("worker lifecycle uses waitUntil and leaves auth and data network-only", async () => {
    const f = fixture(), events = {};
    mount({ location: { origin }, caches: f.caches, fetch: f.dependencies.fetch, crypto: webcrypto,
        addEventListener(name, callback) { events[name] = callback; },
        skipWaiting() { assert.fail("forced activation"); }, clients: { claim() { assert.fail("forced control"); } },
    }, f.manifest);
    let pending;
    events.install({ waitUntil(promise) { pending = promise; } });
    await pending;
    events.activate({ waitUntil(promise) { pending = promise; } });
    await pending;
    events.fetch({ request: request("/auth/status"), respondWith() { assert.fail("auth intercepted"); } });
    events.fetch({ request: request("/", { mode: "navigate" }), respondWith(promise) { pending = promise; } });
    assert.equal(await (await pending).text(), f.assets["/"]);
});

test("workspace shell has separate cache, serves /app only, never intercepts account or authentication", async () => {
    const f = fixture();
    f.assets["/app"] = f.assets["/"]; delete f.assets["/"];
    const manifest = { ...f.manifest, entryPath: "/app", entries: f.manifest.entries.map(e => e.path === "/" ? { ...e, path: "/app" } : e) };
    const shell = createShell({ ...f.dependencies, manifest });
    assert.match(shell.name, /^fmr-workspace-offline-shell-/);
    await shell.install();
    const legacy = PREFIX + hash("legacy");
    f.rows.set(legacy, new Map()); await shell.activate();
    assert.ok(f.rows.has(legacy));
    f.setOffline(true);
    const req = request("/app", { mode: "navigate" });
    assert.equal(await (await shell.serve(req, shell.match(req))).text(), f.assets["/app"]);
    for (const path of ["/", "/index.html", "/app?update=123", "/workspace-auth/status", "/workspace-auth/business/app-entry"])
        assert.equal(shell.match(request(path, { mode: "navigate" })), null);
});

test("content-addressed script cannot be served from an older literal or different digest cache", async () => {
    const f=fixture(), old="/app.js?v="+hash("old script"), next="/app.js?v="+hash("new script");
    await f.shell.install();
    assert.equal(f.shell.match(request(next)),null);
    const manifest={...f.manifest,version:hash("digest-addressed"),
        entries:f.manifest.entries.map(e=>e.path==="/app.js?v=1"?{path:old,digest:hash("old script")}:e)};
    f.assets[old]="old script";
    const previous=createShell({...f.dependencies,manifest});
    await previous.install();
    assert.equal(previous.match(request(next)),null);
    const req=request(old);
    assert.equal(await (await previous.serve(req,previous.match(req))).text(),"old script");
    assert.equal(previous.match(request("/app.js?v=1")),null);
});
