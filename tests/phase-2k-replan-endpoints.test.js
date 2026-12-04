const test = require("node:test");
const assert = require("node:assert/strict");
const routing = require("../routing.js");
const contract = require("../google-route-contract.js");
const browser = require("../google-route-browser.js");
const provider = require("../google-route-provider.js");
const { resolveGoogleRouteRequest } = require("../google-route-server.js");

const home = { address: "Home", latitude: 35, longitude: -99 };
const origin = { pinStatus: "manual", latitude: 36, longitude: -99 };
const nearHome = { id: "a", address: "A", latitude: 35.1, longitude: -99 };
const nearOrigin = { id: "b", address: "B", latitude: 35.9, longitude: -99 };
const stops = [nearHome, nearOrigin];
const point = ({ latitude, longitude }) => ({ latitude, longitude });

test("Basic minimizes from selected origin to Home without changing input stops", () => {
    const order = routing.optimizeRoundTripOrder(home, stops, origin);
    assert.deepEqual(order.map(s => s.id), ["b", "a"]);
    assert.deepEqual(stops.map(s => s.id), ["a", "b"]);
    assert.ok(routing.roundTripMiles(home, order, origin) <
        routing.roundTripMiles(home, stops, origin));
    assert.deepEqual(routing.optimizeRoundTripOrder(home, stops).map(s => s.id), ["a", "b"]);
});

test("single and numbered map links use the same start and end, retaining all stops", () => {
    const url = new URL(routing.buildGoogleMapsDirectionsUrl(home, stops, origin));
    assert.equal(url.searchParams.get("origin"), "36,-99");
    assert.equal(url.searchParams.get("destination"), "Home");
    assert.equal(url.searchParams.get("waypoints"), "A|B");
    const sections = routing.buildGoogleMapsRouteSections(home, stops, 0, origin);
    assert.equal(sections.length, 3);
    assert.equal(sections[0].origin, origin);
    assert.equal(sections[2].destination, home);
    for (let i = 1; i < sections.length; i++) {
        assert.equal(sections[i - 1].destination, sections[i].origin);
    }
    assert.deepEqual(sections.slice(0, -1).map(s => s.destination.id), ["a", "b"]);
});

test("managed browser request, server address resolution and Google model preserve separate origin", async () => {
    const request = browser.buildBrowserRequest({ home, origin, stops }, "replan-1");
    assert.deepEqual(request.origin, point(origin));
    assert.deepEqual(request.home, point(home));
    const resolved = await resolveGoogleRouteRequest(request, {
        geocode: async address => point(stops.find(s => s.address === address)),
    });
    assert.deepEqual(resolved.origin, point(origin));
    const model = provider.buildGoogleOptimizeToursRequest(resolved).model;
    assert.deepEqual(model.vehicles[0].startLocation, point(origin));
    assert.deepEqual(model.vehicles[0].endLocation, point(home));
    assert.deepEqual(model.shipments.map(s => s.label), ["a", "b"]);
});

test("legacy optimization retains Home at both ends and no new field", () => {
    const request = contract.buildCoordinateRequest({
        requestId: "legacy", home, stops,
    });
    assert.equal(Object.hasOwn(request, "origin"), false);
    const vehicle = provider.buildGoogleOptimizeToursRequest(request).model.vehicles[0];
    assert.deepEqual(vehicle.startLocation, point(home));
    assert.deepEqual(vehicle.endLocation, point(home));
});

test("invalid explicit origins still fail closed including with insertion", () => {
    const input = { requestId: "invalid", home, stops };
    for (const invalid of [null, {}, { latitude: 91, longitude: -99 }, { latitude: 35, longitude: "" }]) {
        assert.throws(() => contract.buildCoordinateRequest({ ...input, origin: invalid }), /origin/);
    }
    assert.throws(() => contract.buildCoordinateRequest({
        ...input, origin: { latitude: 91, longitude: -99 }, insertion: { newStopId: "b" },
    }), /origin/);
});

test("field-origin insertion keeps Google start and Home end and locks every prior stop in order", async () => {
    const added = { id: "new", address: "New", latitude: 35.5, longitude: -99 };
    const all = [...stops, added];
    const request = browser.buildBrowserRequest({
        home, origin, stops: all, insertion: { newStopId: "new" },
    }, "field-insertion");
    const resolved = await resolveGoogleRouteRequest(request, {
        geocode: async address => point(all.find(s => s.address === address)),
    });
    const model = provider.buildGoogleOptimizeToursRequest(resolved).model;
    assert.deepEqual(model.vehicles[0].startLocation, point(origin));
    assert.deepEqual(model.vehicles[0].endLocation, point(home));
    assert.deepEqual(model.precedenceRules.map(rule => [rule.firstIndex, rule.secondIndex]), [[0, 1]]);
    const response = { requestId: request.requestId, origin: point(origin),
        orderedStopIds: ["a", "new", "b"], totalDistanceMeters: 1000, totalDurationSeconds: 100 };
    assert.deepEqual(contract.validateBackendResponse(request, response).orderedStopIds, response.orderedStopIds);
    assert.throws(() => contract.validateBackendResponse(request, { ...response, origin: point(home) }), /starting point/);
    assert.throws(() => contract.validateBackendResponse(request, { ...response, origin: undefined }), /starting point/);
    assert.throws(() => contract.validateBackendResponse(request, { ...response, orderedStopIds: ["b", "new", "a"] }), /order/i);
});
