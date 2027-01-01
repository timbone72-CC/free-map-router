"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const filters = require("../address-filters.js");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

const stops = [
    { id: "one", source: "GIS", label: "Inspection", address: "101 Main St, Elk City, OK 73644" },
    { id: "two", source: "DCFS", address: "201 Center Ave, Lawton, OK" },
    { id: "three", address: "309 NORTH BOUNDARY WALTERS OK" },
    { id: "four", address: "601 Elm St, Elk City, OK", label: "Personal stop" },
];
const gigs = [
    { id: "gig-1", stopId: "one", source: "HNP" },
    { id: "gig-2", stopId: "three", source: "Tresmolino" },
];

test("saved addresses filter on existing GIS/DCFS labels and exact gig companies without duplicating stops", () => {
    const rows = filters.describeStops(stops, gigs);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[0].sources, ["GIS", "HNP"]);
    assert.deepEqual(rows[1].sources, ["DCFS"]);
    assert.deepEqual(rows[2].sources, ["TRESMOLINO"]);
    assert.deepEqual(rows[3].sources, ["Unassigned"]);
    assert.deepEqual(filters.filterRows(rows, { source: "GIS" }).map((row) => row.stop.id), ["one"]);
    assert.deepEqual(filters.filterRows(rows, { source: "HNP" }).map((row) => row.stop.id), ["one"]);
    assert.deepEqual(filters.filterRows(rows, { source: "Gigs" }).map((row) => row.stop.id), ["one", "three"]);
    assert.deepEqual(filters.filterRows(rows, { source: "DCFS" }).map((row) => row.stop.id), ["two"]);
    assert.deepEqual(stops.map((stop) => stop.id), ["one", "two", "three", "four"]);
});

test("first company occurrence becomes a filter immediately without any manual company list", () => {
    const first = filters.availableFilters(filters.describeStops(stops, []));
    assert.ok(!first.sources.includes("TRESMOLINO"));
    const next = filters.availableFilters(filters.describeStops(stops, gigs));
    assert.ok(next.sources.includes("TRESMOLINO"));
    assert.ok(next.sources.includes("HNP"));
    assert.ok(next.sources.includes("Gigs"));
});

test("towns are inferred only from clearly delimited city and state, and unknown counties are not guessed", () => {
    const rows = filters.describeStops(stops, gigs);
    assert.deepEqual(rows.map((row) => row.town), [
        "Elk City", "Lawton", "Unknown town", "Elk City",
    ]);
    assert.deepEqual(rows.map((row) => row.county), [
        "Beckham", "Comanche", "Unknown county", "Beckham",
    ]);
    assert.deepEqual(
        filters.filterRows(rows, { town: "Unknown town" }).map((row) => row.stop.id),
        ["three"],
    );
    assert.deepEqual(
        filters.filterRows(rows, { county: "Unknown county" }).map((row) => row.stop.id),
        ["three"],
    );
});

test("search, company, town and county combine without modifying original data", () => {
    const saved = JSON.stringify({ stops, gigs });
    const rows = filters.describeStops(stops, gigs);
    assert.deepEqual(
        filters.filterRows(rows, {
            query: "101 main",
            source: "GIS",
            town: "Elk City",
            county: "Beckham",
        }).map((row) => row.stop.id),
        ["one"],
    );
    assert.deepEqual(
        filters.filterRows(rows, {
            query: "101 main",
            source: "DCFS",
            town: "Elk City",
        }),
        [],
    );
    assert.equal(JSON.stringify({ stops, gigs }), saved);
});

