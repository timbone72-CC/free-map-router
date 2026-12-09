const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(
    path.join(__dirname, "..", "index.html"),
    "utf8",
);
const app = fs.readFileSync(
    path.join(__dirname, "..", "app.js"),
    "utf8",
);

test("the address page contains a location map", () => {
    assert.match(html, /id="locationMap"/);
    assert.match(html, /vendor\/leaflet\.js\?v=1\.9\.4/);
    assert.match(html, /vendor\/leaflet\.css\?v=1\.9\.4/);
    assert.doesNotMatch(html, /unpkg\.com/);
});

test("the Home page has separate lookup and manual pin controls", () => {
    assert.match(html, /id="findHomeLocation"/);
    assert.match(html, /id="homeLocationMap"/);
    assert.match(app, /homeLocationMap\.on\("click"/);
    assert.match(app, /homeDraftPinStatus = "manual"/);
});

test("clicking the map or dragging the pin records a manual location", () => {
    assert.match(app, /draggable:\s*true/);
    assert.match(app, /locationMarker\.on\("dragend"/);
    assert.match(app, /locationMap\.on\("click"/);
    assert.match(app, /setManualPin\(event\.latlng\.lat/);
    assert.match(app, /formPinStatus = "manual"/);
    assert.match(app, /pinStatus:\s*[\s\S]*formPinStatus/);
});

test("Find Location cannot overwrite a complete manual pin", () => {
    const handler = app.slice(
        app.indexOf("async function findFormLocation()"),
        app.indexOf("// SECTION 12"),
    );
    const guard = handler.indexOf('formPinStatus === "manual"');
    const lookup = handler.indexOf("await findAddress(address");

    assert.notEqual(guard, -1);
    assert.notEqual(lookup, -1);
    assert.ok(guard < lookup);
    assert.match(app, /latitude >= -90/);
    assert.match(app, /latitude <= 90/);
    assert.match(app, /longitude >= -180/);
    assert.match(app, /longitude <= 180/);
    assert.match(handler, /Manual pin protected/);
    assert.match(handler, /return;/);
});

test("a late lookup cannot overwrite a newly manual pin or changed address", () => {
    const handler = app.slice(
        app.indexOf("async function findFormLocation()"),
        app.indexOf("// SECTION 12"),
    );
    const lookup = handler.indexOf("await findAddress(address");
    const changedAddressGuard = handler.indexOf(
        "normalizeAddress(els.address?.value) !== address",
    );
    const latestManualGuard = handler.lastIndexOf(
        'formPinStatus === "manual"',
    );
    const applyLookup = handler.indexOf(
        "els.latitude.value = String(result.latitude)",
    );

    assert.ok(lookup < changedAddressGuard);
    assert.ok(changedAddressGuard < applyLookup);
    assert.ok(lookup < latestManualGuard);
    assert.ok(latestManualGuard < applyLookup);
    assert.match(handler, /Manual pin kept/);
});

test("pin maps default to free USGS aerial imagery with a Roads option", () => {
    assert.match(app, /USGSImageryOnly\/MapServer\/tile/);
    assert.match(app, /Aerial:\s*aerial/);
    assert.match(app, /Roads:\s*roads/);
    assert.match(app, /aerial\.addTo\(map\)/);
});

test("saved coordinates stay hidden from readable route labels", () => {
    assert.doesNotMatch(app, /const coords\s*=/);
    assert.match(app, /return `\$\{label\}\$\{addr\}\$\{notes\}`/);
});

test("Home pin status follows the saved record, not an earlier unsaved map draft", () => {
    const vm = require("node:vm");
    const contract = require("../contract.js");
    const data = new Map();
    const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
    const begin = app.indexOf("function renderHome() {");
    const end = app.indexOf("\nfunction renderAll()", begin);
    const pinBegin = app.indexOf("function setHomeManualPin(");
    const pinEnd = app.indexOf("\nfunction addFreeMapLayers(", pinBegin);
    assert.ok(begin >= 0 && end > begin && pinBegin >= 0 && pinEnd > pinBegin);
    const els = {homeAddress:{value:""},homeStatus:{textContent:""},homeLocationStatus:{textContent:""}};
    const maps = [];
    const sandbox = {els,home:null,homeDraftLatitude:null,homeDraftLongitude:null,homeDraftPinStatus:"unverified",
        homeLocationMarker:{setLatLng(){}},showHomeLocationMap:(lat,lon)=>maps.push([lat,lon])};
    vm.runInNewContext(app.slice(begin,end)+"\n"+app.slice(pinBegin,pinEnd),sandbox);
    const render = () => vm.runInNewContext("renderHome()",sandbox);
    render();
    assert.match(els.homeLocationStatus.textContent,/No saved Home pin/);
    sandbox.home = contract.writeHome(storage,{address:"Home base",latitude:35,longitude:-99,pinStatus:"manual"});
    render();
    assert.match(els.homeLocationStatus.textContent,/Manual Home pin saved on this device/);
    assert.deepEqual(maps.at(-1),[35,-99]);
    vm.runInNewContext("setHomeManualPin(35.1,-99.1)",sandbox);
    assert.match(els.homeLocationStatus.textContent,/Save Home Address to remember it/);
    assert.equal(contract.readHome(storage).latitude,35);
    sandbox.home=contract.writeHome(storage,{address:"Home base",latitude:35.1,longitude:-99.1,pinStatus:"manual"});
    render();
    assert.match(els.homeLocationStatus.textContent,/Manual Home pin saved on this device/);
    assert.equal(contract.readHome(storage).latitude,35.1);
    sandbox.home=contract.normalizeHome({address:"Home base",latitude:35.2,longitude:-99.2,pinStatus:"geocoded"});
    render();
    assert.match(els.homeLocationStatus.textContent,/Home location saved on this device/);
    sandbox.home=contract.normalizeHome({address:"Home base"});
    render();
    assert.match(els.homeLocationStatus.textContent,/No saved Home pin/);
});
