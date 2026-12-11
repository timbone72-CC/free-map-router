"use strict";

const { readFile } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { ORIGINS } = require("./fmr-google-authorization.js");

// Exact public assets only. Never resolve a request path against the repository.
const ACTIVE_ROUTE_BROWSER_FILES = Object.freeze([
    "fmr-route-work-sync.js",
    "fmr-independent-gig-sync.js",
    "fmr-gig-membership.js",
    "fmr-device-route-sync.js",
    "fmr-route-timing-sync.js",
    "fmr-portable-route-state.js",
    "fmr-local-work-writer-gate.js",
    "fmr-local-work-projection.js",
    "fmr-unified-work-runtime.js",
    "fmr-active-route-runtime.js",
]);

const PUBLIC_FILES = Object.freeze([
    ...ACTIVE_ROUTE_BROWSER_FILES,
    "index.html", "manifest.webmanifest", "icons/frn-icon.svg", "icons/frn-icon-192.png", "icons/frn-icon-512.png", "about.html", "privacy.html", "terms.html", "styles.css",
    "contract.js", "gig-contract.js", "work-item-planning.js", "route-work-planning.js",
    "manual-work-library.js", "geocoder.js", "settings.js", "route-plan.js",
    "route-plan-days.js", "route-history.js", "workday-context.js", "route-work-clear.js",
    "backup.js", "inbox.js", "address-corrections.js", "address-filters.js",
    "google-drive.js", "manual-work-drive.js", "gig-handoff.js", "route-order.js",
    "route-order-ui.js", "google-route-contract.js", "routing.js", "garmin-gpx.js",
    "manual-gigs.js", "work-item-planning-runtime.js", "gig-handoff-ui.js",
    "route-work-controls.js", "planner-model.js", "route-plan-controls.js",
    "assumed-route-location.js", "remaining-replan.js", "app.js", "google-route-browser.js", "garmin-export-ui.js",
    "vendor/leaflet.css", "vendor/leaflet.js", "fmr-connection-ui.js",
    "fmr-device-recovery.js", "fmr-rolling-backup-ui.js", "fmr-startup.js", "work-item-planning-controls.js",
    "fmr-shared-sync-queue.js", "fmr-shared-address-sync.js", "fmr-shared-sync-ui.js",
]);
const FILES = new Map(PUBLIC_FILES.map(file => ["/" + file, file]));
FILES.set("/", "index.html");
const TYPES = Object.freeze({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webmanifest": "application/manifest+json",
});
const SETTINGS_MARKER = "<h2>Settings</h2>";
const CONNECTION_PANEL = `
            <section id="fmrConnectionPanel" aria-labelledby="fmrConnectionHeading">
                <h3 id="fmrConnectionHeading">Google Connection</h3>
                <p id="fmrConnectionStatus" role="status" aria-live="polite">Connection not verified</p>
                <div class="btnRow">
                    <button id="fmrConnectionConnect" class="btn btnSmall" type="button" hidden disabled>Connect</button>
                    <button id="fmrConnectionReconnect" class="btn btnSmall" type="button" hidden disabled>Reconnect</button>
                    <button id="fmrConnectionDisconnect" class="btn btnSmall" type="button" hidden disabled>Disconnect this device</button>
                    <button id="fmrConnectionCheck" class="btn btnSmall" type="button" disabled>Check status</button>
                </div>
                <p id="fmrConnectionNotice" class="tiny muted" role="status" aria-live="polite"></p>
                <p class="tiny muted">Reconnect only when Google requires renewed permission. Disconnect affects this device only. Saved work is unchanged.</p>
                <p class="tiny muted">Shared operations are available only when configured and authorized.</p>
            </section>
            <hr />`;
const STARTUP_PANEL = `<section id="fmrStartupPanel" class="section"><h2>Field Route Navigator</h2><p id="fmrStartupStatus" role="status" aria-live="polite">Opening saved work safely…</p><button id="fmrStartupRetry" class="btn btnSmall" type="button" hidden style="display:none">Retry</button></section>`;
const GIS_TAG = '<script src="https://accounts.google.com/gsi/client" async></script>';
const OFFLINE_WORKER_PATH = "/fmr-offline-worker.js";
const sha256 = data => createHash("sha256").update(data).digest("hex");
let workerPromise = null;

