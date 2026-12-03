(function attachFreeGeocoder(root, factory) {
    const geocoder = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = geocoder;
    }

    if (root) {
        root.FMRGeocoder = geocoder;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function buildGeocoder() {
    "use strict";

    const DEFAULT_ENDPOINT = "https://nominatim.openstreetmap.org/search";
    const CACHE_KEY = "fmr_geocode_cache_v1";
    const MIN_REQUEST_INTERVAL_MS = 1000;
    const GEOAPIFY_MIN_REQUEST_INTERVAL_MS = 250;
    let lastRequestAt = 0;
    let lastGeoapifyRequestAt = 0;

    function addressKey(address) {
        return (address ?? "")
            .toString()
            .trim()
            .toLowerCase()
            .replace(/\s+/g, " ");
    }

    function readCache(storage) {
        try {
            return JSON.parse(storage?.getItem(CACHE_KEY) || "{}") || {};
        } catch {
            return {};
        }
    }

    function writeCache(storage, cache) {
        storage?.setItem(CACHE_KEY, JSON.stringify(cache));
    }

    function wait(milliseconds) {
        return new Promise((resolve) => setTimeout(resolve, milliseconds));
    }

    async function findAddress(address, options = {}) {
        const key = addressKey(address);
        if (!key) throw new Error("Enter an address first.");

        const storage = options.storage;
        const cache = readCache(storage);
        if (cache[key]) {
            return { ...cache[key], cached: true };
        }

        const fetchFn = options.fetchFn || globalThis.fetch;
        if (typeof fetchFn !== "function") {
            throw new Error("Address lookup is unavailable in this browser.");
        }

        const now = Date.now();
        const remainingWait =
            MIN_REQUEST_INTERVAL_MS - (now - lastRequestAt);
        if (remainingWait > 0) {
            await (options.waitFn || wait)(remainingWait);
        }
        lastRequestAt = Date.now();

        const endpoint = options.endpoint || DEFAULT_ENDPOINT;
        const url = new URL(endpoint);
        url.searchParams.set("q", address.trim());
        url.searchParams.set("format", "jsonv2");
        url.searchParams.set("limit", "1");
        url.searchParams.set("countrycodes", "us");

        const response = await fetchFn(url.toString(), {
            headers: { Accept: "application/json" },
        });
        if (!response.ok) {
            throw new Error("The free address service is unavailable.");
        }

        const results = await response.json();
        const first = Array.isArray(results) ? results[0] : null;
        const latitude = Number(first?.lat);
        const longitude = Number(first?.lon);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            throw new Error("No location was found for that address.");
        }

        const result = {
            latitude,
            longitude,
            displayName: (first.display_name || address).toString(),
        };
        cache[key] = result;
        writeCache(storage, cache);
        return { ...result, cached: false };
    }

    function propertyMatch(address, result) {
        const number = /^\s*(\d+[a-z]?(?:-\d+[a-z]?)?)\s/i.exec(address)?.[1];
        const rank = result?.rank;
        const confidence = value => typeof value === "number" && Number.isFinite(value) && value >= 0.95 && value <= 1;
        const optionalConfidence = value => value == null || confidence(value);
        return Boolean(number && result?.country_code === "us" &&
            result.result_type === "building" &&
            String(result.housenumber || "").toLowerCase() === number.toLowerCase() &&
            rank?.match_type === "full_match" && confidence(rank.confidence) &&
            optionalConfidence(rank.confidence_building_level) &&
            optionalConfidence(rank.confidence_street_level) &&
            optionalConfidence(rank.confidence_city_level) &&
            result.lat != null && result.lat !== "" && result.lon != null && result.lon !== "" &&
            Number.isFinite(Number(result.lat)) && Math.abs(Number(result.lat)) <= 90 &&
            Number.isFinite(Number(result.lon)) && Math.abs(Number(result.lon)) <= 180);
    }

    function pinLookupError(message, code) {
        const error = new Error(message);
        error.code = code;
        return error;
    }

    async function findAddressWithGeoapify(address, apiKey, options = {}) {
        const key = addressKey(address);
        const cleanApiKey = (apiKey || "").trim();
        const strict = options.requirePropertyMatch === true;
        if (!key) throw new Error("Enter an address first.");
        if (!cleanApiKey) throw new Error("Save the Geoapify key in Settings.");

        const storage = options.storage;
        const cache = readCache(storage);
        // Legacy cached coordinates do not retain the provider's match evidence.
        if (!strict && cache[key]) {
            return { ...cache[key], cached: true };
        }

        const fetchFn = options.fetchFn || globalThis.fetch;
        if (typeof fetchFn !== "function") {
            throw new Error("Address lookup is unavailable in this browser.");
        }

        const now = Date.now();
        const remainingWait =
            GEOAPIFY_MIN_REQUEST_INTERVAL_MS -
            (now - lastGeoapifyRequestAt);
        if (remainingWait > 0) {
            await (options.waitFn || wait)(remainingWait);
        }
        lastGeoapifyRequestAt = Date.now();

        const endpoint =
            options.endpoint || "https://api.geoapify.com/v1/geocode/search";
        const url = new URL(endpoint);
        url.searchParams.set("text", address.trim());
        url.searchParams.set("format", "json");
        url.searchParams.set("filter", "countrycode:us");
        url.searchParams.set("limit", "1");
        url.searchParams.set("apiKey", cleanApiKey);

        let response, data;
        try {
            response = await fetchFn(url.toString(), {
                headers: { Accept: "application/json" },
                ...(strict && typeof globalThis.AbortSignal?.timeout === "function"
                    ? {signal: globalThis.AbortSignal.timeout(15000)} : {}),
            });
            if (!response.ok) throw new Error("Geoapify could not process the address.");
            data = await response.json();
        } catch (error) {
            if (strict) throw pinLookupError("Address lookup unavailable. Try again later.", "PIN_LOOKUP_UNAVAILABLE");
            throw error;
        }
        const first = Array.isArray(data?.results) ? data.results[0] : null;
        if (strict && !propertyMatch(address, first)) {
            throw pinLookupError("No high-confidence property match.", "PIN_REVIEW");
        }
        const latitude = Number(first?.lat);
        const longitude = Number(first?.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            throw new Error(`No location found for ${address}.`);
        }

        const result = {
            latitude,
            longitude,
            displayName: (first.formatted || address).toString(),
        };
        cache[key] = result;
        writeCache(storage, cache);
        return { ...result, cached: false };
    }

    function mapUrl(latitude, longitude) {
        return (
            "https://www.openstreetmap.org/" +
            `?mlat=${encodeURIComponent(latitude)}` +
            `&mlon=${encodeURIComponent(longitude)}` +
            `#map=19/${encodeURIComponent(latitude)}/${encodeURIComponent(longitude)}`
        );
    }

    return {
        CACHE_KEY,
        GEOAPIFY_MIN_REQUEST_INTERVAL_MS,
        MIN_REQUEST_INTERVAL_MS,
        findAddress,
        findAddressWithGeoapify,
        mapUrl,
    };
});
