"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfiguredWorkspaceApplication, createWorkspaceApplication, configuredWorkspaceSettings } = require("../fmr-workspace-application.js");
const { createRequestHandler } = require("../google-route-server.js");
const { ORIGINS } = require("../fmr-google-authorization.js");
const host = new URL(ORIGINS.candidate).host;
const env = { FMR_WORKSPACE_AUTH_MODE: "candidate", FMR_AUTH_MODE: "candidate", FMR_WORKSPACE_AUTH_READY: "confirmed",
    FMR_WORKSPACE_ID: "first", FMR_AUTH_CLIENT_SECRET_VERSION: "2", FMR_WORKSPACE_CANDIDATE_SOURCE_BUCKET: "a".repeat(64) };
async function send(handler, url, { method = "GET", requestHost = host } = {}) {
    const result = {};
    await handler({ url, method, headers: { host: requestHost } }, {
        writeHead(status, headers) { Object.assign(result, { status, headers }); },
        end(body) { result.body = body?.toString(); result.bytes = Buffer.isBuffer(body) ? body : Buffer.from(body || ""); },
    });
    return result;
}
test("workspace composition is off by default and explicitly candidate-only", () => {
    assert.equal(createConfiguredWorkspaceApplication({}), null);
    assert.equal(configuredWorkspaceSettings(env).workspaceId, "first");
    for (const changed of [{ FMR_WORKSPACE_AUTH_MODE: "production" }, { FMR_AUTH_MODE: "production" },
        { FMR_WORKSPACE_AUTH_READY: "no" }, { FMR_WORKSPACE_CANDIDATE_SOURCE_BUCKET: "invalid" },
        { FMR_AUTH_CLIENT_SECRET_VERSION: "1" }, { FMR_WORKSPACE_ID: "../other" },
        { FMR_WORKSPACE_BOOTSTRAP_APPROVAL: '{"identity":{"environment":"production","workspaceId":"first"}}' }])
        assert.throws(() => configuredWorkspaceSettings({ ...env, ...changed }));
    const configured = createConfiguredWorkspaceApplication(env, { request: async () => { throw Error("no startup write"); },
        credentialRequest: async () => { throw Error("no startup secret read"); }, verifyIdToken: async () => { throw Error("no startup verification"); } });
    assert.equal(typeof configured, "function");
});
test("workspace application serves only exact no-store account assets, never legacy or business endpoints", async () => {
    const calls = [];
    const app = createWorkspaceApplication({ auth: async (request, response) => {
        calls.push(request.url); response.writeHead(200, {}); response.end("auth");
    } });
    const page = await send(app, "/");
    assert.equal(page.status, 200); assert.equal(page.headers["cache-control"], "no-store");
    assert.match(page.body, /workspaceConnection/);
    assert.doesNotMatch(page.body, /google-route-browser|google-drive\.js|fmr-startup\.js/);
    assert.equal((await send(app, "/fmr-workspace-startup.js?v=1.0.0")).status, 200);
    for (const url of ["/auth/start", "/optimize", "/workbook-inbox", "/fmr-offline-worker.js", "/fmr-workspace-store.js", "/?legacy=1", "/../fmr-workspace-browser.js"])
        assert.equal((await send(app, url)).status, 404);
    assert.equal((await send(app, "/", { requestHost: "foreign.example" })).status, 403);
    assert.equal((await send(app, "/", { method: "POST" })).status, 405);
    assert.equal((await send(app, "/workspace-auth/status")).body, "auth");
    assert.deepEqual(calls, ["/workspace-auth/status"]);
});
test("server workspace dispatch is exclusive and cannot fall through to legacy or optimizer", async () => {
    let legacy = 0, workspace = 0;
    const app = async (request, response) => { workspace++; response.writeHead(404, {}); response.end("workspace"); };
    const legacyAuth = async () => { legacy++; };
    assert.throws(() => createRequestHandler({ candidateAuth: legacyAuth, workspaceApplication: app }));
    const handler = createRequestHandler({ workspaceApplication: app, authenticate: legacyAuth, optimize: legacyAuth });
    assert.equal((await send(handler, "/optimize", { method: "POST" })).body, "workspace");
    assert.equal((await send(handler, "/auth/start")).body, "workspace");
    assert.equal((await send(handler, "/health")).status, 200);
    assert.equal(workspace, 2); assert.equal(legacy, 0);
});

