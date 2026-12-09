"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { coordinate, LOCK, MARKER, mount, DEPENDENCIES } = require("../fmr-startup.js");
const recovery = require("../fmr-device-recovery.js");
const contract = require("../contract.js");

function memory() {
    const map = new Map();
    return { getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k, String(v)), removeItem: k => map.delete(k), map };
}
function lockManager() {
    const held = new Set(), modes = [];
    return { held, modes, async request(name, options, callback) {
        assert.equal(name, LOCK);
        assert.equal(options.ifAvailable, true);
        modes.push(options.mode);
        if ([...held].some(m => m.mode === "exclusive" || options.mode === "exclusive")) return callback(null);
        const lock = { mode: options.mode };
        held.add(lock);
        try { return await callback(lock); }
        finally { held.delete(lock); }
    } };
}
function options(locks, storage, overrides = {}) {
    return { locks, storage, recovery: false, start() { assert.fail("unexpected app start"); },
        recover() { assert.fail("unexpected recovery"); }, unavailable() { assert.fail("unexpected busy"); },
        failed(error) { assert.fail(error); }, retain: async () => {}, ...overrides };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test("normal app holds exclusive lock until closed; neither another app nor recovery can start alongside it", async () => {
    const locks = lockManager(), storage = memory();
    let release, started = false, blocked = false, restored = false;
    const first = coordinate(options(locks, storage, { start() { started = true; }, retain: () => new Promise(r => { release = r; }) }));
    await tick();
    assert.equal(started, true);
    assert.equal(locks.held.size, 1);
    assert.equal([...locks.held][0].mode, "exclusive");
    let secondBlocked = false;
    await coordinate(options(locks, storage, { unavailable() { secondBlocked = true; } }));
    assert.equal(secondBlocked, true);
    await coordinate(options(locks, storage, { recovery: true, unavailable() { blocked = true; } }));
    assert.equal(blocked, true);
    release(); await first;
    await coordinate(options(locks, storage, { recovery: true, recover(manual) { assert.equal(manual, true); restored = true; assert.equal([...locks.held][0].mode, "exclusive"); } }));
    assert.equal(restored, true);
});
test("pending marker takes exclusive recovery before any app startup", async () => {
    const locks = lockManager(), storage = memory();
    storage.setItem(MARKER, "pending");
    await coordinate(options(locks, storage, { recover(manual) {
        assert.equal(manual, false);
        assert.deepEqual([...locks.held].map(l => l.mode), ["exclusive"]);
        storage.removeItem(MARKER);
    } }));
    assert.deepEqual(locks.modes, ["exclusive"]);
    assert.equal(storage.getItem(MARKER), null);
});
test("partial startup failure retains its lock; unsupported browser never starts", async () => {
    const locks = lockManager(), storage = memory();
    let release, failed = false, blocked = false;
    const first = coordinate(options(locks, storage, { start() { throw Error("partial startup"); },
        failed(error) { assert.match(error.message, /partial/); failed = true; },
        retain: () => new Promise(r => { release = r; }) }));
    await tick();
    assert.equal(failed, true);
    await coordinate(options(locks, storage, { recovery: true, unavailable() { blocked = true; } }));
    assert.equal(blocked, true);
    release(); await first;
    await coordinate(options(undefined, storage, { unavailable(message) { assert.match(message, /does not support/); } }));
});
function element() {
    return { hidden: false, disabled: false, inert: false, style: { removeProperty(name) { delete this[name]; } }, listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; }, appendChild(child) { this.child = child; }, click() { this.clicked = true; } };
}
test("actual recovery view loads only recovery dependencies, verifies file and confirmation before replacement", async () => {
    const source = memory(), dest = memory(), locks = lockManager();
    contract.writeStops(source, [{ id: "a", address: "100 Main St, Elk City, OK" }]);
    const text = recovery.create(source, { deviceLabel: "A16", now: new Date("2026-11-29T12:00:00Z") });
    const ids = ["fmrStartupPanel", "fmrStartupStatus", "fmrStartupRetry", "fmrLocalBackup", "backupFile", "restoreBackup", "downloadBackup", "fmrDeviceRecoveryChoice", "backupStatus"];
    const nodes = Object.fromEntries(ids.map(id => [id, element()]));
    // Match the actual startup panel's hidden attribute AND inline display:none.
    nodes.fmrStartupRetry.hidden = true;
    nodes.fmrStartupRetry.style.display = "none";
    const header = element(), main = element(), scripts = [], replacements = [];
    let confirmed = false, reloads = 0;
    const root = {
        FMRDeviceRecovery: recovery, localStorage: dest, navigator: { locks },
        location: { hash: "#device-recovery", pathname: "/", search: "", reload() { reloads++; } },
        history: { replaceState(...args) { replacements.push(args); } }, confirm: () => confirmed, addEventListener() {}, removeEventListener() {},
        document: {
            getElementById: id => nodes[id], querySelector: sel => sel === "header" ? header : main,
            querySelectorAll: () => [...DEPENDENCIES, "app.js", "fmr-connection-ui.js"].map(name => ({ dataset: { fmrSrc: name + "?v=1" } })),
            createElement: () => element(), head: { appendChild(script) { scripts.push(script.src); script.onload(); } },
        },
    };
    mount(root);
    await tick();
    assert.deepEqual(scripts, DEPENDENCIES.map(x => x + "?v=1"));
    assert.equal(main.inert, true);
    assert.equal([...locks.held][0].mode, "exclusive");
    assert.equal(nodes.fmrStartupPanel.child, nodes.fmrLocalBackup);
    assert.equal(nodes.fmrStartupRetry.hidden, false);
    assert.equal(nodes.fmrStartupRetry.style.display, undefined);
    assert.equal(nodes.fmrStartupRetry.textContent, "Cancel and open app");
    nodes.restoreBackup.listeners.click();
    assert.equal(nodes.backupFile.clicked, true);
    const file = { size: Buffer.byteLength(text), text: async () => text };
    nodes.backupFile.files = [file];
    await nodes.backupFile.listeners.change();
    assert.equal(dest.map.size, 0);
    confirmed = true;
    await nodes.backupFile.listeners.change();
    assert.equal(contract.readStops(dest).stops[0].id, "a");
    assert.equal(nodes.restoreBackup.disabled, true);
    assert.match(nodes.backupStatus.textContent, /Restored 1/);
    assert.equal(nodes.fmrStartupRetry.hidden, false);
    assert.equal(nodes.fmrStartupRetry.style.display, undefined);
    assert.equal(nodes.fmrStartupRetry.disabled, false);
    assert.equal(nodes.fmrStartupRetry.textContent, "Open Field Route Navigator");
    nodes.fmrStartupRetry.onclick();
    assert.deepEqual(replacements, [[null, "", "/"]]);
    assert.equal(reloads, 1);
});

