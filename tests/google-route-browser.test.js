"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    GoogleRouteBrowserError,
    buildBrowserRequest,
    duplicateCoordinateGroups,
    formatMetrics,
    formatWorkbookRefreshStatus,
    initializeBrowserUi,
    loadWorkbookInboxFromBackend,
    optimizeWithGoogle,
    prepareSnapshotForGoogle,
} = require("../google-route-browser.js");

test("workbook refresh status distinguishes pending, refused, older, and empty routes", () => {
    assert.equal(
        formatWorkbookRefreshStatus("newer", 2),
        "New Route Available — 2 addresses",
    );
    assert.equal(
        formatWorkbookRefreshStatus("pending", 1),
        "New Route Available — 1 address",
    );
    const addition = { routeAddition: "base", routeIds: ["a", "b"], orderIdsByStopId: { a: ["1", "2"], b: ["3"] } };
    assert.equal(formatWorkbookRefreshStatus("pending", 59, addition), "New Jobs Available — 3 jobs at 2 stops");
    assert.equal(formatWorkbookRefreshStatus("newer", 59, { routeIds: ["a"] }), "New Route Available — 1 address");
    assert.equal(formatWorkbookRefreshStatus("pending", 59, null), "Workbook route is up to date.");
    assert.match(formatWorkbookRefreshStatus("local-pending", 59), /Shared publication not confirmed/);
    assert.equal(
        formatWorkbookRefreshStatus("not-approved", 2),
        "Workbook route was not loaded.",
    );
    assert.equal(
        formatWorkbookRefreshStatus("older", 2),
        "Older workbook route ignored.",
    );
    assert.equal(
        formatWorkbookRefreshStatus("empty", 0),
        "Workbook route has no jobs.",
    );
});

test("successful Google sign-in loads the backend workbook inbox through the app bridge", async () => {
    const signInContainer = { hidden: false };
    const optimizeButton = {
        disabled: true,
        addEventListener() {},
    };
    const authStatus = { textContent: "" };
    let credentialCallback = null;
    let identityOptions = null;
    let promptCount = 0;
    let renderedInto = null;
    let appliedInbox = null;
    const elements = {
        googleRouteSignIn: signInContainer,
        googleOptimizeRoute: optimizeButton,
        googleRouteAuthStatus: authStatus,
    };
    const root = {
        document: {
            readyState: "complete",
            visibilityState: "visible",
            getElementById(id) {
                return elements[id] || null;
            },
        },
        FMRRouteBridge: {
            setRouteStatus() {},
            async applyWorkbookInboxFromBackend(inbox, options) {
                appliedInbox = { inbox, options };
            },
        },
        google: {
            accounts: {
                id: {
                    initialize(options) {
                        identityOptions = options;
                        credentialCallback = options.callback;
                    },
                    renderButton(container) {
                        renderedInto = container;
                    },
                    prompt() {
                        promptCount += 1;
                    },
                },
            },
        },
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            app: "free-map-router",
            inboxVersion: 1,
            source: "InspectorADE Repeat Job Predictor - LIVE",
            updatedAt: "2026-08-10T18:00:00.000Z",
            addresses: [{ address: "101 Main St, Elk City, OK" }],
        }),
    });

    try {
        assert.equal(initializeBrowserUi(root), true);
        assert.equal(renderedInto, signInContainer);
        assert.equal(signInContainer.hidden, false);
        assert.equal(identityOptions.auto_select, true);
        assert.equal(identityOptions.button_auto_select, true);
        assert.equal(identityOptions.use_fedcm_for_button, true);
        assert.equal(promptCount, 1);

        await credentialCallback({ credential: "company-google-id-token" });
    } finally {
        globalThis.fetch = originalFetch;
    }

    assert.equal(optimizeButton.disabled, false);
    assert.equal(signInContainer.hidden, true);
    assert.equal(
        appliedInbox.inbox.addresses[0].address,
        "101 Main St, Elk City, OK",
    );
    assert.deepEqual(appliedInbox.options, {
        allowStaleConfirmation: true,
    });
    assert.equal(
        authStatus.textContent,
        "Connected with the approved company Google account.",
    );
});