test("owner routing mode serves existing app without legacy connection or offline worker", async () => {
    const app = createWorkspaceApplication({ routing: true, auth: async () => {} });
    const account = await send(app, "/");
    assert.match(account.body, /href="\/app"/);
    const route = await send(app, "/app?update=123");
    assert.equal(route.status, 200);
    assert.match(route.body, /<main hidden inert/);
    assert.match(route.body, /id="settingsForm"/);
    const routeRef = /src="(fmr-workspace-routing\.js\?v=[a-f0-9]{64})"/.exec(route.body)?.[1];
    assert.ok(routeRef);
    const script=await send(app,"/"+routeRef);
    assert.equal(script.status,200);
    assert.equal(require("node:crypto").createHash("sha256").update(script.bytes).digest("hex"),routeRef.split("=")[1]);
    assert.equal((await send(app,"/"+routeRef.replace(/.$/,routeRef.endsWith("0")?"1":"0"))).status,404);
    assert.match(route.body, /id="fmrWorkspaceAccountPanel"/);
    assert.doesNotMatch(route.body, /id="fmrConnectionPanel"|accounts\.google\.com\/gsi/);
    assert.equal((await send(app, "/index.html")).status, 404);
    assert.equal((await send(app, "/fmr-offline-worker.js")).status, 404);
    assert.equal((await send(app, "/fmr-workspace-routing.js?v=1.3.5")).status, 200);
    assert.equal((await send(app, "/fmr-workspace-store.js")).status, 404);
    assert.equal((await send(createWorkspaceApplication({ auth: async () => {} }), "/app")).status, 404);
});

test("offline routing shell manifest matches all served assets and excludes account/authentication", async () => {
    const { createHash, generateKeyPairSync } = require("node:crypto");
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pin = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    const app = createWorkspaceApplication({ routing: true, offlinePublicKey: pin, auth: async () => {} });
    const worker = await send(app, "/fmr-workspace-offline-worker.js");
    assert.equal(worker.status, 200);
    assert.equal(worker.headers["service-worker-allowed"], "/app");
    const manifest = JSON.parse(worker.body.match(/const FMR_OFFLINE_MANIFEST = ([^\n]+);/)[1]);
    assert.equal(manifest.entryPath, "/app");
    assert.ok(manifest.entries.some(e => e.path === "/fmr-workspace-offline.js?v="+e.digest));
    assert.ok(!manifest.entries.some(e => e.path === "/" || e.path.startsWith("/workspace-auth/")));
    // send helper decodes to UTF-8, so use only text assets here (all entries
    // are text, including SVG and manifest).
    for (const entry of manifest.entries) {
        const asset = await send(app, entry.path);
        assert.equal(asset.status, 200, entry.path);
        assert.equal(createHash("sha256").update(asset.body).digest("hex"), entry.digest, entry.path);
        if (/\.(?:js|css)\?/.test(entry.path)) assert.equal(entry.path.split("?")[1],"v="+entry.digest);
    }
    assert.equal((await send(createWorkspaceApplication({ routing: true, auth: async () => {} }), "/fmr-workspace-offline-worker.js")).status, 404);
});