// Derive the cache manifest from the actual unified HTML and its exact
// allowlisted local asset references, not a second manually maintained list.
async function renderOfflineWorker() {
    if (!workerPromise) workerPromise = (async () => {
        const index = renderIndex(await readFile(path.join(__dirname, "index.html"), "utf8"));
        const refs = [...index.matchAll(/(?:data-fmr-src|src|href)="([^"]+)"/g)].map(m => m[1])
            .filter(ref => !/^(?:https?:|mailto:|#)/.test(ref))
            .filter(ref => /\.(?:js|css|svg|webmanifest)(?:\?|$)/.test(ref));
        const entries = [{ path: "/", digest: sha256(index) }];
        for (const ref of new Set(refs)) {
            const [file, query] = ref.split("?");
            if (!PUBLIC_FILES.includes(file) || !allowedQuery(file, query === undefined ? "" : "?" + query)) throw Error("Unlisted offline asset.");
            entries.push({ path: "/" + ref, digest: sha256(await readFile(path.join(__dirname, file))) });
        }
        const source = await readFile(path.join(__dirname, "fmr-offline-worker.js"), "utf8");
        const version = sha256(JSON.stringify({ entries, policy: documentPolicy(index), source }));
        return Buffer.from('"use strict";\nconst FMR_OFFLINE_MANIFEST = ' + JSON.stringify({ version, entries }) + ";\n" + source);
    })().catch(error => { workerPromise = null; throw error; });
    return workerPromise;
}

function documentPolicy(html) {
    // Existing inline app script is trusted repository content, not request input.
    const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
        .map(match => "'sha256-" + createHash("sha256").update(match[1].replace(/\r\n?/g, "\n")).digest("base64") + "'");
    return [
        "default-src 'none'",
        ["script-src 'self'", ...hashes].join(" "),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://basemap.nationalmap.gov",
        "connect-src 'self' https://nominatim.openstreetmap.org https://api.geoapify.com",
        "font-src 'self'",
        "object-src 'none'",
        "frame-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "worker-src 'self'",
        "manifest-src 'self'",
    ].join("; ");
}

function allowedQuery(file, query) {
    if (!query) return true;
    if (file === "index.html") return /^\?update=[0-9]{1,16}$/.test(query);
    if (file.endsWith(".js") || file.endsWith(".css")) return /^\?v=[A-Za-z0-9._-]{1,64}$/.test(query);
    return false;
}

function respond(response, status, content, headers, head) {
    response.writeHead(status, {
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "content-length": content.length,
        ...headers,
    });
    response.end(head ? undefined : content);
}

function workspaceManifest(source) {
    const manifest = JSON.parse(source);
    if (manifest.start_url !== "./" || manifest.scope !== "./" || Object.hasOwn(manifest, "id")) throw Error("Manifest identity changed.");
    // The old manifest's implicit ID resolved to the origin root. Preserve
    // that identity while giving the installed app the offline routing URL.
    return Buffer.from(JSON.stringify({ ...manifest, id: "/", start_url: "/app", scope: "/" }, null, 2) + "\n");
}
function renderIndex(html, workspace = false, offlinePublicKey = null, routeTest=false) {
    if (!html.includes(GIS_TAG) || html.split(SETTINGS_MARKER).length !== 2 || !html.includes("</body>")) throw Error("Candidate index contract changed.");
    const accountPanel = '<section id="fmrWorkspaceAccountPanel"><h3>Workspace connection</h3><p id="fmrWorkspaceRouteStatus" role="status">Checking device…</p><a href="/">Manage workspace / Sign out</a></section><hr />';
    // Distinct workspace asset URLs prevent an old service worker from
    // serving a mixed release during a network-only Update App.
    if (workspace) html = html.replace("app.js?v=3.36.18","app.js?v=3.36.27")
        .replace("manual-gigs.js?v=2.1.15","manual-gigs.js?v=2.1.16")
        .replace("manual-work-library.js?v=2.0.0","manual-work-library.js?v=2.0.1")
        .replace("workday-context.js?v=1.0.1","workday-context.js?v=1.0.2")
        .replace("fmr-device-recovery.js?v=1.1.0","fmr-device-recovery.js?v=1.2.2")
        .replace("fmr-rolling-backup-ui.js?v=1.0.0","fmr-rolling-backup-ui.js?v=1.1.2")
        .replace('<header class="appHeader">','<header class="appHeader"><p id="fmrSharedSyncHeader" class="tiny muted" role="status" hidden></p><button id="fmrSharedSyncResolve" type="button" class="btn btnSmall" hidden>Resolve sync pause</button>')
        .replace(SETTINGS_MARKER,SETTINGS_MARKER+'<section id="fmrSharedSyncPanel" hidden><h3>Shared data</h3><p id="fmrSharedSyncStatus" role="status"></p><button id="fmrSharedSyncNow" class="btn btnSmall" type="button">Sync now</button> <button id="fmrSharedSyncReview" class="btn btnSmall" type="button">Review pending changes</button><div id="fmrSharedSyncDetails"></div></section>')
        .replace(/<script src="app\.js\?v=[^"]+"><\/script>/,match=>'<script src="fmr-shared-sync-queue.js?v=1.0.13"></script><script src="fmr-shared-address-sync.js?v=1.0.19"></script><script src="fmr-shared-sync-ui.js?v=1.0.12"></script>'+match);
    html = html.replace(GIS_TAG, "").replace(SETTINGS_MARKER, SETTINGS_MARKER + (workspace ? accountPanel : CONNECTION_PANEL))
        .replace("</body>", workspace ? "</body>" : '<script src="fmr-connection-ui.js?v=1.4.1"></script>\n    </body>')
        .replace('<header class="appHeader">', '<header class="appHeader" hidden inert style="display:none">')
        .replace("<main>", '<main hidden inert style="display:none">')
        .replace("</main>", "</main>" + (workspace ? STARTUP_PANEL.replace("</section>",'<section id="fmrSharedJoin" hidden><h3>Join shared data</h3><div id="fmrSharedJoinDetails"></div><button type="button" id="fmrSharedJoinExport" class="btn btnSmall">Save private device copy</button> <button type="button" id="fmrSharedJoinApprove" class="btn btnSmall">Join reviewed shared data</button></section></section>') : STARTUP_PANEL))
        .replace(/<script src="([^"]+)"\s*><\/script>/g, (_, src) => {
            const asset = src.split("?")[0];
            if (!PUBLIC_FILES.includes(asset) || !allowedQuery(asset, src.slice(asset.length))) throw Error("Unlisted candidate startup asset.");
            return '<script type="application/json" data-fmr-src="' + src + '"></script>';
        })
        .replace("</body>", (workspace ?
            '<script src="fmr-workspace-browser.js?v=1.2.2"></script>\n' +
            '<script src="fmr-connection-ui.js?v=1.5.1"></script>\n' +
            '<script src="fmr-workspace-routing.js?v=1.3.5"></script>\n' : "") +
            '<script src="fmr-startup.js?v=' + (workspace ? "1.3.0" : "1.1.2") + '"></script>\n    </body>');
    if(workspace){
        const bundle=ACTIVE_ROUTE_BROWSER_FILES.map(file=>
            '<script type="application/json" data-fmr-src="'+
            file+'?v='+(file==="fmr-unified-work-runtime.js"?"1.0.4":file==="fmr-local-work-writer-gate.js"?"1.0.5":file==="fmr-active-route-runtime.js"?"1.0.2":file==="fmr-independent-gig-sync.js"?"1.0.1":"1.0.0")+'" data-fmr-active-route="true"></script>'
        ).join("\n");

        html=html.replace(
            '<script src="fmr-startup.js?v=1.3.0"></script>',
            bundle+'\n<script src="fmr-startup.js?v=1.3.4"></script>'
        );

        // Separate these revised workspace assets from older cached copies.
        html=html.replace(
            /(data-fmr-src="(?:app|manual-gigs|manual-work-library|gig-contract|route-history|work-item-planning|google-route-browser|work-item-planning-runtime|fmr-shared-sync-ui|route-plan-controls|route-work-controls|workday-context)[.]js[?]v=)([^"]+)"/g,
            (_,prefix,version)=>prefix+version+(/manual-gigs[.]js[?]v=$/.test(prefix)?'-rs5':/(?:route-history|manual-work-library|fmr-shared-sync-ui)[.]js[?]v=$/.test(prefix)?'-rs3':/(?:app|google-route-browser)[.]js[?]v=$/.test(prefix)?'-rs2':'-rs1')+'"'
        );
    }
    if(routeTest==="owner"){
        if(!workspace||offlinePublicKey===null)throw Error("Owner route shell requires verified offline routing.");
        html=html.replace("</head>", '<meta name="fmr-owner-active-route" content="enabled">\n</head>');
    }else if(routeTest){
        if(!workspace||offlinePublicKey===null)throw Error("Isolated route test shell requires verified offline routing.");
        html=html.replace("</head>",'<meta name="fmr-isolated-route-test" content="frn-284-isolated-acceptance">\n</head>');
    }
    if (workspace && offlinePublicKey !== null) {
        if (!/^[A-Za-z0-9_-]{100,180}$/.test(offlinePublicKey)) throw Error("Invalid public lease key.");
        html = html.replace('href="manifest.webmanifest"', 'href="fmr-workspace.webmanifest"')
            .replace("</head>", '<meta name="fmr-offline-public-key" content="' + offlinePublicKey + '">\n</head>')
            .replace('<script src="fmr-workspace-routing.js?v=1.3.5"></script>',
                '<script src="fmr-workspace-offline.js?v=1.1.4"></script>\n<script src="fmr-workspace-routing.js?v=1.3.5"></script>');
    }
    return html;
}