test("rejected Google sign-in restores the account chooser", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    const signInContainer = { hidden: false };
    let optimizeClick = null;
    const optimizeButton = {
        disabled: true,
        addEventListener(eventName, callback) {
            if (eventName === "click") optimizeClick = callback;
        },
    };
    const authStatus = { textContent: "" };
    let credentialCallback = null;
    const elements = {
        googleRouteSignIn: signInContainer,
        googleOptimizeRoute: optimizeButton,
        googleRouteAuthStatus: authStatus,
    };
    const dayContext = {
        routeDate: "2026-09-10",
        departureTime: "08:00",
        preferredFinishTime: "15:00",
        homeByTime: "17:00",
        timeZone: "America/Chicago",
    };
    const routeState = {
        version: 6,
        dayContext,
        google: {
            routeIds: ["job-a", "job-b"],
        },
    };
    const testStorage = {
        getItem() {
            return JSON.stringify(routeState);
        },
        setItem() {},
    };
    const root = {
        document: {
            readyState: "complete",
            visibilityState: "visible",
            getElementById(id) {
                return elements[id] || null;
            },
        },
        localStorage: testStorage,
        FMRRouteHistory: {
            STORAGE_KEY: "test-route-history",
            ROUTE_HISTORY_VERSION: 6,
            readRouteHistory() {
                return routeState;
            },
            validateDayContext(value) {
                return { ok: true, error: "", dayContext: value };
            },
        },
        FMRWorkItemPlanningRuntime: {
            projectRoute() {
                return {
                    complete: true,
                    stops: [
                        { stopId: "job-a", serviceMinutes: 0, items: [] },
                        { stopId: "job-b", serviceMinutes: 0, items: [] },
                    ],
                };
            },
        },
        FMRWorkdayContext: {},
        FMRRouteBridge: {
            setRouteStatus() {},
            prepareSelectedRouteSnapshot: async () => snapshot(),
        },
        google: {
            accounts: {
                id: {
                    initialize(options) {
                        credentialCallback = options.callback;
                    },
                    renderButton() {},
                },
            },
        },
    };
    globalThis.fetch = async () => ({
        ok: false,
        status: 403,
        json: async () => ({
            code: "ACCOUNT_NOT_ALLOWED",
            message: "Use the approved company Google account.",
        }),
    });

    assert.equal(initializeBrowserUi(root), true);
    await credentialCallback({ credential: "personal-google-id-token" });
    assert.equal(signInContainer.hidden, true);

    await optimizeClick();

    assert.equal(signInContainer.hidden, false);
    assert.equal(optimizeButton.disabled, true);
    assert.equal(
        authStatus.textContent,
        "The account was not approved. Sign in again with the company account.",
    );
});

test("expired identity requests one automatic Google renewal and keeps the sign-in fallback", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    const signInContainer = { hidden: false };
    const optimizeButton = {
        disabled: true,
        addEventListener() {},
    };
    const authStatus = { textContent: "" };
    let credentialCallback = null;
    let focusListener = null;
    let promptCount = 0;
    const elements = {
        googleRouteSignIn: signInContainer,
        googleOptimizeRoute: optimizeButton,
        googleRouteAuthStatus: authStatus,
    };
    const root = {
        addEventListener(eventName, callback) {
            if (eventName === "focus") focusListener = callback;
        },
        document: {
            readyState: "complete",
            visibilityState: "visible",
            getElementById(id) {
                return elements[id] || null;
            },
            addEventListener() {},
        },
        FMRRouteBridge: {
            setRouteStatus() {},
            async applyWorkbookInboxFromBackend() {},
        },
        google: {
            accounts: {
                id: {
                    initialize(options) {
                        credentialCallback = options.callback;
                    },
                    renderButton() {},
                    prompt() {
                        promptCount += 1;
                    },
                },
            },
        },
    };

    let requestCount = 0;
    globalThis.fetch = async () => {
        requestCount += 1;
        if (requestCount === 1) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    app: "free-map-router",
                    inboxVersion: 1,
                    source: "InspectorADE Repeat Job Predictor - LIVE",
                    updatedAt: "2026-08-10T18:00:00.000Z",
                    addresses: [{ address: "101 Main St, Elk City, OK" }],
                }),
            };
        }
        return {
            ok: false,
            status: 401,
            json: async () => ({
                code: "INVALID_SIGN_IN",
                message: "Google sign-in could not be verified. Sign in again.",
            }),
        };
    };

    assert.equal(initializeBrowserUi(root), true);
    assert.equal(promptCount, 1);
    await credentialCallback({ credential: "company-google-id-token" });
    assert.equal(signInContainer.hidden, true);

    await focusListener();

    assert.equal(promptCount, 2);
    assert.equal(signInContainer.hidden, false);
    assert.equal(optimizeButton.disabled, true);
    assert.equal(
        authStatus.textContent,
        "Google sign-in expired. Reconnecting with the approved company account…",
    );
});