test("offline manifest preserves installed identity and launches routing, numeric account update stays network entry", async () => {
    const { generateKeyPairSync } = require("node:crypto");
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pin = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    const app = createWorkspaceApplication({ routing: true, offlinePublicKey: pin, auth: async () => {} });
    const route = await send(app, "/app");
    assert.match(route.body, /href="fmr-workspace\.webmanifest"/);
    const manifest = await send(app, "/fmr-workspace.webmanifest");
    assert.equal(manifest.status, 200);
    assert.deepEqual([JSON.parse(manifest.body).id, JSON.parse(manifest.body).start_url, JSON.parse(manifest.body).scope], ["/","/app","/"]);
    assert.ok(route.headers["content-security-policy"].split("; ").includes("manifest-src 'self'"));
    assert.ok(route.headers["content-security-policy"].split("; ").includes("default-src 'none'"));
    for (const size of [192, 512]) {
        const icon = JSON.parse(manifest.body).icons.find(icon => icon.sizes === size + "x" + size);
        assert.equal(icon.type, "image/png");
        assert.equal(icon.purpose, "any");
        const response = await send(app, "/" + icon.src);
        assert.equal(response.status, 200);
        assert.equal(response.headers["content-type"], "image/png");
        assert.equal(response.bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert.equal(response.bytes.readUInt32BE(16), size);
        assert.equal(response.bytes.readUInt32BE(20), size);
    }
    assert.equal((await send(app, "/icons/unlisted.png")).status, 404);
    const old = JSON.parse((await send(app, "/manifest.webmanifest")).body);
    assert.equal(old.start_url, "./"); assert.equal(old.id, undefined);
    assert.equal((await send(app, "/?update=123")).status, 200);
    assert.equal((await send(app, "/?update=123&other=1")).status, 404);
    assert.equal((await send(createWorkspaceApplication({ routing: true, auth: async () => {} }), "/fmr-workspace.webmanifest")).status, 404);
});

test("production hosting is explicit, retains candidate workspace ownership, and excludes bootstrap or isolated tests", () => {
    const production = { ...env, FMR_WORKSPACE_HOST_MODE: "production", FMR_AUTH_PRODUCTION_READY: "confirmed",
        FMR_WORKSPACE_ACTIVE_ROUTE_MODE: "owner-sync", FMR_WORKSPACE_ROUTING_UI: "owner-offline" };
    const config = configuredWorkspaceSettings(production);
    assert.equal(config.environment, "candidate");
    assert.equal(config.hostEnvironment, "production");
    assert.equal(config.workspaceId, env.FMR_WORKSPACE_ID);
    for (const changed of [{ FMR_AUTH_PRODUCTION_READY: undefined }, { FMR_WORKSPACE_AUTH_MODE: "disabled" },
        { FMR_WORKSPACE_ACTIVE_ROUTE_MODE: "isolated-test" }, { FMR_WORKSPACE_ROUTING_UI: "disabled" },
        { FMR_WORKSPACE_BOOTSTRAP_APPROVAL: "{}" }]) assert.throws(() => configuredWorkspaceSettings({ ...production, ...changed }));
    assert.throws(() => configuredWorkspaceSettings({ ...env, FMR_WORKSPACE_HOST_MODE: "foreign" }));
});
test("canonical host serves the owner routing shell only on its exact origin", async () => {
    const { generateKeyPairSync } = require("node:crypto");
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pin = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    const app = createWorkspaceApplication({ hostEnvironment: "production", routing: true, offlinePublicKey: pin,
        routeTest: "owner", auth: async () => {} });
    const requestHost = new URL(ORIGINS.production).host;
    assert.equal((await send(app, "/", { requestHost })).status, 200);
    const route = await send(app, "/app", { requestHost });
    assert.equal(route.status, 200);
    assert.match(route.body, /fmr-owner-active-route/);
    assert.equal((await send(app, "/app")).status, 403);
    assert.equal((await send(app, "/fmr-workspace-store.js", { requestHost })).status, 404);
    assert.throws(() => createWorkspaceApplication({ hostEnvironment: "production", auth: async () => {} }));
});
test("configured production hosting composes the existing owner-sync business and rejects candidate host", async () => {
    const { generateKeyPairSync } = require("node:crypto");
    const privateKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });
    const production = { ...env, FMR_WORKSPACE_HOST_MODE: "production", FMR_AUTH_PRODUCTION_READY: "confirmed",
        FMR_WORKSPACE_ACTIVE_ROUTE_MODE: "owner-sync", FMR_WORKSPACE_ROUTING_UI: "owner-offline",
        FMR_WORKSPACE_BUSINESS_MODE: "owner-migration", FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED: "confirmed",
        FMR_WORKSPACE_SHARED_SYNC_MODE: "owner-sync", FMR_AUTH_PERMANENT_READS: "read-only",
        FMR_AUTH_PERMANENT_WRITES: "exclusive-writer", FMR_AUTH_LEGACY_WRITERS_QUIESCED: "confirmed",
        FMR_WORKSPACE_LEGACY_RESOURCE_ISOLATION: "confirmed", FMR_WORKSPACE_SHARED_SYNC_ISOLATION: "confirmed",
        FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT: "owner", FMR_WORKSPACE_DRIVE_FOLDER_ID: "folder",
        FMR_AUTH_CORRECTIONS_FILE_ID: "corrections", FMR_AUTH_MANUAL_WORK_FILE_ID: "manual",
        FMR_AUTH_WORKBOOK_INBOX_FILE_ID: "inbox", FMR_AUTH_ROUTE_ORDER_FILE_ID: "order",
        FMR_AUTH_GIG_HANDOFF_FILE_ID: "gig", FMR_AUTH_BACKUP_FILE_ID: "backup",
        FMR_WORKSPACE_SHARED_SYNC_FILE_ID: "shared", FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID: "route",
        FMR_WORKSPACE_SHARED_SYNC_KEY: "a".repeat(64), FMR_ALLOWED_EMAIL: "owner@example.com",
        FMR_WORKSPACE_OFFLINE_PRIVATE_KEY: privateKey, FMR_WORKSPACE_OFFLINE_MINUTES: "60" };
    let external = 0;
    const unavailable = async () => { external++; throw Error("unexpected startup I/O"); };
    const app = createConfiguredWorkspaceApplication(production, { request: unavailable, credentialRequest: unavailable,
        fetchImpl: unavailable, verifyIdToken: unavailable });
    assert.equal((await send(app, "/app")).status, 403);
    const route = await send(app, "/app", { requestHost: new URL(ORIGINS.production).host });
    assert.equal(route.status, 200);
    assert.match(route.body, /fmr-owner-active-route/);
    assert.equal(external, 0);
    assert.throws(() => createConfiguredWorkspaceApplication({ ...production, FMR_AUTH_LEGACY_WRITERS_QUIESCED: undefined },
        { request: unavailable, credentialRequest: unavailable, fetchImpl: unavailable, verifyIdToken: unavailable }));
});

