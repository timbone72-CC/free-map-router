"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    applyCorrectionsToInbox,
    savedAddressSuggestions,
    createCorrectionRecord,
    mergeCorrectionRecords,
    parseCorrectionRecord,
} = require("../address-corrections.js");

const RR_ADDRESS = "RR1 BOX 3240, Elk City, OK 73644";
const STREET_ADDRESS = "11202 N 2020 RD, Elk City, OK 73644";

test("correction record keeps the RR alias, dedicated source, and manual pin", () => {
    const record = createCorrectionRecord(
        [
            {
                address: STREET_ADDRESS,
                addressAliases: [RR_ADDRESS],
                source: "DCFS",
                latitude: 35.455,
                longitude: -99.51,
                pinStatus: "manual",
            },
        ],
        new Date("2026-08-11T20:00:00.000Z"),
    );

    assert.equal(record.corrections.length, 1);
    assert.deepEqual(record.corrections[0], {
        originalAddress: RR_ADDRESS,
        originalAddressKey: "rr1 box 3240,elk city,ok 73644",
        correctedAddress: STREET_ADDRESS,
        correctedAddressKey: "11202 n 2020 rd,elk city,ok 73644",
        source: "DCFS",
        latitude: 35.455,
        longitude: -99.51,
        placeId: "",
        pinStatus: "manual",
    });
});

test("damaged or foreign correction records are rejected", () => {
    assert.throws(
        () => parseCorrectionRecord("not json"),
        /corrections file is damaged/,
    );
    assert.throws(
        () => parseCorrectionRecord('{"app":"other","corrections":[]}'),
        /unexpected structure/,
    );
});

test("new local correction keeps an existing Drive source when it is absent locally", () => {
    const remote = parseCorrectionRecord(
        JSON.stringify({
            app: "free-map-router",
            correctionsVersion: 1,
            updatedAt: "2026-08-10T20:00:00.000Z",
            corrections: [
                {
                    originalAddress: RR_ADDRESS,
                    correctedAddress: STREET_ADDRESS,
                    source: "DCFS",
                },
            ],
        }),
    );
    const local = parseCorrectionRecord(
        JSON.stringify({
            app: "free-map-router",
            correctionsVersion: 1,
            updatedAt: "2026-08-11T20:00:00.000Z",
            corrections: [
                {
                    originalAddress: RR_ADDRESS,
                    correctedAddress: "11202 N 2020 ROAD, Elk City, OK 73644",
                    source: "",
                },
            ],
        }),
    );

    const merged = mergeCorrectionRecords(
        remote,
        local,
        new Date("2026-08-11T20:05:00.000Z"),
    );

    assert.equal(merged.corrections.length, 1);
    assert.equal(merged.corrections[0].source, "DCFS");
    assert.equal(
        merged.corrections[0].correctedAddress,
        "11202 N 2020 ROAD, Elk City, OK 73644",
    );
});

test("permanent correction changes only an exact raw workbook address", () => {
    const record = createCorrectionRecord([
        {
            address: STREET_ADDRESS,
            addressAliases: [RR_ADDRESS],
            source: "DCFS",
            latitude: 35.455,
            longitude: -99.51,
            pinStatus: "manual",
        },
    ]);
    const corrected = applyCorrectionsToInbox(
        {
            addresses: [
                {
                    address: RR_ADDRESS,
                    source: "GIS",
                    orderIds: ["112310949"],
                    latitude: null,
                    longitude: null,
                    pinStatus: "unverified",
                },
                {
                    address: "RR1 BOX 3241, Elk City, OK 73644",
                    source: "DCFS",
                },
            ],
        },
        record,
    );

    assert.equal(corrected.addresses[0].address, STREET_ADDRESS);
    assert.equal(corrected.addresses[0].source, "GIS");
    assert.equal(corrected.addresses[0].originalAddress, RR_ADDRESS);
    assert.equal(corrected.addresses[0].latitude, 35.455);
    assert.equal(corrected.addresses[0].pinStatus, "manual");
    assert.equal(
        corrected.addresses[1].address,
        "RR1 BOX 3241, Elk City, OK 73644",
    );
});

