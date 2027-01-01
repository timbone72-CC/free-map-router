(function attachFreeMapRouterRouteWorkControls(root) {
    "use strict";

    const RETURN_PAGE_KEY = "fmr_route_work_clear_return_page";
    const STATUS_KEY = "fmr_route_work_clear_status";

    function loadPlanningControlsScript() {
        if (root.FMRWorkItemPlanningControls) return;
        if (document.querySelector?.("script[data-fmr-work-item-planning-controls]")) {
            return;
        }
        const script = document.createElement("script");
        script.src = "work-item-planning-controls.js?v=1.1.2";
        script.dataset.fmrWorkItemPlanningControls = "true";
        document.head?.appendChild(script);
    }

    function loadPlanningControls() {
        if (root.FMRRouteWorkPlanning) {
            loadPlanningControlsScript();
            return;
        }

        const existing = document.querySelector?.(
            "script[data-fmr-route-work-planning]",
        );
        if (existing) {
            existing.addEventListener("load", loadPlanningControlsScript, {
                once: true,
            });
            return;
        }

        const script = document.createElement("script");
        script.src = "route-work-planning.js?v=1.0.0";
        script.dataset.fmrRouteWorkPlanning = "true";
        script.addEventListener("load", loadPlanningControlsScript, {
            once: true,
        });
        document.head?.appendChild(script);
    }

    function initialize() {
        if (root.FMRStartup) loadPlanningControls();
        const returnPage = sessionStorage.getItem(RETURN_PAGE_KEY);
        const status = sessionStorage.getItem(STATUS_KEY);
        sessionStorage.removeItem(RETURN_PAGE_KEY);
        sessionStorage.removeItem(STATUS_KEY);

        if (returnPage === "route" && typeof showPage === "function") {
            showPage("route");
        }
        if (status && els?.routeStatus) {
            els.routeStatus.textContent = status;
        }
    }

    if (root.FMRStartup) root.FMRStartup.onReady(initialize);
    else {
        loadPlanningControls();
        document.addEventListener("DOMContentLoaded", initialize, { once: true });
    }
})(typeof globalThis !== "undefined" ? globalThis : this);
