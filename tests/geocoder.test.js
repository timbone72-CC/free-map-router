const test = require("node:test");
const assert = require("node:assert/strict");

const {
    CACHE_KEY,
    GEOAPIFY_MIN_REQUEST_INTERVAL_MS,
    MIN_REQUEST_INTERVAL_MS,
    findAddress,
    findAddressWithGeoapify,
    mapUrl,
} = require("../geocoder.js");

function memoryStorage() {
    const values = new Map();
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
    };
}

test("free lookup requests one US result and caches it", async () => {
    const storage = memoryStorage();
    let requestedUrl = "";
    let requestCount = 0;

    const fetchFn = async (url) => {
        requestCount++;
        requestedUrl = url;
        return {
            ok: true,
            json: async () => [
                {
                    lat: "35.4111",
                    lon: "-99.4042",
                    display_name: "Test address",
                },
            ],
        };
    };

    const first = await findAddress("100 Main St, Elk City, OK", {
        storage,
        fetchFn,
        waitFn: async () => {},
    });
    const second = await findAddress("  100 MAIN ST, ELK CITY, OK  ", {
        storage,
        fetchFn,
        waitFn: async () => {},
    });

    const request = new URL(requestedUrl);
    assert.equal(request.searchParams.get("limit"), "1");
    assert.equal(request.searchParams.get("countrycodes"), "us");
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.equal(requestCount, 1);
    assert.ok(storage.getItem(CACHE_KEY));
});

test("lookup rejects a response without usable coordinates", async () => {
    await assert.rejects(
        findAddress("Missing Place", {
            storage: memoryStorage(),
            fetchFn: async () => ({
                ok: true,
                json: async () => [],
            }),
            waitFn: async () => {},
        }),
        /No location was found/,
    );
});

test("map preview targets the exact found coordinates", () => {
    const url = mapUrl(35.4111, -99.4042);
    assert.match(url, /mlat=35.4111/);
    assert.match(url, /mlon=-99.4042/);
});

test("free provider interval remains one second", () => {
    assert.equal(MIN_REQUEST_INTERVAL_MS, 1000);
});

test("automatic lookup uses Geoapify and caches the location", async () => {
    const storage = memoryStorage();
    let requestedUrl = "";
    let requestCount = 0;
    const fetchFn = async (url) => {
        requestCount++;
        requestedUrl = url;
        return {
            ok: true,
            json: async () => ({
                results: [
                    {
                        lat: 35.5262,
                        lon: -98.7076,
                        formatted: "400 N 6th St, Weatherford, OK 73096",
                    },
                ],
            }),
        };
    };

    const first = await findAddressWithGeoapify(
        "400 N 6th St, Weatherford, OK 73096",
        "test-key",
        { storage, fetchFn, waitFn: async () => {} },
    );
    const second = await findAddressWithGeoapify(
        " 400 N 6TH ST, WEATHERFORD, OK 73096 ",
        "test-key",
        { storage, fetchFn, waitFn: async () => {} },
    );

    const request = new URL(requestedUrl);
    assert.equal(request.searchParams.get("text"), "400 N 6th St, Weatherford, OK 73096");
    assert.equal(request.searchParams.get("filter"), "countrycode:us");
    assert.equal(request.searchParams.get("limit"), "1");
    assert.equal(request.searchParams.get("apiKey"), "test-key");
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.equal(requestCount, 1);
});

test("Geoapify lookup requires a saved key", async () => {
    await assert.rejects(
        findAddressWithGeoapify("400 N 6th St, Weatherford, OK 73096", ""),
        /Save the Geoapify key/,
    );
});

test("Geoapify requests stay below the free rate limit", () => {
    assert.equal(GEOAPIFY_MIN_REQUEST_INTERVAL_MS, 250);
});

test("bulk lookup checks fresh property-level evidence instead of trusting legacy cache", async () => {
    const address="400 N 6th St, Weatherford, OK 73096";
    const storage=memoryStorage();
    storage.setItem(CACHE_KEY,JSON.stringify({[address.toLowerCase()]:{latitude:1,longitude:2}}));
    const property={lat:35.5262,lon:-98.7076,formatted:address,housenumber:"400",
        country_code:"us",result_type:"building",rank:{confidence:1,match_type:"full_match",confidence_building_level:1}};
    let requests=0;
    const lookup=result=>findAddressWithGeoapify(address,"test-key",{storage,requirePropertyMatch:true,
        waitFn:async()=>{},fetchFn:async()=>{requests++;return {ok:true,json:async()=>({results:result?[result]:[]})};}});
    const found=await lookup(property);
    assert.equal(found.latitude,property.lat);
    assert.equal(found.cached,false);
    assert.equal(requests,1);
    for(const rejected of [
        null,{...property,result_type:"street"},{...property,housenumber:"401"},
        {...property,country_code:"ca"},{...property,rank:{confidence:.8,match_type:"full_match"}},
        {...property,rank:{confidence:1,match_type:"match_by_street"}},
        {...property,rank:{confidence:1,match_type:"full_match",confidence_building_level:.5}},
        {...property,rank:null},{...property,lat:null},{...property,lon:181},
    ]) await assert.rejects(lookup(rejected),{code:"PIN_REVIEW"});
    await assert.rejects(findAddressWithGeoapify(address,"test-key",{requirePropertyMatch:true,
        waitFn:async()=>{},fetchFn:async()=>({ok:false,status:429})}),{code:"PIN_LOOKUP_UNAVAILABLE"});
});
