(function attach(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceOffline = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function build() {
    "use strict";
    const KEY = "fmr_workspace_offline_lease_v1", MAX_MS = 86400000, MAX_CLOCK_SKEW_MS = 60000;
    const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
        Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
    const decode = value => {
        if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length > 8192) throw Error("Invalid offline lease.");
        return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    };
    const failure = code => Object.assign(Error(code), { code });
    function clear(storage) { storage.removeItem(KEY); }
    function createLeaseStore({ storage, vault, crypto, origin, publicKey, clock = Date.now } = {}) {
        async function validate(lease) {
            const time = clock();
            if (!exact(lease, ["payload","signature"]) || !Number.isSafeInteger(time)) throw failure("OFFLINE_LEASE_INVALID");
            try {
                const key = await crypto.subtle.importKey("spki", decode(publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
                if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, decode(lease.signature),
                    new TextEncoder().encode(lease.payload))) throw Error();
            } catch { throw failure("OFFLINE_SIGNATURE_INVALID"); }
            let c, device;
            try { c = JSON.parse(new TextDecoder().decode(decode(lease.payload))); }
            catch { throw failure("OFFLINE_LEASE_INVALID"); }
            try { device = await vault.read(); }
            catch { throw failure("OFFLINE_DEVICE_STORAGE_UNAVAILABLE"); }
            const testClaim=Object.hasOwn(c??{},"activeRouteTestUntil");
            const ownerClaim=Object.hasOwn(c??{},"activeRouteEnabled");
            if (!exact(c, ["schema","origin","workspaceId","subject","deviceId","deviceDigest","issuedAt","expiresAt",
                    ...(testClaim?["activeRouteTestUntil"]:[]),...(ownerClaim?["activeRouteEnabled"]:[])]) ||
                (ownerClaim&&(c.activeRouteEnabled!==true||testClaim||c.workspaceId==="frn-284-isolated-acceptance")) ||
                (testClaim&&(c.workspaceId!=="frn-284-isolated-acceptance"||
                    !Number.isSafeInteger(c.activeRouteTestUntil)||c.activeRouteTestUntil<c.expiresAt||
                    c.activeRouteTestUntil-c.issuedAt>7*86400000)) ||
                c.schema !== 1 || c.origin !== origin || typeof c.workspaceId !== "string" || !c.workspaceId ||
                typeof c.subject !== "string" || !c.subject || !device || c.deviceId !== device.deviceId ||
                !Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt) ||
                c.expiresAt <= c.issuedAt || c.expiresAt - c.issuedAt > MAX_MS)
                throw failure("OFFLINE_LEASE_INVALID");
            // Accept only bounded clock lag. Reserve the same margin at
            // expiry, so a slow clock cannot gain an extra minute of access.
            // The signed duration and persisted rollback checks stay intact.
            if (c.issuedAt - time > MAX_CLOCK_SKEW_MS) throw failure("OFFLINE_CLOCK_BEHIND");
            const expiresAt = c.expiresAt - MAX_CLOCK_SKEW_MS;
            if (time >= expiresAt) throw failure("OFFLINE_LEASE_EXPIRED");
            const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(device.secret))),
                x => x.toString(16).padStart(2, "0")).join("");
            if (c.deviceDigest !== digest) throw failure("OFFLINE_DEVICE_MISMATCH");
            return { expiresAt, time, activeRouteTestUntil:testClaim?c.activeRouteTestUntil:null, activeRouteEnabled:ownerClaim, scope: { environment: "candidate",
                workspaceId: c.workspaceId, subject: c.subject, deviceId: c.deviceId } };
        }
        let verifiedScope = null, verifiedTestUntil=null, verifiedOwnerRoute=false;
        async function save(lease) {
            const result = await validate(lease);
            try { storage.setItem(KEY, JSON.stringify({ lease, lastSeen: result.time })); }
            catch { throw failure("OFFLINE_STORAGE_UNAVAILABLE"); }
            verifiedScope = Object.freeze(result.scope); verifiedTestUntil=result.activeRouteTestUntil; verifiedOwnerRoute=result.activeRouteEnabled;
            return result.expiresAt;
        }
        async function read() {
            verifiedScope = null; verifiedTestUntil=null; verifiedOwnerRoute=false;
            const raw = storage.getItem(KEY);
            if (!raw || raw.length > 16384) return null;
            try {
                const row = JSON.parse(raw);
                if (!exact(row, ["lease","lastSeen"]) || !Number.isSafeInteger(row.lastSeen)) throw Error();
                const result = await validate(row.lease);
                if (result.time < row.lastSeen || storage.getItem(KEY) !== raw) throw Error();
                storage.setItem(KEY, JSON.stringify({ lease: row.lease, lastSeen: result.time }));
                verifiedScope = Object.freeze(result.scope); verifiedTestUntil=result.activeRouteTestUntil; verifiedOwnerRoute=result.activeRouteEnabled;
                return result.expiresAt;
            } catch { clear(storage); return null; }
        }
        return Object.freeze({ save, read, scope: () => verifiedScope, activeRouteTestUntil:()=>verifiedTestUntil, activeRouteEnabled:()=>verifiedOwnerRoute, clear: () => { verifiedScope = null; verifiedTestUntil=null; verifiedOwnerRoute=false; clear(storage); } });
    }
    return Object.freeze({ KEY, clear, createLeaseStore });
});
