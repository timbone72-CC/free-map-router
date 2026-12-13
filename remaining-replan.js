(function attachRemainingReplan(root, factory) {
    const routing = typeof module === "object" && module.exports
        ? require("./routing.js") : root.FMRRouting;
    const google = typeof module === "object" && module.exports
        ? require("./google-route-browser.js") : null;
    const addressFilters = typeof module === "object" && module.exports
        ? require("./address-filters.js") : root.FMRAddressFilters;
    const api = factory(routing, () => google || root.FMRGoogleRouteBrowser, addressFilters);
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.FMRRemainingReplan = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildRemainingReplan(routing, googleApi, addressFilters) {
    "use strict";

    const RADIUS_OPTIONS = Object.freeze(["1", "5", "10", "25", "all"]);
    const RADIUS_KEY = "fmr.replanRadiusMiles.v1";

    function normalizeRadius(value) {
        return RADIUS_OPTIONS.includes(value) ? value : "5";
    }

    function readRadiusPreference(storage) {
        try { return normalizeRadius(storage.getItem(RADIUS_KEY)); } catch { return "5"; }
    }

    function writeRadiusPreference(storage, value) {
        const radius = normalizeRadius(value);
        try { storage.setItem(RADIUS_KEY, radius); } catch { /* current dialog still works */ }
        return radius;
    }

    function point(value, label) {
        const { latitude, longitude } = value || {};
        if (latitude == null || latitude === "" || longitude == null || longitude === "" ||
            !Number.isFinite(Number(latitude)) || Math.abs(Number(latitude)) > 90 ||
            !Number.isFinite(Number(longitude)) || Math.abs(Number(longitude)) > 180) {
            throw new Error(label + " needs a confirmed map location.");
        }
        return { latitude: Number(latitude), longitude: Number(longitude) };
    }

    // One explicit browser request only. No watcher, storage, or automatic retry.
    function requestGps(geolocation) {
        if (typeof geolocation?.getCurrentPosition !== "function") {
            return Promise.reject(new Error("GPS is unavailable. Choose a saved starting address or use Set My Location."));
        }
        return new Promise((resolve, reject) => {
            geolocation.getCurrentPosition(position => {
                try {
                    const fix = point(position?.coords, "GPS");
                    const accuracy = position.coords.accuracy;
                    if (!Number.isFinite(accuracy) || accuracy > 1000 || accuracy < 0) {
                        throw new Error("GPS is too imprecise on this device. Choose a saved starting address or use Set My Location.");
                    }
                    resolve({ ...fix, pinStatus: "manual", label: "GPS location" });
                } catch (error) { reject(error); }
            }, () => reject(new Error("Could not obtain GPS. Allow location access or choose a saved starting address.")),
            { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
        });
    }

    function headingOrigin(stop) {
        return {
            ...point(stop, "Heading Here"),
            pinStatus: "manual",
            label: "Heading Here — " + stop.address,
        };
    }

    function savedAddressOrigins(savedStops) {
        const origins = [];
        for (const stop of savedStops || []) {
            if (!stop?.id || !stop.address || !addressFilters.hasMapPin(stop)) continue;
            try {
                origins.push({
                    ...point(stop, "Starting address"),
                    savedStopId: stop.id,
                    pinStatus: "manual",
                    label: "Assumed start — " + stop.address,
                });
            } catch {
                // Unresolved addresses are not valid field origins.
            }
        }
        return origins.sort((a, b) => a.label.localeCompare(b.label) ||
            a.savedStopId.localeCompare(b.savedStopId));
    }

    function filterStartingAddresses(origins, query) {
        const normalize = value => String(value || "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        const terms = normalize(query).split(/\s+/).filter(Boolean);
        return origins.filter(origin => {
            const address = normalize(origin.label.replace("Assumed start — ", ""));
            const words = address.split(/\s+/);
            return terms.every(term => words.some(word => word.includes(term)));
        });
    }

    function nearbyStartingAddresses(origins, query, location, radius) {
        const rows = filterStartingAddresses(origins, query).map(origin => ({
            origin, miles: location ? routing.distanceMiles(location, origin) : null,
        }));
        if (!location) return rows;
        const limit = normalizeRadius(radius);
        return rows.filter(row => Number.isFinite(row.miles) && (limit === "all" || row.miles <= Number(limit)))
            .sort((a, b) => a.miles - b.miles || a.origin.label.localeCompare(b.origin.label) ||
                a.origin.savedStopId.localeCompare(b.origin.savedStopId));
    }

    function savedOriginIsCurrent(origin, savedStops) {
        if (!origin?.savedStopId) return true;
        const current = savedAddressOrigins(savedStops).find(item => item.savedStopId === origin.savedStopId);
        return JSON.stringify(current) === JSON.stringify(origin);
    }

    function localDate(now, timeZone) {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(now);
        const get = type => parts.find(part => part.type === type)?.value;
        return [get("year"), get("month"), get("day")].join("-");
    }

    function googleTiming(dayContext, enforceHomeBy, now) {
        if (!enforceHomeBy) return {};
        if (!dayContext || localDate(now, dayContext.timeZone) !== dayContext.routeDate) {
            throw new Error("Home By requires today's active Day. Select today's Day or turn the Home By limit off.");
        }
        const api = googleApi();
        const departureTime = new Date(Math.ceil(now.getTime() / 1000) * 1000).toISOString().replace(".000Z", "Z");
        const homeByTime = api.resolveLocalRouteInstant(dayContext.routeDate, dayContext.homeByTime, dayContext.timeZone);
        if (Date.parse(departureTime) >= Date.parse(homeByTime)) {
            throw new Error("Home By has already passed. Adjust it or turn the Home By limit off.");
        }
        return {
            timing: { departureTime, homeByTime },
            preferredFinishTime: api.resolveLocalRouteInstant(dayContext.routeDate, dayContext.preferredFinishTime, dayContext.timeZone),
        };
    }

    function exactOrder(stops, ids) {
        const original = new Set(stops.map(stop => stop.id));
        if (!Array.isArray(ids) || ids.length !== original.size ||
            new Set(ids).size !== original.size || ids.some(id => !original.has(id))) {
            throw new Error("Replanning must retain every remaining stop exactly once.");
        }
        return ids.slice();
    }

    async function calculate(context, origin, googleOptimize, now = new Date()) {
        const { slot, home, stops, dayContext, serviceByStopId, enforceHomeBy } = context;
        point(home, "Home");
        point(origin, "Starting location");
        if (!Array.isArray(stops) || !stops.length ||
            new Set(stops.map(stop => stop.id)).size !== stops.length) {
            throw new Error("No valid remaining stops to replan.");
        }
        if (slot === "basic") {
            stops.forEach(stop => point(stop, stop.address || "Remaining stop"));
            const ordered = routing.optimizeRoundTripOrder(home, stops, origin);
            return {
                orderedIds: exactOrder(stops, ordered.map(stop => stop.id)),
                summary: routing.roundTripMiles(home, ordered, origin).toFixed(1) +
                    " straight-line miles to Home. Basic does not estimate road travel or arrival times.",
            };
        }
        if (slot !== "google" || typeof googleOptimize !== "function") {
            throw new Error("Connect Google in Settings before replanning the Google Route.");
        }
        if (!serviceByStopId || stops.some(stop =>
            !Number.isInteger(serviceByStopId[stop.id]) || serviceByStopId[stop.id] < 0)) {
            throw new Error("Set service times for all remaining work before Google replanning.");
        }
        const { timing, preferredFinishTime } = googleTiming(dayContext, enforceHomeBy, now);
        const snapshot = {
            home, origin: point(origin, "Starting location"),
            ...(context.avoidTolls === undefined ? {} : { avoidTolls: context.avoidTolls }),
            ...(timing ? { timing } : {}),
            stops: stops.map(stop => ({ ...stop, serviceDurationSeconds: serviceByStopId[stop.id] })),
        };
        const result = await googleOptimize(snapshot);
        const response = result?.response;
        const ids = exactOrder(stops, response?.orderedStopIds);
        const api = googleApi();
        const metrics = [
            Number.isFinite(response.totalDistanceMeters) ? (response.totalDistanceMeters / 1609.344).toFixed(1) + " road miles" : "",
            Number.isFinite(response.totalDurationSeconds) ? (response.totalDurationSeconds / 3600).toFixed(1) + " hours estimated driving" : "",
        ].filter(Boolean).join(" · ");
        const schedule = response?.schedule
            ? api.formatScheduleOutcome(response, { serviceByStopId, dayContext, preferredFinishTime })
            : "";
        return {
            orderedIds: ids,
            summary: [metrics, schedule.trim(), enforceHomeBy ? "" : "Home By limit off."].filter(Boolean).join(" ") ||
                "Google calculated the remaining stop order.",
        };
    }

    // Coordinates live only in the current tab, tied to the exact applied
    // Day/plan and saved address context. Any edit/reload uses Maps' current
    // location instead; never accidentally restart a field route from Home.
    function mapBasis(history, slot, home, stops) {
        return JSON.stringify({
            planId: history?.activePlan?.planId,
            revision: history?.activePlan?.revision,
            dayId: history?.activePlan?.activeDayId,
            slot, home, stops,
        });
    }

    function mapOrigin(history, slot, home, stops, applied) {
        if (!history?.[slot]?.fieldStart) return home;
        if (applied?.basis === mapBasis(history, slot, home, stops)) return applied.origin;
        return { currentLocation: true, label: "Current location (Maps)" };
    }

    return Object.freeze({ RADIUS_OPTIONS, readRadiusPreference, writeRadiusPreference, nearbyStartingAddresses, point, requestGps, headingOrigin, savedAddressOrigins, filterStartingAddresses, savedOriginIsCurrent, googleTiming, calculate, mapBasis, mapOrigin });
});
