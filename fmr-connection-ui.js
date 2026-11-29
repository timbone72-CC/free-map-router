(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else if (root?.document) api.mount(root);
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
        AUTH_RATE_LIMIT: "Too many sign-in attempts. Try again later.",
        AUTH_UNAVAILABLE: "Google connection is temporarily unavailable. Check status again.",
        CONNECTED: "Sign-in completed.",
    });
    const fallback = MESSAGES.AUTH_UNAVAILABLE;
    function notice(code) { return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : fallback; }

    function createConnection({ request, navigate, online, render } = {}) {
        let state = "unknown", email = "", csrf = "", busy = false, lastNotice = "", leaving = false;
        function publish(message = lastNotice) {
            lastNotice = message;
            render({ state, email, busy, message, online: online() });
        }
        async function call(path, method = "GET", payload, token) {
            const options = { method, credentials: "same-origin", cache: "no-store", redirect: "error",
                headers: { accept: "application/json" }, signal: AbortSignal.timeout(30000) };
            if (method === "POST") {
                options.headers["content-type"] = "application/json";
                options.body = JSON.stringify(payload);
            }
            if (token) options.headers["x-fmr-csrf"] = token;
            const response = await request(path, options);
            const data = await response.json();
            if (!response.ok) throw Object.assign(Error("Connection request failed"), { code: data?.code });
            return data;
        }
        async function refresh(message = "") {
            if (busy) return;
            if (!online()) { publish("Offline. Saved work is unchanged. Check status when online."); return; }
            busy = true; publish(message || "Checking Google connection…");
            try {
                const data = await call("/auth/status");
                if (data?.connected === true && typeof data.email === "string" && data.email &&
                    typeof data.csrfToken === "string" && /^[a-f0-9]{64}$/.test(data.csrfToken)) {
                    state = "connected"; email = data.email; csrf = data.csrfToken;
                } else if (data?.connected === false) {
                    state = "disconnected"; email = ""; csrf = "";
                } else throw Error("Invalid connection response");
                lastNotice = message;
            } catch (error) {
                state = "unknown"; email = ""; csrf = "";
                lastNotice = notice(error?.code);
            } finally { busy = false; publish(); }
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
        return Object.freeze({ refresh, connect, disconnect, updateAvailability() { publish(); }, resume() { if (leaving) { leaving = false; busy = false; } return refresh(); } });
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

    return Object.freeze({ createConnection, mount });
});