test("known towns use their verified Oklahoma county, new saved cities appear automatically, and ambiguous cities are not guessed", () => {
    const known = [
        ["Elk City", "Beckham"],
        ["Clinton", "Custer"],
        ["Weatherford", "Custer"],
        ["Watonga", "Blaine"],
        ["Cordell", "Washita"],
        ["Canute", "Washita"],
        ["Walters", "Cotton"],
        ["Vici", "Dewey"],
        ["Lawton", "Comanche"],
        ["Hobart", "Kiowa"],
    ];
    for (const [city, county] of known) {
        assert.equal(
            filters.countyForStop({ address: "123 Main St, " + city + ", OK 73644" }),
            county,
        );
    }
    const next = { id: "new-city", address: "789 Main St, Vici, OK" };
    const rows = filters.describeStops([...stops, next]);
    assert.ok(filters.availableFilters(rows).towns.includes("Vici"));
    assert.ok(filters.availableFilters(rows).counties.includes("Dewey"));
    assert.deepEqual(filters.filterRows(rows, { county: "Dewey" }).map((r) => r.stop.id), ["new-city"]);
    assert.equal(filters.countyForStop({ address: "123 Main St, Geary, OK" }), "Unknown county");
    assert.equal(filters.countyForStop({ address: "123 Main St, Elk City, TX" }), "Unknown county");
    assert.equal(filters.countyForStop({ address: "123 Main St, New Town, OK" }), "Unknown county");
    assert.equal(filters.countyForStop({
        address: "123 Main St, New Town, TX", county: "Verified county",
    }), "Verified county");
});

test("Saved Addresses UI connects four filters and starts at all addresses", () => {
    const savedPane = html.match(
        /<div class="addressViewPane" data-address-view="saved-addresses">([\s\S]*?)<\/div>\s*<\/div>\s*<\/section>/,
    );
    assert.ok(savedPane);
    for (const id of [
        "addressSearch",
        "addressSourceFilter",
        "addressTownFilter",
        "addressCountyFilter",
        "addressFilterCount",
    ]) assert.match(savedPane[1], new RegExp(`id="${id}"`));
    assert.match(savedPane[1], /<option value="All">All companies \/ sources<\/option>/);
    assert.match(savedPane[1], /<option value="All">All cities<\/option>/);
    assert.match(app, /els\.addressTownFilter,\s*\["All", \.\.\.options\.towns\],\s*"All cities"/);
    assert.match(savedPane[1], /<option value="All">All counties<\/option>/);
    const addressFiltersMatch = html.match(/address-filters\.js\?v=\d+\.\d+\.\d+/);
    const appMatch = html.match(/app\.js\?v=\d+\.\d+\.\d+/);
    assert.ok(addressFiltersMatch && appMatch);
    assert.ok(html.indexOf(addressFiltersMatch[0]) < html.indexOf(appMatch[0]));
    assert.doesNotMatch(savedPane[1], /localStorage|sessionStorage|onchange=/);
});