test("returning to the signed-in app refreshes the backend inbox once", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    const signInContainer = { hidden: false };
    const optimizeButton = {
        disabled: true,
        addEventListener() {},
    };
    const authStatus = { textContent: "" };
    let credentialCallback = null;
    let focusListener = null;
    let visibilityListener = null;
    let releaseRefresh = null;
    let fetchCount = 0;
    const applied = [];
    const routeStatuses = [];
    const elements = {
        googleRouteSignIn: signInContainer,
        googleOptimizeRoute: optimizeButton,
        googleRouteAuthStatus: authStatus,
    };
    const root = {
        addEventListener(eventName, callback) {
            if (eventName === "focus") focusListener = callback;
        },
        document: {
            readyState: "complete",
            visibilityState: "visible",
            getElementById(id) {
                return elements[id] || null;
            },
            addEventListener(eventName, callback) {
                if (eventName === "visibilitychange") {
                    visibilityListener = callback;
                }
            },
        },
        FMRRouteBridge: {
            setRouteStatus(message) {
                routeStatuses.push(message);
            },
            async applyWorkbookInboxFromBackend(inbox, options) {
                applied.push({ inbox, options });
                return applied.length === 2 ? "newer" : "same";
            },
        },
        google: {
            accounts: {
                id: {
                    initialize(options) {
                        credentialCallback = options.callback;
                    },
                    renderButton() {},
                },
            },
        },
    };

    globalThis.fetch = async () => {
        fetchCount += 1;
        if (fetchCount === 2) {
            await new Promise((resolve) => {
                releaseRefresh = resolve;
            });
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                app: "free-map-router",
                inboxVersion: 1,
                source: "InspectorADE Repeat Job Predictor - LIVE",
                updatedAt:
                    fetchCount === 1
                        ? "2026-08-10T18:00:00.000Z"
                        : "2026-08-10T19:00:00.000Z",
                addresses: [{ address: `${fetchCount} Main St, Elk City, OK` }],
            }),
        };
    };

    assert.equal(initializeBrowserUi(root), true);
    await credentialCallback({ credential: "company-google-id-token" });
    assert.equal(fetchCount, 1);
    assert.equal(applied.length, 1);

    const focusRefresh = focusListener();
    visibilityListener();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fetchCount, 2);

    releaseRefresh();
    await focusRefresh;
    assert.equal(applied.length, 2);
    assert.deepEqual(applied[1].options, {
        allowStaleConfirmation: false,
    });
    assert.deepEqual(routeStatuses.slice(-2), [
        "Checking for new route…",
        "New Route Available — 1 address",
    ]);
});