test("current corrected address replaces a separately saved stale alias only in suggestions", () => {
    const saved = [
        { id: "old", address: RR_ADDRESS, source: "DCFS" },
        {
            id: "corrected",
            address: STREET_ADDRESS,
            addressAliases: [RR_ADDRESS],
            source: "DCFS",
        },
        { id: "other", address: "17 W Elm St, Clinton, OK 73601" },
    ];
    const before = JSON.stringify(saved);

    assert.deepEqual(savedAddressSuggestions(saved), [
        STREET_ADDRESS,
        "17 W Elm St, Clinton, OK 73601",
    ]);
    assert.deepEqual(savedAddressSuggestions(saved, "RR1 BOX"), [STREET_ADDRESS]);
    assert.deepEqual(savedAddressSuggestions(saved, "elk city"), [STREET_ADDRESS]);
    assert.deepEqual(savedAddressSuggestions(saved, "RR1 BOX", 1), [STREET_ADDRESS]);
    assert.equal(JSON.stringify(saved), before);
    assert.deepEqual(saved[1].addressAliases, [RR_ADDRESS]);
});

test("suggestions stay deduplicated, offline, bounded and do not suppress unrelated saved addresses", () => {
    const unrelated = "RR1 BOX 3241, Elk City, OK 73644";
    const saved = [
        { address: STREET_ADDRESS, addressAliases: [RR_ADDRESS] },
        { address: "11202 N 2020 RD, Elk City, OK 73644" },
        { address: unrelated },
        { address: "19 Oak St, Clinton, OK 73601" },
    ];
    assert.deepEqual(savedAddressSuggestions(saved, "elk city"), [
        STREET_ADDRESS,
        unrelated,
    ]);
    assert.deepEqual(savedAddressSuggestions(saved, "", 1), [STREET_ADDRESS]);
    assert.deepEqual(savedAddressSuggestions(saved, "no match"), []);
    assert.deepEqual(savedAddressSuggestions(null), []);
});

test("address suggestion UI uses correction-aware helper without editing saved stops", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
    const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
    const begin = app.indexOf("function refreshAddressSuggestions() {");
    const end = app.indexOf("\n// ============================================================================", begin);
    const method = app.slice(begin, end);
    assert.ok(begin >= 0 && end > begin);
    assert.match(method, /savedAddressSuggestions\(\s*jobs,/);
    assert.match(method, /dl\.replaceChildren\(\)/);
    assert.doesNotMatch(method, /writeStops|writeJobs|localStorage|addressAliases\s*=/);
    assert.match(html, /address-corrections\.js\?v=\d+\.\d+\.\d+/);
    assert.match(html, /app\.js\?v=\d+\.\d+\.\d+/);
});
test("workbook formatted and raw spellings reuse the corrected saved address despite stale reciprocal memory", () => {
    const { applyAddressInbox, parseAddressInbox } = require("../inbox.js");
    const raw = "3210 SWH AVE, Lawton, OK 73505";
    const formatted = "3210 S WH AVE, Lawton, OK 73505";
    const stale = "3210 S W H AVE, Lawton, OK 73505";
    const corrected = "3210 SW H AVE, Lawton, OK 73505";
    const saved = [{
        id: "saved-corrected", address: corrected, source: "GIS",
        latitude: 34.61, longitude: -98.45, pinStatus: "manual",
    }];
    const record = parseCorrectionRecord(JSON.stringify({
        app: "free-map-router", correctionsVersion: 1,
        corrections: [
            { originalAddress: raw, correctedAddress: formatted },
            { originalAddress: formatted, correctedAddress: stale },
            { originalAddress: stale, correctedAddress: formatted,
                latitude: 34.62, longitude: -98.46, pinStatus: "manual" },
        ],
    }));
    const inbox = parseAddressInbox(JSON.stringify({
        app: "free-map-router", inboxVersion: 1,
        source: "InspectorADE Repeat Job Predictor - LIVE",
        updatedAt: "2026-12-19T12:00:00Z",
        addresses: [{
            address: formatted, originalAddress: raw, source: "GIS",
            orderIds: ["GIS-test-order"], expectedPay: 14, expectedPayComplete: true,
        }],
    }));
    const first = applyAddressInbox(saved, applyCorrectionsToInbox(inbox, record, saved));
    assert.equal(first.stops.length, 1);
    assert.equal(first.stops[0].address, corrected);
    assert.deepEqual(first.routeIds, ["saved-corrected"]);
    assert.equal(first.stops[0].latitude, 34.61);
    assert.equal(first.stops[0].longitude, -98.45);
    assert.equal(first.stops[0].pinStatus, "manual");
    assert.deepEqual(first.orderIdsByStopId["saved-corrected"], ["GIS-test-order"]);
    assert.deepEqual(first.workbookPayByStopId["saved-corrected"], { expectedPay: 14, expectedPayComplete: true });
    const second = applyAddressInbox(first.stops, applyCorrectionsToInbox(inbox, record, first.stops));
    assert.deepEqual(second, first);
});

