const test = require("node:test");
const assert = require("node:assert/strict");
const {
    buildGoogleOptimizeToursRequest,
    interpretGoogleOptimizeToursResponse,
} = require("../google-route-provider.js");

function backendRequest() {
    return {
        requestId: "request-1",
        home: { latitude: 35, longitude: -99 },
        stops: [
            { id: "job-a", latitude: 35.1, longitude: -99.1 },
            { id: "job-b", latitude: 35.2, longitude: -99.2 },
            { id: "job-c", latitude: 35.3, longitude: -99.3 },
        ],
    };
}

test("Google request minimizes traffic-aware driving time and returns Home", () => {
    const request = buildGoogleOptimizeToursRequest(backendRequest(), {
        now: "2026-08-10T16:30:00.789Z",
    });

    assert.equal(request.model.vehicles.length, 1);
    assert.deepEqual(request.model.vehicles[0].startLocation, {
        latitude: 35,
        longitude: -99,
    });
    assert.deepEqual(request.model.vehicles[0].endLocation, {
        latitude: 35,
        longitude: -99,
    });
    assert.equal(request.model.vehicles[0].costPerTraveledHour, 1);
    assert.equal(request.model.vehicles[0].costPerKilometer, undefined);
    assert.equal(request.searchMode, "CONSUME_ALL_AVAILABLE_TIME");
    assert.equal(request.timeout, "30s");
    assert.equal(request.considerRoadTraffic, true);
    assert.equal(request.model.globalStartTime, "2026-08-10T16:30:00Z");
    assert.equal(request.model.globalEndTime, "2026-08-11T16:30:00Z");
    assert.equal(request.model.globalStartTime.includes("."), false);
    assert.equal(request.model.globalEndTime.includes("."), false);
});

test("Google traffic window requires a valid departure time", () => {
    assert.throws(
        () =>
            buildGoogleOptimizeToursRequest(backendRequest(), {
                now: "not-a-date",
            }),
        /valid traffic departure time/,
    );
});

test("Google request sends one service delivery for every selected stop", () => {
    const request = buildGoogleOptimizeToursRequest(backendRequest());

    assert.equal(request.model.shipments.length, 3);
    assert.deepEqual(
        request.model.shipments.map((shipment) => shipment.label),
        ["job-a", "job-b", "job-c"],
    );
    assert.deepEqual(request.model.shipments[1].deliveries[0], {
        label: "job-b",
        arrivalLocation: { latitude: 35.2, longitude: -99.2 },
        duration: "0s",
    });
});

test("Google response labels become the complete validated app order", () => {
    const result = interpretGoogleOptimizeToursResponse(backendRequest(), {
        routes: [
            {
                visits: [
                    { shipmentLabel: "job-c" },
                    { shipmentLabel: "job-a" },
                    { shipmentLabel: "job-b" },
                ],
                metrics: {
                    travelDistanceMeters: 10000,
                    travelDuration: "3600s",
                },
            },
        ],
    });

    assert.deepEqual(result.orderedStopIds, ["job-c", "job-a", "job-b"]);
    assert.equal(result.totalDistanceMeters, 10000);
    assert.equal(result.totalDurationSeconds, 3600);
});

test("Google response can fall back to shipment indexes including omitted zero", () => {
    const result = interpretGoogleOptimizeToursResponse(backendRequest(), {
        routes: [
            {
                visits: [
                    { shipmentIndex: 2 },
                    {},
                    { shipmentIndex: 1 },
                ],
            },
        ],
    });

    assert.deepEqual(result.orderedStopIds, ["job-c", "job-a", "job-b"]);
});

test("Google skipped shipments invalidate the whole result", () => {
    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [
                    {
                        visits: [
                            { shipmentLabel: "job-a" },
                            { shipmentLabel: "job-b" },
                        ],
                    },
                ],
                skippedShipments: [{ label: "job-c" }],
            }),
        /provider skipped 1 selected stop/,
    );
});

test("Google must return exactly one vehicle route", () => {
    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [],
            }),
        /exactly one Google vehicle route/,
    );

    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [{ visits: [] }, { visits: [] }],
            }),
        /exactly one Google vehicle route/,
    );
});

test("Google cannot insert, omit, or duplicate a selected stop", () => {
    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [
                    {
                        visits: [
                            { shipmentLabel: "job-a" },
                            { shipmentLabel: "job-b" },
                            { shipmentLabel: "unknown" },
                        ],
                    },
                ],
            }),
        /Unknown ordered stop ID/,
    );

    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [
                    {
                        visits: [
                            { shipmentLabel: "job-a" },
                            { shipmentLabel: "job-a" },
                            { shipmentLabel: "job-c" },
                        ],
                    },
                ],
            }),
        /Duplicate ordered stop ID/,
    );

    assert.throws(
        () =>
            interpretGoogleOptimizeToursResponse(backendRequest(), {
                routes: [
                    {
                        visits: [
                            { shipmentLabel: "job-a" },
                            { shipmentLabel: "job-b" },
                        ],
                    },
                ],
            }),
        /Expected 3 ordered stops but received 2/,
    );
});

test("one bulk Google tour locks only the old stop chain and leaves both new stops free", () => {
    const input = backendRequest();
    input.stops.push({ id: "new-1", latitude: 35.4, longitude: -99.4 },
        { id: "new-2", latitude: 35.5, longitude: -99.5 });
    input.insertion = { newStopIds: ["new-1", "new-2"] };
    const google = buildGoogleOptimizeToursRequest(input);
    assert.equal(google.model.vehicles.length, 1);
    assert.equal(google.model.shipments.length, 5);
    assert.deepEqual(google.model.precedenceRules.map(rule => [rule.firstIndex, rule.secondIndex]), [[0, 1], [1, 2]]);
    const order = ["new-2", "job-a", "job-b", "new-1", "job-c"];
    const response = { routes: [{ visits: order.map(shipmentLabel => ({ shipmentLabel })) }] };
    assert.deepEqual(interpretGoogleOptimizeToursResponse(input, response).orderedStopIds, order);
    assert.throws(() => interpretGoogleOptimizeToursResponse(input, {
        routes: [{ visits: ["job-b", "new-2", "job-a", "new-1", "job-c"].map(shipmentLabel => ({ shipmentLabel })) }],
    }), /changed the order/);
});