test("a completed check reports when the workbook route is up to date", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    const routeStatuses = [];
    let credentialCallback = null;
    const elements = {
        googleRouteSignIn: { hidden: false },
        googleOptimizeRoute: {
            disabled: true,
            addEventListener() {},
        },
        googleRouteAuthStatus: { textContent: "" },
    };
    const root = {
        addEventListener() {},
        document: {
            readyState: "complete",
            visibilityState: "visible",
            getElementById(id) {
                return elements[id] || null;
            },
            addEventListener() {},
        },
        FMRRouteBridge: {
            setRouteStatus(message) {
                routeStatuses.push(message);
            },
            async applyWorkbookInboxFromBackend() {
                return "same";
            },
        },
        google: {
            accounts: {
                id: {
                    initialize(options) {
                        credentialCallback = options.callback;
                    },
                    renderButton() {},
                    prompt() {},
                },
            },
        },
    };

    globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            app: "free-map-router",
            inboxVersion: 1,
            source: "InspectorADE Repeat Job Predictor - LIVE",
            updatedAt: "2026-08-10T18:00:00.000Z",
            addresses: [{ address: "101 Main St, Elk City, OK" }],
        }),
    });

    assert.equal(initializeBrowserUi(root), true);
    await credentialCallback({ credential: "company-google-id-token" });
    assert.deepEqual(routeStatuses, [
        "Checking for new route…",
        "Workbook route is up to date.",
    ]);
});

function snapshot() {
    return {
        home: {
            address: "222 Blackburn Blvd, Elk City, OK 73644",
            latitude: 35.4301483,
            longitude: -99.4031811,
        },
        stops: [
            {
                id: "job-a",
                address: "101 Main St, Elk City, OK",
                source: "GIS",
                notes: "private note",
                latitude: 35.44,
                longitude: -99.41,
                pinStatus: "geocoded",
            },
            {
                id: "job-b",
                address: "202 Main St, Elk City, OK",
                source: "DCFS",
                notes: "another private note",
                latitude: 35.45,
                longitude: -99.42,
                pinStatus: "manual",
            },
        ],
    };
}

test("browser request sends written addresses except for manual pins", () => {
    const request = buildBrowserRequest(snapshot(), "browser-request-1");

    assert.deepEqual(request, {
        requestId: "browser-request-1",
        home: {
            latitude: 35.4301483,
            longitude: -99.4031811,
        },
        stops: [
            { id: "job-a", address: "101 Main St, Elk City, OK" },
            { id: "job-b", latitude: 35.45, longitude: -99.42 },
        ],
    });

    const serialized = JSON.stringify(request);
    assert.equal(serialized.includes("Blackburn"), false);
    assert.equal(serialized.includes("101 Main St"), true);
    assert.equal(serialized.includes("private note"), false);
    assert.equal(serialized.includes("GIS"), false);
    assert.equal(serialized.includes("DCFS"), false);
});

test("duplicate manual coordinates stop the browser request", () => {
    const route = snapshot();
    route.stops[0].pinStatus = "manual";
    route.stops[1].latitude = route.stops[0].latitude;
    route.stops[1].longitude = route.stops[0].longitude;

    assert.equal(duplicateCoordinateGroups(route.stops).length, 1);
    assert.throws(
        () => buildBrowserRequest(route, "browser-request-1"),
        (error) =>
            error instanceof GoogleRouteBrowserError &&
            error.code === "DUPLICATE_COORDINATES" &&
            error.message.includes("101 Main St") &&
            error.message.includes("202 Main St"),
    );
});

test("duplicate automatic coordinates do not block address-first optimization", () => {
    const route = snapshot();
    route.stops[1].pinStatus = "geocoded";
    route.stops[1].latitude = route.stops[0].latitude;
    route.stops[1].longitude = route.stops[0].longitude;

    assert.equal(duplicateCoordinateGroups(route.stops).length, 0);
    const request = buildBrowserRequest(route, "browser-request-1");
    assert.deepEqual(request.stops, [
        { id: "job-a", address: "101 Main St, Elk City, OK" },
        { id: "job-b", address: "202 Main St, Elk City, OK" },
    ]);
});

test("blank coordinates are missing, not duplicate saved pins", () => {
    const route = snapshot();
    route.stops.forEach((stop) => {
        stop.latitude = null;
        stop.longitude = null;
    });

    assert.equal(duplicateCoordinateGroups(route.stops).length, 0);
});

test("Google preparation waits for the app snapshot", async () => {
    const prepared = snapshot();
    const calls = [];
    const result = await prepareSnapshotForGoogle({
        prepareSelectedRouteSnapshot: async () => {
            calls.push("prepare");
            return prepared;
        },
    });

    assert.deepEqual(calls, ["prepare"]);
    assert.equal(result, prepared);
});

