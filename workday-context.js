(function attachFreeMapRouterWorkdayContext(root, factory) {
    const routeHistory =
        typeof module === "object" && module.exports
            ? require("./route-history.js")
            : root?.FMRRouteHistory;
    const workdayContext = factory(routeHistory, root);

    if (typeof module === "object" && module.exports) {
        module.exports = workdayContext;
    }

    if (root) {
        root.FMRWorkdayContext = workdayContext;
    }

    if (root?.document && root?.localStorage) {
        workdayContext.bindWorkdayControls();
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function buildWorkdayContext(routeHistory, root) {
    "use strict";

    const DEFAULT_PREFERRED_FINISH = "15:00";
    const DEFAULT_HOME_BY = "17:00";
    const LATE_DAY_HOME_BY = "23:59";
    const HOME_BY_ENABLED_KEY = "fmr_home_by_enabled";

    if (!routeHistory) {
        throw new Error("Free Map Router route history failed to load.");
    }

    const {
        ROUTE_HISTORY_CHANGED_EVENT,
        readRouteHistory,
        validateDayContext,
        writeDayContext,
    } = routeHistory;

    function resolvedTimeZone() {
        const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return String(candidate || "UTC").trim() || "UTC";
    }

    function localDateTimeParts(date, timeZone) {
        const formatter = new Intl.DateTimeFormat("en-CA", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        });
        const parts = {};
        for (const part of formatter.formatToParts(date)) {
            if (part.type !== "literal") parts[part.type] = part.value;
        }
        return {
            routeDate: `${parts.year}-${parts.month}-${parts.day}`,
            departureTime: `${parts.hour}:${parts.minute}`,
        };
    }

    function timeMinutes(localTime) {
        const [hour, minute] = String(localTime || "")
            .split(":")
            .map(Number);
        if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
        return hour * 60 + minute;
    }

    function defaultHomeByTime(departureTime) {
        const departureMinutes = timeMinutes(departureTime);
        const normalHomeByMinutes = timeMinutes(DEFAULT_HOME_BY);
        if (
            departureMinutes !== null &&
            normalHomeByMinutes !== null &&
            departureMinutes < normalHomeByMinutes
        ) {
            return DEFAULT_HOME_BY;
        }
        return LATE_DAY_HOME_BY;
    }

    function defaultDayContext(date = new Date(), timeZone = resolvedTimeZone()) {
        const parts = localDateTimeParts(date, timeZone);
        // At the final minute there is no later same-day Home By value.
        // Offer a valid fresh planning default instead of equal time fields.
        const departureTime=parts.departureTime===LATE_DAY_HOME_BY?"08:00":parts.departureTime;
        return {
            routeDate: parts.routeDate,
            departureTime,
            preferredFinishTime: DEFAULT_PREFERRED_FINISH,
            homeByTime: defaultHomeByTime(departureTime),
            timeZone,
        };
    }

    function displayContext(storage, now = new Date()) {
        const history = readRouteHistory(storage);
        if (history.dayContext) {
            return {
                context: history.dayContext,
                saved: true,
            };
        }
        return {
            context: defaultDayContext(now),
            saved: false,
        };
    }

    function readHomeByPreference(storage) {
        return storage?.getItem?.(HOME_BY_ENABLED_KEY) !== "false";
    }

    function refreshHomeByPreference(document, storage) {
        const enabled=readHomeByPreference(storage);
        const toggle=document?.getElementById?.("routeHomeByEnabled");
        const time=document?.getElementById?.("routeHomeByTime");
        const state=document?.getElementById?.("routeHomeBySwitchState");
        if(toggle)toggle.checked=enabled;
        if(time)time.disabled=!enabled;
        if(state)state.textContent=enabled?"ON":"OFF";
    }

    function writeHomeByPreference(storage,value) {
        if(typeof value!=="boolean")throw Error("Invalid Home By preference.");
        storage.setItem(HOME_BY_ENABLED_KEY,String(value));
        if(storage.getItem(HOME_BY_ENABLED_KEY)!==String(value))throw Error("Home By preference could not be saved.");
    }

    function homeByRestrictionEnabled(
        document = root?.document,
        storage = root?.localStorage,
    ) {
        const toggle = document?.getElementById?.("routeHomeByEnabled");
        if (toggle) return toggle.checked === true;
        return storage?.getItem?.(HOME_BY_ENABLED_KEY) !== "false";
    }

    function bindWorkdayControls({
        document = root?.document,
        storage = root?.localStorage,
        now = () => new Date(),
    } = {}) {
        if (!document || !storage) return false;

        const container = document.getElementById("workdayControls");
        const routeDate = document.getElementById("routeDate");
        const departureTime = document.getElementById("routeDepartureTime");
        const preferredFinishTime = document.getElementById(
            "routePreferredFinishTime",
        );
        const homeByTime = document.getElementById("routeHomeByTime");
        const homeByEnabled = document.getElementById("routeHomeByEnabled");
        const homeByState = document.getElementById("routeHomeBySwitchState");
        const status = document.getElementById("routeDayContextStatus");
        const inputs = [
            routeDate,
            departureTime,
            preferredFinishTime,
            homeByTime,
        ];

        if (
            !container ||
            inputs.some((input) => !input) ||
            !homeByEnabled ||
            !homeByState ||
            !status
        ) return false;
        if (container.dataset.fmrWorkdayBound === "true") return true;
        container.dataset.fmrWorkdayBound = "true";

        let activeTimeZone = resolvedTimeZone();

        function setStatus(message, state = "") {
            status.textContent = message;
            if (state) {
                status.dataset.state = state;
            } else {
                delete status.dataset.state;
            }
        }

        function syncHomeByToggle() {
            const enabled = homeByRestrictionEnabled(null, storage);
            homeByEnabled.checked = enabled;
            homeByTime.disabled = !enabled;
            homeByState.textContent = enabled ? "ON" : "OFF";
        }

        function refresh() {
            const current = displayContext(storage, now());
            const context = current.context;
            activeTimeZone = context.timeZone;
            routeDate.value = context.routeDate;
            departureTime.value = context.departureTime;
            preferredFinishTime.value = context.preferredFinishTime;
            homeByTime.value = context.homeByTime;
            syncHomeByToggle();
            setStatus(
                current.saved
                    ? `Route timing saved for ${context.routeDate} • ${context.timeZone}.`
                    : `Today's defaults • ${context.timeZone}. Changes save to this route.`,
                current.saved ? "saved" : "default",
            );
        }

        function save() {
            const draft = {
                routeDate: routeDate.value,
                departureTime: departureTime.value,
                preferredFinishTime: preferredFinishTime.value,
                homeByTime: homeByTime.value,
                timeZone: activeTimeZone,
            };
            const validation = validateDayContext(draft);
            if (!validation.ok) {
                setStatus(validation.error, "error");
                return false;
            }

            try {
                writeDayContext(storage, validation.dayContext,null,{ownerAction:"day-context"});
                try { root.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"day-context"}); } catch { /* keep committed local work */ }
                setStatus(
                    `Route timing saved for ${validation.dayContext.routeDate} • ${validation.dayContext.timeZone}.`,
                    "saved",
                );
                return true;
            } catch (error) {
                setStatus(
                    error?.message || "Route timing could not be saved.",
                    "error",
                );
                return false;
            }
        }

        for (const input of inputs) {
            input.addEventListener("change", save);
        }

        homeByEnabled.addEventListener("change", async () => {
            try {
                const desired=homeByEnabled.checked===true;
                if(root.FMRSharedAddressControls?.active){
                    homeByEnabled.disabled=true;
                    try{await root.FMRSharedAddressControls.savePreference(desired,readHomeByPreference(storage));}
                    finally{homeByEnabled.disabled=false;}
                }else writeHomeByPreference(storage,desired);
                syncHomeByToggle();
                setStatus(
                    homeByEnabled.checked
                        ? "Home By limit ON for Google Optimize."
                        : "Home By limit OFF for Google Optimize. Your saved time is kept.",
                    "saved",
                );
            } catch (error) {
                syncHomeByToggle();
                setStatus(
                    error?.message || "Home By setting could not be saved.",
                    "error",
                );
            }
        });

        if (
            root &&
            typeof root.addEventListener === "function" &&
            ROUTE_HISTORY_CHANGED_EVENT
        ) {
            root.addEventListener(ROUTE_HISTORY_CHANGED_EVENT, refresh);
        }

        refresh();
        return true;
    }

    return {
        DEFAULT_HOME_BY,
        DEFAULT_PREFERRED_FINISH,
        LATE_DAY_HOME_BY,
        bindWorkdayControls,
        defaultDayContext,
        defaultHomeByTime,
        displayContext,
        homeByRestrictionEnabled,
        readHomeByPreference,
        writeHomeByPreference,
        refreshHomeByPreference,
        resolvedTimeZone,
    };
});