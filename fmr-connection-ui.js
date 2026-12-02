(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else if (root?.document) { root.FMRConnectionUI = api; api.mount(root); }
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const MESSAGES = Object.freeze({
        LOGIN_CANCELLED: "Sign-in cancelled. Your saved work is unchanged.",
        LOGIN_EXPIRED: "Sign-in expired. Connect again.",
        ACCOUNT_NOT_ALLOWED: "Use the approved company Google account.",
        REAUTHORIZATION_REQUIRED: "Google needs renewed permission. Select Reconnect.",
        SCOPE_NOT_GRANTED: "Required Google permissions were not granted. Select Reconnect.",
        CREDENTIAL_RECOVERY_REQUIRED: "The shared Google connection needs recovery. Contact the administrator.",
        CREDENTIAL_BUSY: "Google connection is being updated. Check status again.",
        CLIENT_SECRET_UNAVAILABLE: "FNR could not read its configured Google client credential. Contact the administrator. (CLIENT_SECRET_UNAVAILABLE)",
        OAUTH_CLIENT_REJECTED: "Google rejected FNR’s OAuth client configuration. Contact the administrator. (OAUTH_CLIENT_REJECTED)",
        CREDENTIAL_UNAVAILABLE: "FNR could not access or verify its stored Google connection. Contact the administrator. (CREDENTIAL_UNAVAILABLE)",
        IDENTITY_NOT_VERIFIED: "Google account identity could not be verified. Contact the administrator. (IDENTITY_NOT_VERIFIED)",
        GOOGLE_POLICY_BLOCKED: "Google account or organization policy blocked sign-in. Contact the administrator. (GOOGLE_POLICY_BLOCKED)",
        GOOGLE_RETRY_LATER: "Google temporarily declined the request. Check status later. (GOOGLE_RETRY_LATER)",
        GOOGLE_UNAVAILABLE: "Google authorization did not complete. Contact the administrator if it persists. (GOOGLE_UNAVAILABLE)",
        GOOGLE_RESPONSE_INVALID: "Google returned an unexpected authorization response. Contact the administrator. (GOOGLE_RESPONSE_INVALID)",
        AUTH_RATE_LIMIT: "Too many sign-in attempts. Try again later.",
        AUTH_UNAVAILABLE: "Google connection is temporarily unavailable. Check status again.",
        CONNECTED: "Sign-in completed.",
        SESSION_REQUIRED: "Connect Google in Settings, then retry.",
        DRIVE_ACCESS_REQUIRED: "The approved Google account cannot access the shared file. Check Settings.",
        DRIVE_SAVE_STALE: "Another device changed the shared record. Reload and review before saving again.",
        DRIVE_SAVE_RECOVERY_REQUIRED: "A previous shared save needs verification. Keep local work and contact the administrator.",
        DRIVE_SAVE_BUSY: "Another device is saving. Reload and retry.",
        DRIVE_RECORD_NOT_VERIFIED: "The existing shared file could not be verified. No duplicate was created.",
        DRIVE_RECORD_INVALID: "The shared record is invalid. No replacement was attempted.",
        DRIVE_RECORD_DUPLICATE: "More than one shared file exists. No file was selected.",
        DRIVE_RECORD_CHANGED: "The shared file changed during the read. Try again.",
        DRIVE_RECORD_TOO_LARGE: "The shared file exceeds the supported size.",
        DRIVE_TOKEN_REJECTED: "Google Drive rejected the connection. Check status in Settings.",
        DRIVE_UNAVAILABLE: "Google Drive is temporarily unavailable. Keep local work and retry.",
        CANDIDATE_DATA_DISABLED: "Shared Drive operations are not enabled on this candidate.",
        HANDOFF_INVALID: "The workbook send has invalid or mismatched data. Nothing was sent.",
        HANDOFF_PARTIAL: "Gig handoff saved, but the route order was not confirmed. Keep local work and verify before retrying.",
        HANDOFF_UNCONFIRMED: "The workbook send could not be confirmed. Keep local work and verify before retrying.",
        BACKUP_INVALID: "The backup or clear request is invalid. No replacement was attempted.",
        BACKUP_STALE: "The shared backup changed. Keep local work and review the latest backup before replacing it.",
        BACKUP_RECOVERY_REQUIRED: "A shared backup operation needs verification. Keep local work and contact the administrator.",
        BACKUP_NOT_INITIALIZED: "The existing shared backup has not been verified. No new file was created.",
        BACKUP_EXTERNAL_CHANGE: "The shared backup changed outside its verified revision. Keep local work and contact the administrator.",
        BACKUP_ROUTE_MISMATCH: "The shared backup does not contain the exact route version being cleared. Other work was kept.",
        BACKUP_UNCONFIRMED: "The shared backup operation could not be verified. Keep local work and check the latest backup.",
        CSRF_REQUIRED: "Check the connection status in Settings and retry.",
    });
    const fallback = MESSAGES.AUTH_UNAVAILABLE;
    function notice(code) { return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : fallback; }

    function createConnection({ request, navigate, online, render } = {}) {
        let state = "unknown", email = "", csrf = "", busy = false, lastNotice = "", leaving = false;
        let refreshing = null, permanentQueue = Promise.resolve();
        const listeners = new Set();
        let lastConnected = false;
        function publish(message = lastNotice) {
            lastNotice = message;
            render({ state, email, busy, message, online: online() });
            const connected = state === "connected" && online();
            if (connected !== lastConnected) {
                lastConnected = connected;
                for (const listener of listeners) listener(connected);
            }
        }
        async function call(path, method = "GET", payload, token, timeoutMs = 30000) {
            const options = { method, credentials: "same-origin", cache: "no-store", redirect: "error",
                headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) };
            if (method === "POST") {
                options.headers["content-type"] = "application/json";
                options.body = JSON.stringify(payload);
            }
            if (token) options.headers["x-fmr-csrf"] = token;
            const response = await request(path, options);
            const data = await response.json();
            if (!response.ok) throw Object.assign(Error("Connection request failed"), { code: data?.code, statusCode: response.status, serverMessage: typeof data?.message === "string" ? data.message.slice(0, 1000) : "" });
            return data;
        }
        function refresh(message = "") {
            if (refreshing) return refreshing;
            if (busy) return Promise.resolve();
            if (!online()) { publish("Offline. Saved work is unchanged. Check status when online."); return Promise.resolve(); }
            busy = true; publish(message || "Checking Google connection…");
            const task = (async () => {
                try {
                    const data = await call("/auth/status");
                    if (data?.connected === true && typeof data.email === "string" && data.email &&
                        typeof data.csrfToken === "string" && /^[a-f0-9]{64}$/.test(data.csrfToken)) {
                        state = "connected"; email = data.email; csrf = data.csrfToken;
                    } else if (data?.connected === false) {
                        state = "disconnected"; email = ""; csrf = "";
                    } else throw Error("Invalid connection response");
                    lastNotice = state === "disconnected" && message === MESSAGES.CONNECTED ?
                        "Sign-in returned, but the device session was not verified. (SESSION_NOT_VERIFIED)" : message;
                } catch (error) {
                    state = "unknown"; email = ""; csrf = "";
                    lastNotice = notice(error?.code);
                } finally { busy = false; publish(); }
            })();
            refreshing = task;
            return task.finally(() => { if (refreshing === task) refreshing = null; });
        }
        async function connect(consent = false) {
            if (busy || !online() || state === "unknown" || (state === "connected" && !consent)) return;
            busy = true; publish("Opening Google sign-in…");
            leaving = false;
            try {
                const data = await call("/auth/start", "POST", { consent: consent === true });
                const url = new URL(data?.url);
                if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth" ||
                    url.username || url.password || url.hash) throw Error("Invalid Google redirect");
                leaving = true;
                navigate(url.href);
            } catch (error) { leaving = false; lastNotice = notice(error?.code); }
            finally { if (!leaving) { busy = false; publish(); } }
        }
        async function disconnect() {
            if (busy || !online() || state !== "connected" || !csrf) return;
            busy = true; publish("Disconnecting this device…");
            try {
                const data = await call("/auth/disconnect", "POST", {}, csrf);
                if (data?.connected !== false) throw Error("Invalid disconnect response");
                state = "disconnected"; email = ""; csrf = "";
                lastNotice = "This device is disconnected. Saved work and other devices are unchanged.";
            } catch (error) {
                state = "unknown"; email = ""; csrf = "";
                lastNotice = notice(error?.code);
            } finally { busy = false; publish(); }
        }
        async function executePermanentRequest(kind, payload) {
            if (refreshing) await refreshing;
            const paths = { corrections: "/api/drive/address-corrections", manualWork: "/api/drive/manual-work", optimize: "/optimize", workbookInbox: "/workbook-inbox", routeOrder: "/api/drive/route-order", gigHandoff: "/api/drive/gig-handoff", backupRead: "/api/drive/backup", backupSave: "/api/drive/backup", backupClear: "/api/drive/backup/clear" };
            if (!Object.hasOwn(paths, kind) || (["optimize", "routeOrder", "gigHandoff", "backupSave", "backupClear"].includes(kind) && payload === undefined) || (["workbookInbox", "backupRead"].includes(kind) && payload !== undefined)) throw Error("Unknown Google operation.");
            if (!online()) throw Error("Offline. Saved work stays on this device.");
            if (busy) throw Error("Google connection is being checked. Retry this action.");
            busy = true;
            publish();
            try {
                // The endpoint independently authenticates every request.
                // Reuse the in-memory CSRF only for the currently verified session.
                if (state !== "connected" || !csrf) {
                    const data = await call("/auth/status");
                    if (data?.connected !== true || typeof data.email !== "string" || !data.email ||
                        typeof data.csrfToken !== "string" || !/^[a-f0-9]{64}$/.test(data.csrfToken)) {
                        state = data?.connected === false ? "disconnected" : "unknown";
                        email = ""; csrf = "";
                        throw Object.assign(Error("Connection not verified"), { code: state === "disconnected" ? "SESSION_REQUIRED" : "AUTH_UNAVAILABLE" });
                    }
                    state = "connected"; email = data.email; csrf = data.csrfToken;
                }
                const result = await call(paths[kind], payload === undefined ? "GET" : "POST", payload, payload === undefined ? undefined : csrf, ["optimize", "routeOrder", "gigHandoff", "backupSave", "backupClear"].includes(kind) ? 120000 : kind === "workbookInbox" ? 15000 : 30000);
                lastNotice = "";
                return result;
            } catch (error) {
                if (["SESSION_REQUIRED", "REAUTHORIZATION_REQUIRED"].includes(error?.code)) {
                    state = "disconnected"; email = ""; csrf = "";
                } else if ((!Object.hasOwn(MESSAGES, error?.code ?? "") && !(["optimize", "workbookInbox"].includes(kind) && error?.statusCode && error?.code && error?.serverMessage)) || ["AUTH_UNAVAILABLE", "CSRF_REQUIRED", "DRIVE_TOKEN_REJECTED"].includes(error?.code)) {
                    state = "unknown"; email = ""; csrf = "";
                }
                lastNotice = !Object.hasOwn(MESSAGES, error?.code ?? "") && ["optimize", "workbookInbox"].includes(kind) && error?.serverMessage ? error.serverMessage : notice(error?.code);
                throw Object.assign(Error(lastNotice), { code: error?.code, statusCode: error?.statusCode });
            } finally { busy = false; publish(); }
        }
        function permanentRequest(kind, payload) {
            const pending = permanentQueue.catch(() => {}).then(() => executePermanentRequest(kind, payload));
            permanentQueue = pending;
            return pending;
        }
        return Object.freeze({ refresh, connect, disconnect, permanentRequest, isConnected: () => state === "connected" && online(), subscribe(listener) { listeners.add(listener); listener(state === "connected" && online()); return () => listeners.delete(listener); }, updateAvailability() { publish(); }, resume() { if (leaving) { leaving = false; busy = false; } return refresh(); } });
    }

    function createPermanentRecords({ request, crypto } = {}) {
        const observations = new Map();
        const copy = value => JSON.parse(JSON.stringify(value));
        const remember = (kind, result) => {
            observations.set(kind, copy(result));
            return result;
        };
        async function digest(contents) {
            const bytes = new TextEncoder().encode(contents);
            const hash = await crypto.subtle.digest("SHA-256", bytes);
            return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("");
        }
        async function read(kind, parse) {
            const result = await request(kind);
            if (typeof result?.contents !== "string") throw Error("The existing shared file could not be verified. No duplicate was created.");
            return remember(kind, { record: parse(result.contents), digest: await digest(result.contents) });
        }
        async function save(kind, record, expectedDigest, parse) {
            if (typeof expectedDigest !== "string" || !/^[a-f0-9]{64}$/.test(expectedDigest)) throw Error("Load the shared record before saving.");
            const result = await request(kind, { expectedDigest, record });
            if (typeof result?.contents !== "string" || result.digest !== await digest(result.contents)) throw Error("The shared save could not be verified. Keep local work and reload before retrying.");
            return remember(kind, { record: parse(result.contents), digest: result.digest });
        }
        // Without an observed baseline, an address change may add a new key,
        // but must never overwrite a different already-shared correction.
        function checkNewCorrections(remote, local) {
            const comparable = value => JSON.stringify(value);
            for (const [field, key] of [["corrections", "originalAddressKey"], ["streetRules", "id"]]) {
                const existing = new Map((remote[field] || []).map(row => [row[key], row]));
                if ((local[field] || []).some(row => existing.has(row[key]) && comparable(existing.get(row[key])) !== comparable(row))) {
                    throw Error("A different shared correction already exists. Open Manage Street Corrections, review, and repeat the edit.");
                }
            }
        }
        // Compute a row-level delta from the last actually observed record.
        // A new read supplies CAS, not authority to overwrite an old row.
        const stable = v => Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
            ? Object.fromEntries(Object.keys(v).sort().map(k => [k,stable(v[k])])) : v;
        const same = (a,b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
        const semantic = v => v && Object.fromEntries(Object.entries(v).filter(([k]) => k !== "updatedAt"));
        const sameRow = (a,b) => same(semantic(a),semantic(b));
        const review = () => Object.assign(Error("Another device changed this permanent record. Review the conflicting entry before saving. Local work was kept."), {code:"PERMANENT_DELTA_CONFLICT"});
        function planDelta(kind, observed, local, remote) {
            if (!["corrections","manualWork"].includes(kind) || !local || !remote) throw review();
            const fields = kind === "corrections" ? [["corrections","originalAddressKey"],["streetRules","id"]] :
                [["properties","propertyId"],["templates","templateId"]];
            const delta = {...local}, changed = new Set();
            for (const [field,key] of fields) {
                const base = new Map((observed?.[field] || []).map(x => [x[key],x]));
                const current = new Map((remote[field] || []).map(x => [x[key],x]));
                delta[field] = [];
                for (const row of local[field] || []) {
                    const old = base.get(row[key]), latest = current.get(row[key]);
                    if (sameRow(row,old) || sameRow(row,latest)) continue;
                    if (old ? !same(old,latest) : latest !== undefined) throw review();
                    // Old clocks must never make a confirmed edit silently lose.
                    if (kind === "manualWork" && latest &&
                        Date.parse(row.updatedAt) <= Date.parse(latest.updatedAt)) throw review();
                    delta[field].push(row); changed.add(field);
                }
            }
            if (kind === "corrections") {
                const old = new Set(observed?.removedStreetRuleIds || []);
                const latest = new Set(remote.removedStreetRuleIds || []);
                delta.removedStreetRuleIds = (local.removedStreetRuleIds || []).filter(k => !old.has(k) && !latest.has(k));
                for (const key of delta.removedStreetRuleIds) {
                    const a = (observed?.streetRules || []).find(r => r.id === key);
                    const b = (remote.streetRules || []).find(r => r.id === key);
                    if (!observed || !same(a,b)) throw review();
                }
                if (delta.removedStreetRuleIds.length) changed.add("removedStreetRuleIds");
                // Keep the existing governed version-1 canonical file shape.
                if (delta.correctionsVersion === 1) {
                    delete delta.streetRules;
                    delete delta.removedStreetRuleIds;
                }
            } else {
                // The existing parser requires each template's property. Add
                // only its currently verified remote parent when unchanged.
                const properties = new Map((remote.properties || []).map(p=>[p.propertyId,p]));
                const normalizeKey = globalThis.FMRContract?.addressKey;
                if (typeof normalizeKey !== "function") throw review();
                const propertyKeys = p => [p.address,...(p.addressAliases||[])].map(normalizeKey);
                for (const p of delta.properties) {
                    if ((remote.properties||[]).some(other=>other.propertyId!==p.propertyId&&
                        propertyKeys(other).some(k=>propertyKeys(p).includes(k)))) throw review();
                }
                for (const p of delta.properties) properties.set(p.propertyId,p);
                for (const template of delta.templates) {
                    const parent = properties.get(template.propertyId);
                    if (!parent || parent.archived && template.active) throw review();
                    const competing = (remote.templates || []).find(t=>t.propertyId===template.propertyId&&t.templateId!==template.templateId);
                    if (competing) throw review();
                    if (!delta.properties.some(p=>p.propertyId===parent.propertyId)) delta.properties.push(parent);
                }
            }
            return { changed: changed.size>0, record: delta };
        }
        function observed(kind, digest) {
            const row = observations.get(kind);
            if (!row || row.digest !== digest) throw review();
            return copy(row);
        }
        return Object.freeze({ read, save, checkNewCorrections, planDelta, observed });
    }

    // Durable intent for the existing corrections file, not a new shared
    // record. Scope derives from the authenticated startup owner. One app
    // document holds the origin-wide exclusive startup lock.
    function createCorrectionQueue({storage,scope,api,parse,canUseLocal,isConnected}={}) {
        if(!scope||scope.environment!=="candidate"||!storage||!api||
            [parse,canUseLocal,isConnected].some(fn=>typeof fn!=="function"))throw Error("Shared correction queue unavailable.");
        const key="fmr_correction_intents_v1:"+JSON.stringify([scope.workspaceId,scope.subject,scope.deviceId]);
        const normalize=v=>parse(JSON.stringify(v));
        function load(){
            if(!canUseLocal())throw Error("Local authorization unavailable.");
            const raw=storage.getItem(key);
            if(raw===null)return [];
            if(new TextEncoder().encode(raw).length>8*1024*1024)throw Error("Pending corrections need review.");
            const entries=JSON.parse(raw);
            if(!Array.isArray(entries)||entries.length>100||entries.some(e=>!e||Object.keys(e).length!==2||
                !Object.hasOwn(e,"observed")||!Object.hasOwn(e,"record")))throw Error("Pending corrections need review.");
            return entries.map(e=>({record:normalize(e.record),observed:e.observed===null?null:normalize(e.observed)}));
        }
        function persist(entries){
            if(!canUseLocal())throw Error("Local authorization unavailable.");
            const raw=JSON.stringify(entries);
            if(entries.length>100||new TextEncoder().encode(raw).length>8*1024*1024)throw Error("Pending corrections are full. Sync before editing again.");
            storage.setItem(key,raw);
            if(storage.getItem(key)!==raw)throw Error("Pending correction could not be saved.");
        }
        function enqueue(record,observed){
            const entries=load();
            const entry={record:normalize(record),observed:observed===null?null:normalize(observed)};
            if(!entries.some(e=>JSON.stringify(e)===JSON.stringify(entry)))persist([...entries,entry]);
        }
        let running=null;
        function resume(){
            if(running)return running;
            running=(async()=>{
                let latest=null;
                // Bound to the number already pending at entry, no polling.
                const limit=load().length;
                for(let i=0;i<limit;i++){
                    const e=load()[0];if(!e||!isConnected())break;
                    const remote=await api.read("corrections",parse);
                    const delta=api.planDelta("corrections",e.observed,e.record,remote.record);
                    latest=delta.changed?await api.save("corrections",delta.record,remote.digest,parse):remote;
                    const current=load();
                    if(JSON.stringify(current[0])!==JSON.stringify(e))throw Error("Pending corrections changed. Review before retrying.");
                    persist(current.slice(1));
                }
                return {pending:load().length,latest};
            })().finally(()=>{running=null;});
            return running;
        }
        return Object.freeze({enqueue,resume,count:()=>load().length});
    }

    function createWorkbookHandoff({ request } = {}) {
        async function send(kind, payload, updatedAt, gigHandoffSaved) {
            const result = await request(kind, payload);
            if (result?.ok !== true || result.updatedAt !== updatedAt ||
                result.routeOrderSaved !== (kind === "routeOrder") || result.gigHandoffSaved !== gigHandoffSaved) {
                throw Error("The workbook send could not be confirmed. Keep local work and verify before retrying.");
            }
            return result;
        }
        return Object.freeze({
            routeOrder: (routeOrder, gigHandoff) => send("routeOrder", { routeOrder, gigHandoff }, routeOrder.updatedAt, gigHandoff !== null),
            gigHandoff: handoff => send("gigHandoff", handoff, handoff.updatedAt, true),
        });
    }

    function createRollingBackupConnection({ request, crypto } = {}) {
        const unconfirmed = () => Object.assign(Error(MESSAGES.BACKUP_UNCONFIRMED), { code: "BACKUP_UNCONFIRMED" });
        async function digest(contents) {
            const bytes = new TextEncoder().encode(contents);
            const hash = await crypto.subtle.digest("SHA-256", bytes);
            return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("");
        }
        function metadata(result, field) {
            const keys = ["revision", "digest", "deviceLabel", "updatedAt", field];
            if (!result || typeof result !== "object" || Array.isArray(result) ||
                Object.keys(result).length !== keys.length || !keys.every(k => Object.hasOwn(result, k)) ||
                !Number.isSafeInteger(result.revision) || result.revision < 1 ||
                typeof result.digest !== "string" || !/^[a-f0-9]{64}$/.test(result.digest) ||
                typeof result.deviceLabel !== "string" || !result.deviceLabel.trim() || result.deviceLabel.length > 80 ||
                typeof result.updatedAt !== "string" || !Number.isFinite(Date.parse(result.updatedAt)) ||
                new Date(result.updatedAt).toISOString() !== result.updatedAt) throw unconfirmed();
            return result;
        }
        async function read() {
            const result = metadata(await request("backupRead"), "contents");
            if (typeof result.contents !== "string" || await digest(result.contents) !== result.digest) throw unconfirmed();
            return result;
        }
        async function mutate(kind, input) {
            // Capture the exact operation before it enters the shared queue.
            // Never choose or advance expectedRevision in this adapter.
            const payload = JSON.parse(JSON.stringify(input));
            const result = metadata(await request(kind, payload), "operationId");
            if (result.operationId !== payload.operationId || result.revision !== payload.expectedRevision + 1 ||
                result.deviceLabel !== payload.deviceLabel) throw unconfirmed();
            if (kind === "backupSave" && await digest(JSON.stringify(payload.backup, null, 2)) !== result.digest) throw unconfirmed();
            return result;
        }
        return Object.freeze({ read, save: input => mutate("backupSave", input), clear: input => mutate("backupClear", input) });
    }

    function mount(root) {
        const doc = root.document;
        const panel = doc.getElementById("fmrConnectionPanel");
        if (!panel) return;
        const status = doc.getElementById("fmrConnectionStatus");
        const message = doc.getElementById("fmrConnectionNotice");
        const connect = doc.getElementById("fmrConnectionConnect");
        const reconnect = doc.getElementById("fmrConnectionReconnect");
        const disconnect = doc.getElementById("fmrConnectionDisconnect");
        const check = doc.getElementById("fmrConnectionCheck");
        const menu = doc.getElementById("pageMenu");
        const controller = createConnection({
            request: (path, options) => root.fetch(path, options),
            navigate: url => root.location.assign(url),
            online: () => root.navigator.onLine !== false,
            render(view) {
                status.textContent = !view.online ? "Offline — connection not verified" :
                    view.state === "connected" ? "Connected: " + view.email :
                    view.state === "disconnected" ? "Not connected" : "Connection not verified";
                message.textContent = view.message;
                connect.hidden = view.state !== "disconnected";
                reconnect.hidden = view.state === "unknown";
                disconnect.hidden = view.state !== "connected";
                for (const button of [connect, reconnect, disconnect, check]) button.disabled = view.busy || !view.online;
            },
        });
        root.FMRRollingBackupConnection = createRollingBackupConnection({ request: controller.permanentRequest, crypto: root.crypto });
        root.FMRWorkbookHandoff = createWorkbookHandoff({ request: controller.permanentRequest });
        root.FMRRouteConnection = Object.freeze({ request: controller.permanentRequest, isConnected: controller.isConnected, subscribe: controller.subscribe });
        root.FMRPermanentRecords = createPermanentRecords({ request: controller.permanentRequest, crypto: root.crypto });
        connect.addEventListener("click", () => void controller.connect(false));
        reconnect.addEventListener("click", () => void controller.connect(true));
        disconnect.addEventListener("click", () => void controller.disconnect());
        check.addEventListener("click", () => void controller.refresh());
        root.addEventListener("online", () => void controller.refresh());
        root.addEventListener("offline", () => controller.updateAvailability());
        root.addEventListener("pageshow", event => { if (event.persisted) void controller.resume(); });
        const fragment = /^#google-connection=([A-Z_]+)$/.exec(root.location.hash);
        if (fragment) {
            root.history.replaceState(null, "", root.location.pathname + root.location.search);
            if (menu) {
                menu.value = "settings";
                menu.dispatchEvent(new root.Event("change", { bubbles: true }));
            }
        }
        menu?.addEventListener("change", () => { if (menu.value === "settings") void controller.refresh(); });
        void controller.refresh(fragment ? notice(fragment[1]) : "");
        return controller;
    }

    return Object.freeze({ createConnection, createPermanentRecords, createCorrectionQueue, createWorkbookHandoff, createRollingBackupConnection, mount });
});