test("exact raw workbook alias preserves a newer saved manual pin across formatting changes", () => {
    const { applyAddressInbox } = require("../inbox.js");
    const formatted = "RR 1 BOX 3240, Elk City, OK 73644";
    const record = createCorrectionRecord([{
        address: STREET_ADDRESS, addressAliases: [RR_ADDRESS],
        latitude: 35.44, longitude: -99.55, pinStatus: "manual",
    }]);
    const saved = [{
        id: "property", address: STREET_ADDRESS, addressAliases: [RR_ADDRESS],
        latitude: 35.45, longitude: -99.56, pinStatus: "manual", source: "DCFS",
    }];
    const inbox = { addresses: [{
        address: formatted, originalAddresses: [RR_ADDRESS], source: "GIS",
        orderIds: ["new-order"],
    }] };
    const imported = applyAddressInbox(saved, applyCorrectionsToInbox(inbox, record, saved));
    assert.deepEqual(imported.routeIds, ["property"]);
    assert.equal(imported.stops.length, 1);
    assert.equal(imported.stops[0].latitude, 35.45);
    assert.equal(imported.stops[0].longitude, -99.56);
    assert.equal(imported.stops[0].source, "GIS");
    assert.ok(imported.stops[0].addressAliases.includes(formatted));
    assert.deepEqual(imported.orderIdsByStopId.property, ["new-order"]);
    // The raw exact memory also works if the saved property is not local yet.
    assert.equal(applyCorrectionsToInbox(inbox, record).addresses[0].address, STREET_ADDRESS);
});

test("conflicting saved identities or circular memory without a saved owner require review", () => {
    const record = createCorrectionRecord([
        { address: STREET_ADDRESS, addressAliases: [RR_ADDRESS] },
        { address: RR_ADDRESS, addressAliases: [STREET_ADDRESS] },
    ]);
    const inbox = { addresses: [{ address: RR_ADDRESS }] };
    assert.throws(() => applyCorrectionsToInbox(inbox, record), /Conflicting address corrections/);
    assert.throws(() => applyCorrectionsToInbox(inbox, record, [
        { id: "unconfirmed", address: STREET_ADDRESS },
    ]), /Conflicting address corrections/);
    const saved = [
        { id: "first", address: STREET_ADDRESS, addressAliases: [RR_ADDRESS] },
        { id: "second", address: RR_ADDRESS },
    ];
    assert.throws(() => applyCorrectionsToInbox(inbox, record, saved), /Conflicting address corrections/);
});

test("the workbook import supplies the current saved addresses to correction resolution", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
    assert.match(app, /inbox = applyCorrectionsToInbox\(inbox, corrections, jobs\);/);
});