test("normal startup registers offline shell online without blocking saved work and normalizes update URL", async () => {
    for (const online of [true, false]) {
        const nodes = Object.fromEntries(["fmrStartupPanel", "fmrStartupStatus", "fmrStartupRetry"].map(id => [id, element()]));
        const header = element(), main = element(), registrations = [], replacements = [];
        const root = {
            localStorage: memory(), navigator: { locks: lockManager(), onLine: online,
                serviceWorker: { async register(...args) { registrations.push(args); throw Error("unavailable"); } } },
            location: { pathname: "/", search: online ? "?update=123" : "", hash: "" },
            history: { replaceState(...args) { replacements.push(args); } },
            addEventListener() {}, removeEventListener() {},
            document: {
                getElementById: id => nodes[id], querySelector: sel => sel === "header" ? header : main,
                querySelectorAll: () => [{ dataset: { fmrSrc: "app.js?v=1" } }],
                createElement: () => element(), head: { appendChild(script) { script.onload(); } },
            },
        };
        mount(root);
        await tick();
        assert.equal(main.inert, false);
        assert.equal(nodes.fmrStartupPanel.hidden, true);
        assert.deepEqual(registrations, online ? [["/fmr-offline-worker.js", { scope: "/", updateViaCache: "none" }]] : []);
        assert.deepEqual(replacements, online ? [[null, "", "/"]] : []);
    }
});

