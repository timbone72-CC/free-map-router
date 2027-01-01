(function attachWorkspaceControls(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceControls = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildWorkspaceControls() {
    "use strict";
    const messages = Object.freeze({
        IDENTITY_REQUIRED: "Google verification expired. Refresh Google verification to resume; do not register again.",
        SESSION_REQUIRED: "Sign in with Google to reconnect this device.",
        AUTH_RATE_LIMITED: "Too many requests. Try again later.",
        WORKSPACE_POLICY_STALE: "The device status changed. Check status before continuing.",
        DEVICE_REQUIRED: "Register this device first.",
        ENROLLMENT_DENIED: "This action is not authorized for this device.",
        PASSKEY_NOT_COMPLETED: "Passkey verification was not completed.",
        PASSKEY_BROWSER_UNSUPPORTED: "This browser does not support the required passkey verification.",
        SAVE_CONFIRMATION_REQUIRED: "Save all eight codes, check the saved-codes box, and paste one complete code.",
        ENROLLMENT_EXPIRED: "The verification window expired. Check status and resume this step.",
        RECOVERY_RECEIPT_UNCONFIRMED: "Code confirmation could not be verified. Check status before retrying.",
        INSTALLATION_STORAGE_UNAVAILABLE: "Device storage is unavailable. Do not register again until this is checked.",
        AUTH_UNAVAILABLE: "Connection could not be confirmed. Check status before trying again.",
    });
    // Explicit mount only. The trusted startup composition must select
    // this panel, never enable it based on a URL flag or client role claim.
    function mountWorkspaceControls({ document, container, controller, window, onConnected = () => {}, onDisconnected = () => {},
        resumeVerifiedIdentity = false, onSignOut = () => {}, onChecking = () => {} } = {}) {
        if (!document || !container || !controller || typeof window?.addEventListener !== "function")
            throw Error("Workspace controls configuration incomplete.");
        let active = true, busy = false, stage = "unknown", observedVersion = null, codesVisible = false, recovering = false;
        let recoveryNeedsVerification = false;
        // The same-tab marker remembers only an already selected screen, not
        // identity, a recovery code, a passkey challenge or authorization.
        const continuationKey = "fmr_workspace_recovery_continuation";
        function rememberRecovery(value) {
            try {
                if (value) window.sessionStorage.setItem(continuationKey, "recovery");
                else window.sessionStorage.removeItem(continuationKey);
            } catch {} // Sign-in remains available if session storage is blocked.
        }
        try { recovering = resumeVerifiedIdentity && window.sessionStorage.getItem(continuationKey) === "recovery"; }
        catch {}
        rememberRecovery(false);
        async function startSignIn() {
            rememberRecovery(recovering);
            try { await controller.startSignIn(); }
            catch (e) { rememberRecovery(false); throw e; }
        }
        const panel = document.createElement("section");
        panel.className = "panel";
        panel.setAttribute("aria-label", "Workspace connection");
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        const actions = document.createElement("div"), details = document.createElement("div"), codes = document.createElement("div");
        actions.className = "btnRow";
        const heading = document.createElement("h3");
        heading.textContent = "Workspace connection";
        panel.append(heading, status, actions, details, codes);
        container.append(panel);
        function clear(node) { node.replaceChildren(); }
        function say(message) { if (active) status.textContent = message; }
        function clearSecrets() {
            clear(codes); clear(details); codesVisible = false;
        }
        function button(parent, text, fn) {
            const b = document.createElement("button");
            b.type = "button"; b.className = "btn btnSmall"; b.textContent = text; b.disabled = busy;
            b.addEventListener("click", () => run(fn));
            parent.append(b);
            return b;
        }
        function field(parent, label, type = "text") {
            const wrapper = document.createElement("label"), input = document.createElement("input");
            wrapper.textContent = label + " ";
            input.type = type; input.autocomplete = "off"; input.spellcheck = false;
            if (type === "password") input.maxLength = 128;
            if (type === "checkbox") { wrapper.style && (wrapper.style.display = "block"); input.style && (input.style.width = "auto"); }
            wrapper.append(input); parent.append(wrapper); return input;
        }
        async function run(fn) {
            if (!active || busy) return;
            busy = true;
            for (const b of panel.querySelectorAll("button")) b.disabled = true;
            try { await fn(); }
            catch (e) {
                if (e?.code === "IDENTITY_REQUIRED" && recovering) {
                    recoveryNeedsVerification = true; render();
                    say("Google verification expired. Refresh Google verification to return to recovery, then enter your saved code.");
                } else if (e?.code === "IDENTITY_REQUIRED") say(stage === "codes"
                    ? "Google verification expired. Save your codes first, then use Refresh Google verification. Your device and passkey are retained."
                    : "Google verification is required to check this registered device. Use Sign in with Google to resume; do not register again.");
                else say(Object.hasOwn(messages, e?.code) ? messages[e.code] : "Action could not be confirmed. Check status before trying again.");
            }
            finally {
                busy = false;
                if (active) for (const b of panel.querySelectorAll("button")) b.disabled = false;
            }
        }
        function connected(result) {
            if (!active) return;
            recovering = false; recoveryNeedsVerification = false;
            stage = "connected"; clearSecrets(); render();
            say("Device session connected. Normal work does not need another sign-in.");
            return onConnected(result);
        }
        async function check() {
            if (codesVisible) { say("Save and confirm your recovery codes before leaving this step."); return; }
            onChecking();
            const result = await controller.status();
            if (!active) return;
            if (result.connected) return connected(result);
            onDisconnected();
            if (!result.installationRegistered) {
                recovering = false; recoveryNeedsVerification = false;
                stage = "unregistered"; render(); say("This browser has no device registration. Sign in with Google, then register this device."); return;
            }
            stage = "unknown"; render();
            const inspected = await controller.inspectInstallation();
            if (!active) return;
            stage = inspected.stage; observedVersion = inspected.version;
            // Server inspection is authoritative even with a callback marker.
            recovering = recovering && stage === "recovery";
            recoveryNeedsVerification = false; render();
            const stateText = { pending: "Waiting for approval on an authorized administrator device.",
                bootstrap: "First owner device. Enter the private enrollment approval.",
                recovery: "Waiting for owner device approval. Use recovery only if access to the other owner devices is lost.",
                codes: "Passkey created. Enter one of your saved recovery codes to finish setup. If you lost them, request a replacement set.",
                approved: "Device approved. Connect this device to continue.",
                expired: "Device registration expired. Contact the owner for replacement.",
                revoked: "Device access revoked. Contact the owner for replacement." };
            say(recovering ? "Use a saved recovery code to replace lost owner access." : stateText[stage]);
            // The fixed callback marker is only a UX hint. Session issuance
            // still requires the server's fresh proof and approved credential.
            if (stage === "approved" && resumeVerifiedIdentity) {
                resumeVerifiedIdentity = false;
                const connectedDevice = await controller.connectSession();
                if (active && connectedDevice.connected) await connected(connectedDevice);
            }
        }
        async function register(label) {
            await controller.registerDevice(label);
            if (active) await check();
        }
        function showCodes() {
            if (!active) return;
            recovering = false; recoveryNeedsVerification = false;
            stage = "codes"; render();
            controller.revealCodes(values => {
                if (!active) return;
                clear(codes);
                const warning = document.createElement("p");
                warning.textContent = "Save all eight codes offline. They will not be shown again after you leave this page.";
                const list = document.createElement("ol");
                for (const value of values) {
                    const li = document.createElement("li"); li.textContent = value; list.append(li);
                }
                codes.append(warning, list);
                codesVisible = true;
            });
            say("Passkey created. Save all eight recovery codes, check the box, paste one code, then confirm. This is the final setup step.");
        }
        function cancelRecovery() {
            recovering = false; recoveryNeedsVerification = false; rememberRecovery(false);
            render(); say(stage === "recovery" ? "Waiting for owner device approval." : "Check status before continuing.");
        }
        function render() {
            if (!active) return;
            clear(actions); clear(details);
            if (stage === "connected") {
                button(actions, "Check status", check);
                button(actions, "Sign out", async () => {
                    onSignOut();
                    await controller.signOut();
                    if (!active) return;
                    onDisconnected();
                    stage = "unknown"; render(); say("Signed out. Saved work stays on this device.");
                });
                return;
            }
            if (stage !== "codes") {
                button(actions, recoveryNeedsVerification ? "Refresh Google verification" : "Sign in with Google", startSignIn);
                button(actions, "Check status", check);
            }
            if (recovering && recoveryNeedsVerification) {
                button(actions, "Cancel recovery", cancelRecovery);
                return;
            }
            if (stage === "unregistered") {
                const label = field(details, "Device name"); label.maxLength = 80;
                button(details, "Register device", () => register(label.value));
                if (typeof controller.acceptInvitation === "function") button(details, "Accept workspace invitation", async () => {
                    await controller.acceptInvitation();
                    say("Invitation accepted. Wait for your administrator to activate membership, then sign in and register.");
                });
            } else if (stage === "approved") {
                button(actions, "Connect device", async () => {
                    const result = await controller.connectSession();
                    if (result.connected) await connected(result); else await check();
                });
            } else if (stage === "recovery" && !recovering) {
                button(actions, "Recover lost owner access", async () => {
                    if (!window.confirm("Recovery revokes the other owner devices. Continue only if you have lost access to them.")) return;
                    recovering = true; await check();
                });
            } else if (stage === "bootstrap" || stage === "recovery") {
                const first = stage === "bootstrap", input = field(details, first ? "Private approval secret" : "Saved recovery code", "password");
                if (!first) button(actions, "Cancel recovery", cancelRecovery);
                button(details, first ? "Enroll owner device" : "Recover owner access", async () => {
                    const secret = input.value.trim(); input.value = "";
                    if (first) await controller.bootstrapOwner(observedVersion, secret);
                    else await controller.recoverOwner(observedVersion, secret);
                    showCodes();
                });
            } else if (stage === "codes") {
                button(actions, "Refresh Google verification", async () => {
                    if (!window.confirm("Refreshing sign-in clears the displayed codes. Save them first or use restricted replacement after returning.")) return;
                    clearSecrets(); await controller.startSignIn();
                });
                const saved = field(details, "I saved all eight recovery codes", "checkbox");
                const code = field(details, "Enter one saved code", "password");
                button(details, "Confirm saved codes", async () => {
                    const value = code.value.trim(); code.value = "";
                    if (!saved.checked || !value) { say(messages.SAVE_CONFIRMATION_REQUIRED); return; }
                    say("Confirming saved codes and verifying your passkey…");
                    await controller.acknowledgeCodes(value, true);
                    if (!active) return;
                    clearSecrets(); stage = "approved"; render();
                    say("Recovery codes confirmed. Connecting this device…");
                    try {
                        const result = await controller.connectSession();
                        if (active && result.connected) await connected(result);
                        else if (active) say("Recovery codes confirmed. Select Connect device to finish.");
                    } catch (e) {
                        if (active) say(e?.code === "IDENTITY_REQUIRED" ? "Recovery codes confirmed. Sign in with Google once to connect; no need to enter codes again."
                            : "Recovery codes confirmed. Select Connect device or Check status to finish; no need to enter codes again.");
                    }
                });
                const lost = field(details, "I lost the displayed codes and need a replacement set", "checkbox");
                button(details, "Replace lost codes", async () => {
                    if (!lost.checked) { say("Confirm that the codes are lost before replacing them."); return; }
                    // Explicit replacement invalidates the old set. Clear
                    // its display even if the new response is uncertain.
                    clearSecrets(); render();
                    await controller.replaceLostCodes(true);
                    showCodes();
                });
                button(actions, "Leave recovery", async () => {
                    if (!window.confirm("Leave recovery? Codes will disappear. If you did not save them, use restricted replacement after signing in again.")) return;
                    clearSecrets(); dispose();
                });
            }
        }
        function dispose() {
            if (!active) return;
            active = false;
            clearSecrets(); clear(actions); controller.dispose();
            window.removeEventListener("pagehide", dispose);
            panel.remove();
        }
        window.addEventListener("pagehide", dispose);
        render(); say("Checking device connection…");
        // No polling, automatic registration, silent OAuth navigation or
        // automatic recovery. Initial check only; subsequent work is explicit.
        const ready = run(check);
        return Object.freeze({ ready, dispose });
    }
    return Object.freeze({ mountWorkspaceControls });
});