async function renderWorkspaceOfflineWorker(publicKey,routeTest=false) {
    const html = renderIndex(await readFile(path.join(__dirname, "index.html"), "utf8"), true, publicKey,routeTest);
    const refs = [...html.matchAll(/(?:data-fmr-src|src|href)="([^"]+)"/g)].map(m => m[1])
        .filter(ref => !/^(?:https?:|mailto:|#|\/)/.test(ref))
        .filter(ref => /\.(?:js|css|svg|webmanifest)(?:\?|$)/.test(ref));
    const entries = [{ path: "/app", digest: sha256(html) }];
    for (const ref of new Set(refs)) {
        const [file, query] = ref.split("?");
        if (!([...PUBLIC_FILES, "fmr-workspace-browser.js", "fmr-workspace-routing.js", "fmr-workspace-offline.js", "fmr-workspace.webmanifest"].includes(file)) ||
            !allowedQuery(file, query === undefined ? "" : "?" + query)) throw Error("Unlisted workspace offline asset.");
        const bytes = file === "fmr-workspace.webmanifest" ?
            workspaceManifest(await readFile(path.join(__dirname, "manifest.webmanifest"), "utf8")) :
            await readFile(path.join(__dirname, file));
        entries.push({ path: "/" + ref, digest: sha256(bytes) });
    }
    const source = await readFile(path.join(__dirname, "fmr-offline-worker.js"), "utf8");
    const version = sha256(JSON.stringify({ entries, policy: documentPolicy(html), source }));
    return Buffer.from('"use strict";\nconst FMR_OFFLINE_MANIFEST = ' + JSON.stringify({ version, entryPath: "/app", entries }) + ";\n" + source);
}

// Returns false for non-asset paths so the existing candidate auth handler owns them.
async function serveCandidateAsset(request, response, origin = ORIGINS.candidate) {
    if (!Object.values(ORIGINS).includes(origin)) throw Error("Approved application origin required.");
    const target = request.url;
    if (typeof target !== "string" || target.length > 16384) return false;
    const split = target.indexOf("?");
    const rawPath = split === -1 ? target : target.slice(0, split);
    const query = split === -1 ? "" : target.slice(split);
    const worker = rawPath === OFFLINE_WORKER_PATH;
    const file = FILES.get(rawPath);
    if (!file && !worker) return false;
    const head = request.method === "HEAD";
    if (request.headers.host !== new URL(origin).host) {
        respond(response, 403, Buffer.from("Forbidden"), { "content-type": "text/plain; charset=utf-8" }, head);
        return true;
    }
    if (request.method !== "GET" && !head) {
        respond(response, 405, Buffer.from("Method not allowed"), { "content-type": "text/plain; charset=utf-8", allow: "GET, HEAD" }, false);
        return true;
    }
    if (worker ? Boolean(query) : !allowedQuery(file, query)) {
        respond(response, 400, Buffer.from("Invalid query"), { "content-type": "text/plain; charset=utf-8" }, head);
        return true;
    }
    try {
        if (worker) {
            respond(response, 200, await renderOfflineWorker(), {
                "content-type": TYPES[".js"], "service-worker-allowed": "/",
                "content-security-policy": "default-src 'none'; connect-src 'self'",
            }, head);
            return true;
        }
        let content = await readFile(path.join(__dirname, file));
        const headers = { "content-type": TYPES[path.extname(file)] };
        if (file.endsWith(".html")) {
            let html = content.toString("utf8");
            // Same-origin account controls are delivered only by unified hosting.
            if (file === "index.html") {
                html = renderIndex(html);
            }
            headers["content-security-policy"] = documentPolicy(html);
            content = Buffer.from(html);
        }
        respond(response, 200, content, headers, head);
    } catch {
        respond(response, 503, Buffer.from("Application asset unavailable"), { "content-type": "text/plain; charset=utf-8" }, head);
    }
    return true;
}

// Workspace routing uses the same app assets and CSP but never serves the
// legacy index or service worker. /app is an online-only owner entry.
async function serveWorkspaceRoutingAsset(request, response, origin, offlinePublicKey = null,routeTest=false) {
    const target = request.url;
    if (typeof target !== "string") return false;
    const split = target.indexOf("?"), raw = split < 0 ? target : target.slice(0, split), query = split < 0 ? "" : target.slice(split);
    const head = request.method === "HEAD";
    if (raw === "/fmr-workspace.webmanifest" && offlinePublicKey !== null) {
        if (query || !["GET","HEAD"].includes(request.method) || request.headers.host !== new URL(origin).host) return false;
        try { respond(response, 200, workspaceManifest(await readFile(path.join(__dirname, "manifest.webmanifest"), "utf8")),
            { "content-type": TYPES[".webmanifest"] }, head); }
        catch { respond(response, 503, Buffer.from("Application manifest unavailable"), { "content-type": "text/plain" }, head); }
        return true;
    }
    if (raw === "/fmr-workspace-offline-worker.js" && offlinePublicKey !== null) {
        if (query || !["GET","HEAD"].includes(request.method) || request.headers.host !== new URL(origin).host) return false;
        try { respond(response, 200, await renderWorkspaceOfflineWorker(offlinePublicKey,routeTest), {
            "content-type": TYPES[".js"], "service-worker-allowed": "/app",
            "content-security-policy": "default-src 'none'; connect-src 'self'",
        }, head); } catch { respond(response, 503, Buffer.from("Offline shell unavailable"), { "content-type": "text/plain" }, head); }
        return true;
    }
    if (raw === "/app") {
        if (request.headers.host !== new URL(origin).host || !Object.values(ORIGINS).includes(origin)) {
            respond(response, 403, Buffer.from("Forbidden"), { "content-type": "text/plain" }, head); return true;
        }
        if (!["GET", "HEAD"].includes(request.method)) {
            respond(response, 405, Buffer.from("Method not allowed"), { "content-type": "text/plain" }, false); return true;
        }
        if (!allowedQuery("index.html", query)) {
            respond(response, 400, Buffer.from("Invalid query"), { "content-type": "text/plain" }, head); return true;
        }
        try {
            const html = renderIndex(await readFile(path.join(__dirname, "index.html"), "utf8"), true, offlinePublicKey,routeTest);
            respond(response, 200, Buffer.from(html), { "content-type": TYPES[".html"], "content-security-policy": documentPolicy(html) }, head);
        } catch { respond(response, 503, Buffer.from("Application asset unavailable"), { "content-type": "text/plain" }, head); }
        return true;
    }
    if (raw === "/" || raw === "/index.html" || raw === OFFLINE_WORKER_PATH) return false;
    if (["/fmr-workspace-browser.js","/fmr-workspace-routing.js","/fmr-workspace-offline.js"].includes(raw)) {
        const version = raw.endsWith("browser.js") ? "?v=1.2.2" :
            raw.endsWith("routing.js") ? "?v=1.3.5" : "?v=1.1.4";
        if (query !== version || !["GET","HEAD"].includes(request.method) || request.headers.host !== new URL(origin).host) return false;
        try { respond(response, 200, await readFile(path.join(__dirname, raw.slice(1))), { "content-type": TYPES[".js"] }, head); }
        catch { respond(response, 503, Buffer.from("Application asset unavailable"), { "content-type": "text/plain" }, head); }
        return true;
    }
    return serveCandidateAsset(request, response, origin);
}
module.exports = { PUBLIC_FILES, OFFLINE_WORKER_PATH, serveCandidateAsset, serveWorkspaceRoutingAsset };
