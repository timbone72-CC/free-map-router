(function attachFreeMapRouterRouteHistory(root, factory) {
    const routePlan =
        typeof module === "object" && module.exports
            ? require("./route-plan.js")
            : root?.FMRRoutePlan;
    const routeHistory = factory(root, routePlan);

    if (typeof module === "object" && module.exports) {
        module.exports = routeHistory;
    }

    if (root) {
        root.FMRRouteHistory = routeHistory;
    }
})(
    typeof globalThis !== "undefined" ? globalThis : this,
    function buildRouteHistory(root, routePlan) {
        "use strict";

        const STORAGE_KEY = "fmr_route_history_v1";
        const ROUTE_HISTORY_VERSION = 7;
        const LEGACY_ROUTE_HISTORY_VERSION = 6;
        const ROUTE_HISTORY_CHANGED_EVENT = "fmr:route-history-changed";
        const DAY_CONTEXT_REPLACE = Symbol("fmr-day-context-replace");
        const RESTORE_REPLACE = Symbol("fmr-route-history-restore-replace");
        const DISCARD_GOOGLE_SCHEDULE = Symbol("fmr-route-history-discard-google-schedule");
        const EXPECTED_REPLAN_BASIS = Symbol("fmr-route-history-expected-replan-basis");
        const COMPAT_INPUT = Symbol("fmr-route-history-compat-input");
        const OPTIMIZATION_STATUSES = new Set([
            "not_optimized",
            "basic_optimized",
            "google_optimized",
            "manually_changed",
        ]);

        if (!routePlan) {
            throw new Error("Free Map Router Route Plan failed to load.");
        }

        const {
            completeActiveDayStop,
            completedStandaloneStopIds,
            completedWorkItemKeys,
            migrateOneDayRouteHistory,
            normalizeRoutePlan,
            workItemKey,
        } = routePlan;

        function roundedMoney(value) {
            return Math.round((value + Number.EPSILON) * 100) / 100;
        }

        function normalizedOptimizationStatus(value) {
            return OPTIMIZATION_STATUSES.has(value)
                ? value
                : "not_optimized";
        }

        function normalizedTimestamp(value) {
            if (!value) return null;
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? null : date.toISOString();
        }

        function wholeSecondTimestamp(value) {
            const text = String(value ?? "").trim();
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(text)) {
                return null;
            }
            const date = new Date(text);
            return Number.isNaN(date.getTime()) ? null : text;
        }

        function nonnegativeNumber(value) {
            if (value === null || value === undefined || value === "") {
                return null;
            }
            const number = Number(value);
            return Number.isFinite(number) && number >= 0 ? number : null;
        }

        function sameIds(left, right) {
            const a = Array.isArray(left) ? left : [];
            const b = Array.isArray(right) ? right : [];
            return (
                a.length === b.length &&
                a.every((id, index) => id === b[index])
            );
        }

        function normalizeStoredGoogleSchedule(value, routeIds) {
            if (!value || typeof value !== "object") return null;
            const expectedIds = Array.isArray(routeIds) ? routeIds : [];
            const basisKey = String(value.basisKey ?? "").trim();
            const vehicleStartTime = wholeSecondTimestamp(
                value.vehicleStartTime,
            );
            const vehicleEndTime = wholeSecondTimestamp(value.vehicleEndTime);
            const travelDurationSeconds = nonnegativeNumber(
                value.travelDurationSeconds,
            );
            const totalServiceDurationSeconds = nonnegativeNumber(
                value.totalServiceDurationSeconds,
            );
            const waitDurationSeconds = nonnegativeNumber(
                value.waitDurationSeconds,
            );
            const visits = Array.isArray(value.visits) ? value.visits : [];

            if (
                !basisKey ||
                !vehicleStartTime ||
                !vehicleEndTime ||
                travelDurationSeconds === null ||
                totalServiceDurationSeconds === null ||
                waitDurationSeconds === null ||
                visits.length !== expectedIds.length
            ) {
                return null;
            }

            const normalizedVisits = visits.map((visit) => ({
                stopId: String(visit?.stopId ?? "").trim(),
                startTime: wholeSecondTimestamp(visit?.startTime),
            }));
            if (
                normalizedVisits.some(
                    (visit) => !visit.stopId || !visit.startTime,
                ) ||
                !sameIds(
                    normalizedVisits.map((visit) => visit.stopId),
                    expectedIds,
                )
            ) {
                return null;
            }

            return {
                basisKey,
                vehicleStartTime,
                vehicleEndTime,
                travelDurationSeconds,
                totalServiceDurationSeconds,
                waitDurationSeconds,
                visits: normalizedVisits,
                ...(typeof value.syncObservation === "string" && /^[a-f0-9]{64}$/.test(value.syncObservation)
                    ? {syncObservation:value.syncObservation} : {}),
            };
        }

        function normalizedLocalDate(value) {
            const text = String(value ?? "").trim();
            const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
            if (!match) return null;
            const year = Number(match[1]);
            const month = Number(match[2]);
            const day = Number(match[3]);
            const date = new Date(Date.UTC(year, month - 1, day));
            if (
                date.getUTCFullYear() !== year ||
                date.getUTCMonth() !== month - 1 ||
                date.getUTCDate() !== day
            ) {
                return null;
            }
            return text;
        }

        function normalizedLocalTime(value) {
            const text = String(value ?? "").trim();
            const match = /^(\d{2}):(\d{2})$/.exec(text);
            if (!match) return null;
            const hour = Number(match[1]);
            const minute = Number(match[2]);
            if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
                return null;
            }
            return text;
        }

        function timeMinutes(value) {
            const normalized = normalizedLocalTime(value);
            if (!normalized) return null;
            const [hour, minute] = normalized.split(":").map(Number);
            return hour * 60 + minute;
        }

        function validTimeZone(value) {
            const timeZone = String(value ?? "").trim();
            if (!timeZone) return null;
            try {
                new Intl.DateTimeFormat("en-US", { timeZone }).format(
                    new Date(0),
                );
                return timeZone;
            } catch {
                return null;
            }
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
                if (part.type !== "literal") {
                    parts[part.type] = Number(part.value);
                }
            }
            return {
                year: parts.year,
                month: parts.month,
                day: parts.day,
                hour: parts.hour,
                minute: parts.minute,
                second: parts.second,
            };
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

        function localDateTimeExists(routeDate, localTime, timeZone) {
            const date = normalizedLocalDate(routeDate);
            const time = normalizedLocalTime(localTime);
            const zone = validTimeZone(timeZone);
            if (!date || !time || !zone) return false;

            const [year, month, day] = date.split("-").map(Number);
            const [hour, minute] = time.split(":").map(Number);
            const nominalUtc = Date.UTC(
                year,
                month - 1,
                day,
                hour,
                minute,
                0,
            );
            const offsets = new Set();

            for (const delta of [
                -172800000,
                -86400000,
                0,
                86400000,
                172800000,
            ]) {
                offsets.add(offsetMinutesAt(nominalUtc + delta, zone));
            }

            for (const offsetMinutes of offsets) {
                const candidate = nominalUtc - offsetMinutes * 60000;
                const parts = localPartsAt(candidate, zone);
                if (
                    parts.year === year &&
                    parts.month === month &&
                    parts.day === day &&
                    parts.hour === hour &&
                    parts.minute === minute
                ) {
                    return true;
                }
            }

            return false;
        }

        function validateDayContext(value) {
            if (!value || typeof value !== "object") {
                return {
                    ok: false,
                    error: "Route timing is incomplete.",
                    dayContext: null,
                };
            }

            const routeDate = normalizedLocalDate(value.routeDate);
            const departureTime = normalizedLocalTime(value.departureTime);
            const preferredFinishTime = normalizedLocalTime(
                value.preferredFinishTime,
            );
            const homeByTime = normalizedLocalTime(value.homeByTime);
            const timeZone = validTimeZone(value.timeZone);

            if (!routeDate) {
                return {
                    ok: false,
                    error: "Route date must be a valid calendar date.",
                    dayContext: null,
                };
            }
            if (!departureTime) {
                return {
                    ok: false,
                    error: "Departure must be a valid local time.",
                    dayContext: null,
                };
            }
            if (!preferredFinishTime) {
                return {
                    ok: false,
                    error: "Preferred finish must be a valid local time.",
                    dayContext: null,
                };
            }
            if (!homeByTime) {
                return {
                    ok: false,
                    error: "Home by must be a valid local time.",
                    dayContext: null,
                };
            }
            if (!timeZone) {
                return {
                    ok: false,
                    error: "The route time zone is invalid.",
                    dayContext: null,
                };
            }
            if (timeMinutes(homeByTime) <= timeMinutes(departureTime)) {
                return {
                    ok: false,
                    error: "Home by must be later than Departure on the route date.",
                    dayContext: null,
                };
            }

            for (const [label, localTime] of [
                ["Departure", departureTime],
                ["Preferred finish", preferredFinishTime],
                ["Home by", homeByTime],
            ]) {
                if (!localDateTimeExists(routeDate, localTime, timeZone)) {
                    return {
                        ok: false,
                        error: `${label} does not exist on ${routeDate} in ${timeZone}.`,
                        dayContext: null,
                    };
                }
            }

            return {
                ok: true,
                error: "",
                dayContext: {
                    routeDate,
                    departureTime,
                    preferredFinishTime,
                    homeByTime,
                    timeZone,
                },
            };
        }

        function normalizeDayContext(value) {
            if (value === null || value === undefined) return null;
            const validation = validateDayContext(value);
            return validation.ok ? validation.dayContext : null;
        }

        function normalizedRouteIds(values, validIds = null) {
            const result = [];
            const seen = new Set();
            for (const rawId of Array.isArray(values) ? values : []) {
                if (typeof rawId !== "string") continue;
                const id = rawId.trim();
                if (
                    !id ||
                    seen.has(id) ||
                    (validIds && !validIds.has(id))
                ) {
                    continue;
                }
                seen.add(id);
                result.push(id);
            }
            return result;
        }

        function normalizedStringIds(values) {
            const result = [];
            const seen = new Set();
            for (const value of Array.isArray(values) ? values : []) {
                const id = String(value ?? "").trim();
                if (!id || seen.has(id)) continue;
                seen.add(id);
                result.push(id);
            }
            return result;
        }

        function normalizedOrderIds(values) {
            return normalizedStringIds(values);
        }

        function normalizedOrderIdsByStopId(value, routeIds) {
            const result = {};
            const source =
                value && typeof value === "object" ? value : {};
            for (const stopId of routeIds) {
                const orderIds = normalizedOrderIds(source[stopId]);
                if (orderIds.length > 0) result[stopId] = orderIds;
            }
            return result;
        }

        function normalizedGigIdsByStopId(value, routeIds) {
            const result = {};
            const source =
                value && typeof value === "object" ? value : {};
            for (const stopId of routeIds) {
                const gigIds = normalizedStringIds(source[stopId]);
                if (gigIds.length > 0) result[stopId] = gigIds;
            }
            return result;
        }

        function normalizedGigManagedStopIds(values, routeIds) {
            const validRouteIds = new Set(routeIds);
            return normalizedStringIds(values).filter((id) =>
                validRouteIds.has(id),
            );
        }

        function normalizedWorkbookPayEntry(value) {
            if (!value || typeof value !== "object") return null;
            const expectedPay = Number(value.expectedPay);
            if (!Number.isFinite(expectedPay) || expectedPay < 0) return null;
            return {
                expectedPay: roundedMoney(expectedPay),
                expectedPayComplete: value.expectedPayComplete === true,
            };
        }

        function normalizedWorkbookPayByStopId(value, routeIds) {
            const result = {};
            const source =
                value && typeof value === "object" ? value : {};
            for (const stopId of routeIds) {
                const entry = normalizedWorkbookPayEntry(source[stopId]);
                if (entry) result[stopId] = entry;
            }
            return result;
        }

        function normalizeRouteSnapshot(
            value,
            validIds = null,
            allowGoogleSchedule = false,
        ) {
            if (!value || typeof value !== "object") return null;
            const routeIds = normalizedRouteIds(value.routeIds, validIds);
            const sourceUpdatedAt = normalizedTimestamp(
                value.sourceUpdatedAt,
            );
            if (routeIds.length === 0 && !sourceUpdatedAt) return null;

            const planningDate = normalizedLocalDate(value.planningDate);
            const routeAddition = normalizedTimestamp(value.routeAddition);
            return {
                routeIds,
                sourceUpdatedAt,
                ...(routeAddition ? { routeAddition } : {}),
                ...(routeIds.length && value.fieldStart === true ? { fieldStart: true } : {}),
                ...(planningDate ? { planningDate } : {}),
                optimizationStatus:
                    routeIds.length === 0
                        ? "not_optimized"
                        : normalizedOptimizationStatus(
                              value.optimizationStatus,
                          ),
                orderIdsByStopId: normalizedOrderIdsByStopId(
                    value.orderIdsByStopId,
                    routeIds,
                ),
                workbookPayByStopId: normalizedWorkbookPayByStopId(
                    value.workbookPayByStopId,
                    routeIds,
                ),
                gigIdsByStopId: normalizedGigIdsByStopId(
                    value.gigIdsByStopId,
                    routeIds,
                ),
                gigManagedStopIds: normalizedGigManagedStopIds(
                    value.gigManagedStopIds,
                    routeIds,
                ),
                schedule: allowGoogleSchedule && value.fieldStart !== true
                    ? normalizeStoredGoogleSchedule(value.schedule, routeIds)
                    : null,
            };
        }

        function copiedSnapshot(snapshot, optimizationStatus = null) {
            if (!snapshot) return null;
            return normalizeRouteSnapshot(
                {
                    ...snapshot,
                    optimizationStatus:
                        optimizationStatus || snapshot.optimizationStatus,
                    schedule: null,
                },
                null,
                false,
            );
        }

        function activeDay(activePlan) {
            if (!activePlan) return null;
            return (
                activePlan.days.find(
                    (day) => day.dayId === activePlan.activeDayId,
                ) || null
            );
        }

        function attachCompatibility(history, compatInput = false) {
            const target = {
                version: ROUTE_HISTORY_VERSION,
                activePlan: history?.activePlan || null,
                pending: history?.pending || null,
            };
            Object.defineProperties(target, {
                google: {
                    configurable: true,
                    enumerable: false,
                    get() {
                        return activeDay(target.activePlan)?.google || null;
                    },
                },
                basic: {
                    configurable: true,
                    enumerable: false,
                    get() {
                        return activeDay(target.activePlan)?.basic || null;
                    },
                },
                dayContext: {
                    configurable: true,
                    enumerable: false,
                    get() {
                        return (
                            activeDay(target.activePlan)?.dayContext || null
                        );
                    },
                },
            });
            if (compatInput) {
                Object.defineProperty(target, COMPAT_INPUT, {
                    value: true,
                    configurable: true,
                    enumerable: false,
                });
            }
            return target;
        }

        function markCompatibilityMutation(history) {
            if (history && typeof history === "object") {
                Object.defineProperty(history, COMPAT_INPUT, {
                    value: true,
                    configurable: true,
                    enumerable: false,
                });
            }
            return history;
        }

        function emptyHistory() {
            return attachCompatibility({
                activePlan: null,
                pending: null,
            });
        }

        function sanitizedRoutePlan(value, validIds = null) {
            if (!value) return null;
            const normalized = normalizeRoutePlan(value);
            const workItems = normalized.workItems.filter(
                (item) => !validIds || validIds.has(item.stopId),
            );
            const standaloneStops = normalized.standaloneStops.filter(
                (stop) => !validIds || validIds.has(stop.stopId),
            );
            const retainedWorkKeys = new Set(
                workItems.map((item) => workItemKey(item.kind, item.workItemId)),
            );
            const retainedStandaloneIds = new Set(
                standaloneStops.map((stop) => stop.stopId),
            );
            const days = normalized.days.map((day) => {
                const nextDay = {
                    ...day,
                    dayContext: normalizeDayContext(day.dayContext),
                    google: normalizeRouteSnapshot(day.google, validIds, true),
                    basic: normalizeRouteSnapshot(day.basic, validIds, false),
                };
                const completedWorkItems = (day.completedWorkItems || []).filter(
                    (item) =>
                        retainedWorkKeys.has(workItemKey(item.kind, item.workItemId)) &&
                        (!validIds || validIds.has(item.stopId)),
                );
                const completedStandaloneStops = (
                    day.completedStandaloneStops || []
                ).filter(
                    (item) =>
                        retainedStandaloneIds.has(item.stopId) &&
                        (!validIds || validIds.has(item.stopId)),
                );
                if (completedWorkItems.length) nextDay.completedWorkItems = completedWorkItems;
                else delete nextDay.completedWorkItems;
                if (completedStandaloneStops.length) {
                    nextDay.completedStandaloneStops = completedStandaloneStops;
                } else {
                    delete nextDay.completedStandaloneStops;
                }
                return nextDay;
            });
            return normalizeRoutePlan({
                ...normalized,
                workItems,
                standaloneStops,
                days,
            });
        }

        function migrateCurrentPrevious(value, validIds = null) {
            const current = normalizeRouteSnapshot(value?.current, validIds);
            const previous = normalizeRouteSnapshot(
                value?.previous,
                validIds,
            );
            let google = null;
            let basic = null;

            if (current?.optimizationStatus === "basic_optimized") {
                basic = copiedSnapshot(current);
            } else {
                google = copiedSnapshot(current);
            }

            if (
                previous?.optimizationStatus === "google_optimized" &&
                !google
            ) {
                google = copiedSnapshot(previous);
            } else if (
                previous?.optimizationStatus === "basic_optimized" &&
                !basic
            ) {
                basic = copiedSnapshot(previous);
            } else if (previous && !basic) {
                basic = copiedSnapshot(previous);
            } else if (previous && !google) {
                google = copiedSnapshot(previous);
            }

            if (!google && current) {
                google = copiedSnapshot(current, "not_optimized");
            }
            if (!basic && current) {
                basic = copiedSnapshot(current, "not_optimized");
            }

            return {
                dayContext: null,
                google,
                basic,
                pending: null,
            };
        }

        function migrateNamedHistory(value, validIds = null) {
            const usesNamedSlots =
                value?.version === LEGACY_ROUTE_HISTORY_VERSION ||
                Object.hasOwn(value || {}, "google") ||
                Object.hasOwn(value || {}, "basic") ||
                Object.hasOwn(value || {}, "pending");
            const legacy = usesNamedSlots
                ? {
                      dayContext: normalizeDayContext(value?.dayContext),
                      google: normalizeRouteSnapshot(
                          value?.google,
                          validIds,
                          true,
                      ),
                      basic: normalizeRouteSnapshot(
                          value?.basic,
                          validIds,
                          false,
                      ),
                      pending: normalizeRouteSnapshot(
                          value?.pending,
                          validIds,
                          false,
                      ),
                  }
                : migrateCurrentPrevious(value, validIds);

            const activePlan = migrateOneDayRouteHistory({
                dayContext: legacy.dayContext,
                google: legacy.google,
                basic: legacy.basic,
            });
            const pending = legacy.pending?.routeIds.length
                ? legacy.pending
                : null;
            return attachCompatibility(
                {
                    activePlan: activePlan
                        ? sanitizedRoutePlan(activePlan, validIds)
                        : null,
                    pending,
                },
                true,
            );
        }

        function normalizeRouteHistory(value, validIds = null) {
            if (
                value?.version === ROUTE_HISTORY_VERSION &&
                Object.hasOwn(value || {}, "activePlan")
            ) {
                const pending = normalizeRouteSnapshot(
                    value.pending,
                    validIds,
                    false,
                );
                return attachCompatibility({
                    activePlan: value.activePlan
                        ? sanitizedRoutePlan(value.activePlan, validIds)
                        : null,
                    pending: pending?.routeIds.length ? pending : null,
                });
            }
            return migrateNamedHistory(value, validIds);
        }

        function readRouteHistory(storage, validIds = null) {
            try {
                const raw = storage?.getItem?.(STORAGE_KEY);
                return normalizeRouteHistory(
                    raw ? JSON.parse(raw) : null,
                    validIds,
                );
            } catch {
                return emptyHistory();
            }
        }

        function scheduleSnapshotBasis(snapshot) {
            if (!snapshot) return "";
            return JSON.stringify({
                routeIds: snapshot.routeIds,
                sourceUpdatedAt: snapshot.sourceUpdatedAt,
                optimizationStatus: snapshot.optimizationStatus,
                fieldStart: snapshot.fieldStart === true,
                orderIdsByStopId: snapshot.orderIdsByStopId,
                workbookPayByStopId: snapshot.workbookPayByStopId,
                gigIdsByStopId: snapshot.gigIdsByStopId,
                gigManagedStopIds: snapshot.gigManagedStopIds,
            });
        }

        function scheduleDayBasis(dayContext) {
            if (!dayContext) return "";
            return JSON.stringify({
                routeDate: dayContext.routeDate,
                departureTime: dayContext.departureTime,
                homeByTime: dayContext.homeByTime,
                timeZone: dayContext.timeZone,
            });
        }

        function samePlanContent(left, right) {
            return JSON.stringify(left) === JSON.stringify(right);
        }

        function nextTimestamp() {
            return new Date().toISOString();
        }

        function routeWorkRefs(snapshot) {
            const result = [];
            if (!snapshot) return result;
            for (const stopId of snapshot.routeIds) {
                for (const workItemId of
                    snapshot.orderIdsByStopId?.[stopId] || []) {
                    result.push({
                        kind: "workbook",
                        workItemId,
                        stopId,
                    });
                }
                for (const workItemId of
                    snapshot.gigIdsByStopId?.[stopId] || []) {
                    result.push({ kind: "gig", workItemId, stopId });
                }
            }
            return result;
        }

        function unionWorkRefs(google, basic) {
            const byKey = new Map();
            for (const snapshot of [google, basic]) {
                for (const item of routeWorkRefs(snapshot)) {
                    const key = workItemKey(item.kind, item.workItemId);
                    const existing = byKey.get(key);
                    if (existing && existing.stopId !== item.stopId) {
                        throw new Error(
                            `Work item ${key} is attached to more than one physical stop.`,
                        );
                    }
                    byKey.set(key, item);
                }
            }
            return Array.from(byKey.values());
        }

        function routeStopIds(google, basic) {
            const result = [];
            for (const stopId of [
                ...(google?.routeIds || []),
                ...(basic?.routeIds || []),
            ]) {
                if (!result.includes(stopId)) result.push(stopId);
            }
            return result;
        }

        function enrichPlanMembership(planValue, dayValue) {
            const plan = planValue;
            const day = dayValue;
            const workItems = plan.workItems.map((item) => ({ ...item }));
            const workByKey = new Map(
                workItems.map((item) => [
                    workItemKey(item.kind, item.workItemId),
                    item,
                ]),
            );
            for (const item of unionWorkRefs(day.google, day.basic)) {
                const key = workItemKey(item.kind, item.workItemId);
                const existing = workByKey.get(key);
                if (existing && existing.stopId !== item.stopId) {
                    throw new Error(
                        `Work item ${key} is attached to more than one physical stop.`,
                    );
                }
                if (!existing) {
                    workByKey.set(key, item);
                    workItems.push(item);
                }
            }

            const workStops = new Set(
                workItems.map((item) => item.stopId),
            );
            const standaloneStops = plan.standaloneStops
                .filter((stop) => !workStops.has(stop.stopId))
                .map((stop) => ({ ...stop }));
            const standaloneIds = new Set(
                standaloneStops.map((stop) => stop.stopId),
            );
            for (const stopId of routeStopIds(day.google, day.basic)) {
                if (workStops.has(stopId) || standaloneIds.has(stopId)) {
                    continue;
                }
                standaloneIds.add(stopId);
                standaloneStops.push({
                    stopId,
                    assignedDate: day.dayContext?.routeDate || null,
                    lockedDay: false,
                });
            }

            return normalizeRoutePlan({
                ...plan,
                workItems,
                standaloneStops,
            });
        }

        function replaceActiveDay(
            history,
            changes,
            { touch = true, validIds = null, timestamp = null, revisitStopId = null } = {},
        ) {
            const normalized = normalizeRouteHistory(history, validIds);
            const existingPlan = normalized.activePlan;
            if (!existingPlan) {
                const google = Object.hasOwn(changes, "google")
                    ? normalizeRouteSnapshot(
                          changes.google,
                          validIds,
                          true,
                      )
                    : null;
                const basic = Object.hasOwn(changes, "basic")
                    ? normalizeRouteSnapshot(
                          changes.basic,
                          validIds,
                          false,
                      )
                    : null;
                const dayContext = Object.hasOwn(changes, "dayContext")
                    ? normalizeDayContext(changes.dayContext)
                    : null;
                if (!google && !basic) {
                    if (!dayContext) return normalized;
                    const now = nextTimestamp();
                    const identity = now.replace(/[^0-9A-Za-z]/g, "");
                    const dayId = `workday-day-${identity}`;
                    const activePlan = normalizeRoutePlan({
                        planId: `workday-plan-${identity}`,
                        revision: 1,
                        updatedAt: now,
                        activeDayId: dayId,
                        workItems: [],
                        standaloneStops: [],
                        days: [
                            {
                                dayId,
                                revision: 1,
                                updatedAt: now,
                                dayContext,
                                google: null,
                                basic: null,
                            },
                        ],
                    });
                    return attachCompatibility({
                        activePlan,
                        pending: normalized.pending,
                    });
                }
                const migrated = migrateOneDayRouteHistory({
                    dayContext,
                    google,
                    basic,
                });
                return attachCompatibility({
                    activePlan: migrated
                        ? sanitizedRoutePlan(migrated, validIds)
                        : null,
                    pending: normalized.pending,
                });
            }

            const currentDay = activeDay(existingPlan);
            const now = touch ? (timestamp ?? nextTimestamp()) : currentDay.updatedAt;
            const nextDay = {
                ...currentDay,
                dayContext: Object.hasOwn(changes, "dayContext")
                    ? normalizeDayContext(changes.dayContext)
                    : currentDay.dayContext,
                google: Object.hasOwn(changes, "google")
                    ? normalizeRouteSnapshot(
                          changes.google,
                          validIds,
                          true,
                      )
                    : currentDay.google,
                basic: Object.hasOwn(changes, "basic")
                    ? normalizeRouteSnapshot(
                          changes.basic,
                          validIds,
                          false,
                      )
                    : currentDay.basic,
                revision: touch
                    ? currentDay.revision + 1
                    : currentDay.revision,
                updatedAt: now,
            };
            const previousIds = routeStopIds(currentDay.google, currentDay.basic);
            const completedKeys = completedWorkItemKeys(existingPlan);
            for (const stopId of routeStopIds(nextDay.google, nextDay.basic)) {
                if (stopId === revisitStopId || previousIds.includes(stopId)) continue;
                if (existingPlan.workItems.some(item => item.stopId === stopId &&
                    completedKeys.has(workItemKey(item.kind, item.workItemId)))) {
                    throw new Error("A completed stop requires a confirmed revisit.");
                }
            }
            const days = existingPlan.days.map((day) =>
                day.dayId === currentDay.dayId ? nextDay : day,
            );
            let nextPlan = enrichPlanMembership(
                {
                    ...existingPlan,
                    revision: touch
                        ? existingPlan.revision + 1
                        : existingPlan.revision,
                    updatedAt: touch ? now : existingPlan.updatedAt,
                    days,
                },
                nextDay,
            );
            return attachCompatibility({
                activePlan: sanitizedRoutePlan(nextPlan, validIds),
                pending: normalized.pending,
            });
        }

        function rebaseCompatOntoStored(
            incoming,
            stored,
            replaceStoredDayContext,
            validIds,
            timestamp = null,
        ) {
            if (!stored?.activePlan || !incoming?.activePlan) {
                return incoming;
            }
            const incomingDay = activeDay(incoming.activePlan);
            const storedDay = activeDay(stored.activePlan);
            if (!incomingDay || !storedDay) return incoming;

            const dayContext =
                replaceStoredDayContext || incomingDay.dayContext
                    ? incomingDay.dayContext
                    : storedDay.dayContext;
            const next = replaceActiveDay(
                stored,
                {
                    dayContext,
                    google: incomingDay.google,
                    basic: incomingDay.basic,
                },
                { touch: true, validIds, timestamp },
            );

            const active = activeDay(next.activePlan);
            const incomingRefs = unionWorkRefs(
                incomingDay.google,
                incomingDay.basic,
            );
            const incomingKeys = new Set(
                incomingRefs.map((item) =>
                    workItemKey(item.kind, item.workItemId),
                ),
            );
            const otherDayIds = new Set(
                next.activePlan.days
                    .filter((day) => day.dayId !== active.dayId)
                    .flatMap((day) =>
                        unionWorkRefs(day.google, day.basic).map((item) =>
                            workItemKey(item.kind, item.workItemId),
                        ),
                    ),
            );
            const completedKeys = completedWorkItemKeys(next.activePlan);
            const workItems = next.activePlan.workItems.filter((item) => {
                const key = workItemKey(item.kind, item.workItemId);
                return (
                    incomingKeys.has(key) ||
                    otherDayIds.has(key) ||
                    completedKeys.has(key)
                );
            });
            const workStops = new Set(workItems.map((item) => item.stopId));
            const activeRouteStops = new Set(
                routeStopIds(active.google, active.basic),
            );
            const requiredStandaloneStopIds = new Set(activeRouteStops);
            for (const day of next.activePlan.days) {
                if (day.dayId === active.dayId) continue;
                for (const stopId of routeStopIds(day.google, day.basic)) {
                    requiredStandaloneStopIds.add(stopId);
                }
            }
            const existingStandaloneById = new Map(
                next.activePlan.standaloneStops.map((stop) => [
                    stop.stopId,
                    stop,
                ]),
            );
            const standaloneStops = [];
            for (const stopId of completedStandaloneStopIds(next.activePlan)) {
                requiredStandaloneStopIds.add(stopId);
            }
            for (const stopId of requiredStandaloneStopIds) {
                if (workStops.has(stopId)) continue;
                const existing = existingStandaloneById.get(stopId);
                standaloneStops.push(
                    existing
                        ? { ...existing }
                        : {
                              stopId,
                              assignedDate: active.dayContext?.routeDate || null,
                              lockedDay: false,
                          },
                );
            }
            return attachCompatibility({
                activePlan: normalizeRoutePlan({
                    ...next.activePlan,
                    workItems,
                    standaloneStops,
                }),
                pending: incoming.pending,
            });
        }

        function canPreserveStoredGoogleSchedule(nextHistory, storedHistory) {
            if (
                !storedHistory?.google?.schedule ||
                !nextHistory?.google
            ) {
                return false;
            }
            const nextDayBasis = scheduleDayBasis(nextHistory.dayContext);
            const storedDayBasis = scheduleDayBasis(
                storedHistory.dayContext,
            );
            if (!nextDayBasis || nextDayBasis !== storedDayBasis) {
                return false;
            }
            return (
                scheduleSnapshotBasis(nextHistory.google) ===
                scheduleSnapshotBasis(storedHistory.google)
            );
        }

        function markDayContextReplacement(history) {
            if (history && typeof history === "object") {
                Object.defineProperty(history, DAY_CONTEXT_REPLACE, {
                    value: true,
                    configurable: true,
                    enumerable: false,
                });
            }
            return history;
        }

        function replaceDayContext(history, dayContext, validIds = null) {
            const normalized = normalizeRouteHistory(history, validIds);
            if (dayContext === null || dayContext === undefined) {
                const next = replaceActiveDay(
                    normalized,
                    {
                        dayContext: null,
                        google: normalized.google
                            ? { ...normalized.google, schedule: null }
                            : null,
                    },
                    { validIds },
                );
                return markDayContextReplacement(next);
            }

            const validation = validateDayContext(dayContext);
            if (!validation.ok) {
                throw new Error(validation.error);
            }
            const previousBasis = scheduleDayBasis(normalized.dayContext);
            const nextBasis = scheduleDayBasis(validation.dayContext);
            const google = normalized.google
                ? {
                      ...normalized.google,
                      schedule:
                          previousBasis === nextBasis
                              ? normalized.google.schedule
                              : null,
                  }
                : null;
            return markDayContextReplacement(
                replaceActiveDay(
                    normalized,
                    {
                        dayContext: validation.dayContext,
                        google,
                    },
                    { validIds },
                ),
            );
        }


        function markRestoreReplacement(history) {
            if (history && typeof history === "object") {
                Object.defineProperty(history, RESTORE_REPLACE, {
                    value: true,
                    configurable: true,
                    enumerable: false,
                });
            }
            return history;
        }

        function emitRouteHistoryChanged(history) {
            if (
                !root ||
                typeof root.dispatchEvent !== "function" ||
                typeof root.CustomEvent !== "function"
            ) {
                return;
            }
            root.dispatchEvent(
                new root.CustomEvent(ROUTE_HISTORY_CHANGED_EVENT, {
                    detail: { history },
                }),
            );
        }

        function canonicalStoredHistory(history) {
            return {
                version: ROUTE_HISTORY_VERSION,
                activePlan: history.activePlan,
                pending: history.pending,
            };
        }

        function prepareRouteHistoryWrite(storage, history, validIds = null, {timestamp=null}={}) {
            const replaceStoredDayContext = Boolean(
                history?.[DAY_CONTEXT_REPLACE],
            );
            const restoreReplacement = Boolean(history?.[RESTORE_REPLACE]);
            const discardGoogleSchedule = Boolean(history?.[DISCARD_GOOGLE_SCHEDULE]);
            const expectedReplanBasis = history?.[EXPECTED_REPLAN_BASIS];
            let normalized = normalizeRouteHistory(history, validIds);
            let stored = null;

            try {
                const raw = storage?.getItem?.(STORAGE_KEY);
                if (raw) {
                    stored = normalizeRouteHistory(
                        JSON.parse(raw),
                        validIds,
                    );
                }
            } catch {
                stored = null;
            }

            if (expectedReplanBasis !== undefined) {
                if (!stored?.activePlan || JSON.stringify(stored.activePlan) !== expectedReplanBasis) {
                    throw new Error("The active Route Plan changed before saving. Nothing was changed.");
                }
                // Replanning does not own the pending workbook inbox. Preserve
                // the latest persisted value even if only the inbox changed.
                normalized = attachCompatibility({
                    activePlan: normalized.activePlan,
                    pending: stored.pending,
                });
            }

            if (
                !restoreReplacement &&
                history?.[COMPAT_INPUT] &&
                stored?.activePlan
            ) {
                normalized = rebaseCompatOntoStored(
                    normalized,
                    stored,
                    replaceStoredDayContext,
                    validIds,
                    timestamp,
                );
            }

            if (
                !restoreReplacement &&
                stored?.activePlan &&
                normalized.activePlan &&
                stored.activePlan.planId === normalized.activePlan.planId
            ) {
                if (
                    normalized.activePlan.revision <
                    stored.activePlan.revision
                ) {
                    throw new Error(
                        "Route Plan revision conflict. Reload the current route and try again.",
                    );
                }
                if (
                    normalized.activePlan.revision ===
                        stored.activePlan.revision &&
                    !samePlanContent(
                        normalized.activePlan,
                        stored.activePlan,
                    )
                ) {
                    throw new Error(
                        "Route Plan revision conflict. Reload the current route and try again.",
                    );
                }
            }

            if (
                !restoreReplacement &&
                !replaceStoredDayContext &&
                stored?.dayContext &&
                normalized.activePlan &&
                !normalized.dayContext
            ) {
                normalized = replaceActiveDay(
                    normalized,
                    { dayContext: stored.dayContext },
                    { touch: false, validIds },
                );
            }

            if (
                !restoreReplacement &&
                !discardGoogleSchedule &&
                !normalized.google?.schedule &&
                canPreserveStoredGoogleSchedule(normalized, stored)
            ) {
                normalized = replaceActiveDay(
                    normalized,
                    {
                        google: {
                            ...normalized.google,
                            schedule: stored.google.schedule,
                        },
                    },
                    { touch: false, validIds },
                );
            }

            return normalized;
        }

        function writeRouteHistory(storage, history, validIds = null, {recordRouteSlot=false,ownerAction=null,localOnly=false}={}) {
            if(localOnly&&(recordRouteSlot||ownerAction))throw Error("Conflicting route write authority.");
            let normalized=prepareRouteHistoryWrite(storage,history,validIds);
            const serialized=JSON.stringify(canonicalStoredHistory(normalized));
            root.FMRLocalWorkWriterGate?.assertWrite(storage,STORAGE_KEY,serialized);
            // A background stage is not an operator-authorized publication.
            // Persist the existing fence before changed history bytes.
            if(localOnly&&storage?.getItem?.(STORAGE_KEY)!==serialized)
                root.FMRLocalWorkWriterGate?.markLocalOnly();
            if(recordRouteSlot||ownerAction)root.FMRLocalWorkWriterGate?.prepareRouteWrite(
                storage,STORAGE_KEY,serialized,ownerAction??"route-slot");
            storage?.setItem?.(STORAGE_KEY,serialized);
            normalized = attachCompatibility({
                activePlan: normalized.activePlan,
                pending: normalized.pending,
            });
            emitRouteHistoryChanged(normalized);
            return normalized;
        }

        // This recognizes only a timing invalidation in the existing
        // version-1 route-slot record. It is not a new persisted action.
        function isTimingInvalidationBoundary(boundary) {
            if(boundary?.kind!=="route-slot"||
                (boundary.action??"route-slot")!=="route-slot"||boundary.localOnlyBefore||
                typeof boundary.before?.history!=="string"||typeof boundary.afterHistory!=="string")return false;
            try {
                return onlyDerivedTimingChanged(JSON.parse(boundary.before.history),JSON.parse(boundary.afterHistory));
            }catch{return false;}
        }

        function onlyDerivedTimingChanged(previous,current){
            const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
            const expected=JSON.parse(JSON.stringify(previous)),a=expected.activePlan,b=current.activePlan;
            if(!a||!b||a.planId!==b.planId||a.days.length!==b.days.length||
                b.revision!==a.revision+1||!Number.isFinite(Date.parse(b.updatedAt))||
                Date.parse(b.updatedAt)<Date.parse(a.updatedAt))return false;
            let changed=false;
            for(const [i,day] of a.days.entries()){
                const next=b.days[i];
                if(day.dayId!==next.dayId)return false;
                let invalidated=false;
                for(const slot of ["google","basic"]){
                    const old=day[slot],target=next[slot];
                    if(same(old,target))continue;
                    if(!old?.routeIds.length||!target||
                        old.optimizationStatus==="not_optimized"&&old.schedule===null||
                        !same({...old,optimizationStatus:"not_optimized",schedule:null},target))
                        return false;
                    day[slot]=target;invalidated=true;
                }
                if(invalidated){
                    if(next.revision!==day.revision+1||next.updatedAt!==b.updatedAt||
                        Date.parse(next.updatedAt)<Date.parse(day.updatedAt))return false;
                    day.revision=next.revision;day.updatedAt=next.updatedAt;changed=true;
                }
            }
            a.revision=b.revision;a.updatedAt=b.updatedAt;
            return changed&&same(expected,current);
        }

        // Invalidate only derived route facts before publishing changed inputs.
        // Home is the common destination for every Day/slot; the general
        // Home By constraint affects Google only, not Basic ordering.
        function invalidateSharedTiming(storage, { stopIds=[], homeChanged=false, preferenceChanged=false }={}) {
            const ids = new Set(stopIds);
            const raw = storage.getItem(STORAGE_KEY);
            const current = normalizeRouteHistory(raw ? JSON.parse(raw) : null);
            if (!current.activePlan || (!ids.size && !homeChanged && !preferenceChanged)) return current;
            const plan = current.activePlan;
            const now = nextTimestamp();
            const invalidate = (snapshot, slot) => {
                if (!snapshot?.routeIds.length ||
                    !(homeChanged || (preferenceChanged && slot === "google") ||
                        snapshot.routeIds.some(id => ids.has(id))) ||
                    (snapshot.optimizationStatus === "not_optimized" && !snapshot.schedule)) return snapshot;
                return { ...snapshot, optimizationStatus: "not_optimized", schedule: null };
            };
            let changed = false;
            const days = plan.days.map(day => {
                const google = invalidate(day.google, "google"), basic = invalidate(day.basic, "basic");
                if (google === day.google && basic === day.basic) return day;
                changed = true;
                return { ...day, google, basic, revision: day.revision + 1, updatedAt: now };
            });
            if (!changed) return current;
            const next = attachCompatibility({
                activePlan: normalizeRoutePlan({
                    ...plan, days, revision: plan.revision + 1, updatedAt: now,
                }),
                pending: current.pending,
            });
            Object.defineProperty(next, DISCARD_GOOGLE_SCHEDULE, { value: true });
            Object.defineProperty(next, EXPECTED_REPLAN_BASIS, { value: JSON.stringify(plan) });
            // Keep the existing property correction record. Home changes
            // also need its exact before-image when discarding a schedule;
            // unscheduled timing can be verified against acknowledged work.
            const recordTiming = ids.size > 0 || plan.days.some((day,i)=>
                day.google?.schedule && !days[i].google?.schedule);
            const gate=root.FMRLocalWorkWriterGate;
            if(recordTiming && gate?.readBoundary){
                const b=gate.readBoundary();
                // Retrying a prepared write is safe only while its exact
                // original work is still present.
                if(isTimingInvalidationBoundary(b)&&
                    gate.boundaryState(b)==="prepared")gate.clearBoundary(b);
            }
            const saved = writeRouteHistory(storage, next, null, {recordRouteSlot:recordTiming});
            if (JSON.stringify(saved.activePlan) !== JSON.stringify(next.activePlan) ||
                JSON.stringify(readRouteHistory(storage)) !== JSON.stringify(saved))
                throw new Error("Route timing invalidation could not be verified. Shared change not saved.");
            return saved;
        }

        function invalidateStopPinTiming(storage, stopIds) {
            return invalidateSharedTiming(storage, { stopIds });
        }

        function writeDayContext(storage, dayContext, validIds = null, options={}) {
            const current = readRouteHistory(storage, validIds);
            return writeRouteHistory(
                storage,
                replaceDayContext(current, dayContext, validIds),
                validIds,
                options,
            );
        }

        function normalizedSlot(slot) {
            return slot === "basic" ? "basic" : "google";
        }

        function replaceRoute(history, slot, routeIds, validIds = null, { fromHome = false } = {}) {
            const normalized = normalizeRouteHistory(history, validIds);
            const key = normalizedSlot(slot);
            const existing = normalized[key];
            const nextSnapshot = normalizeRouteSnapshot(
                {
                    routeIds,
                    sourceUpdatedAt: existing?.sourceUpdatedAt || null,
                    fieldStart: !fromHome && existing?.fieldStart === true,
                    optimizationStatus:
                        existing?.optimizationStatus || "not_optimized",
                    orderIdsByStopId: existing?.orderIdsByStopId,
                    workbookPayByStopId:
                        existing?.workbookPayByStopId,
                    gigIdsByStopId: existing?.gigIdsByStopId,
                    gigManagedStopIds: existing?.gigManagedStopIds,
                    schedule: null,
                },
                validIds,
                key === "google",
            );
            return markCompatibilityMutation(
                replaceActiveDay(
                    normalized,
                    { [key]: nextSnapshot },
                    { validIds },
                ),
            );
        }

        function setRouteOptimizationStatus(
            history,
            slot,
            optimizationStatus,
            validIds = null,
        ) {
            const normalized = normalizeRouteHistory(history, validIds);
            const key = normalizedSlot(slot);
            const existing = normalized[key];
            if (!existing) return normalized;
            const nextStatus = normalizedOptimizationStatus(
                optimizationStatus,
            );
            const nextSnapshot = normalizeRouteSnapshot(
                {
                    ...existing,
                    optimizationStatus: nextStatus,
                    schedule:
                        key === "google" &&
                        existing.optimizationStatus === nextStatus
                            ? existing.schedule
                            : null,
                },
                validIds,
                key === "google",
            );
            return markCompatibilityMutation(
                replaceActiveDay(
                    normalized,
                    { [key]: nextSnapshot },
                    { validIds },
                ),
            );
        }

        function combineWorkbookPay(left, right) {
            if (!left && !right) return null;
            if (!left) return { ...right };
            if (!right) return { ...left };
            return {
                expectedPay: roundedMoney(
                    left.expectedPay + right.expectedPay,
                ),
                expectedPayComplete: Boolean(
                    left.expectedPayComplete &&
                        right.expectedPayComplete,
                ),
            };
        }

        function remapSnapshot(
            snapshot,
            replacements,
            validIds,
            allowGoogleSchedule,
        ) {
            if (!snapshot) return null;
            const routeIds = [];
            const seenRouteIds = new Set();
            const orderIdsByStopId = {};
            const workbookPayByStopId = {};
            const gigIdsByStopId = {};
            const managedState = {};
            const originalManaged = new Set(
                snapshot.gigManagedStopIds || [],
            );

            for (const oldId of snapshot.routeIds) {
                const replacement = replacements[oldId];
                const stopId =
                    typeof replacement === "string" &&
                    replacement.trim()
                        ? replacement.trim()
                        : oldId;
                if (validIds && !validIds.has(stopId)) continue;

                if (!seenRouteIds.has(stopId)) {
                    seenRouteIds.add(stopId);
                    routeIds.push(stopId);
                    managedState[stopId] = originalManaged.has(oldId);
                } else if (!originalManaged.has(oldId)) {
                    managedState[stopId] = false;
                }

                const combinedOrderIds = orderIdsByStopId[stopId] || [];
                for (const orderId of normalizedOrderIds(
                    snapshot.orderIdsByStopId?.[oldId],
                )) {
                    if (!combinedOrderIds.includes(orderId)) {
                        combinedOrderIds.push(orderId);
                    }
                }
                if (combinedOrderIds.length > 0) {
                    orderIdsByStopId[stopId] = combinedOrderIds;
                }

                const oldPay = normalizedWorkbookPayEntry(
                    snapshot.workbookPayByStopId?.[oldId],
                );
                if (oldPay) {
                    workbookPayByStopId[stopId] = combineWorkbookPay(
                        workbookPayByStopId[stopId] || null,
                        oldPay,
                    );
                }

                const combinedGigIds = gigIdsByStopId[stopId] || [];
                for (const gigId of normalizedStringIds(
                    snapshot.gigIdsByStopId?.[oldId],
                )) {
                    if (!combinedGigIds.includes(gigId)) {
                        combinedGigIds.push(gigId);
                    }
                }
                if (combinedGigIds.length > 0) {
                    gigIdsByStopId[stopId] = combinedGigIds;
                }
            }

            return normalizeRouteSnapshot(
                {
                    ...snapshot,
                    routeIds,
                    orderIdsByStopId,
                    workbookPayByStopId,
                    gigIdsByStopId,
                    gigManagedStopIds: routeIds.filter(
                        (stopId) => managedState[stopId] === true,
                    ),
                    schedule: null,
                },
                validIds,
                allowGoogleSchedule,
            );
        }

        function remapRouteStopIds(
            history,
            idRemap = {},
            validIds = null,
        ) {
            const normalized = normalizeRouteHistory(history);
            const replacements =
                idRemap && typeof idRemap === "object" ? idRemap : {};
            let next = normalized;

            if (normalized.activePlan) {
                const plan = normalized.activePlan;
                const now = nextTimestamp();
                const remappedStopId = (oldId) => {
                    const replacement = replacements[oldId];
                    return typeof replacement === "string" && replacement.trim()
                        ? replacement.trim()
                        : oldId;
                };
                const days = plan.days.map((day) => {
                    const nextDay = {
                        ...day,
                        revision: day.revision + 1,
                        updatedAt: now,
                        google: remapSnapshot(day.google, replacements, validIds, true),
                        basic: remapSnapshot(day.basic, replacements, validIds, false),
                    };
                    const completedWorkItems = (day.completedWorkItems || [])
                        .map((item) => ({ ...item, stopId: remappedStopId(item.stopId) }))
                        .filter((item) => !validIds || validIds.has(item.stopId));
                    const completedStandaloneById = new Map();
                    for (const item of day.completedStandaloneStops || []) {
                        const stopId = remappedStopId(item.stopId);
                        if (validIds && !validIds.has(stopId)) continue;
                        if (!completedStandaloneById.has(stopId)) {
                            completedStandaloneById.set(stopId, { ...item, stopId });
                        }
                    }
                    if (completedWorkItems.length) nextDay.completedWorkItems = completedWorkItems;
                    else delete nextDay.completedWorkItems;
                    const completedStandaloneStops = Array.from(
                        completedStandaloneById.values(),
                    );
                    if (completedStandaloneStops.length) {
                        nextDay.completedStandaloneStops = completedStandaloneStops;
                    } else {
                        delete nextDay.completedStandaloneStops;
                    }
                    return nextDay;
                });
                const workByKey = new Map();
                for (const item of plan.workItems) {
                    const replacement = replacements[item.stopId];
                    const stopId =
                        typeof replacement === "string" &&
                        replacement.trim()
                            ? replacement.trim()
                            : item.stopId;
                    if (validIds && !validIds.has(stopId)) continue;
                    const nextItem = { ...item, stopId };
                    const key = workItemKey(
                        nextItem.kind,
                        nextItem.workItemId,
                    );
                    const existing = workByKey.get(key);
                    if (existing && existing.stopId !== stopId) {
                        throw new Error(
                            `Work item ${key} is attached to more than one physical stop.`,
                        );
                    }
                    workByKey.set(key, nextItem);
                }
                const standaloneById = new Map();
                for (const stop of plan.standaloneStops) {
                    const replacement = replacements[stop.stopId];
                    const stopId =
                        typeof replacement === "string" &&
                        replacement.trim()
                            ? replacement.trim()
                            : stop.stopId;
                    if (validIds && !validIds.has(stopId)) continue;
                    if (!standaloneById.has(stopId)) {
                        standaloneById.set(stopId, {
                            ...stop,
                            stopId,
                        });
                    }
                }
                const workStops = new Set(
                    Array.from(workByKey.values()).map(
                        (item) => item.stopId,
                    ),
                );
                next = attachCompatibility({
                    activePlan: normalizeRoutePlan({
                        ...plan,
                        revision: plan.revision + 1,
                        updatedAt: now,
                        workItems: Array.from(workByKey.values()),
                        standaloneStops: Array.from(
                            standaloneById.values(),
                        ).filter(
                            (stop) => !workStops.has(stop.stopId),
                        ),
                        days,
                    }),
                    pending: remapSnapshot(
                        normalized.pending,
                        replacements,
                        validIds,
                        false,
                    ),
                });
            } else {
                next = attachCompatibility({
                    activePlan: null,
                    pending: remapSnapshot(
                        normalized.pending,
                        replacements,
                        validIds,
                        false,
                    ),
                });
            }
            return next;
        }

        function removePlanWorkItem(planValue, kind, workItemId) {
            if (!planValue) return null;
            const key = workItemKey(kind, workItemId);
            const plan = normalizeRoutePlan(planValue);
            const removed = plan.workItems.find(
                (item) => workItemKey(item.kind, item.workItemId) === key,
            );
            const workItems = plan.workItems.filter(
                (item) => workItemKey(item.kind, item.workItemId) !== key,
            );
            const remainingWorkStops = new Set(
                workItems.map((item) => item.stopId),
            );
            const standaloneStops = plan.standaloneStops.map((stop) => ({
                ...stop,
            }));
            if (removed && !remainingWorkStops.has(removed.stopId)) {
                const routedDay = plan.days.find((day) =>
                    routeStopIds(day.google, day.basic).includes(
                        removed.stopId,
                    ),
                );
                if (
                    routedDay &&
                    !standaloneStops.some(
                        (stop) => stop.stopId === removed.stopId,
                    )
                ) {
                    standaloneStops.push({
                        stopId: removed.stopId,
                        assignedDate: routedDay.dayContext?.routeDate || null,
                        lockedDay: false,
                    });
                }
            }
            const days = plan.days.map((day) => {
                const nextDay = { ...day };
                const completedWorkItems = (day.completedWorkItems || []).filter(
                    (item) => workItemKey(item.kind, item.workItemId) !== key,
                );
                if (completedWorkItems.length) nextDay.completedWorkItems = completedWorkItems;
                else delete nextDay.completedWorkItems;
                return nextDay;
            });
            return normalizeRoutePlan({
                ...plan,
                workItems,
                standaloneStops,
                days,
            });
        }

        function setGigRouteMembership(
            history,
            gig,
            included,
            validIds = null,
        ) {
            let normalized = normalizeRouteHistory(history, validIds);
            const gigId = String(gig?.id || "").trim();
            const stopId = String(gig?.stopId || "").trim();
            if (
                !gigId ||
                !stopId ||
                (validIds && !validIds.has(stopId))
            ) {
                return normalized;
            }

            const changes = {};
            for (const key of ["google", "basic"]) {
                const existing = normalized[key];
                if (included) {
                    const routeIds = existing?.routeIds.slice() || [];
                    const alreadyPresent = routeIds.includes(stopId);
                    if (!alreadyPresent) routeIds.push(stopId);
                    const gigIdsByStopId = {
                        ...(existing?.gigIdsByStopId || {}),
                    };
                    const gigIds = normalizedStringIds(
                        gigIdsByStopId[stopId],
                    );
                    if (!gigIds.includes(gigId)) gigIds.push(gigId);
                    gigIdsByStopId[stopId] = gigIds;
                    const managed = new Set(
                        existing?.gigManagedStopIds || [],
                    );
                    if (!alreadyPresent) managed.add(stopId);
                    let optimizationStatus =
                        existing?.optimizationStatus ||
                        "not_optimized";
                    if (
                        !alreadyPresent &&
                        existing &&
                        optimizationStatus !== "not_optimized"
                    ) {
                        optimizationStatus = "manually_changed";
                    }
                    changes[key] = normalizeRouteSnapshot(
                        {
                            routeIds,
                            sourceUpdatedAt:
                                existing?.sourceUpdatedAt || null,
                            optimizationStatus,
                            orderIdsByStopId:
                                existing?.orderIdsByStopId || {},
                            workbookPayByStopId:
                                existing?.workbookPayByStopId || {},
                            gigIdsByStopId,
                            gigManagedStopIds: Array.from(managed),
                            schedule: null,
                        },
                        validIds,
                        key === "google",
                    );
                    continue;
                }

                if (!existing) {
                    changes[key] = null;
                    continue;
                }
                const gigIdsByStopId = {
                    ...(existing.gigIdsByStopId || {}),
                };
                const remainingGigIds = normalizedStringIds(
                    gigIdsByStopId[stopId],
                ).filter((id) => id !== gigId);
                if (remainingGigIds.length > 0) {
                    gigIdsByStopId[stopId] = remainingGigIds;
                } else {
                    delete gigIdsByStopId[stopId];
                }
                const managed = new Set(
                    existing.gigManagedStopIds || [],
                );
                let routeIds = existing.routeIds.slice();
                let routeChanged = false;
                const hasWorkbookIds =
                    normalizedOrderIds(
                        existing.orderIdsByStopId?.[stopId],
                    ).length > 0;
                if (
                    remainingGigIds.length === 0 &&
                    managed.has(stopId) &&
                    !hasWorkbookIds
                ) {
                    routeIds = routeIds.filter((id) => id !== stopId);
                    routeChanged = true;
                }
                if (remainingGigIds.length === 0) {
                    managed.delete(stopId);
                }
                let optimizationStatus = existing.optimizationStatus;
                if (routeChanged && routeIds.length > 0) {
                    optimizationStatus =
                        optimizationStatus === "not_optimized"
                            ? "not_optimized"
                            : "manually_changed";
                }
                changes[key] = normalizeRouteSnapshot(
                    {
                        ...existing,
                        routeIds,
                        optimizationStatus,
                        gigIdsByStopId,
                        gigManagedStopIds: Array.from(managed),
                        schedule: null,
                    },
                    validIds,
                    key === "google",
                );
            }

            normalized = replaceActiveDay(
                normalized,
                changes,
                { validIds },
            );
            if (!included && normalized.activePlan) {
                normalized = attachCompatibility({
                    activePlan: removePlanWorkItem(
                        normalized.activePlan,
                        "gig",
                        gigId,
                    ),
                    pending: normalized.pending,
                });
            }
            return markCompatibilityMutation(normalized);
        }

        // Exact occurrence move, preserving its existing Day and slot
        // membership. Never remove/re-add through the active-Day toggle.
        function prepareRoutedGigMove(history,before,after,{now=nextTimestamp(),validIds=null}={}){
            const h=normalizeRouteHistory(history,validIds);
            const p=h.activePlan,from=before?.stopId,to=after?.stopId,id=before?.id;
            const check=ok=>{if(!ok)throw Object.assign(
                Error("Routed gig address change needs review; existing work is kept."),
                {code:"GIG_SYNC_ROUTE_REVIEW"});};
            check(p&&id&&after?.id===id&&from&&to&&from!==to&&
                before.createdAt===after.createdAt&&before.routeIncluded===true&&after.routeIncluded===true&&
                !before.completedDate&&!after.completedDate&&
                (!validIds||validIds.has(from)&&validIds.has(to))&&normalizedTimestamp(now)===now);
            const item=p.workItems.find(x=>x.kind==="gig"&&x.workItemId===id);
            const contains=(s)=>Boolean(s?.gigIdsByStopId?.[from]?.includes(id));
            const affected=p.days.filter(d=>contains(d.google)||contains(d.basic));
            check(item?.stopId===from&&affected.length===1&&
                !p.days.some(d=>(d.completedWorkItems??[]).some(x=>x.kind==="gig"&&x.workItemId===id))&&
                !Object.values(h.pending?.gigIdsByStopId??{}).some(ids=>ids.includes(id))&&
                !p.standaloneStops.some(x=>x.stopId===to)&&
                !p.days.some(d=>(d.completedStandaloneStops??[]).some(x=>x.stopId===to)));
            const day=affected[0];
            check(!p.days.some(d=>d.dayId!==day.dayId&&[d.google,d.basic].some(s=>s?.routeIds.includes(to))));
            const update=(s,slot)=>{
                if(!contains(s))return s;
                check(s.fieldStart!==true);
                const gigIds={...s.gigIdsByStopId};
                const remaining=gigIds[from].filter(x=>x!==id);
                if(remaining.length)gigIds[from]=remaining;else delete gigIds[from];
                gigIds[to]=[...(gigIds[to]??[]),id];
                const managed=new Set(s.gigManagedStopIds);
                const remove=!remaining.length&&managed.has(from)&&
                    !(s.orderIdsByStopId[from]??[]).length;
                const already=s.routeIds.includes(to);
                const routeIds=remove?s.routeIds.filter(x=>x!==from):s.routeIds.slice();
                if(!already){
                    // A gig-only stop keeps its place; if other work stays
                    // at the old stop, insert the moved occurrence just after it.
                    const index=remove?s.routeIds.indexOf(from):routeIds.indexOf(from)+1;
                    routeIds.splice(index,0,to);
                    managed.add(to);
                }
                if(!remaining.length)managed.delete(from);
                return normalizeRouteSnapshot({...s,routeIds,gigIdsByStopId:gigIds,
                    gigManagedStopIds:[...managed],schedule:null,
                    optimizationStatus:s.optimizationStatus==="not_optimized"?
                        "not_optimized":"manually_changed"},validIds,slot==="google");
            };
            const nextDay={...day,google:update(day.google,"google"),basic:update(day.basic,"basic"),
                revision:day.revision+1,updatedAt:now};
            const workItems=p.workItems.map(x=>x===item?{...x,stopId:to}:x);
            const standaloneStops=p.standaloneStops.slice();
            if(!workItems.some(x=>x.stopId===from)&&routeStopIds(nextDay.google,nextDay.basic).includes(from)){
                standaloneStops.push({stopId:from,assignedDate:day.dayContext?.routeDate??null,lockedDay:false});
            }
            const next=attachCompatibility({activePlan:normalizeRoutePlan({
                ...p,workItems,standaloneStops,revision:p.revision+1,updatedAt:now,
                days:p.days.map(d=>d.dayId===day.dayId?nextDay:d)
            }),pending:h.pending});
            Object.defineProperty(next,EXPECTED_REPLAN_BASIS,{value:JSON.stringify(p)});
            Object.defineProperty(next,DISCARD_GOOGLE_SCHEDULE,{value:true});
            return next;
        }

        function workbookRouteRelation(history, sourceUpdatedAt, routeAddition = null) {
            const normalized = normalizeRouteHistory(history);
            const incomingTimestamp = normalizedTimestamp(sourceUpdatedAt);
            if (!incomingTimestamp) {
                throw new Error(
                    "The workbook route is missing a valid export time.",
                );
            }
            const timestamps = [
                ...(normalized.activePlan?.days || []).flatMap(day => [
                    day.google?.sourceUpdatedAt, day.basic?.sourceUpdatedAt,
                ]),
                normalized.pending?.sourceUpdatedAt,
            ]
                .filter(Boolean)
                .sort();
            const latestTimestamp = timestamps[timestamps.length - 1];
            if (!latestTimestamp || incomingTimestamp > latestTimestamp) {
                return "newer";
            }
            if (incomingTimestamp < latestTimestamp) return "older";
            // A verified addition may correct a replacement preview of the
            // exact same export, but never an active or newer route.
            if (routeAddition && normalized.pending?.sourceUpdatedAt === incomingTimestamp &&
                !normalized.pending.routeAddition && activeWorkbookSource(normalized) === routeAddition &&
                routeAddition < incomingTimestamp) return "newer";
            return normalized.pending?.sourceUpdatedAt === incomingTimestamp
                ? "pending"
                : "same";
        }

        function activeWorkbookSource(history) {
            return (history?.activePlan?.days || []).flatMap(day => [
                day.google?.sourceUpdatedAt, day.basic?.sourceUpdatedAt,
            ]).filter(Boolean).sort().at(-1) || null;
        }

        function stageWorkbookRoute(
            history,
            routeIds,
            sourceUpdatedAt,
            validIds = null,
            orderIdsByStopId = null,
            workbookPayByStopId = null,
            planningDate = null,
            routeAddition = null,
        ) {
            const normalized = normalizeRouteHistory(history, validIds);
            const result = workbookRouteRelation(
                normalized,
                sourceUpdatedAt,
                routeAddition,
            );
            if (result !== "newer") {
                return { history: normalized, result };
            }
            if (routeAddition && activeWorkbookSource(normalized) !== routeAddition) {
                throw new Error("The active workbook route changed. Added jobs were not staged.");
            }
            // An explicit resend of already assigned work has no insertion.
            // Acknowledge only its workbook export provenance; never alter
            // membership, completed work, route order or saved timing.
            if (routeAddition && !routeIds.length && !normalized.pending) {
                const plan = normalized.activePlan;
                const timestamp = nextTimestamp();
                const update = snapshot => snapshot?.sourceUpdatedAt
                    ? { ...snapshot, sourceUpdatedAt } : snapshot;
                const days = plan.days.map(day => {
                    const google = update(day.google), basic = update(day.basic);
                    if (samePlanContent(day.google, google) && samePlanContent(day.basic, basic)) return day;
                    return { ...day, google, basic, revision: day.revision + 1, updatedAt: timestamp };
                });
                return { history: attachCompatibility({
                    activePlan: normalizeRoutePlan({ ...plan, days, revision: plan.revision + 1, updatedAt: timestamp }),
                    pending: null,
                }), result };
            }
            const validPlanningDate = planningDate === null || planningDate === undefined
                ? null
                : normalizedLocalDate(planningDate);
            if (planningDate !== null && planningDate !== undefined && !validPlanningDate) {
                throw new Error("The workbook route has an invalid planning date.");
            }
            const pending = normalizeRouteSnapshot(
                {
                    routeIds,
                    sourceUpdatedAt,
                    ...(routeAddition ? { routeAddition } : {}),
                    ...(validPlanningDate ? { planningDate: validPlanningDate } : {}),
                    optimizationStatus: "not_optimized",
                    orderIdsByStopId,
                    workbookPayByStopId,
                },
                validIds,
                false,
            );
            const staged = attachCompatibility({ activePlan: normalized.activePlan, pending });
            return { history: routeAddition ? staged : markCompatibilityMutation(staged), result };
        }

        // The verified read-only inbox path owns the pending slot only.
        // Read the exact persisted plan, reject invalid references/corruption,
        // and do not rebase or touch the active Day merely to stage an inbox.
        function writeVerifiedPendingWorkbookRoute(storage,routeIds,sourceUpdatedAt,validIds,
            orderIdsByStopId,workbookPayByStopId,planningDate=null,options={},routeAddition=null) {
            const raw=storage.getItem(STORAGE_KEY);
            const parsed=raw!==null?JSON.parse(raw):null;
            const current=normalizeRouteHistory(parsed);
            const filtered=normalizeRouteHistory(current,validIds);
            if((raw!==null&&JSON.stringify(parsed)!==JSON.stringify(canonicalStoredHistory(current)))||
                JSON.stringify(filtered)!==JSON.stringify(current))
                throw new Error("Saved route references need review. No workbook route staged.");
            const staged=stageWorkbookRoute(current,routeIds,sourceUpdatedAt,validIds,
                orderIdsByStopId,workbookPayByStopId,planningDate,routeAddition);
            if(staged.result!=="newer")return {history:current,result:staged.result};
            const target=attachCompatibility({activePlan:current.activePlan,pending:staged.history.pending});
            const saved=writeRouteHistory(storage,target,validIds,options);
            if(JSON.stringify(saved)!==JSON.stringify(target)||
                JSON.stringify(readRouteHistory(storage))!==JSON.stringify(target))
                throw new Error("Pending workbook route could not be verified.");
            return {history:saved,result:"newer"};
        }

        function startPendingRoute(history, validIds = null, initialDayContext = null, selectedGigs = []) {
            const normalized = normalizeRouteHistory(history, validIds);
            if (normalized.pending?.routeAddition) {
                throw new Error("These are added jobs. Use Find Best Position; the current route was kept.");
            }
            if (
                !normalized.pending ||
                normalized.pending.routeIds.length === 0
            ) {
                return { history: normalized, result: "none" };
            }
            const planningDate = normalized.pending.planningDate || null;
            const dayContext = planningDate
                ? normalizeDayContext({
                    ...(initialDayContext || {}),
                    routeDate: planningDate,
                })
                : null;
            if (planningDate && !dayContext) {
                throw new Error("The workbook planning date could not initialize the Route Plan Day.");
            }
            const freshRoute = copiedSnapshot(
                normalized.pending,
                "not_optimized",
            );
            const activePlan = migrateOneDayRouteHistory({
                dayContext,
                google: copiedSnapshot(freshRoute),
                basic: copiedSnapshot(freshRoute),
            });
            let fresh = attachCompatibility({
                activePlan: activePlan
                    ? sanitizedRoutePlan(activePlan, validIds)
                    : null,
                pending: null,
            });
            for (const gig of selectedGigs) {
                if (gig.routeIncluded)
                    fresh = setGigRouteMembership(fresh, gig, true, validIds);
            }
            // Selected gigs are part of the NEW plan. Do not carry the
            // compatibility-edit marker into persistence: it would rebase
            // onto the superseded plan, retaining its ID and old progress.
            return {
                history: markDayContextReplacement(attachCompatibility({
                    activePlan: fresh.activePlan,
                    pending: fresh.pending,
                })),
                result: "started",
            };
        }

        function completeActivePlanStop(
            history,
            stopId,
            validIds = null,
            completedAt = null,
        ) {
            const normalized = normalizeRouteHistory(history, validIds);
            if (!normalized.activePlan) {
                throw new Error("There is no active Route Plan to complete.");
            }
            const nextPlan = completeActiveDayStop(
                normalized.activePlan,
                stopId,
                { completedAt: completedAt || nextTimestamp() },
            );
            return attachCompatibility({
                activePlan: sanitizedRoutePlan(nextPlan, validIds),
                pending: normalized.pending,
            });
        }

        function canInsertSavedStop(history, stopId, { repositionGig = false } = {}) {
            const plan = history?.activePlan;
            const day = plan?.days?.find((item) => item.dayId === plan.activeDayId);
            const google = day?.google;
            if (!google?.routeIds?.length || !stopId) return false;
            if (history.pending?.routeAddition && history.pending.routeIds.includes(stopId)) {
                return Boolean(workbookAdditionForStop(history, stopId));
            }
            if (google.routeIds.includes(stopId)) {
                // Only an explicitly selected, gig-managed physical stop may move.
                // A gig attached to an existing workbook or standalone stop stays put.
                const refs = plan.workItems.filter(item => item.stopId === stopId);
                const gigIds = google.gigIdsByStopId?.[stopId] || [];
                return repositionGig && google.routeIds.length > 1 &&
                    Boolean(google.gigManagedStopIds?.includes(stopId)) &&
                    gigIds.length > 0 && refs.length === gigIds.length &&
                    refs.every(item => item.kind === "gig" && gigIds.includes(item.workItemId)) &&
                    !plan.days.some(item =>
                        item.completedWorkItems?.some(done => done.stopId === stopId) ||
                        item.completedStandaloneStops?.some(done => done.stopId === stopId)
                    );
            }
            if (plan.days.some((item) =>
                item.completedStandaloneStops?.some((completed) => completed.stopId === stopId)
            )) {
                return false;
            }
            // Work-backed stops need an exact-work assignment, never an address-only copy.
            if (plan.workItems.some((item) => item.stopId === stopId)) return false;
            const standalone = plan.standaloneStops.find((item) => item.stopId === stopId);
            if (
                standalone?.lockedDay &&
                standalone.assignedDate !== day.dayContext?.routeDate
            ) {
                return false;
            }
            if (
                standalone?.assignedDate &&
                standalone.assignedDate !== day.dayContext?.routeDate
            ) {
                return false;
            }
            return !plan.days.some((other) =>
                other.dayId !== day.dayId &&
                (
                    other.google?.routeIds.includes(stopId) ||
                    other.basic?.routeIds.includes(stopId) ||
                    other.completedStandaloneStops?.some((item) => item.stopId === stopId)
                ),
            );
        }

        function googleInsertionDecision(history, stopId, { repositionGig = false } = {}) {
            const plan = history?.activePlan;
            const day = plan?.days.find(item => item.dayId === plan.activeDayId);
            if (!day?.google?.routeIds.length) return { kind: "blocked", message: "Select an active Google Route first." };
            if (canInsertSavedStop(history, stopId, { repositionGig })) return { kind: "ordinary" };
            if (day.google.routeIds.includes(stopId)) return { kind: "blocked", message: "This address is already on the Google Route. No duplicate was added." };
            if (history.pending?.routeAddition && history.pending.routeIds.includes(stopId)) {
                return { kind: "blocked", message: "This workbook addition needs review using the existing workbook route workflow." };
            }
            const refs = plan.workItems.filter(item => item.stopId === stopId);
            const completedKeys = completedWorkItemKeys(plan);
            const done = refs.filter(item => completedKeys.has(workItemKey(item.kind, item.workItemId)));
            const standaloneDone = plan.days.some(item => item.completedStandaloneStops?.some(stop => stop.stopId === stopId));
            if (standaloneDone || (refs.length && done.length === refs.length)) {
                return { kind: "revisit", message: "This stop was previously completed. Add it back to your route?" +
                    (refs.length ? " Navigation only. Completed work and pay stay unchanged." : "") };
            }
            const standalone = plan.standaloneStops.find(item => item.stopId === stopId);
            const source = plan.days.find(item => item.dayId !== plan.activeDayId &&
                routeStopIds(item.google, item.basic).includes(stopId));
            const sourceDate = source?.dayContext?.routeDate || standalone?.assignedDate;
            const targetDate = day.dayContext?.routeDate;
            if (sourceDate && targetDate && sourceDate !== targetDate && !done.length) {
                return { kind: "move", sourceDate, targetDate, message: `Move this stop from ${sourceDate} to ${targetDate}?` };
            }
            if (refs.length) return { kind: "blocked", message: "This address has exact workbook or manual work needing assignment. Use the workbook or Manual Jobs workflow for that work." };
            if (source || (standalone?.assignedDate && standalone.assignedDate !== targetDate)) {
                return { kind: "blocked", message: "This stop belongs to another Day. Review the Day assignment before moving it." };
            }
            return { kind: "blocked", message: "This saved address is not available for insertion. Review the current route." };
        }

        function workbookAdditionForStop(history, stopId) {
            const pending = history?.pending, plan = history?.activePlan;
            if (!pending?.routeAddition || !plan || !history.google?.routeIds?.length || !pending.routeIds.includes(stopId)) return null;
            const source = activeWorkbookSource(history);
            if (source !== pending.routeAddition && source !== pending.sourceUpdatedAt) return null;
            const ids = pending.orderIdsByStopId[stopId] || [];
            if (!ids.length || ids.some(id => plan.workItems.some(item => item.kind === "workbook" && item.workItemId === id))) return null;
            // The existing Route Plan forbids reopening a completed physical
            // stop or assigning the same physical stop to two Days.
            if (plan.days.some(day => day.completedWorkItems?.some(item => item.stopId === stopId) ||
                day.completedStandaloneStops?.some(item => item.stopId === stopId) ||
                (day.dayId !== plan.activeDayId && routeStopIds(day.google, day.basic).includes(stopId)))) return null;
            return { ids, pay: pending.workbookPayByStopId[stopId] || { expectedPay: 0, expectedPayComplete: false } };
        }

        function googleInsertionWorkbookSnapshot(history, stopId, orderedIds = null) {
            const stopIds = Array.isArray(stopId) ? stopId : [stopId];
            const google = history.google, basic = history.basic;
            const additions = stopIds.map(id => workbookAdditionForStop(history, id));
            if (!google || !stopIds.length || additions.some(added => !added) ||
                new Set(stopIds).size !== stopIds.length) return null;
            const orderIds = additions.flatMap(added => added.ids);
            if (new Set(orderIds).size !== orderIds.length) return null;
            const next = {
                ...google,
                routeIds: orderedIds || [...google.routeIds, ...stopIds.filter(id => !google.routeIds.includes(id))],
                sourceUpdatedAt: history.pending.sourceUpdatedAt,
                orderIdsByStopId: { ...google.orderIdsByStopId },
                workbookPayByStopId: { ...google.workbookPayByStopId },
                gigIdsByStopId: { ...google.gigIdsByStopId },
                gigManagedStopIds: google.gigManagedStopIds.filter(id => !stopIds.includes(id)),
                schedule: null,
            };
            for (const [index, id] of stopIds.entries()) {
                const added = additions[index];
                const prior = google.routeIds.includes(id) ? google : basic;
                const originalOrders = prior?.orderIdsByStopId[id] || [];
                const originalPay = prior?.workbookPayByStopId[id] ||
                    (originalOrders.length ? { expectedPay: 0, expectedPayComplete: false } : null);
                next.orderIdsByStopId[id] = [...originalOrders, ...added.ids];
                next.workbookPayByStopId[id] = combineWorkbookPay(originalPay, added.pay);
                if (prior?.gigIdsByStopId[id]) next.gigIdsByStopId[id] = prior.gigIdsByStopId[id];
            }
            return next;
        }

        // Capture the exact active slot without changing selection, work, or storage.
        function prepareRemainingReplan(storage, slot, validIds = null) {
            if (slot !== "google" && slot !== "basic") {
                throw new Error("Choose Basic or Google Route before replanning.");
            }
            const current = readRouteHistory(storage, validIds);
            const plan = current.activePlan;
            const day = activeDay(plan);
            const snapshot = day?.[slot];
            if (!plan || !snapshot?.routeIds.length) {
                throw new Error("There are no remaining stops on the selected route.");
            }
            // Fail closed if any saved address disappeared. Reading with a
            // filtered ID set must not quietly turn missing work into a subset.
            const unfiltered = readRouteHistory(storage);
            if (!samePlanContent(plan, unfiltered.activePlan)) {
                throw new Error("A saved route address is missing. Reload before replanning.");
            }
            return {
                planId: plan.planId,
                planRevision: plan.revision,
                dayId: day.dayId,
                dayRevision: day.revision,
                slot,
                originalIds: snapshot.routeIds.slice(),
                // Exact plan basis protects even same-revision replacement/restore.
                planBasis: JSON.stringify(plan),
            };
        }

        function initializeEmptyRouteVersion(storage, sourceSlot, targetSlot, expectedPlanBasis, validIds = null) {
            if (!["google", "basic"].includes(sourceSlot) ||
                !["google", "basic"].includes(targetSlot) || sourceSlot === targetSlot) {
                throw new Error("Choose the other route version.");
            }
            if (typeof storage?.getItem !== "function" || typeof storage?.setItem !== "function") {
                throw new Error("Route storage is unavailable. Nothing was changed.");
            }
            const expected = prepareRemainingReplan(storage, sourceSlot, validIds);
            if (expected.planBasis !== expectedPlanBasis) {
                throw new Error("The active Route Plan changed. Nothing was changed.");
            }
            const current = readRouteHistory(storage, validIds);
            if (!current.activePlan || JSON.stringify(current.activePlan) !== expectedPlanBasis) {
                throw new Error("The active Route Plan changed. Nothing was changed.");
            }
            const day = activeDay(current.activePlan);
            if (day[targetSlot]?.routeIds.length) {
                throw new Error("The requested route version already contains work. Nothing was changed.");
            }
            // Copy the validated remaining-work snapshot, not just its stop IDs.
            const target = normalizeRouteSnapshot({
                ...day[sourceSlot], fieldStart: false,
                optimizationStatus: "not_optimized", schedule: null,
            }, validIds, targetSlot === "google");
            const now = nextTimestamp();
            const nextDay = {
                ...day, revision: day.revision + 1, updatedAt: now,
                [targetSlot]: target,
            };
            const next = attachCompatibility({
                activePlan: normalizeRoutePlan({
                    ...current.activePlan,
                    revision: current.activePlan.revision + 1,
                    updatedAt: now,
                    days: current.activePlan.days.map(item => item.dayId === day.dayId ? nextDay : item),
                }),
                pending: current.pending,
            });
            if (targetSlot === "google") {
                Object.defineProperty(next, DISCARD_GOOGLE_SCHEDULE, { value: true });
            }
            Object.defineProperty(next, EXPECTED_REPLAN_BASIS, { value: expectedPlanBasis });
            return writeRouteHistory(storage, next, validIds);
        }

        function commitRemainingReplan(storage, expected, orderedIds, validIds = null, options={}) {
            if (typeof storage?.getItem !== "function" ||
                typeof storage?.setItem !== "function") {
                throw new Error("Route storage is unavailable. Nothing was changed.");
            }
            const currentBasis = prepareRemainingReplan(storage, expected?.slot, validIds);
            if (
                currentBasis.planId !== expected.planId ||
                currentBasis.planRevision !== expected.planRevision ||
                currentBasis.dayId !== expected.dayId ||
                currentBasis.dayRevision !== expected.dayRevision ||
                currentBasis.planBasis !== expected.planBasis ||
                !sameIds(currentBasis.originalIds, expected.originalIds)
            ) {
                throw new Error("The active Route Plan changed during replanning. Nothing was changed.");
            }
            const originalIds = new Set(currentBasis.originalIds);
            if (!Array.isArray(orderedIds) ||
                orderedIds.length !== originalIds.size ||
                new Set(orderedIds).size !== originalIds.size ||
                orderedIds.some(id => !originalIds.has(id))) {
                throw new Error("The proposed route must contain every remaining stop exactly once. Nothing was changed.");
            }
            const current = readRouteHistory(storage, validIds);
            if (!current.activePlan || JSON.stringify(current.activePlan) !== expected.planBasis) {
                throw new Error("The active Route Plan changed during replanning. Nothing was changed.");
            }
            const day = activeDay(current.activePlan);
            const slot = currentBasis.slot;
            // No membership enrichment/reassignment: only this snapshot order
            // and its optimization confidence may change.
            const now = nextTimestamp();
            const nextDay = {
                ...day,
                revision: day.revision + 1,
                updatedAt: now,
                [slot]: {
                    ...day[slot],
                    routeIds: orderedIds.slice(),
                    fieldStart: true,
                    optimizationStatus: slot === "google" ? "google_optimized" : "basic_optimized",
                    schedule: null,
                },
            };
            const next = attachCompatibility({
                activePlan: normalizeRoutePlan({
                    ...current.activePlan,
                    revision: current.activePlan.revision + 1,
                    updatedAt: now,
                    days: current.activePlan.days.map(item =>
                        item.dayId === day.dayId ? nextDay : item),
                }),
                pending: current.pending,
            });
            // An equal-order Google replan still invalidates the old Home-based
            // schedule. Do not allow the generic writer to restore it.
            if (slot === "google") {
                Object.defineProperty(next, DISCARD_GOOGLE_SCHEDULE, { value: true });
            }
            Object.defineProperty(next, EXPECTED_REPLAN_BASIS, { value: expected.planBasis });
            return writeRouteHistory(storage, next, validIds, options);
        }

        function prepareGoogleInsertion(
            current,
            {
                planId,
                planRevision,
                dayId,
                originalIds,
                newStopId,
                orderedIds,
                schedule = null,
                fieldStart = false,
                confirmedAction = null,
                movedPlan = null,
            },
            validIds = null,
        ) {
            const plan = current.activePlan;
            if (
                !plan ||
                plan.planId !== planId ||
                plan.revision !== planRevision ||
                plan.activeDayId !== dayId ||
                !current.google ||
                (current.google.fieldStart === true) !== fieldStart ||
                !sameIds(current.google.routeIds, originalIds)
            ) {
                throw new Error("The active route changed during calculation. No stop was inserted.");
            }
            const batch = Array.isArray(newStopId);
            const selectedIds = batch ? newStopId : [newStopId];
            const workbookSnapshot = googleInsertionWorkbookSnapshot(current, newStopId, orderedIds);
            const workbookAddition = Boolean(workbookSnapshot);
            const repositionGig = !batch && originalIds.includes(newStopId);
            const decision = !batch ? googleInsertionDecision(current, newStopId, { repositionGig }) : null;
            const special = decision && (decision.kind === "revisit" || decision.kind === "move") &&
                confirmedAction === decision.kind;
            if (!selectedIds.length || new Set(selectedIds).size !== selectedIds.length ||
                (batch && !workbookAddition) ||
                selectedIds.some(id => (!special && !canInsertSavedStop(current, id, { repositionGig })) ||
                    (validIds && !validIds.has(id))) || (decision?.kind === "move" && !movedPlan)) {
                throw new Error("The new stop is no longer available on this route. No stop was inserted.");
            }
            const movingIds = workbookAddition
                ? selectedIds.filter(id => !originalIds.includes(id))
                : selectedIds;
            const fixedIds = originalIds.filter(id => !movingIds.includes(id));
            if (
                !Array.isArray(orderedIds) ||
                orderedIds.length !== fixedIds.length + movingIds.length ||
                movingIds.some(id => orderedIds.filter(value => value === id).length !== 1) ||
                !sameIds(orderedIds.filter(id => !movingIds.includes(id)), fixedIds)
            ) {
                throw new Error("The proposed insertion changed existing stop order. No route was changed.");
            }
            let base = current;
            if (special && decision.kind === "revisit") {
                const days = plan.days.map(day => {
                    const completedStandaloneStops = (day.completedStandaloneStops || []).filter(item => item.stopId !== newStopId);
                    if (completedStandaloneStops.length === (day.completedStandaloneStops || []).length) return day;
                    const nextDay = { ...day };
                    if (completedStandaloneStops.length) nextDay.completedStandaloneStops = completedStandaloneStops;
                    else delete nextDay.completedStandaloneStops;
                    if (day.dayId !== plan.activeDayId) {
                        nextDay.revision += 1;
                        nextDay.updatedAt = nextTimestamp();
                    }
                    return nextDay;
                });
                base = attachCompatibility({ activePlan: normalizeRoutePlan({ ...plan, days,
                    standaloneStops: plan.standaloneStops.map(stop => stop.stopId === newStopId
                        ? { ...stop, assignedDate: current.dayContext?.routeDate || null } : stop),
                }), pending: current.pending });
            } else if (special && decision.kind === "move") {
                base = attachCompatibility({ activePlan: normalizeRoutePlan(movedPlan), pending: current.pending });
            }
            const google = base.google;
            const basic = base.basic;
            const addExactIds = (field) => ({
                ...(google[field] || {}),
                ...(basic?.[field]?.[newStopId] && (!special || !google[field]?.[newStopId])
                    ? { [newStopId]: basic[field][newStopId] }
                    : {}),
            });
            if (fieldStart && schedule) {
                throw new Error("Field insertion cannot save Home-based arrival estimates.");
            }
            const normalizedSchedule = schedule
                ? normalizeStoredGoogleSchedule(schedule, orderedIds)
                : null;
            if (schedule && !normalizedSchedule) {
                throw new Error("The new Google workday schedule is invalid. No route was changed.");
            }
            let next = replaceActiveDay(
                base,
                {
                    google: {
                        ...(workbookSnapshot || google),
                        routeIds: orderedIds,
                        ...(special && decision.kind === "move" && !google.sourceUpdatedAt && basic?.sourceUpdatedAt
                            ? { sourceUpdatedAt: basic.sourceUpdatedAt } : {}),
                        optimizationStatus: workbookAddition && !movingIds.length ? google.optimizationStatus : "google_optimized",
                        ...(!repositionGig && !workbookAddition ? {
                            orderIdsByStopId: addExactIds("orderIdsByStopId"),
                            workbookPayByStopId: addExactIds("workbookPayByStopId"),
                            gigIdsByStopId: addExactIds("gigIdsByStopId"),
                            gigManagedStopIds: [
                                ...(google.gigManagedStopIds || []),
                                ...(basic?.gigManagedStopIds?.includes(newStopId)
                                    ? [newStopId]
                                    : []),
                            ],
                        } : {}),
                        schedule: normalizedSchedule,
                    },
                },
                { validIds, revisitStopId: special && decision.kind === "revisit" ? newStopId : null },
            );
            if (workbookAddition) {
                const sourceUpdatedAt = current.pending.sourceUpdatedAt;
                const updateSource = snapshot => snapshot?.sourceUpdatedAt ? { ...snapshot, sourceUpdatedAt } : snapshot;
                const days = next.activePlan.days.map(day => {
                    const google = updateSource(day.google), basic = updateSource(day.basic);
                    if (samePlanContent(day.google, google) && samePlanContent(day.basic, basic)) return day;
                    return { ...day, google, basic, ...(day.dayId !== plan.activeDayId ? {
                        revision: day.revision + 1, updatedAt: next.activePlan.updatedAt,
                    } : {}) };
                });
                const pendingIds = current.pending.routeIds.filter(id => !selectedIds.includes(id));
                next = attachCompatibility({
                    activePlan: normalizeRoutePlan({ ...next.activePlan, days }),
                    pending: pendingIds.length ? normalizeRouteSnapshot({ ...current.pending, routeIds: pendingIds }, validIds) : null,
                });
                Object.defineProperty(next, DISCARD_GOOGLE_SCHEDULE, { value: true });
            }
            return next;
        }

        function commitGoogleInsertion(storage, insertion, validIds = null, options = {}) {
            const current = readRouteHistory(storage, validIds);
            // One storage commit. Any validation or plan conflict leaves all route slots intact.
            return writeRouteHistory(storage, prepareGoogleInsertion(current, insertion, validIds), validIds, options);
        }

        function prepareGoogleSchedule(current,schedule,basisKey,routeIds,validIds=null) {
            if (
                !current.google ||
                !sameIds(current.google.routeIds, routeIds)
            ) {
                throw new Error(
                    "The Google route changed while optimization was finishing. The new schedule was not saved.",
                );
            }
            const normalizedSchedule = normalizeStoredGoogleSchedule(
                { ...schedule, basisKey },
                routeIds,
            );
            if (!normalizedSchedule) {
                throw new Error(
                    "Google returned an invalid workday schedule.",
                );
            }
            return replaceActiveDay(
                current,
                {
                    google: {
                        ...current.google,
                        schedule: normalizedSchedule,
                    },
                },
                { validIds },
            );
        }
        function writeGoogleSchedule(storage,schedule,basisKey,routeIds,validIds=null) {
            const next=prepareGoogleSchedule(readRouteHistory(storage,validIds),schedule,basisKey,routeIds,validIds);
            const written = writeRouteHistory(storage, next, validIds);
            return written.google.schedule;
        }

        function readGoogleSchedule(storage, validIds = null) {
            return readRouteHistory(storage, validIds).google?.schedule || null;
        }

        function summarizeRouteExpectedPay(snapshot, gigs = []) {
            const normalized = normalizeRouteSnapshot(snapshot);
            if (!normalized) {
                return {
                    inspectorAdeExpectedPay: 0,
                    manualGigExpectedPay: 0,
                    totalKnownExpectedPay: 0,
                    payIncomplete: false,
                    hasRepresentedWork: false,
                };
            }

            let inspectorAdeExpectedPay = 0;
            let manualGigExpectedPay = 0;
            let payIncomplete = false;
            let hasRepresentedWork = false;

            for (const stopId of normalized.routeIds) {
                const orderIds = normalizedOrderIds(
                    normalized.orderIdsByStopId?.[stopId],
                );
                const pay = normalizedWorkbookPayEntry(
                    normalized.workbookPayByStopId?.[stopId],
                );
                if (orderIds.length > 0 || pay) {
                    hasRepresentedWork = true;
                    if (pay) {
                        inspectorAdeExpectedPay += pay.expectedPay;
                        if (!pay.expectedPayComplete) {
                            payIncomplete = true;
                        }
                    } else if (orderIds.length > 0) {
                        payIncomplete = true;
                    }
                }
            }

            const gigById = new Map();
            for (const gig of Array.isArray(gigs) ? gigs : []) {
                const gigId = String(gig?.id || "").trim();
                if (gigId && !gigById.has(gigId)) {
                    gigById.set(gigId, gig);
                }
            }

            const countedGigIds = new Set();
            for (const stopId of normalized.routeIds) {
                for (const gigId of normalizedStringIds(
                    normalized.gigIdsByStopId?.[stopId],
                )) {
                    if (countedGigIds.has(gigId)) continue;
                    countedGigIds.add(gigId);
                    hasRepresentedWork = true;
                    const gig = gigById.get(gigId);
                    const expectedPay = gig?.expectedPay;
                    if (
                        expectedPay === null ||
                        expectedPay === undefined ||
                        expectedPay === ""
                    ) {
                        payIncomplete = true;
                        continue;
                    }
                    const amount = Number(expectedPay);
                    if (!Number.isFinite(amount) || amount < 0) {
                        payIncomplete = true;
                        continue;
                    }
                    manualGigExpectedPay += amount;
                }
            }

            inspectorAdeExpectedPay = roundedMoney(
                inspectorAdeExpectedPay,
            );
            manualGigExpectedPay = roundedMoney(manualGigExpectedPay);
            return {
                inspectorAdeExpectedPay,
                manualGigExpectedPay,
                totalKnownExpectedPay: roundedMoney(
                    inspectorAdeExpectedPay + manualGigExpectedPay,
                ),
                payIncomplete,
                hasRepresentedWork,
            };
        }

        return {
            ROUTE_HISTORY_CHANGED_EVENT,
            ROUTE_HISTORY_VERSION,
            canInsertSavedStop,
            googleInsertionDecision,
            prepareGoogleInsertion,
            activeWorkbookSource,
            workbookAdditionForStop,
            googleInsertionWorkbookSnapshot,
            commitGoogleInsertion,
            commitRemainingReplan,
            initializeEmptyRouteVersion,
            invalidateStopPinTiming,
            invalidateSharedTiming,
            isTimingInvalidationBoundary,
            onlyDerivedTimingChanged,
            prepareRemainingReplan,
            completeActivePlanStop,
            STORAGE_KEY,
            localDateTimeExists,
            normalizeDayContext,
            normalizeRouteHistory,
            normalizeRouteSnapshot,
            normalizeStoredGoogleSchedule,
            markRestoreReplacement,
            readGoogleSchedule,
            readRouteHistory,
            remapRouteStopIds,
            replaceDayContext,
            replaceRoute,
            setGigRouteMembership,
            prepareRoutedGigMove,
            setRouteOptimizationStatus,
            stageWorkbookRoute,
            writeVerifiedPendingWorkbookRoute,
            startPendingRoute,
            summarizeRouteExpectedPay,
            validateDayContext,
            workbookRouteRelation,
            writeDayContext,
            prepareGoogleSchedule,
            writeGoogleSchedule,
            prepareRouteHistoryWrite,
            writeRouteHistory,
        };
    },
);
