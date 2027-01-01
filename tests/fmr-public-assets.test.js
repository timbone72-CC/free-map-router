"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { createHash } = require("node:crypto");
const { PUBLIC_FILES } = require("../fmr-public-assets.js");
const { ORIGINS } = require("../fmr-google-authorization.js");
const { createRequestHandler } = require("../google-route-server.js");

const host = new URL(ORIGINS.candidate).host;
const root = path.join(__dirname, "..");
const digestRef = ref => {
    const file = ref.split("?")[0];
    return file+"?v="+createHash("sha256").update(fs.readFileSync(path.join(root,file))).digest("hex");
};

async function fixture(t, candidate = true, origin = ORIGINS.candidate) {
    const host = new URL(origin).host;
    const calls = [];
    const handler = createRequestHandler(candidate ? {
        authOrigin: origin,
        candidateAuth: async (request, response, url) => {
            calls.push(url.pathname);
            response.writeHead(404, { "content-type": "application/json" });
            response.end('{"code":"NOT_FOUND"}');
        },
    } : {});
    const server = http.createServer(handler);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const request = (target, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ hostname: "127.0.0.1", port: server.address().port, path: target, method,
            headers: { host, ...headers } }, res => {
            const chunks = [];
            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks), body: Buffer.concat(chunks).toString("utf8") }));
        });
        req.on("error", reject);
        req.end();
    });
    return { request, calls };
}

test("public manifest contains every local stylesheet and script used by index", () => {
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
        .filter(ref => !/^https?:|^mailto:|^#/.test(ref)).map(ref => ref.split("?")[0]);
    for (const file of assets) assert.ok(PUBLIC_FILES.includes(file), file);
    for (const file of PUBLIC_FILES) assert.ok(fs.statSync(path.join(root, file)).isFile(), file);
    assert.equal(new Set(PUBLIC_FILES).size, PUBLIC_FILES.length);
});

test("candidate serves actual app and versioned assets, with browser OAuth and legacy cross-origin APIs blocked", async t => {
    const f = await fixture(t);
    const res = await f.request("/");
    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /text\/html/);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.match(res.body, /id="settingsForm"/);
    assert.match(res.body, /id="fmrConnectionPanel"/);
    assert.ok(res.body.includes('data-fmr-src="'+digestRef("fmr-connection-ui.js")+'"'));
    assert.match(res.body, /<main hidden inert/);
    assert.ok(res.body.includes('<script src="'+digestRef("fmr-startup.js")+'"></script>'));
    const oldIndex = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const ordered = [...oldIndex.matchAll(/<script src="([^"]+)"\s*><\/script>/g)].map(m => m[1]);
    const candidate = [...res.body.matchAll(/<script type="application\/json" data-fmr-src="([^"]+)"><\/script>/g)].map(m => m[1]);
    assert.deepEqual(candidate, [...ordered, "fmr-connection-ui.js"].map(digestRef));
    assert.deepEqual([...res.body.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]), [digestRef("fmr-startup.js")]);
    assert.doesNotMatch(oldIndex, /fmrStartupPanel|data-fmr-src/);
    assert.match(oldIndex, /id="deviceRecoveryFile"/);
    assert.doesNotMatch(oldIndex, /id="deviceRecoveryFile"[^>]*checked/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, "index.html"), "utf8"), /fmrConnectionPanel/);
    assert.doesNotMatch(res.body, /accounts\.google\.com\/gsi\/client/);
    const policy = res.headers["content-security-policy"];
    const script = policy.split("; ").find(x => x.startsWith("script-src "));
    const connect = policy.split("; ").find(x => x.startsWith("connect-src "));
    assert.doesNotMatch(script, /unsafe-inline|google|https:|\*/);
    assert.equal(connect, "connect-src 'self' https://nominatim.openstreetmap.org https://api.geoapify.com");
    assert.ok(policy.split("; ").includes("manifest-src 'self'"));
    assert.match(policy, /frame-src 'none'; frame-ancestors 'none'/);
    for (const m of res.body.matchAll(/<script>([\s\S]*?)<\/script>/gi)) {
        const digest = createHash("sha256").update(m[1].replace(/\r\n?/g, "\n")).digest("base64");
        assert.ok(script.includes("'sha256-" + digest + "'"));
    }
    for (const file of PUBLIC_FILES.filter(x => !x.endsWith(".html"))) {
        const result = await f.request("/" + file + (file.endsWith(".js") || file.endsWith(".css") ? "?v=1.0" : ""));
        assert.equal(result.status, 200, file);
        assert.deepEqual(result.bytes, fs.readFileSync(path.join(root, file)), file);
        assert.match(result.headers["content-type"], file.endsWith(".js") ? /javascript/ : file.endsWith(".css") ? /text\/css/ : file.endsWith(".svg") ? /image\/svg\+xml/ : file.endsWith(".png") ? /image\/png/ : /application\/manifest\+json/);
    }
    assert.equal((await f.request("/?update=1700000000000")).status, 200);
    assert.equal((await f.request("/index.html?update=1700000000000")).status, 200);
    assert.equal((await f.request("/privacy.html")).status, 200);
    const head = await f.request("/app.js?v=1", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    assert.ok(Number(head.headers["content-length"]) > 0);
    assert.deepEqual(f.calls, []);
});

