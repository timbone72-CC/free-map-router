(function attachWorkspaceBrowser(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceBrowser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildWorkspaceBrowser() {
    "use strict";
    const origins = Object.freeze([
        "https://auth-candidate---fmr-route-optimizer-nigrg27taq-uc.a.run.app",
        "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app",
    ]);
    const dbName = "fmr-workspace-installation-v1", storeName = "installation", key = "credential";
    const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) &&
        Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
    const token = v => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
    const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
    const version = v => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));
    const hash = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
    const validCredential = v => exact(v, ["deviceId", "secret"]) && uuid(v.deviceId) && token(v.secret);
    const failure = code => Object.assign(Error(code), { code });
    const codesValid = v => Array.isArray(v) && v.length === 8 && Array.from(v).every(token) && new Set(v).size === 8;
    const errorCodes = new Set(["IDENTITY_REQUIRED", "SESSION_REQUIRED", "DEVICE_REQUIRED", "MANAGEMENT_DENIED",
        "ENROLLMENT_DENIED", "AUTH_RATE_LIMITED", "WORKSPACE_POLICY_STALE", "AUTH_UNAVAILABLE", "CSRF_REQUIRED"]);
    const businessErrors = new Set(["BUSINESS_DENIED","BUSINESS_UNAVAILABLE","CANDIDATE_DATA_DISABLED","ENTITLEMENT_FEATURE",
        "ENTITLEMENT_INACTIVE","ENTITLEMENT_LIMIT","DRIVE_ACCESS_REQUIRED","DRIVE_SAVE_STALE","DRIVE_SAVE_RECOVERY_REQUIRED",
        "DRIVE_SAVE_BUSY","DRIVE_RECORD_NOT_VERIFIED","DRIVE_RECORD_INVALID","DRIVE_RECORD_DUPLICATE","DRIVE_RECORD_CHANGED",
        "DRIVE_RECORD_TOO_LARGE","DRIVE_TOKEN_REJECTED","DRIVE_UNAVAILABLE","HANDOFF_INVALID","HANDOFF_PARTIAL",
        "HANDOFF_UNCONFIRMED","BACKUP_INVALID","BACKUP_STALE","BACKUP_RECOVERY_REQUIRED","BACKUP_NOT_INITIALIZED",
        "BACKUP_EXTERNAL_CHANGE","BACKUP_ROUTE_MISMATCH","BACKUP_UNCONFIRMED","HOME_BY_CONFLICT","ADDRESS_NOT_FOUND",
        "GOOGLE_ROUTE_FAILED","GOOGLE_GEOCODE_FAILED","INVALID_GEOCODE_RESULT","WORKBOOK_INBOX_TOO_LARGE","WORKBOOK_INBOX_INVALID","INVALID_SAVE",
        "BASELINE_INVALID","FIELD_CONFLICT","MANUAL_PIN_PROTECTED","STALE_EPOCH_OR_REVISION",
        "STALE_GENERATION","STALE_DELETION","IDENTITY_CONFLICT","DELETED_OR_CONFLICTING_IDENTITY",
        "ALIAS_HISTORY_REQUIRED","SHARED_ACCESS_DENIED","SHARED_RECORD_CHANGED","SHARED_RECOVERY_REQUIRED",
        "SHARED_REFERENCE_CHECK_REQUIRED","SHARED_LIMIT","INVALID_SHARED_DATA","INVALID_BASE","OPERATION_ID_REUSED",
        "DUPLICATE_CHANGE","PROTECTED_REFERENCE","ROUTE_SYNC_REFERENCE_CONFLICT"]);

    // Dedicated origin-local installation storage. No localStorage, export,
    // business backup, cloud synchronization, or automatic replacement.
    // This is browser storage, not a hardware-protected private key.
    function createInstallationVault(indexedDB) {
        if (typeof indexedDB?.open !== "function") throw failure("INSTALLATION_STORAGE_UNAVAILABLE");
        let opening;
        function open() {
            if (!opening) opening = new Promise((resolve, reject) => {
                const req = indexedDB.open(dbName, 1);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName);
                };
                req.onerror = req.onblocked = () => reject(failure("INSTALLATION_STORAGE_UNAVAILABLE"));
                req.onsuccess = () => {
                    const db = req.result;
                    db.onversionchange = () => { db.close(); opening = null; };
                    resolve(db);
                };
            }).catch(e => { opening = null; throw e; });
            return opening;
        }
        async function operation(mode, action) {
            const db = await open();
            return new Promise((resolve, reject) => {
                try {
                    const tx = db.transaction(storeName, mode);
                    const req = action(tx.objectStore(storeName));
                    tx.oncomplete = () => resolve(req.result);
                    tx.onabort = tx.onerror = () => reject(failure("INSTALLATION_STORAGE_UNAVAILABLE"));
                } catch { reject(failure("INSTALLATION_STORAGE_UNAVAILABLE")); }
            });
        }
        return Object.freeze({
            async read() {
                const value = await operation("readonly", s => s.get(key));
                if (value === undefined) return null;
                if (!validCredential(value)) throw failure("INSTALLATION_STORAGE_INVALID");
                return Object.freeze({ ...value });
            },
            async add(value) {
                if (!validCredential(value)) throw failure("INSTALLATION_STORAGE_INVALID");
                await operation("readwrite", s => s.add({ ...value }, key));
            },
        });
    }

    // Use native WebAuthn JSON converters rather than implementing our own
    // credential serialization. Unsupported browsers fail closed.
    function createNativePasskeys({ credentials, PublicKeyCredential, hostname } = {}) {
        const available = () => typeof credentials?.create === "function" && typeof credentials?.get === "function" &&
            typeof PublicKeyCredential?.parseCreationOptionsFromJSON === "function" &&
            typeof PublicKeyCredential?.parseRequestOptionsFromJSON === "function";
        async function invoke(method, parser, options) {
            if (!available()) throw failure("PASSKEY_BROWSER_UNSUPPORTED");
            let value;
            try { value = await credentials[method]({ publicKey: PublicKeyCredential[parser](options) }); }
            catch { throw failure("PASSKEY_NOT_COMPLETED"); }
            if (typeof value?.toJSON !== "function") throw failure("PASSKEY_BROWSER_UNSUPPORTED");
            const result = value.toJSON();
            if (!result || typeof result.id !== "string" || result.type !== "public-key") throw failure("PASSKEY_NOT_COMPLETED");
            return result;
        }
        async function assertion(options) {
            if (!options || !token(options.challenge) || options.rpId !== hostname ||
                options.userVerification !== "required" || !Array.isArray(options.allowCredentials) ||
                options.allowCredentials.length !== 1) throw failure("PASSKEY_OPTIONS_INVALID");
            return invoke("get", "parseRequestOptionsFromJSON", options);
        }
        async function enroll(issued) {
            const options = issued?.registrationOptions;
            if (!options || !token(options.challenge) || !token(issued.possessionChallenge) ||
                issued.possessionChallenge === options.challenge || issued.rpID !== hostname ||
                options.rp?.id !== hostname || options.authenticatorSelection?.userVerification !== "required")
                throw failure("PASSKEY_OPTIONS_INVALID");
            const registration = await invoke("create", "parseCreationOptionsFromJSON", options);
            const proof = await assertion({ challenge: issued.possessionChallenge, rpId: hostname,
                allowCredentials: [{ id: registration.id, type: "public-key" }], userVerification: "required" });
            return { registrationChallenge: options.challenge, possessionChallenge: issued.possessionChallenge, registration, assertion: proof };
        }
        return Object.freeze({ assertion, enroll });
    }

    function createWorkspaceBrowserAuth({ origin, fetchImpl, vault, locks, navigate, passkeys, clock = Date.now } = {}) {
        if (!origins.includes(origin) || typeof fetchImpl !== "function" || typeof vault?.read !== "function" ||
            typeof vault?.add !== "function" || typeof locks?.request !== "function" || typeof navigate !== "function" ||
            typeof passkeys?.enroll !== "function" || typeof passkeys?.assertion !== "function")
            throw failure("WORKSPACE_BROWSER_CONFIGURATION");
        let csrf = null, busy = false, displayedCodes = null, disposed = false;
        function clearCodes() { if (displayedCodes) displayedCodes.fill(""); displayedCodes = null; }
        async function once(work) {
            if (disposed) throw failure("AUTH_CONTROLLER_CLOSED");
            if (busy) throw failure("AUTH_OPERATION_BUSY");
            busy = true;
            try {
                const result = await work();
                if (disposed) throw failure("AUTH_CONTROLLER_CLOSED");
                return result;
            } finally { busy = false; }
        }
        async function request(path, { method = "POST", body = {}, device = true, protectedWrite = false } = {}) {
            if (disposed) throw failure("AUTH_CONTROLLER_CLOSED");
            const headers = { accept: "application/json" };
            if (method === "POST") headers["content-type"] = "application/json";
            if (device) {
                const credential = await vault.read();
                if (!validCredential(credential)) throw failure("DEVICE_REQUIRED");
                headers["x-fmr-device-id"] = credential.deviceId;
                headers["x-fmr-device-secret"] = credential.secret;
            }
            if (protectedWrite) {
                if (!hash(csrf)) throw failure("SESSION_REQUIRED");
                headers["x-fmr-csrf"] = csrf;
            }
            if (disposed) throw failure("AUTH_CONTROLLER_CLOSED");
            let response, result;
            try {
                response = await fetchImpl(origin + "/workspace-auth/" + path, { method, headers, credentials: "same-origin",
                    cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
                    signal: AbortSignal.timeout(path.startsWith("business/") && method === "POST" ? 120000 : 30000), ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
                result = await response.json();
            } catch { throw failure("AUTH_UNAVAILABLE"); }
            if (disposed) throw failure("AUTH_CONTROLLER_CLOSED");
            if (!response.ok) {
                if (response.status === 401) csrf = null;
                const code = errorCodes.has(result?.code) || (path.startsWith("business/") && businessErrors.has(result?.code)) ?
                    result.code : "AUTH_UNAVAILABLE";
                const retry = response.headers?.get?.("retry-after");
                const retryAfterSeconds = code === "AUTH_RATE_LIMITED" && response.status === 429
                    ? (typeof retry === "string" && /^[1-9][0-9]{0,2}$/.test(retry) && Number(retry) <= 900
                        ? Number(retry) : 60) : null;
                throw Object.assign(failure(code), { statusCode: response.status,
                    ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}) });
            }
            if (!result || typeof result !== "object" || Array.isArray(result)) throw failure("AUTH_UNAVAILABLE");
            return result;
        }
        async function statusInternal() {
            csrf = null;
            const credential = await vault.read();
            if (!credential) return { connected: false, installationRegistered: false };
            if (!validCredential(credential)) throw failure("INSTALLATION_STORAGE_INVALID");
            const result = await request("status", { method: "GET" });
            if (result.connected === false) return { connected: false, installationRegistered: true };
            if (result.connected !== true || !hash(result.csrfToken) || !Number.isSafeInteger(result.expiresAt) ||
                result.expiresAt <= clock()) throw failure("AUTH_UNAVAILABLE");
            csrf = result.csrfToken;
            return { connected: true, installationRegistered: true, expiresAt: result.expiresAt };
        }
        async function startSignIn() {
            return once(async () => {
                clearCodes(); csrf = null;
                const result = await request("start", { device: false });
                let url;
                try { url = new URL(result.url); } catch { throw failure("AUTH_UNAVAILABLE"); }
                if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth" ||
                    url.username || url.password || url.hash || url.searchParams.getAll("redirect_uri").length !== 1 ||
                    url.searchParams.get("redirect_uri") !== origin + "/workspace-auth/callback") throw failure("AUTH_UNAVAILABLE");
                navigate(url.href);
            });
        }
        async function registerDevice(label) {
            return once(() => locks.request("fmr-workspace-device-register", { mode: "exclusive" }, async () => {
                if (await vault.read()) throw failure("INSTALLATION_ALREADY_REGISTERED");
                if (typeof label !== "string" || !label.trim() || label.length > 80) throw failure("DEVICE_LABEL_INVALID");
                const result = await request("device/register", { device: false, body: { label: label.trim() } });
                const credential = { deviceId: result.device?.deviceId, secret: result.secret };
                if (!validCredential(credential) || result.device.status !== "pending" || !version(result.version))
                    throw failure("AUTH_UNAVAILABLE");
                // Only return non-secret metadata, after committed local save.
                await vault.add(credential);
                return { deviceId: credential.deviceId, status: "pending", version: result.version };
            }));
        }
        async function inspectInstallation() {
            return once(async () => {
                const result = await request("device/inspect");
                if (!exact(result, ["stage", "version"]) || !version(result.version) ||
                    !["pending", "bootstrap", "recovery", "codes", "approved", "expired", "revoked"].includes(result.stage))
                    throw failure("AUTH_UNAVAILABLE");
                return result;
            });
        }
        async function managementOverview() {
            return once(async () => {
                const result = await request("manage/overview", { method: "GET" });
                if (!version(result.version) || !["owner", "admin"].includes(result.self?.role) ||
                    typeof result.self.subject !== "string" || !Array.isArray(result.members) || !Array.isArray(result.devices))
                    throw failure("AUTH_UNAVAILABLE");
                return result;
            });
        }
        async function permissionSettings(targetSubject) {
            return once(async () => {
                if (typeof targetSubject !== "string" || !targetSubject) throw failure("MANAGEMENT_DENIED");
                if (!(await statusInternal()).connected) throw failure("SESSION_REQUIRED");
                const result = await request("manage/permissions", { protectedWrite: true, body: { targetSubject } });
                if (!version(result.version) || !Array.isArray(result.grants) || !Array.isArray(result.ceiling))
                    throw failure("AUTH_UNAVAILABLE");
                return result;
            });
        }
        // Fixed operation names only. Reuse current cookie/device and CSRF;
        // no OAuth redirect, passkey prompt or automatic write retry.
        async function businessOperation(name, input) {
            return once(async () => {
                const operations = {
                    readSharedSync: ["shared-sync", "GET"], saveSharedSync: ["shared-sync", "POST"],
                    readActiveRoute: ["active-route", "GET"], readActiveRouteCombined: ["active-route/combined", "GET"], prepareActiveRoute: ["active-route/intent", "POST"],
                    saveActiveRoute: ["active-route", "POST"], retireActiveRoute: ["active-route/retire", "POST"],
                    appEntry: ["app-entry", "GET"], isolatedRouteTestEntry:["app-entry/isolated-route-test","GET"], optimize: ["optimize", "POST"], inbox: ["workbook-inbox", "GET"],
                    readCorrections: ["address-corrections", "GET"], saveCorrections: ["address-corrections", "POST"],
                    readManualWork: ["manual-work", "GET"], saveManualWork: ["manual-work", "POST"],
                    routeOrder: ["route-order", "POST"], gigHandoff: ["gig-handoff", "POST"],
                    readBackup: ["backup", "GET"], saveBackup: ["backup", "POST"], clearBackup: ["backup/clear", "POST"],
                };
                if (!Object.hasOwn(operations, name)) throw failure("MANAGEMENT_DENIED");
                const [path, method] = operations[name];
                if (method === "POST" && !hash(csrf) && !(await statusInternal()).connected) throw failure("SESSION_REQUIRED");
                return request("business/" + path, { method, protectedWrite: method === "POST", body: input });
            });
        }
        async function acceptInvitation() {
            return once(async () => {
                const result = await request("invite/accept", { device: false });
                if (result.accepted !== true) throw failure("AUTH_UNAVAILABLE");
                return { accepted: true };
            });
        }
        async function completeAdminEnrollment() {
            return once(async () => {
                if (!(await statusInternal()).connected) throw failure("SESSION_REQUIRED");
                const issued = await request("manage/admin-enrollment/take", { protectedWrite: true });
                if (!version(issued.version) || !uuid(issued.ownerDeviceId) || !Number.isSafeInteger(issued.expiresAt) ||
                    issued.expiresAt <= clock()) throw failure("AUTH_UNAVAILABLE");
                const signed = await passkeys.enroll(issued);
                const result = await request("manage/admin-enrollment/finish", { protectedWrite: true,
                    body: { ...signed, ownerDeviceId: issued.ownerDeviceId, version: issued.version } });
                if (result.enrolled !== true || !version(result.version)) throw failure("AUTH_UNAVAILABLE");
                return { enrolled: true, version: result.version };
            });
        }
        async function changeManagement(intent, observedVersion, prepare = false) {
            return once(async () => {
                const actions = ["device.approve", "device.revoke", "device.replace", "member.assignRole",
                    "member.revoke", "member.invite", "sharing.manage", "sharing.setCeiling", "admin.enrollFactor", "owner.enrollProductionFactor"];
                if (!actions.includes(intent?.action) || !version(observedVersion) || (prepare && intent.action !== "member.invite")) throw failure("MANAGEMENT_DENIED");
                // Snapshot exactly what the operator selected. Never change
                // the intent or version after issuing the passkey challenge.
                const body = { intent: JSON.parse(JSON.stringify(intent)), version: observedVersion };
                if (prepare) body.intent.action = "member.prepareInvite";
                if (!(await statusInternal()).connected) throw failure("SESSION_REQUIRED");
                const issued = await request("manage/challenge", { protectedWrite: true, body });
                if (!token(issued.authenticationOptions?.challenge) || !Number.isSafeInteger(issued.expiresAt) ||
                    issued.expiresAt <= clock()) throw failure("AUTH_UNAVAILABLE");
                const assertion = await passkeys.assertion(issued.authenticationOptions);
                const result = await request(prepare ? "manage/invite/prepare" : "manage/change", { protectedWrite: true, body: {
                    ...body, proof: { challenge: issued.authenticationOptions.challenge, assertion },
                } });
                if (prepare) {
                    if (result.invitationPending !== true || typeof result.accepted !== "boolean" || !Number.isSafeInteger(result.expiresAt))
                        throw failure("AUTH_UNAVAILABLE");
                    return { invitationPending: true, accepted: result.accepted, expiresAt: result.expiresAt };
                }
                if (["admin.enrollFactor", "owner.enrollProductionFactor"].includes(body.intent.action)) {
                    if (result.enrollmentPending !== true || !Number.isSafeInteger(result.expiresAt))
                        throw failure("AUTH_UNAVAILABLE");
                    return { enrollmentPending: true, expiresAt: result.expiresAt };
                }
                if (typeof result.changed !== "boolean" || !version(result.version)) throw failure("AUTH_UNAVAILABLE");
                return { changed: result.changed, version: result.version };
            });
        }
        async function connectSession() {
            return once(async () => {
                csrf = null;
                const result = await request("session");
                if (result.connected !== true) throw failure("AUTH_UNAVAILABLE");
                return statusInternal();
            });
        }
        async function signOut() {
            return once(async () => {
                clearCodes();
                if (!(await statusInternal()).connected) throw failure("SESSION_REQUIRED");
                const result = await request("sign-out", { protectedWrite: true });
                if (result.connected !== false) throw failure("AUTH_UNAVAILABLE");
                csrf = null;
                return { connected: false };
            });
        }
        function acceptCodes(result) {
            if (result.acknowledgmentRequired !== true || !version(result.version) || !codesValid(result.recoveryCodes))
                throw failure("RECOVERY_RECEIPT_UNCONFIRMED");
            clearCodes(); displayedCodes = [...result.recoveryCodes];
            // The UI owns only a transient rendering; never put codes in
            // return values from auth operations or persisted application state.
            return { acknowledgmentRequired: true, version: result.version };
        }
        async function ownerCeremony(action, observedVersion, secret) {
            return once(async () => {
                if (displayedCodes) throw failure("RECOVERY_CODES_AWAITING_ACKNOWLEDGMENT");
                if (!["bootstrap", "recovery"].includes(action) || !version(observedVersion) || !token(secret))
                    throw failure("ENROLLMENT_INPUT_INVALID");
                const body = { version: observedVersion, ...(action === "bootstrap" ? { approvalSecret: secret } : {}) };
                const issued = await request("owner/" + action + "/begin", { body });
                if (!Number.isSafeInteger(issued.expiresAt) || issued.expiresAt <= clock()) throw failure("ENROLLMENT_EXPIRED");
                const signed = await passkeys.enroll(issued);
                return acceptCodes(await request("owner/" + action + "/finish", { body: { ...body, ...signed,
                    ...(action === "recovery" ? { recoveryCode: secret } : {}) } }));
            });
        }
        async function acknowledgeCodes(savedCode, explicitlySaved) {
            return once(async () => {
                if (explicitlySaved !== true || !token(savedCode) ||
                    (displayedCodes && !displayedCodes.includes(savedCode))) throw failure("SAVE_CONFIRMATION_REQUIRED");
                const issued = await request("owner/codes/begin", { body: { action: "acknowledge" } });
                if (!version(issued.version) || !Number.isSafeInteger(issued.expiresAt) || issued.expiresAt <= clock())
                    throw failure("ENROLLMENT_EXPIRED");
                const assertion = await passkeys.assertion(issued.options);
                const result = await request("owner/codes/finish", { body: { action: "acknowledge", version: issued.version,
                    challenge: issued.options.challenge, assertion, savedCode } });
                if (result.acknowledgmentRequired !== false || !version(result.version)) throw failure("RECOVERY_RECEIPT_UNCONFIRMED");
                clearCodes();
                return { acknowledgmentRequired: false, version: result.version };
            });
        }
        async function replaceLostCodes(explicitlyLost) {
            return once(async () => {
                if (explicitlyLost !== true) throw failure("REPLACEMENT_CONFIRMATION_REQUIRED");
                const issued = await request("owner/codes/begin", { body: { action: "replace" } });
                if (!version(issued.version) || !Number.isSafeInteger(issued.expiresAt) || issued.expiresAt <= clock())
                    throw failure("ENROLLMENT_EXPIRED");
                const assertion = await passkeys.assertion(issued.options);
                return acceptCodes(await request("owner/codes/finish", { body: { action: "replace", version: issued.version,
                    challenge: issued.options.challenge, assertion } }));
            });
        }
        // One explicit reveal per set; acknowledgment or page disposal clears
        // memory. A lost receipt can use only the restricted replacement flow.
        let revealed = false;
        function revealCodes(render) {
            if (disposed || !displayedCodes || revealed || typeof render !== "function") throw failure("RECOVERY_CODES_UNAVAILABLE");
            revealed = true;
            render(Object.freeze([...displayedCodes]));
        }
        function dispose() { disposed = true; csrf = null; clearCodes(); }
        // Reset reveal state only after a confirmed new generation.
        async function newCodes(work) { const result = await work(); revealed = false; return result; }
        return Object.freeze({ startSignIn, registerDevice, inspectInstallation, connectSession, status: () => once(statusInternal), signOut,
            managementOverview, permissionSettings, changeManagement, acceptInvitation, completeAdminEnrollment, businessOperation,
            bootstrapOwner: (v, s) => newCodes(() => ownerCeremony("bootstrap", v, s)),
            recoverOwner: (v, s) => newCodes(() => ownerCeremony("recovery", v, s)),
            acknowledgeCodes, replaceLostCodes: v => newCodes(() => replaceLostCodes(v)), revealCodes, dispose });
    }

    return Object.freeze({ createInstallationVault, createNativePasskeys, createWorkspaceBrowserAuth });
});