test("browser sends the memory-only token and validates the complete response", async () => {
    const calls = [];
    const fakeFetch = async (url, options) => {
        calls.push({ url, options });
        return {
            ok: true,
            status: 200,
            json: async () => ({
                requestId: "browser-request-1",
                orderedStopIds: ["job-b", "job-a"],
                skippedStopIds: [],
                totalDistanceMeters: 16093.44,
                totalDurationSeconds: 3600,
            }),
        };
    };

    const result = await optimizeWithGoogle({
        snapshot: snapshot(),
        idToken: "company-google-id-token",
        fetchImpl: fakeFetch,
        backendUrl: "https://optimizer.example",
        id: "browser-request-1",
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://optimizer.example/optimize");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(
        calls[0].options.headers.authorization,
        "Bearer company-google-id-token",
    );
    assert.equal(
        calls[0].options.headers["content-type"],
        "application/json",
    );
    assert.equal(
        calls[0].options.body.includes("company-google-id-token"),
        false,
    );
    assert.deepEqual(result.response.orderedStopIds, ["job-b", "job-a"]);
    assert.equal(formatMetrics(result.response), "10.0 road miles · 1.0 hours estimated driving");
});

test("backend workbook inbox read uses GET, no-store, and the memory-only company token", async () => {
    const calls = [];
    const inbox = {
        app: "free-map-router",
        inboxVersion: 1,
        source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-08-10T18:00:00.000Z",
        addresses: [{ address: "101 Main St, Elk City, OK" }],
    };

    const result = await loadWorkbookInboxFromBackend({
        idToken: "company-google-id-token",
        backendUrl: "https://optimizer.example",
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return {
                ok: true,
                status: 200,
                json: async () => inbox,
            };
        },
    });

    assert.deepEqual(result, inbox);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://optimizer.example/workbook-inbox");
    assert.equal(calls[0].options.method, "GET");
    assert.equal(calls[0].options.cache, "no-store");
    assert.equal(
        calls[0].options.headers.authorization,
        "Bearer company-google-id-token",
    );
    assert.equal(JSON.stringify(calls[0]).includes("body"), false);
});

test("stalled backend workbook checks time out with a manual recovery instruction", async () => {
    await assert.rejects(
        loadWorkbookInboxFromBackend({
            idToken: "company-google-id-token",
            backendUrl: "https://optimizer.example",
            timeoutMs: 1,
            fetchImpl: async (_url, options) =>
                new Promise((_resolve, reject) => {
                    options.signal.addEventListener("abort", () => {
                        reject(new Error("aborted"));
                    });
                }),
        }),
        (error) =>
            error instanceof GoogleRouteBrowserError &&
            error.statusCode === 408 &&
            error.code === "WORKBOOK_INBOX_TIMEOUT" &&
            error.message.includes("Check for New Jobs"),
    );
});

test("missing sign-in and backend account rejection fail closed", async () => {
    await assert.rejects(
        optimizeWithGoogle({
            snapshot: snapshot(),
            idToken: "",
            fetchImpl: async () => {
                throw new Error("must not call network");
            },
            id: "browser-request-1",
        }),
        (error) =>
            error instanceof GoogleRouteBrowserError &&
            error.statusCode === 401 &&
            error.code === "SIGN_IN_REQUIRED",
    );

    await assert.rejects(
        optimizeWithGoogle({
            snapshot: snapshot(),
            idToken: "personal-google-id-token",
            fetchImpl: async () => ({
                ok: false,
                status: 403,
                json: async () => ({
                    code: "ACCOUNT_NOT_ALLOWED",
                    message: "Use the approved company Google account.",
                }),
            }),
            backendUrl: "https://optimizer.example",
            id: "browser-request-1",
        }),
        (error) =>
            error instanceof GoogleRouteBrowserError &&
            error.statusCode === 403 &&
            error.code === "ACCOUNT_NOT_ALLOWED",
    );
});