test("candidate refuses private files, arbitrary paths, traversal, unsupported methods and foreign hosts", async t => {
    const f = await fixture(t);
    for (const target of ["/package.json", "/package-lock.json", "/google-route-server.js",
        "/fmr-auth-http.js", "/fmr-google-authorization.js", "/fmr-grant-coordinator.js",
        "/fmr-server-session.js", "/fmr-login-transaction.js", "/fmr-public-assets.js", "/.env",
        "/.git/config", "/docs/2026-11-28_AUTHENTICATION_REPLACEMENT_PLAN.md",
        "/tests/fmr-auth-http.test.js", "/vendor/../index.html", "/%69ndex.html",
        "//index.html", "/vendor/%2e%2e/package.json", "/node_modules/google-auth-library/package.json"]) {
        assert.equal((await f.request(target)).status, 404, target);
    }
    assert.equal((await f.request("/app.js?path=../package.json")).status, 400);
    assert.equal((await f.request("/", { method: "POST" })).status, 405);
    assert.equal((await f.request("/", { headers: { host: new URL(ORIGINS.production).host } })).status, 403);
    assert.equal((await f.request("/auth/status")).status, 404);
    assert.equal(f.calls.at(-1), "/auth/status");
});

test("legacy server does not serve candidate assets", async t => {
    const f = await fixture(t, false);
    assert.equal((await f.request("/")).status, 404);
    assert.equal((await f.request("/app.js")).status, 404);
    assert.equal((await f.request("/health")).status, 200);
});

test("production serves the same guarded app shell only at its canonical origin", async t => {
    const f = await fixture(t, true, ORIGINS.production);
    const res = await f.request("/");
    assert.equal(res.status, 200);
    assert.match(res.body, /id="fmrConnectionPanel"/);
    assert.match(res.body, /id="fmrStartupPanel"/);
    assert.doesNotMatch(res.body, /Candidate: Google business operations|accounts\.google\.com\/gsi\/client/);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal((await f.request("/", { headers: { host: new URL(ORIGINS.candidate).host } })).status, 403);
    assert.equal((await f.request("/app.js?v=1")).status, 200);
    assert.equal((await f.request("/fmr-auth-http.js")).status, 404);
    assert.throws(() => createRequestHandler({ candidateAuth: () => {}, authOrigin: "https://unapproved.example" }), /Approved application origin/);
});

test("unified worker manifest exactly matches the rendered shell and public versioned assets", async t => {
    for (const origin of [ORIGINS.candidate, ORIGINS.production]) {
        const f = await fixture(t, true, origin);
        const shell = await f.request("/");
        const worker = await f.request("/fmr-offline-worker.js");
        assert.equal(worker.status, 200);
        assert.match(worker.headers["content-type"], /javascript/);
        assert.equal(worker.headers["service-worker-allowed"], "/");
        assert.equal(worker.headers["cache-control"], "no-store");
        assert.match(shell.headers["content-security-policy"], /worker-src 'self'/);
        const manifest = JSON.parse(/^const FMR_OFFLINE_MANIFEST = (.+);$/m.exec(worker.body)[1]);
        assert.match(manifest.version, /^[a-f0-9]{64}$/);
        const refs = [...shell.body.matchAll(/(?:data-fmr-src|src|href)="([^"]+)"/g)].map(m => m[1])
            .filter(ref => !/^(?:https?:|mailto:|#)/.test(ref))
            .filter(ref => /\.(?:js|css|svg|webmanifest)(?:\?|$)/.test(ref));
        assert.deepEqual(manifest.entries.map(entry => entry.path), ["/", ...[...new Set(refs)].map(ref => "/" + ref)]);
        for (const entry of manifest.entries) {
            const response = await f.request(entry.path);
            assert.equal(response.status, 200, entry.path);
            assert.equal(createHash("sha256").update(response.body).digest("hex"), entry.digest, entry.path);
            if (/\.(?:js|css)\?/.test(entry.path))
                assert.equal(entry.path.split("?")[1],"v="+entry.digest);
        }
        const appRef = digestRef("app.js");
        assert.equal((await f.request("/"+appRef)).status,200);
        const wrong = appRef.replace(/.$/,appRef.endsWith("0")?"1":"0");
        assert.equal((await f.request("/"+wrong)).status,404);
        assert.equal((await f.request("/"+wrong,{method:"HEAD"})).body,"");
        assert.equal((await f.request("/app.js?v=3.36.29")).status,200);
        assert.equal((await f.request("/fmr-offline-worker.js?file=other")).status, 400);
        const other = origin === ORIGINS.candidate ? ORIGINS.production : ORIGINS.candidate;
        assert.equal((await f.request("/fmr-offline-worker.js", { headers: { host: new URL(other).host } })).status, 403);
    }
    const legacy = await fixture(t, false);
    assert.equal((await legacy.request("/fmr-offline-worker.js")).status, 404);
});

test("only the OSM Roads layer sends an origin-only referrer", () => {
    const vm = require("node:vm");
    const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
    const start = source.indexOf("function addFreeMapLayers(map) {");
    const end = source.indexOf("\nfunction showHomeLocationMap(", start);
    assert.ok(start >= 0 && end > start);
    const layers = [];
    const map = {};
    const L = {
        tileLayer(url, options) {
            const layer = { url, options, addTo(target) { assert.equal(target, map); } };
            layers.push(layer);
            return layer;
        },
        control: { layers() { return { addTo(target) { assert.equal(target, map); } }; } },
    };
    vm.runInNewContext(source.slice(start, end) + "\naddFreeMapLayers(map);", { L, map });
    assert.equal(layers.length, 2);
    assert.match(layers[0].url, /^https:\/\/basemap\.nationalmap\.gov\//);
    assert.equal(layers[0].options.referrerPolicy, undefined);
    assert.equal(layers[1].url, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    assert.equal(layers[1].options.referrerPolicy, "strict-origin");
    assert.match(layers[1].options.attribution, /OpenStreetMap contributors/);
});