test("workspace startup diagnostics give registration actions and keep non-registration failures on retry", () => {
    const { workspaceDiagnostic } = require("../fmr-startup.js");
    for (const [code, action] of [["DEVICE_UNREGISTERED","Register device"],["DEVICE_PENDING","Check approval"],
        ["DEVICE_APPROVED","Connect device"],["DEVICE_REVOKED","View workspace account"]]) {
        const result = workspaceDiagnostic(code);
        assert.equal(result.action,action);
        assert.equal(result.account,true);
        assert.equal(result.code,code);
    }
    for (const code of ["BUSINESS_DENIED","APP_STARTUP_UNAVAILABLE","OFFLINE_VERIFICATION_REQUIRED","private-token"]) {
        const result = workspaceDiagnostic(code);
        assert.equal(result.account,false);
        assert.equal(result.action,"Retry verification");
        assert.equal(result.code,code==="private-token"?"AUTH_UNAVAILABLE":code);
    }
});

test("startup ownership proof ends with the existing exclusive lock",async()=>{
    const locks=lockManager();
    let owns;

    await coordinate(options(locks,memory(),{
        start(proof){
            owns=proof;
            assert.equal(owns(),true);
            assert.equal(locks.held.size,1);
        }
    }));

    assert.equal(owns(),false);
    assert.equal(locks.held.size,0);
    assert.deepEqual(locks.modes,["exclusive"]);
});

test("normal startup never loads or activates dormant route sync assets",async()=>{
    const nodes=Object.fromEntries([
        "fmrStartupPanel","fmrStartupStatus","fmrStartupRetry"
    ].map(id=>[id,element()]));

    const header=element(),main=element(),loaded=[];

    const root={
        localStorage:memory(),
        navigator:{locks:lockManager(),onLine:false},
        location:{pathname:"/",search:"",hash:""},
        history:{replaceState(){}},
        addEventListener(){},
        removeEventListener(){},
        document:{
            getElementById:id=>nodes[id],
            querySelector:sel=>sel==="header"?header:main,
            querySelectorAll:()=>[
                {dataset:{fmrSrc:"app.js?v=1"}},
                {dataset:{
                    fmrSrc:"fmr-active-route-runtime.js?v=1.0.0",
                    fmrActiveRoute:"true"
                }}
            ],
            createElement:()=>element(),
            head:{
                appendChild(script){
                    loaded.push(script.src);
                    script.onload();
                }
            }
        }
    };

    mount(root);
    await tick();

    assert.deepEqual(loaded,["app.js?v=1"]);
    assert.equal(main.inert,false);

    assert.equal(
        await root.FMRStartup.prepareActiveRoute({}),
        null
    );

    assert.equal(root.FMRActiveRouteOwnerEvents,undefined);
    assert.equal(root.FMRLocalWorkWriterGate,undefined);
    assert.deepEqual(loaded,["app.js?v=1"]);
});

test("startup storage failures conceal app and retain ownership with actionable retry",async()=>{
    for(const [name,message] of [["QuotaExceededError",/capacity is exhausted/],["SecurityError",/storage is unavailable/]]){
        const nodes=Object.fromEntries(["fmrStartupPanel","fmrStartupStatus","fmrStartupRetry"].map(id=>[id,element()]));
        const header=element(),main=element(),storage=memory(),locks=lockManager();
        storage.setItem("saved","keep");storage.getItem=k=>{
            if(k===MARKER)throw Object.assign(Error("storage failure"),{name});
            return storage.map.get(k)??null;
        };
        const root={localStorage:storage,navigator:{locks,onLine:false},location:{pathname:"/",search:"",hash:""},
            history:{replaceState(){}},addEventListener(){},removeEventListener(){},
            document:{getElementById:id=>nodes[id],querySelector:sel=>sel==="header"?header:main,
                querySelectorAll:()=>[],createElement:()=>element(),head:{appendChild(){assert.fail("loaded owner");}}}};
        mount(root);await tick();
        assert.equal(main.inert,true);assert.equal(nodes.fmrStartupRetry.hidden,false);
        assert.match(nodes.fmrStartupStatus.textContent,message);
        assert.match(nodes.fmrStartupStatus.textContent,/Do not clear/i);
        assert.equal(storage.getItem("saved"),"keep");assert.equal(locks.held.size,1);
    }
});