test("app filters the displayed address list and Select All through one read-only boundary", () => {
    const begin = app.indexOf("function updateAddressFilterOptions(");
    const end = app.indexOf("\nfunction formatJobLine(", begin);
    assert.ok(begin >= 0 && end > begin);
    const excerpt = app.slice(begin, end);
    const createSelect = () => {
        const options = [];
        return {
            value: "All",
            options,
            replaceChildren() { options.splice(0); },
            appendChild(option) { options.push(option); },
        };
    };
    const ctx = {
        FMRAddressFilters: filters,
        jobs: stops.slice(),
        gigs: gigs.slice(),
        localStorage: {},
        document: { createElement() { return { value: "", textContent: "" }; } },
        els: {
            addressSearch: { value: "" },
            addressSourceFilter: createSelect(),
            addressTownFilter: createSelect(),
            addressCountyFilter: createSelect(),
        },
        readGigs: (_storage, _ids) => ctx.gigs,
        savedJobIds: () => new Set(ctx.jobs.map((stop) => stop.id)),
    };
    vm.runInNewContext(excerpt, ctx);
    assert.deepEqual(
        Array.from(vm.runInNewContext("getFilteredJobs().map((stop) => stop.id)", ctx)),
        ["one", "two", "three", "four"],
    );
    ctx.els.addressSourceFilter.value = "HNP";
    ctx.els.addressTownFilter.value = "Elk City";
    assert.deepEqual(
        Array.from(vm.runInNewContext("getFilteredJobs().map((stop) => stop.id)", ctx)),
        ["one"],
    );

    ctx.gigs.push({ id: "gig-3", stopId: "four", source: "NEW CLIENT" });
    ctx.els.addressSourceFilter.value = "All";
    vm.runInNewContext("getFilteredJobs()", ctx);
    assert.ok(ctx.els.addressSourceFilter.options.some((option) => option.value === "NEW CLIENT"));
    assert.match(app, /const filtered = getFilteredJobs\(\);[\s\S]*for \(const j of filtered\)/);
    assert.match(app, /for \(const row of filtered\) \{\s*const job = row.stop/);
});

test("pin filter distinguishes valid saved pins from missing or unverified coordinates", () => {
    const fixture = [
        {...stops[0], latitude:35, longitude:-99, pinStatus:"manual"},
        {...stops[1], latitude:34, longitude:-98, pinStatus:"geocoded"},
        {...stops[2], latitude:null, longitude:null, pinStatus:"unverified"},
        {...stops[3], latitude:35, longitude:-99, pinStatus:"unverified"},
        {id:"bad",address:"Invalid coordinates",latitude:95,longitude:-99,pinStatus:"manual"},
        {id:"zero",address:"Zero coordinates",latitude:0,longitude:0,pinStatus:"geocoded"},
    ];
    const before=JSON.stringify(fixture);
    const rows=filters.describeStops(fixture,gigs);
    assert.deepEqual(filters.filterRows(rows,{pin:"Has pin"}).map(r=>r.stop.id),["one","two","zero"]);
    assert.deepEqual(filters.filterRows(rows,{pin:"Needs pin"}).map(r=>r.stop.id),["three","four","bad"]);
    assert.deepEqual(filters.filterRows(rows,{pin:"Needs pin",town:"Elk City"}).map(r=>r.stop.id),["four"]);
    assert.deepEqual(filters.filterRows(rows,{pin:"Has pin",source:"GIS",query:"101 main"}).map(r=>r.stop.id),["one"]);
    assert.equal(JSON.stringify(fixture),before);
    assert.match(html,/id="addressPinFilter"/);
    assert.match(app,/pin: els.addressPinFilter\?\.value/);
    assert.match(app,/els.addressPinFilter,\s*\]\)/);
    assert.match(app,/FMRAddressFilters.hasMapPin\(job\)/);
    assert.match(app,/Map pin saved/);
    assert.match(app,/Needs map pin/);
});

test("review history is device-local, exact-address bound, and separate from saved pin status",()=>{
    const values=new Map();
    const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
    const missing={...stops[0],pinStatus:"unverified"},other={...stops[1],pinStatus:"unverified"};
    const saved={...stops[3],pinStatus:"manual",latitude:35,longitude:-99};
    const all=[missing,other,saved];
    const original=JSON.stringify(all);
    assert.equal(filters.savePinReviewHistory(storage,all,[missing,saved]),true);
    const rows=filters.describeStops(all,[],filters.readPinReviewHistory(storage,all));
    assert.deepEqual(filters.filterRows(rows,{pin:"Needs review"}).map(r=>r.stop.id),[missing.id]);
    assert.deepEqual(filters.filterRows(rows,{pin:"Needs pin"}).map(r=>r.stop.id),[other.id]);
    assert.deepEqual(filters.filterRows(rows,{pin:"Has pin"}).map(r=>r.stop.id),[saved.id]);
    assert.equal(JSON.stringify(all),original);
    const changed={...missing,address:"999 Main St, Elk City, OK"};
    assert.equal(filters.readPinReviewHistory(storage,[changed,other,saved]).size,0);
    assert.equal(filters.savePinReviewHistory(storage,[changed,other,saved]),true);
    assert.equal(filters.readPinReviewHistory(storage,all).size,0);
    assert.equal(filters.readPinReviewHistory({getItem(){throw Error("unavailable");}},all).size,0);
    assert.match(html,/<option value="Needs review">Needs review<\/option>/);
});
