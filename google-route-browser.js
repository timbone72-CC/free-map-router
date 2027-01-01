(function attachGoogleRouteBrowser(root, factory) {
    const contract =
        typeof module === "object" && module.exports
            ? require("./google-route-contract.js")
            : root?.FMRGoogleRouteContract;
    const browser = factory(contract, root);

    if (typeof module === "object" && module.exports) {
        module.exports = browser;
    }

    if (root) {
        root.FMRGoogleRouteBrowser = browser;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function buildBrowser(contract, root) {
    "use strict";

    if (!contract) {
        throw new Error("Google route contract failed to load.");
    }

    const CLIENT_ID =
        "170117881136-v1k2p78ukleac3ep22b9rc3mpnsut4i8.apps.googleusercontent.com";
    const BACKEND_URL =
        "https://fmr-route-optimizer-nigrg27taq-uc.a.run.app";
    const WORKBOOK_INBOX_TIMEOUT_MS = 15000;

    class GoogleRouteBrowserError extends Error {
        constructor(code, message, statusCode = null) {
            super(message);
            this.name = "GoogleRouteBrowserError";
            this.code = code;
            this.statusCode = statusCode;
        }
    }

    function requestId(now = new Date()) {
        const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
        const random = Math.random().toString(16).slice(2, 10);
        return `browser-${stamp}-${random}`;
    }

    function buildGoogleInsertionPreview(snapshot, orderedIds, newStopId, assumedStopId, routingApi) {
        const newIds = Array.isArray(newStopId) ? newStopId : [newStopId];
        const originalIds = (snapshot?.stops || [])
            .map((stop) => stop.id)
            .filter(id => !newIds.includes(id));
        const proposedIds = Array.isArray(orderedIds) ? orderedIds : [];
        if (!newIds.length || newIds.some(id => proposedIds.filter(value => value === id).length !== 1) ||
            !sameIds(proposedIds.filter(id => !newIds.includes(id)), originalIds)) {
            throw new GoogleRouteBrowserError(
                "INVALID_INSERTION",
                "Google did not preserve the existing stop order. Nothing was inserted.",
            );
        }
        const stopsById = new Map((snapshot.stops || []).map((stop) => [stop.id, stop]));
        const proposedStops = proposedIds.map((id) => stopsById.get(id));
        if (proposedStops.some((stop) => !stop)) {
            throw new GoogleRouteBrowserError(
                "INVALID_INSERTION",
                "Google returned an unknown stop. Nothing was inserted.",
            );
        }
        const sections = routingApi?.buildGoogleMapsRouteSections?.(
            snapshot.home, proposedStops, 9, snapshot.origin || snapshot.home, { avoidTolls: snapshot.avoidTolls },
        ) || [];
        const assumedIndex = proposedIds.indexOf(assumedStopId);
        const descriptions = newIds.map(id => {
            const index = proposedIds.indexOf(id);
            const before = index === 0 ? (snapshot.origin || snapshot.home) : proposedStops[index - 1];
            const after = index === proposedStops.length - 1 ? snapshot.home : proposedStops[index + 1];
            // Use the map where the driver arrives, not a following map starting at this stop.
            const section = sections.find(item => item.destination?.id === id || item.waypoints?.some(stop => stop.id === id));
            return {
                address: stopsById.get(id).address,
                position: `After: ${index === 0 && snapshot.origin ? (snapshot.origin.label || "Field starting location").replace(/^(Heading Here|Assumed start) — /, "") : before?.address || "Home"}\nBefore: ${after?.address || "Home"}`,
                map: section ? `Proposed Map ${section.number} of ${section.total}` : "Proposed map section unavailable",
            };
        });
        const attached = (snapshot.workbookAdditionIds || []).filter(id => !newIds.includes(id));
        const backtracking = assumedIndex < 0 ? null : newIds.some(id => proposedIds.indexOf(id) <= assumedIndex);
        const multiple = descriptions.length > 1 || attached.length > 0;
        return {
            compact: multiple,
            address: multiple
                ? `${newIds.length} new stop${newIds.length === 1 ? "" : "s"}` +
                    (attached.length ? ` · Work added at ${attached.length} existing stop${attached.length === 1 ? "" : "s"}` : "") +
                    ". Existing stop order preserved."
                : descriptions[0].address,
            position: descriptions.map(item => (multiple ? item.address + "\n" : "") + item.position +
                (multiple ? "\n" + item.map : "")).concat(attached.map(id => stopsById.get(id).address + " (existing stop)")).join("\n\n") +
                (snapshot.origin ? "\nStart: " + (snapshot.origin.label || "Field starting location").replace(/^(Heading Here|Assumed start) — /, "") + " • End: Home" : ""),
            mapSection: multiple ? "" : descriptions[0].map,
            backtrackingMessage: backtracking === null
                ? "Backtracking check unavailable: use Set My Location on a Google-route stop to set your assumed position."
                : backtracking
                    ? "Possible backtracking: Google placed " + (multiple ? "a new stop" : "this stop") + " before your selected location in route order. This is not a GPS check."
                    : (multiple ? "All new stops are" : "This stop is") + " after your selected location in route order. This is not a GPS check.",
            backtracking,
        };
    }

    function coordinateKey(stop) {
        if (
            stop?.latitude === null ||
            stop?.latitude === undefined ||
            stop?.latitude === "" ||
            stop?.longitude === null ||
            stop?.longitude === undefined ||
            stop?.longitude === ""
        ) {
            return "";
        }
        const latitude = Number(stop?.latitude);
        const longitude = Number(stop?.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return "";
        return `${latitude.toFixed(7)},${longitude.toFixed(7)}`;
    }

    function duplicateCoordinateGroups(stops) {
        const groups = new Map();
        for (const stop of Array.isArray(stops) ? stops : []) {
            if (stop?.pinStatus !== "manual") continue;
            const key = coordinateKey(stop);
            if (!key) continue;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(stop);
        }
        return Array.from(groups.values()).filter((group) => group.length > 1);
    }

    function duplicateCoordinateMessage(groups) {
        const addresses = groups
            .flat()
            .map((stop) => String(stop?.address || stop?.id || "").trim())
            .filter(Boolean);
        const shown = addresses.slice(0, 6).join("; ");
        const extra = addresses.length > 6 ? `; plus ${addresses.length - 6} more` : "";
        return (
            "Google optimization stopped because different selected jobs share the same saved coordinates. " +
            `Remove those jobs from this route or correct their pins: ${shown}${extra}`
        );
    }

    function sameIds(left, right) {
        const a = Array.isArray(left) ? left : [];
        const b = Array.isArray(right) ? right : [];
        return a.length === b.length && a.every((id, index) => id === b[index]);
    }

    function localPartsAt(epochMs, timeZone) {
        const formatter = new Intl.DateTimeFormat("en-US", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        });
        const parts = {};
        for (const part of formatter.formatToParts(new Date(epochMs))) {
            if (part.type !== "literal") parts[part.type] = Number(part.value);
        }
        return parts;
    }

    function offsetMinutesAt(epochMs, timeZone) {
        const wholeSecondEpoch = Math.floor(epochMs / 1000) * 1000;
        const parts = localPartsAt(wholeSecondEpoch, timeZone);
        const representedUtc = Date.UTC(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            parts.minute,
            parts.second,
        );
        return Math.round((representedUtc - wholeSecondEpoch) / 60000);
    }

    function resolveLocalRouteInstant(routeDate, localTime, timeZone) {
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
            String(routeDate ?? "").trim(),
        );
        const timeMatch = /^(\d{2}):(\d{2})$/.exec(
            String(localTime ?? "").trim(),
        );
        const zone = String(timeZone ?? "").trim();
        if (!dateMatch || !timeMatch || !zone) {
            throw new GoogleRouteBrowserError(
                "INVALID_ROUTE_TIME",
                "The saved route date or time is invalid. Check the Workday controls before Google Optimize.",
            );
        }

        try {
            new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(
                new Date(0),
            );
        } catch {
            throw new GoogleRouteBrowserError(
                "INVALID_ROUTE_TIME",
                "The saved route time zone is invalid. Check the Workday controls before Google Optimize.",
            );
        }

        const year = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const day = Number(dateMatch[3]);
        const hour = Number(timeMatch[1]);
        const minute = Number(timeMatch[2]);
        const nominalUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
        const offsets = new Set();
        for (const delta of [-172800000, -86400000, 0, 86400000, 172800000]) {
            offsets.add(offsetMinutesAt(nominalUtc + delta, zone));
        }

        const matches = [];
        for (const offsetMinutes of offsets) {
            const candidate = nominalUtc - offsetMinutes * 60000;
            const parts = localPartsAt(candidate, zone);
            if (
                parts.year === year &&
                parts.month === month &&
                parts.day === day &&
                parts.hour === hour &&
                parts.minute === minute &&
                parts.second === 0
            ) {
                matches.push(candidate);
            }
        }

        if (matches.length === 0) {
            throw new GoogleRouteBrowserError(
                "INVALID_ROUTE_TIME",
                `${routeDate} ${localTime} does not exist in ${zone}. Check the Workday controls before Google Optimize.`,
            );
        }

        const chosen = Math.min(...matches);
        return new Date(chosen).toISOString().replace(".000Z", "Z");
    }

    function serviceSecondsFromMinutes(minutes, stopId) {
        const numeric = Number(minutes);
        if (!Number.isFinite(numeric) || numeric < 0) {
            throw new GoogleRouteBrowserError(
                "INVALID_SERVICE_DURATION",
                `Stop ${stopId} has an invalid service duration.`,
            );
        }
        const seconds = numeric * 60;
        const rounded = Math.round(seconds);
        if (Math.abs(seconds - rounded) > 1e-9) {
            throw new GoogleRouteBrowserError(
                "INVALID_SERVICE_DURATION",
                `Stop ${stopId} service time must resolve to a whole number of seconds before Google Optimize.`,
            );
        }
        return rounded;
    }

    function missingDurationMessage(projection) {
        const missing = [];
        for (const stop of Array.isArray(projection?.stops) ? projection.stops : []) {
            for (const item of Array.isArray(stop?.items) ? stop.items : []) {
                if (item?.serviceMinutes !== null) continue;
                missing.push(
                    item.kind === "gig"
                        ? `Gig ${item.workItemId}`
                        : `Order ${item.workItemId}`,
                );
            }
        }
        const shown = missing.slice(0, 6).join(", ");
        const extra = missing.length > 6 ? `, plus ${missing.length - 6} more` : "";
        return (
            "Google Optimize needs a service duration for every routed manual work item. " +
            `Add service minutes for: ${shown}${extra}`
        );
    }

    function stableHomeBasis(home) {
        const latitude = Number(home?.latitude);
        const longitude = Number(home?.longitude);
        return {
            address: String(home?.address ?? "").trim(),
            latitude: Number.isFinite(latitude) ? Number(latitude.toFixed(7)) : null,
            longitude: Number.isFinite(longitude) ? Number(longitude.toFixed(7)) : null,
        };
    }

    function buildScheduleBasisKey({
        routeIds,
        home,
        serviceByStopId,
        timing,
        avoidTolls,
    }) {
        const service = (Array.isArray(routeIds) ? routeIds : []).map((stopId) => [
            stopId,
            Number(serviceByStopId?.[stopId]),
        ]);
        return JSON.stringify({
            routeIds: Array.isArray(routeIds) ? routeIds.slice() : [],
            home: stableHomeBasis(home),
            service,
            ...(avoidTolls === undefined ? {} : { avoidTolls }),
            departureTime: String(timing?.departureTime ?? ""),
            homeByTime: String(timing?.homeByTime ?? ""),
        });
    }

    function preparedRequestBasisKey(prepared) {
        const routeIds = (prepared?.snapshot?.stops || []).map((stop) =>
            String(stop?.id || ""),
        );
        return JSON.stringify({
            schedule: buildScheduleBasisKey({
                routeIds,
                home: prepared?.snapshot?.home,
                serviceByStopId: prepared?.context?.serviceByStopId,
                timing: prepared?.snapshot?.timing,
                avoidTolls: prepared?.snapshot?.avoidTolls,
            }),
            // The order/ETA basis alone omits destination coordinates.
            // Compare exact saved location inputs, not display-only metadata.
            locations: (prepared?.snapshot?.stops || []).map(stop => [
                String(stop?.id ?? ""), String(stop?.address ?? ""),
                stop?.latitude ?? null, stop?.longitude ?? null,
                stop?.pinStatus ?? null, stop?.placeId ?? null,
            ]),
            homeLocation: [
                String(prepared?.snapshot?.home?.address ?? ""),
                prepared?.snapshot?.home?.latitude ?? null,
                prepared?.snapshot?.home?.longitude ?? null,
                prepared?.snapshot?.home?.pinStatus ?? null,
                prepared?.snapshot?.home?.placeId ?? null,
            ],
            enforceHomeBy: prepared?.context?.enforceHomeBy ?? null,
            origin: prepared?.snapshot?.origin || null,
            preferredFinishTime: prepared?.context?.preferredFinishTime || null,
        });
    }

    function assertPreparedContextCurrent(initialPrepared, currentPrepared) {
        if (
            preparedRequestBasisKey(initialPrepared) !==
            preparedRequestBasisKey(currentPrepared)
        ) {
            throw new GoogleRouteBrowserError(
                "STALE_ROUTE",
                "The route, stop location, Home, service time, Departure, Home By, or toll choice changed while Google was calculating. No route was changed. Run Google Optimize again.",
            );
        }
        return true;
    }

    function normalizeScheduleForStorage(schedule, basisKey, routeIds) {
        if (!schedule || typeof schedule !== "object") {
            throw new GoogleRouteBrowserError(
                "MISSING_SCHEDULE",
                "Google did not return a complete workday schedule.",
            );
        }
        const visits = Array.isArray(schedule.visits) ? schedule.visits : [];
        if (
            visits.length !== routeIds.length ||
            !sameIds(
                visits.map((visit) => String(visit?.stopId ?? "").trim()),
                routeIds,
            )
        ) {
            throw new GoogleRouteBrowserError(
                "INVALID_GOOGLE_SCHEDULE",
                "Google returned schedule visits that do not match the accepted route order.",
            );
        }
        return {
            basisKey,
            vehicleStartTime: schedule.vehicleStartTime,
            vehicleEndTime: schedule.vehicleEndTime,
            travelDurationSeconds: schedule.travelDurationSeconds,
            totalServiceDurationSeconds: schedule.totalServiceDurationSeconds,
            waitDurationSeconds: schedule.waitDurationSeconds,
            visits: visits.map((visit) => ({
                stopId: visit.stopId,
                startTime: visit.startTime,
            })),
            ...(typeof schedule.syncObservation==="string"&&/^[a-f0-9]{64}$/.test(schedule.syncObservation)
                ? {syncObservation:schedule.syncObservation}:{}),
        };
    }

    function persistGoogleSchedule(
        storage,
        routeHistoryContract,
        schedule,
        basisKey,
        routeIds,
    ) {
        if (typeof routeHistoryContract?.writeGoogleSchedule !== "function") {
            throw new GoogleRouteBrowserError(
                "PLANNING_NOT_READY",
                "Route schedule storage is unavailable. Refresh the app and try again.",
            );
        }
        const normalizedSchedule = normalizeScheduleForStorage(
            schedule,
            basisKey,
            routeIds,
        );
        try {
            return routeHistoryContract.writeGoogleSchedule(
                storage,
                normalizedSchedule,
                basisKey,
                routeIds,
            );
        } catch (error) {
            if (/changed while optimization/i.test(String(error?.message || ""))) {
                throw new GoogleRouteBrowserError(
                    "STALE_ROUTE",
                    error.message,
                );
            }
            throw error;
        }
    }

    function readStoredGoogleSchedule(storage, routeHistoryContract) {
        if (typeof routeHistoryContract?.readGoogleSchedule !== "function") {
            return null;
        }
        return routeHistoryContract.readGoogleSchedule(storage);
    }

    function storedScheduleIsCurrent(
        storage,
        routeHistoryContract,
        basisKey,
    ) {
        const schedule = readStoredGoogleSchedule(storage, routeHistoryContract);
        return Boolean(schedule && schedule.basisKey === basisKey);
    }

    async function prepareTimeAwareSnapshot(bridge, options = {}) {
        const runtimeRoot = options.root || root || globalThis;
        const storage = options.storage || runtimeRoot?.localStorage;
        const routeHistoryContract = runtimeRoot?.FMRRouteHistory;
        const planningRuntime = runtimeRoot?.FMRWorkItemPlanningRuntime;
        const workdayContext = runtimeRoot?.FMRWorkdayContext;
        const enforceHomeBy = options.enforceHomeBy !== false;

        if (!storage || !routeHistoryContract || !planningRuntime || !workdayContext) {
            throw new GoogleRouteBrowserError(
                "PLANNING_NOT_READY",
                "Route timing or service planning is not ready. Refresh the app and try again.",
            );
        }

        const snapshot = options.insertionStopId
            ? await bridge.prepareGoogleInsertionSnapshot(options.insertionStopId, options.fieldOrigin)
            : await prepareSnapshotForGoogle(bridge);
        const stopIds = (snapshot.stops || []).map((stop) => String(stop.id || ""));
        const newIds = snapshot.insertion
            ? snapshot.insertion.newStopIds || [snapshot.insertion.newStopId] : [];
        const existingIds = newIds.length ? stopIds.slice(0, -newIds.length) : stopIds;
        let history = routeHistoryContract.readRouteHistory(storage);
        const googleSnapshot = history.google;
        const currentIds = snapshot.insertion
            ? googleSnapshot?.routeIds.filter(id => !newIds.includes(id))
            : googleSnapshot?.routeIds;
        if (!googleSnapshot || !sameIds(currentIds, existingIds)) {
            throw new GoogleRouteBrowserError(
                "STALE_ROUTE",
                "The Google route changed while it was being prepared. Try Google Optimize again.",
            );
        }

        let dayContext = history.dayContext;
        if (!dayContext) {
            const displayed = workdayContext.displayContext(
                storage,
                options.now || new Date(),
            );
            dayContext = displayed.context;
            // Preparation may save a local default, but does not authorize
            // publishing that change to the shared active route.
            history = routeHistoryContract.writeDayContext(
                storage,
                dayContext,
                null,
                {localOnly:true},
            );
        }
        const validation = routeHistoryContract.validateDayContext(dayContext);
        if (!validation.ok) {
            throw new GoogleRouteBrowserError(
                "INVALID_ROUTE_TIME",
                validation.error,
            );
        }
        dayContext = validation.dayContext;

        const additionSnapshot = snapshot.insertion && routeHistoryContract.googleInsertionWorkbookSnapshot?.(
            history, snapshot.workbookAdditionIds || snapshot.insertion.newStopId);
        if (snapshot.workbookAdditionIds && !additionSnapshot) {
            throw new GoogleRouteBrowserError("STALE_ROUTE", "The added workbook jobs changed. Nothing was inserted.");
        }
        const projection = planningRuntime.projectRoute(snapshot.projectionSnapshot || additionSnapshot || googleSnapshot);
        if (!projection?.complete) {
            throw new GoogleRouteBrowserError(
                "MISSING_SERVICE_DURATION",
                missingDurationMessage(projection),
            );
        }

        const serviceByStopId = {};
        for (const stop of projection.stops || []) {
            serviceByStopId[stop.stopId] = serviceSecondsFromMinutes(
                stop.serviceMinutes,
                stop.stopId,
            );
        }
        for (const stopId of stopIds) {
            if (!Object.hasOwn(serviceByStopId, stopId)) {
                serviceByStopId[stopId] = 0;
            }
        }

        const fieldTiming = snapshot.origin
            ? runtimeRoot.FMRRemainingReplan.googleTiming(dayContext, enforceHomeBy, options.now || new Date())
            : null;
        const timing = fieldTiming ? (fieldTiming.timing || null) : enforceHomeBy
            ? {
                  departureTime: resolveLocalRouteInstant(
                      dayContext.routeDate,
                      dayContext.departureTime,
                      dayContext.timeZone,
                  ),
                  homeByTime: resolveLocalRouteInstant(
                      dayContext.routeDate,
                      dayContext.homeByTime,
                      dayContext.timeZone,
                  ),
              }
            : null;
        const preferredFinishTime = fieldTiming ? (fieldTiming.preferredFinishTime || null) : enforceHomeBy
            ? resolveLocalRouteInstant(
                  dayContext.routeDate,
                  dayContext.preferredFinishTime,
                  dayContext.timeZone,
              )
            : null;

        return {
            snapshot: {
                home: snapshot.home,
                ...(runtimeRoot?.FMRSettings?.readAvoidTolls ? { avoidTolls: runtimeRoot.FMRSettings.readAvoidTolls(storage) } : {}),
                ...(snapshot.origin ? { origin: snapshot.origin } : {}),
                ...(timing ? { timing } : {}),
                ...(snapshot.insertion ? { insertion: snapshot.insertion } : {}),
                ...(snapshot.workbookAdditionIds ? { workbookAdditionIds: snapshot.workbookAdditionIds } : {}),
                stops: snapshot.stops.map((stop) => ({
                    ...stop,
                    serviceDurationSeconds: serviceByStopId[stop.id] ?? 0,
                })),
            },
            context: {
                dayContext,
                enforceHomeBy,
                preferredFinishTime,
                serviceByStopId,
            },
        };
    }

    function buildBrowserRequest(snapshot, id = requestId()) {
        const stops = Array.isArray(snapshot?.stops) ? snapshot.stops : [];
        const duplicateGroups = duplicateCoordinateGroups(stops);
        if (duplicateGroups.length > 0) {
            throw new GoogleRouteBrowserError(
                "DUPLICATE_COORDINATES",
                duplicateCoordinateMessage(duplicateGroups),
            );
        }

        return contract.buildBackendRequest({
            requestId: id,
            home: snapshot?.home,
            ...(snapshot?.avoidTolls === undefined ? {} : { avoidTolls: snapshot.avoidTolls }),
            ...(snapshot?.origin !== undefined ? { origin: snapshot.origin } : {}),
            ...(snapshot?.timing ? { timing: snapshot.timing } : {}),
            ...(snapshot?.insertion ? { insertion: snapshot.insertion } : {}),
            stops: stops.map((stop) => {
                const location =
                    stop?.pinStatus === "manual"
                        ? {
                              id: stop?.id,
                              latitude: stop?.latitude,
                              longitude: stop?.longitude,
                          }
                        : {
                              id: stop?.id,
                              address: stop?.address,
                          };
                return Object.hasOwn(stop || {}, "serviceDurationSeconds")
                    ? {
                          ...location,
                          serviceDurationSeconds: stop.serviceDurationSeconds,
                      }
                    : location;
            }),
        });
    }

    async function responseJson(response) {
        try {
            return await response.json();
        } catch {
            return null;
        }
    }

    async function optimizeWithGoogle({
        snapshot,
        idToken,
        sessionRequest,
        fetchImpl = globalThis.fetch,
        backendUrl = BACKEND_URL,
        id = requestId(),
    }) {
        if (typeof sessionRequest === "function") {
            const request = buildBrowserRequest(snapshot, id);
            const body = await sessionRequest("optimize", request);
            return { request, response: contract.validateBackendResponse(request, body) };
        }
        const token = String(idToken ?? "").trim();
        if (!token) {
            throw new GoogleRouteBrowserError(
                "SIGN_IN_REQUIRED",
                "Sign in with the company Google account first.",
                401,
            );
        }
        if (typeof fetchImpl !== "function") {
            throw new Error("A fetch implementation is required.");
        }

        const request = buildBrowserRequest(snapshot, id);
        const response = await fetchImpl(`${backendUrl}/optimize`, {
            method: "POST",
            headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
            },
            body: JSON.stringify(request),
        });
        const body = await responseJson(response);

        if (!response.ok) {
            throw new GoogleRouteBrowserError(
                String(body?.code || "GOOGLE_ROUTE_FAILED"),
                String(
                    body?.message ||
                        "Google road optimization could not be completed.",
                ),
                response.status,
            );
        }

        return {
            request,
            response: contract.validateBackendResponse(request, body),
        };
    }

    async function loadWorkbookInboxFromBackend({
        idToken,
        sessionRequest,
        fetchImpl = globalThis.fetch,
        backendUrl = BACKEND_URL,
        timeoutMs = WORKBOOK_INBOX_TIMEOUT_MS,
    }) {
        if (typeof sessionRequest === "function") return sessionRequest("workbookInbox");
        const token = String(idToken ?? "").trim();
        if (!token) {
            throw new GoogleRouteBrowserError(
                "SIGN_IN_REQUIRED",
                "Sign in with the company Google account first.",
                401,
            );
        }
        if (typeof fetchImpl !== "function") {
            throw new Error("A fetch implementation is required.");
        }

        const controller =
            typeof globalThis.AbortController === "function"
                ? new globalThis.AbortController()
                : null;
        const timeout =
            controller && Number(timeoutMs) > 0
                ? globalThis.setTimeout(
                      () => controller.abort(),
                      Number(timeoutMs),
                  )
                : null;

        let response;
        try {
            response = await fetchImpl(`${backendUrl}/workbook-inbox`, {
                method: "GET",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                cache: "no-store",
                ...(controller ? { signal: controller.signal } : {}),
            });
        } catch (error) {
            if (controller?.signal.aborted) {
                throw new GoogleRouteBrowserError(
                    "WORKBOOK_INBOX_TIMEOUT",
                    "The automatic route check timed out. Tap Check for New Jobs.",
                    408,
                );
            }
            throw error;
        } finally {
            if (timeout !== null) globalThis.clearTimeout(timeout);
        }

        const body = await responseJson(response);

        if (!response.ok) {
            throw new GoogleRouteBrowserError(
                String(body?.code || "WORKBOOK_INBOX_FAILED"),
                String(
                    body?.message ||
                        "The workbook route could not be loaded.",
                ),
                response.status,
            );
        }

        return body;
    }

    function assertOptimizationWritable(runtimeRoot){
        const gate=runtimeRoot?.FMRLocalWorkWriterGate;
        if(gate&&gate.canWrite?.()!==true)
            throw new GoogleRouteBrowserError("LOCAL_WRITER_RECOVERY_REQUIRED",
                "A saved route operation is still finishing. No Google calculation was requested. Try Google Optimize when the save is ready.");
    }

    async function prepareSnapshotForGoogle(bridge) {
        if (typeof bridge?.prepareSelectedRouteSnapshot !== "function") {
            throw new Error("Google route preparation is unavailable. Refresh the app.");
        }
        return bridge.prepareSelectedRouteSnapshot();
    }

    function formatMetrics(response) {
        const meters = Number(response?.totalDistanceMeters);
        const seconds = Number(response?.totalDurationSeconds);
        const parts = [];

        if (Number.isFinite(meters)) {
            parts.push(`${(meters / 1609.344).toFixed(1)} road miles`);
        }
        if (Number.isFinite(seconds)) {
            const hours = seconds / 3600;
            parts.push(`${hours.toFixed(1)} hours estimated driving`);
        }

        return parts.join(" · ");
    }

    function formatClock(instant, timeZone) {
        const date = new Date(instant);
        if (Number.isNaN(date.getTime())) return "unknown time";
        return new Intl.DateTimeFormat("en-US", {
            timeZone,
            hour: "numeric",
            minute: "2-digit",
        }).format(date);
    }

    function formatScheduleOutcome(response, context) {
        const schedule = response?.schedule;
        const routeIds = Array.isArray(response?.orderedStopIds)
            ? response.orderedStopIds
            : [];
        if (!schedule || routeIds.length === 0) return "";

        const finalStopId = routeIds[routeIds.length - 1];
        const finalVisit = schedule.visits?.[schedule.visits.length - 1];
        const finalServiceSeconds = Number(
            context?.serviceByStopId?.[finalStopId] || 0,
        );
        const finalVisitStart = new Date(finalVisit?.startTime).getTime();
        const fieldFinishMs = finalVisitStart + finalServiceSeconds * 1000;
        const preferredMs = new Date(context?.preferredFinishTime).getTime();
        const timeZone = context?.dayContext?.timeZone || "UTC";
        const homeText = formatClock(schedule.vehicleEndTime, timeZone);
        const fieldText = Number.isFinite(fieldFinishMs)
            ? formatClock(new Date(fieldFinishMs).toISOString(), timeZone)
            : "unknown time";

        let preferredText = "";
        if (Number.isFinite(fieldFinishMs) && Number.isFinite(preferredMs)) {
            const differenceMinutes = Math.round(
                Math.abs(fieldFinishMs - preferredMs) / 60000,
            );
            preferredText =
                fieldFinishMs > preferredMs
                    ? ` Preferred finish exceeded by ${differenceMinutes} min.`
                    : ` Preferred finish met with about ${differenceMinutes} min to spare.`;
        }

        return ` Field work finishes about ${fieldText}; Home about ${homeText}.${preferredText}`;
    }

    function formatWorkbookRefreshStatus(result, addressCount, pending) {
        const count = Number.isInteger(addressCount) && addressCount >= 0
            ? addressCount
            : 0;
        if (result === "newer" || result === "pending") {
            if (pending?.routeAddition) {
                const stops = pending.routeIds.length;
                const jobs = pending.routeIds.reduce((n, id) => n + (pending.orderIdsByStopId[id] || []).length, 0);
                return `New Job${jobs === 1 ? "" : "s"} Available — ${jobs} job${jobs === 1 ? "" : "s"} at ${stops} stop${stops === 1 ? "" : "s"}`;
            }
            if (pending === null) return "Workbook route is up to date.";
            const stops = pending?.routeIds.length ?? count;
            return `New Route Available — ${stops} address${stops === 1 ? "" : "es"}`;
        }
        if (result === "local-pending") return "Workbook route checked. Shared publication not confirmed; check Shared data.";
        if (result === "older") return "Older workbook route ignored.";
        if (result === "not-approved") return "Workbook route was not loaded.";
        if (result === "sync-review") return "Workbook route waiting for shared data review. Saved work kept.";
        if (result === "empty") return "Workbook route has no jobs.";
        return "Workbook route is up to date.";
    }

    function installScheduleRestoreHook(runtimeRoot) {
        const backup = runtimeRoot?.FMRBackup;
        const routeHistoryContract = runtimeRoot?.FMRRouteHistory;
        const storage = runtimeRoot?.localStorage;
        if (
            !backup ||
            typeof backup.takeParsedGoogleScheduleForRestore !== "function" ||
            !routeHistoryContract ||
            !storage ||
            typeof runtimeRoot.restoreRoutes !== "function" ||
            runtimeRoot.restoreRoutes?.fmrGoogleScheduleAware === true
        ) {
            return false;
        }

        const originalRestoreRoutes = runtimeRoot.restoreRoutes;
        const wrapped = function googleScheduleAwareRestoreRoutes(routes) {
            const result = originalRestoreRoutes(routes);
            const restored = backup.takeParsedGoogleScheduleForRestore();
            if (restored?.schedule && restored.routeIds?.length) {
                persistGoogleSchedule(
                    storage,
                    routeHistoryContract,
                    restored.schedule,
                    restored.schedule.basisKey,
                    restored.routeIds,
                );
            }
            return result;
        };
        wrapped.fmrGoogleScheduleAware = true;
        runtimeRoot.restoreRoutes = wrapped;
        return true;
    }

    function initializeBrowserUi(runtimeRoot = globalThis) {
        const document = runtimeRoot?.document;
        const bridge = runtimeRoot?.FMRRouteBridge;
        const signInContainer = document?.getElementById("googleRouteSignIn");
        const optimizeButton = document?.getElementById("googleOptimizeRoute");
        const authStatus = document?.getElementById("googleRouteAuthStatus");
        const newStopButton = document?.getElementById("googleInsertStop");
        const newStopSelect = document?.getElementById("googleInsertStopChoice");

        if (!document || !bridge || !signInContainer || !optimizeButton) return false;

        installScheduleRestoreHook(runtimeRoot);

        const sessionMode = Boolean(runtimeRoot.FMRStartup);
        const connection = () => runtimeRoot.FMRRouteConnection;
        const authorized = () => sessionMode ? connection()?.isConnected() === true : Boolean(idToken);
        const sessionRequest = sessionMode ? (kind, payload) => {
            if (!connection()) throw Error("Google connection is not ready. Check Settings.");
            return connection().request(kind, payload);
        } : undefined;
        let optimizing = false;
        let idToken = "";
        let identityInitialized = false;
        let backendInboxRefreshPromise = null;

        function setStatus(message) {
            bridge.setRouteStatus(String(message || ""));
        }

        function setOptimizationStatus(message) {
            const value = String(message || "");
            if (typeof bridge.setOptimizerFeedback === "function") {
                bridge.setOptimizerFeedback(value);
            } else {
                setStatus(value);
            }
        }

        function setInsertionStatus(message) {
            const value = String(message || "");
            const localStatus = document.getElementById("manualRouteInsertionStatus");
            if (localStatus) localStatus.textContent = value;
            // Preserve the existing optimizer and general route feedback.
            setOptimizationStatus(value);
        }

        function reviewGoogleInsertion(preview) {
            const dialog = document.getElementById("googleInsertionPreviewDialog");
            const continueButton = document.getElementById("googleInsertionPreviewContinue");
            const cancelButton = document.getElementById("googleInsertionPreviewCancel");
            if (!dialog || !continueButton || !cancelButton ||
                typeof dialog.showModal !== "function") {
                throw new GoogleRouteBrowserError(
                    "PREVIEW_UNAVAILABLE",
                    "The new-stop preview is unavailable. Nothing was inserted. Refresh FMR.",
                );
            }
            const details = document.getElementById("googleInsertionPreviewDetails");
            const detailsSummary = document.getElementById("googleInsertionPreviewDetailsSummary");
            if (details) details.open = !preview.compact;
            if (detailsSummary) detailsSummary.hidden = !preview.compact;
            document.getElementById("googleInsertionPreviewAddress").textContent = preview.address;
            document.getElementById("googleInsertionPreviewPosition").textContent = preview.position;
            document.getElementById("googleInsertionPreviewMap").textContent = preview.mapSection;
            const warning = document.getElementById("googleInsertionPreviewBacktrack");
            warning.textContent = preview.backtrackingMessage;
            warning.dataset.backtracking = preview.backtracking === true ? "yes" : "no";
            return new Promise((resolve, reject) => {
                let settled = false;
                function cleanup() {
                    continueButton.removeEventListener("click", accept);
                    cancelButton.removeEventListener("click", cancel);
                    dialog.removeEventListener("cancel", cancel);
                    dialog.removeEventListener("close", cancel);
                }
                function finish(approved) {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (dialog.open) dialog.close();
                    resolve(approved);
                }
                function accept() { finish(true); }
                function cancel(event) {
                    event?.preventDefault?.();
                    finish(false);
                }
                continueButton.addEventListener("click", accept);
                cancelButton.addEventListener("click", cancel);
                dialog.addEventListener("cancel", cancel);
                dialog.addEventListener("close", cancel);
                try {
                    dialog.showModal();
                } catch (error) {
                    settled = true;
                    cleanup();
                    reject(error);
                }
            });
        }

        function showSignInControl(show) {
            signInContainer.hidden = !show;
        }

        function requestReturningGoogleIdentity() {
            const identity = runtimeRoot?.google?.accounts?.id;
            if (typeof identity?.prompt !== "function") return false;
            identity.prompt();
            return true;
        }

        function rejectGoogleIdentity(error) {
            if (sessionMode) return;
            idToken = "";
            optimizeButton.disabled = true;
            if (newStopButton) newStopButton.disabled = true;
            showSignInControl(true);
            if (authStatus) {
                authStatus.textContent =
                    error?.statusCode === 401
                        ? "Google sign-in expired. Reconnecting with the approved company account…"
                        : "The account was not approved. Sign in again with the company account.";
            }
            if (error?.statusCode === 401) {
                requestReturningGoogleIdentity();
            }
        }

        // Reuse the authenticated optimizer and its single-flight gate. This
        // calculation never applies a route; the app owns preview and commit.
        bridge.registerRemainingReplanOptimizer?.(async snapshot => {
            if (!authorized()) {
                throw new Error("Connect Google in Settings before replanning.");
            }
            if (optimizing) throw new Error("Another Google calculation is in progress.");
            optimizing = true;
            optimizeButton.disabled = true;
            if (newStopButton) newStopButton.disabled = true;
            try {
                return await optimizeWithGoogle({ snapshot, idToken, sessionRequest });
            } catch (error) {
                if (error?.statusCode === 401 || error?.statusCode === 403) rejectGoogleIdentity(error);
                throw error;
            } finally {
                optimizing = false;
                optimizeButton.disabled = !authorized();
                if (newStopButton && newStopSelect) {
                    newStopButton.disabled = !authorized() || !newStopSelect.value || newStopSelect.disabled;
                }
            }
        });

        async function refreshBackendWorkbookInbox({
            allowStaleConfirmation = false,
        } = {}) {
            if (!authorized() || document.visibilityState === "hidden" || optimizing) return null;
            if (backendInboxRefreshPromise) return backendInboxRefreshPromise;
            if (typeof bridge.applyWorkbookInboxFromBackend !== "function") {
                return null;
            }

            setStatus("Checking for new route…");
            backendInboxRefreshPromise = (async () => {
                const inbox = await loadWorkbookInboxFromBackend({ idToken, sessionRequest });
                const result = await bridge.applyWorkbookInboxFromBackend(
                    inbox,
                    { allowStaleConfirmation },
                );
                setStatus(
                    formatWorkbookRefreshStatus(
                        result,
                        inbox.addresses.length,
                        runtimeRoot.FMRRouteHistory?.readRouteHistory?.(runtimeRoot.localStorage)?.pending,
                    ),
                );
                return result;
            })();

            try {
                return await backendInboxRefreshPromise;
            } finally {
                backendInboxRefreshPromise = null;
            }
        }

        async function refreshBackendWorkbookInboxOnReturn() {
            try {
                await refreshBackendWorkbookInbox({
                    allowStaleConfirmation: false,
                });
            } catch (error) {
                setStatus(
                    error?.message ||
                        "The workbook route could not be refreshed.",
                );
                if (error?.statusCode === 401 || error?.statusCode === 403) {
                    rejectGoogleIdentity(error);
                }
            }
        }

        function initializeIdentity() {
            if (sessionMode || identityInitialized) return;
            const identity = runtimeRoot?.google?.accounts?.id;
            if (!identity) {
                if (authStatus) {
                    authStatus.textContent =
                        "Google sign-in did not load. Refresh the app and try again.";
                }
                return;
            }

            identityInitialized = true;
            identity.initialize({
                client_id: CLIENT_ID,
                auto_select: true,
                button_auto_select: true,
                use_fedcm_for_button: true,
                cancel_on_tap_outside: true,
                callback: async (credentialResponse) => {
                    idToken = String(credentialResponse?.credential ?? "").trim();
                    optimizeButton.disabled = !authorized();
                    if (newStopButton) {
                        newStopButton.disabled = !authorized() || !newStopSelect?.value || newStopSelect.disabled;
                    }
                    showSignInControl(!authorized());
                    if (authStatus) {
                        authStatus.textContent = idToken
                            ? "Connected with the approved company Google account."
                            : "Google sign-in was not completed.";
                    }
                    if (idToken) {
                        try {
                            await refreshBackendWorkbookInbox({
                                allowStaleConfirmation: true,
                            });
                        } catch (error) {
                            setStatus(
                                error?.message ||
                                    "The workbook route could not be loaded.",
                            );
                            if (
                                error?.statusCode === 401 ||
                                error?.statusCode === 403
                            ) {
                                rejectGoogleIdentity(error);
                            }
                        }
                    }
                },
            });
            showSignInControl(true);
            identity.renderButton(signInContainer, {
                type: "standard",
                theme: "outline",
                size: "large",
                text: "signin_with",
                shape: "rectangular",
            });
            if (authStatus) {
                authStatus.textContent =
                    "Checking the saved business Google sign-in…";
            }
            requestReturningGoogleIdentity();
        }

        optimizeButton.disabled = true;
        optimizeButton.addEventListener("click", async () => {
            if (!authorized()) {
                setOptimizationStatus(sessionMode ? "Connect Google in Settings first." : "Sign in with the company Google account first.");
                return;
            }

            if (optimizing) return;
            optimizing = true;
            optimizeButton.disabled = true;
            if (newStopButton) newStopButton.disabled = true;
            setOptimizationStatus("Preparing work times and selected addresses for Google…");

            try {
                assertOptimizationWritable(runtimeRoot);
                const workdayContext = runtimeRoot?.FMRWorkdayContext;
                const enforceHomeBy =
                    typeof workdayContext?.homeByRestrictionEnabled === "function"
                        ? workdayContext.homeByRestrictionEnabled(document)
                        : true;
                const prepared = await prepareTimeAwareSnapshot(bridge, {
                    root: runtimeRoot,
                    enforceHomeBy,
                });
                setOptimizationStatus(
                    enforceHomeBy
                        ? "Google is calculating the traffic-aware workday…"
                        : "Google is calculating the traffic-aware route with the Home By limit off…",
                );
                // Preparation is asynchronous. Recheck at the last
                // synchronous boundary before requesting a paid calculation.
                assertOptimizationWritable(runtimeRoot);
                const result = await optimizeWithGoogle({
                    snapshot: prepared.snapshot,
                    idToken,
                    sessionRequest,
                });
                const currentEnforceHomeBy =
                    typeof workdayContext?.homeByRestrictionEnabled === "function"
                        ? workdayContext.homeByRestrictionEnabled(document)
                        : true;
                const currentPrepared = await prepareTimeAwareSnapshot(bridge, {
                    root: runtimeRoot,
                    enforceHomeBy: currentEnforceHomeBy,
                });
                assertPreparedContextCurrent(prepared, currentPrepared);
                let syncObservation=null;
                if (prepared.snapshot.timing && result.response.schedule &&
                    runtimeRoot.FMRRouteTimingSync?.observePrepared) {
                    try {
                        syncObservation=await runtimeRoot.FMRRouteTimingSync.observePrepared(
                            prepared,result.response.orderedStopIds,runtimeRoot.crypto);
                    } catch { /* local optimization remains available */ }
                    assertPreparedContextCurrent(prepared,await prepareTimeAwareSnapshot(bridge,{
                        root:runtimeRoot,enforceHomeBy:typeof workdayContext?.homeByRestrictionEnabled==="function"
                            ? workdayContext.homeByRestrictionEnabled(document):true
                    }));
                }

                const atomicSchedule=Boolean(runtimeRoot.FMRLocalWorkWriterGate);
                if(!atomicSchedule)bridge.applyGoogleRouteResult(result.request, result.response);
                let acceptedSchedule=null;
                const routeIds = result.response.orderedStopIds.slice();
                let scheduleOutcome = "";
                if (prepared.snapshot.timing && result.response.schedule) {
                    const basisKey = buildScheduleBasisKey({
                        routeIds,
                        home: prepared.snapshot.home,
                        serviceByStopId: prepared.context.serviceByStopId,
                        timing: prepared.snapshot.timing,
                        avoidTolls: prepared.snapshot.avoidTolls,
                    });
                    const schedule={...result.response.schedule,...(syncObservation?{syncObservation}:{})};
                    if(atomicSchedule)acceptedSchedule=normalizeScheduleForStorage(schedule,basisKey,routeIds);
                    else persistGoogleSchedule(
                        runtimeRoot.localStorage,
                        runtimeRoot.FMRRouteHistory,
                        schedule,
                        basisKey,
                        routeIds,
                    );
                    scheduleOutcome = formatScheduleOutcome(
                        result.response,
                        prepared.context,
                    );
                }

                if(atomicSchedule)bridge.applyGoogleRouteResult(result.request,result.response,
                    {atomicSchedule:true,schedule:acceptedSchedule});
                try { runtimeRoot.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"google-optimize"}); }
                catch { /* keep the accepted local result */ }
                const metrics = formatMetrics(result.response);
                setOptimizationStatus(
                    `Google road route applied to ${routeIds.length} stops.` +
                        (metrics ? ` ${metrics}.` : "") +
                        scheduleOutcome +
                        (prepared.context.enforceHomeBy
                            ? ""
                            : " Home By limit off."),
                );
            } catch (error) {
                setOptimizationStatus(error?.message || "Google road optimization failed.");
                if (error?.statusCode === 401 || error?.statusCode === 403) {
                    rejectGoogleIdentity(error);
                }
            } finally {
                optimizing = false;
                optimizeButton.disabled = !authorized();
                if (newStopButton && newStopSelect) newStopButton.disabled = optimizing || !authorized() || !newStopSelect.value || newStopSelect.disabled;
            }
        });

        if (newStopButton && newStopSelect) {
            newStopSelect.addEventListener("change", () => {
                newStopButton.disabled = !authorized() || !newStopSelect.value || newStopSelect.disabled;
            });
            async function findBestPosition(newStopId) {
                if (!authorized() || !newStopId) {
                    setInsertionStatus(
                        !authorized()
                            ? (sessionMode ? "Connect Google in Settings first." : "Sign in with the company Google account first.")
                            : "Choose one saved address to insert.",
                    );
                    return;
                }
                if (optimizing) return;
                optimizing = true;
                newStopButton.disabled = true;
                optimizeButton.disabled = true;
                bridge.setGoogleInsertionBusy?.(true);
                setInsertionStatus("Preparing locked route order for the new stop…");
                try {
                    const workdayContext = runtimeRoot?.FMRWorkdayContext;
                    const homeByEnabled = () =>
                        typeof workdayContext?.homeByRestrictionEnabled === "function"
                            ? workdayContext.homeByRestrictionEnabled(document)
                            : true;
                    const fieldOrigin = await bridge.chooseGoogleInsertionOrigin?.(newStopId) || null;
                    const now = new Date();
                    const prepareInsertion = () => prepareTimeAwareSnapshot(bridge, {
                        root: runtimeRoot,
                        enforceHomeBy: homeByEnabled(),
                        insertionStopId: newStopId,
                        fieldOrigin, now,
                    });
                    const prepared = await prepareInsertion();
                    const expected = bridge.googleInsertionContext(newStopId, fieldOrigin);
                    setInsertionStatus("Google is finding the best place for the new stop. Existing stops are locked…");
                    const result = await optimizeWithGoogle({
                        snapshot: prepared.snapshot,
                        idToken,
                        sessionRequest,
                    });
                    const currentPrepared = await prepareInsertion();
                    assertPreparedContextCurrent(prepared, currentPrepared);
                    if (bridge.googleInsertionContext(newStopId, fieldOrigin).guard !== expected.guard) {
                        throw new GoogleRouteBrowserError(
                            "STALE_ROUTE",
                            "Your route or address changed during calculation. Nothing was inserted.",
                        );
                    }

                    const routeIds = result.response.orderedStopIds.slice();
                    let schedule = null;
                    if (prepared.snapshot.timing && !prepared.snapshot.origin) {
                        const basisKey = buildScheduleBasisKey({
                            routeIds,
                            home: prepared.snapshot.home,
                            serviceByStopId: prepared.context.serviceByStopId,
                            timing: prepared.snapshot.timing,
                            avoidTolls: prepared.snapshot.avoidTolls,
                        });
                        schedule = normalizeScheduleForStorage(
                            result.response.schedule,
                            basisKey,
                            routeIds,
                        );
                    }
                    const validated = contract.validateBackendResponse(
                        result.request, result.response,
                    );
                    const history = runtimeRoot.FMRRouteHistory?.readRouteHistory?.(
                        runtimeRoot.localStorage,
                    );
                    const assumed = runtimeRoot.FMRAssumedRouteLocation?.read?.(
                        runtimeRoot.localStorage, history, "google", prepared.snapshot.stops,
                    );
                    const preview = buildGoogleInsertionPreview(
                        prepared.snapshot,
                        validated.orderedStopIds,
                        result.request.insertion.newStopIds || result.request.insertion.newStopId,
                        expected.originalIds.includes(assumed?.stopId) ? assumed.stopId : "",
                        runtimeRoot.FMRRouting,
                    );
                    if (expected.decision?.message) preview.position = expected.decision.message + " " + preview.position;
                    setInsertionStatus("Review the proposed map and stop order. Your route has not changed.");
                    if (!await reviewGoogleInsertion(preview)) {
                        setInsertionStatus("New stop cancelled. Existing route unchanged.");
                        return;
                    }
                    // Recheck the saved route on Continue; a stale preview must
                    // never overwrite a route edited elsewhere while it was open.
                    assertPreparedContextCurrent(prepared, await prepareInsertion());
                    if (prepared.snapshot.origin && prepared.snapshot.timing &&
                        Date.now() >= Date.parse(prepared.snapshot.timing.homeByTime)) {
                        throw new Error("Home By has passed. Nothing was inserted.");
                    }
                    if(schedule && runtimeRoot.FMRRouteTimingSync?.observePrepared){
                        try {
                            const observation=await runtimeRoot.FMRRouteTimingSync.observePrepared(
                                prepared,routeIds,runtimeRoot.crypto);
                            schedule={...schedule,syncObservation:observation};
                        } catch { /* preserve existing local schedule */ }
                        assertPreparedContextCurrent(prepared,await prepareInsertion());
                    }
                    bridge.applyGoogleInsertionResult({
                        expected,
                        request: result.request,
                        response: result.response,
                        schedule,
                    });
                    try { if (expected.decision?.kind !== "move") runtimeRoot.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"google-insert"}); }
                    catch { /* keep the accepted local result */ }
                    const metrics = formatMetrics(result.response);
                    setInsertionStatus(
                        (Array.isArray(newStopId) && newStopId.length > 1
                            ? "Workbook jobs inserted. All previous stops kept their order."
                            : expected.originalIds.includes(newStopId)
                                ? "Manual job positioned. All other stops kept their order."
                                : "New stop inserted. All previous stops kept their order.") +
                            (metrics ? ` ${metrics}.` : "") +
                            (prepared.context.enforceHomeBy
                                ? formatScheduleOutcome(result.response, prepared.context)
                                : " Home By limit off."),
                    );
                } catch (error) {
                    setInsertionStatus(error?.message || "The new stop could not be inserted. Existing route kept.");
                    if (error?.statusCode === 401 || error?.statusCode === 403) {
                        rejectGoogleIdentity(error);
                    }
                } finally {
                    optimizing = false;
                    bridge.setGoogleInsertionBusy?.(false);
                    newStopButton.disabled =
                        !authorized() || !newStopSelect.value || newStopSelect.disabled;
                    optimizeButton.disabled = !authorized();
                }
            }
            newStopButton.addEventListener("click", () => findBestPosition(String(newStopSelect.value || "").trim()));
            if (runtimeRoot.FMRGoogleRouteBrowser) runtimeRoot.FMRGoogleRouteBrowser.findBestPosition = findBestPosition;
        }

        runtimeRoot.addEventListener?.("focus", refreshBackendWorkbookInboxOnReturn);
        document.addEventListener?.("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                refreshBackendWorkbookInboxOnReturn();
            }
        });

        if (sessionMode) {
            showSignInControl(false);
            if (authStatus) authStatus.textContent = "Google connection is managed in Settings.";
            runtimeRoot.FMRStartup.onReady(() => {
                connection()?.subscribe(connected => {
                    optimizeButton.disabled = optimizing || !connected;
                    if (newStopButton && newStopSelect) newStopButton.disabled = optimizing || !connected || !newStopSelect.value || newStopSelect.disabled;
                    if (authStatus) authStatus.textContent = connected ? "Connected with the approved company Google account." : "Connect Google in Settings.";
                    if (connected) void refreshBackendWorkbookInboxOnReturn();
                });
            });
        } else if (document.readyState === "complete") {
            initializeIdentity();
        } else {
            runtimeRoot.addEventListener("load", initializeIdentity, { once: true });
        }

        return true;
    }

    return {
        BACKEND_URL,
        CLIENT_ID,
        GoogleRouteBrowserError,
        assertPreparedContextCurrent,
        buildBrowserRequest,
        buildGoogleInsertionPreview,
        buildScheduleBasisKey,
        coordinateKey,
        duplicateCoordinateGroups,
        formatMetrics,
        formatScheduleOutcome,
        formatWorkbookRefreshStatus,
        initializeBrowserUi,
        installScheduleRestoreHook,
        loadWorkbookInboxFromBackend,
        optimizeWithGoogle,
        persistGoogleSchedule,
        prepareSnapshotForGoogle,
        prepareTimeAwareSnapshot,
        preparedRequestBasisKey,
        readStoredGoogleSchedule,
        requestId,
        resolveLocalRouteInstant,
        storedScheduleIsCurrent,
    };
});

if (typeof window !== "undefined") {
    window.FMRGoogleRouteBrowser?.initializeBrowserUi(window);
}