test("production enrollment-only mode exposes the canonical account entry but never business operations", async () => {
    const settings = { ...env, FMR_WORKSPACE_HOST_MODE: "production", FMR_WORKSPACE_PRODUCTION_ENROLLMENT_ONLY: "confirmed" };
    assert.equal(configuredWorkspaceSettings(settings).productionEnrollmentOnly, true);
    for (const change of [
        { FMR_WORKSPACE_HOST_MODE: "candidate" }, { FMR_WORKSPACE_ROUTING_UI: "owner-offline" },
        { FMR_WORKSPACE_BUSINESS_MODE: "owner" }, { FMR_WORKSPACE_SHARED_SYNC_MODE: "owner-sync" },
        { FMR_WORKSPACE_ACTIVE_ROUTE_MODE: "owner-sync" }, { FMR_AUTH_PERMANENT_WRITES: "exclusive-writer" },
        { FMR_AUTH_ROUTE_OPTIMIZE: "enabled" }, { FMR_WORKSPACE_BOOTSTRAP_APPROVAL: "{}" },
    ]) assert.throws(() => configuredWorkspaceSettings({ ...settings, ...change }));
    const app = createConfiguredWorkspaceApplication(settings, { request: async () => { throw Error("no startup write"); },
        credentialRequest: async () => { throw Error("no startup secret read"); }, verifyIdToken: async () => { throw Error("no startup verification"); } });
    const requestHost = new URL(ORIGINS.production).host;
    assert.equal((await send(app, "/", { requestHost })).status, 200);
    for (const url of ["/app", "/optimize", "/workbook-inbox", "/fmr-workspace-offline-worker.js"])
        assert.equal((await send(app, url, { requestHost })).status, 404);
    assert.equal((await send(app, "/", { requestHost: host })).status, 403);
});