test("new-origin optimize adapter validates result without any legacy bearer request", async () => {
    const calls = [];
    const result = await optimizeWithGoogle({
        snapshot: snapshot(), id: "session-route-1",
        fetchImpl() { assert.fail("legacy fetch called"); },
        async sessionRequest(kind, request) {
            calls.push(kind);
            assert.equal(request.requestId, "session-route-1");
            assert.equal(request.stops.length, 2);
            assert.doesNotMatch(JSON.stringify(request), /private note/);
            return { requestId: request.requestId, orderedStopIds: ["job-b", "job-a"], skippedStopIds: [], totalDistanceMeters: 1000, totalDurationSeconds: 600 };
        },
    });
    assert.deepEqual(result.response.orderedStopIds, ["job-b", "job-a"]);
    assert.deepEqual(calls, ["optimize"]);
});

test("new-origin route UI checks inbox on connected session without initializing Google Identity", async () => {
    const callbacks = [], calls = [];
    const signIn = { hidden: false }, optimize = { disabled: false, addEventListener() {} }, auth = { textContent: "" };
    const inbox = { app: "free-map-router", inboxVersion: 1, source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-11-29T12:00:00Z", planningDate: "2026-12-01", addresses: [{ address: "100 Main St, Elk City, OK" }] };
    let listener, connected = false, applied;
    const root = {
        FMRStartup: { onReady(fn) { callbacks.push(fn); } },
        FMRRouteConnection: {
            isConnected: () => connected,
            subscribe(fn) { listener = fn; fn(connected); },
            async request(kind) { calls.push(kind); assert.equal(kind, "workbookInbox"); return inbox; },
        },
        document: { readyState: "complete", visibilityState: "visible", getElementById(id) {
            return { googleRouteSignIn: signIn, googleOptimizeRoute: optimize, googleRouteAuthStatus: auth }[id] || null;
        } },
        FMRRouteBridge: { setRouteStatus() {}, async applyWorkbookInboxFromBackend(value, options) { applied = { value, options }; return "newer"; } },
        google: { accounts: { id: { initialize() { assert.fail("legacy sign-in initialized"); }, prompt() { assert.fail("legacy prompt"); } } } },
    };
    assert.equal(initializeBrowserUi(root), true);
    callbacks.forEach(fn => fn());
    assert.equal(signIn.hidden, true);
    assert.equal(optimize.disabled, true);
    connected = true;
    listener(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(optimize.disabled, false);
    assert.deepEqual(calls, ["workbookInbox"]);
    assert.deepEqual(applied.value, inbox);
    assert.deepEqual(applied.options, { allowStaleConfirmation: false });
    connected = false;
    listener(false);
    assert.equal(optimize.disabled, true);
    assert.equal(signIn.hidden, true);
});

test("manual workbook check uses shared session and existing import owner, not browser Drive OAuth", async () => {
    const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
    const source = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
    const start = source.indexOf("async function checkWorkbookRouteFromDrive()");
    const end = source.indexOf("if (els.checkWorkbookRoute)", start);
    assert.ok(start >= 0 && end > start);
    const inbox = { app: "free-map-router", inboxVersion: 1, source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-11-29T12:00:00Z", planningDate: "2026-12-01", addresses: [{ address: "100 Main St, Elk City, OK" }] };
    let applied;
    const context = {
        routeHistory: { pending: null },
        FMRStartup: {}, FMRRouteConnection: { async request(kind) { assert.equal(kind, "workbookInbox"); return inbox; } },
        els: { checkWorkbookRoute: { disabled: false }, workbookRouteCheckStatus: { textContent: "" } },
        requestDriveToken() { assert.fail("legacy token requested"); },
        loadAddressInboxFromDrive() { assert.fail("legacy Drive read"); },
        async syncWorkbookInboxFrom(load, options) { applied = { inbox: JSON.parse(await load()), allowStale: options.allowStaleConfirmation }; return "newer"; },
    };
    vm.runInNewContext(source.slice(start, end), context);
    assert.equal(await context.checkWorkbookRouteFromDrive(), "newer");
    assert.deepEqual(applied, { inbox, allowStale: true });
    assert.match(context.els.workbookRouteCheckStatus.textContent, /New Route Available/);
    assert.equal(context.els.checkWorkbookRoute.disabled, false);
});
