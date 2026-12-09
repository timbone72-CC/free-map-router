(function attachWorkItemPlanningRuntime(root) {
    "use strict";

    const planningContract = root?.FMRWorkItemPlanning;
    const backupContract = root?.FMRBackup;

    if (!planningContract) {
        throw new Error("Free Map Router work-item planning failed to load.");
    }
    if (!backupContract) {
        throw new Error("Free Map Router backup contract failed to load.");
    }

    const {
        applyPlanningEdit,
        createPlanningRecord,
        findPlanningRecord,
        normalizeCalendarDate,
        normalizeServiceMinutes,
        readPlanningRecords,
        writePlanningRecords,
    } = planningContract;
    let planningRecords = [];

    function copyRecord(record) {
        return record ? { ...record } : null;
    }

    function refreshPlanningRecords() {
        planningRecords = readPlanningRecords(localStorage);
        return planningRecords;
    }

    function persistPlanningRecords(records,ownerEvent=null) {
        planningRecords = writePlanningRecords(localStorage, records,{ownerEvent});
        return planningRecords;
    }

    function normalizeExpectedRevision(value) {
        const revision = Number(value);
        if (!Number.isInteger(revision) || revision < 0) {
            throw new Error(
                "Expected planning revision must be zero for create or the current saved revision for edit.",
            );
        }
        return revision;
    }

    function planningPatch(draft) {
        if (!draft || typeof draft !== "object") {
            throw new Error(
                "Planning update must include service minutes, assigned date, or locked day.",
            );
        }

        const patch = {};
        if (Object.hasOwn(draft, "serviceMinutes")) {
            patch.serviceMinutes = normalizeServiceMinutes(draft.serviceMinutes);
        }
        if (Object.hasOwn(draft, "assignedDate")) {
            patch.assignedDate = normalizeCalendarDate(draft.assignedDate);
        }
        if (Object.hasOwn(draft, "lockedDay")) {
            if (typeof draft.lockedDay !== "boolean") {
                throw new Error("Locked day must be true or false.");
            }
            patch.lockedDay = draft.lockedDay;
        }

        if (Object.keys(patch).length === 0) {
            throw new Error(
                "Planning update must include service minutes, assigned date, or locked day.",
            );
        }
        return patch;
    }

    function samePlanningPatch(existing, patch) {
        return Object.entries(patch).every(
            ([field, value]) => existing?.[field] === value,
        );
    }

    function stalePlanningError() {
        return new Error(
            "The planning record changed since it was loaded. Reload before editing it.",
        );
    }

    function saveWorkItem(kind, workItemId, draft, options = {}) {
        const patch = planningPatch(draft);
        const expectedRevision = normalizeExpectedRevision(
            options.expectedRevision,
        );

        // Re-read durable storage before every mutation so a stale in-memory tab
        // cannot overwrite a newer revision written elsewhere.
        refreshPlanningRecords();
        const existing = findPlanningRecord(planningRecords, kind, workItemId);

        if (!existing) {
            if (expectedRevision !== 0) throw stalePlanningError();
            const created = createPlanningRecord(
                {
                    kind,
                    workItemId,
                    ...patch,
                },
                { now: options.now },
            );
            persistPlanningRecords([...planningRecords, created],
                {kind:"planning",action:"save",workItemKind:kind,workItemId,before:null,after:created});
            return copyRecord(
                findPlanningRecord(planningRecords, kind, workItemId),
            );
        }

        if (expectedRevision !== existing.revision) {
            throw stalePlanningError();
        }

        if (samePlanningPatch(existing, patch)) {
            return copyRecord(existing);
        }

        const updated=applyPlanningEdit(planningRecords,kind,workItemId,patch,
            {expectedRevision,now:options.now});
        persistPlanningRecords(updated,{kind:"planning",action:"save",
            workItemKind:kind,workItemId,before:existing,
            after:findPlanningRecord(updated,kind,workItemId)});
        return copyRecord(
            findPlanningRecord(planningRecords, kind, workItemId),
        );
    }

    function installBackupRestoreHook() {
        if (typeof restoreRoutes !== "function") return;
        const originalRestoreRoutes = restoreRoutes;
        restoreRoutes = function workItemPlanningAwareRestoreRoutes(routes) {
            const result = originalRestoreRoutes(routes);
            const restoredPlanning = backupContract.takeParsedPlanningForRestore();
            if (Array.isArray(restoredPlanning)) {
                persistPlanningRecords(restoredPlanning);
            }
            return result;
        };
    }

    function initialize() {
        if(root.FMRLocalWorkWriterGate?.canWrite()===false){
            planningRecords=readSyncPlanning();
        }else{
            refreshPlanningRecords();
            persistPlanningRecords(planningRecords);
        }
        installBackupRestoreHook();
    }

    function readSyncPlanning() {
        const raw=localStorage.getItem(planningContract.PLANNING_STORAGE_KEY);
        const rows=raw===null?[]:JSON.parse(raw);
        if(!Array.isArray(rows)||JSON.stringify(planningContract.normalizePlanningList(rows))!==JSON.stringify(rows))
            throw Error("Invalid saved planning; keep local work.");
        return rows;
    }
    function applySyncPlanning(expected,next) {
        const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
        if(!equal(readSyncPlanning(),expected)||!Array.isArray(next)||
            !equal(planningContract.normalizePlanningList(next),next))
            throw stalePlanningError();
        persistPlanningRecords(next);
        if(!equal(readSyncPlanning(),next))throw Error("Planning projection unconfirmed.");
    }

    root.FMRWorkItemPlanningRuntime = Object.freeze({
        readSyncPlanning,applySyncPlanning,
        list() {
            refreshPlanningRecords();
            return planningRecords.map((record) => ({ ...record }));
        },
        get(kind, workItemId) {
            refreshPlanningRecords();
            return copyRecord(
                findPlanningRecord(planningRecords, kind, workItemId),
            );
        },
        save(kind, workItemId, draft, options = {}) {
            refreshPlanningRecords();
            const before=copyRecord(findPlanningRecord(planningRecords,kind,workItemId));
            const result=saveWorkItem(kind, workItemId, draft, options);
            try { if(JSON.stringify(before)!==JSON.stringify(result))
                root.FMRActiveRouteOwnerEvents?.notify?.({kind:"planning",action:"save",workItemKind:kind,workItemId,before:before??null,after:result}); }
            catch { /* keep local commit */ }
            return result;
        },
        projectRoute(routeSnapshot, options = {}) {
            refreshPlanningRecords();
            const routePlanningContract = root?.FMRRouteWorkPlanning;
            if (!routePlanningContract) {
                throw new Error(
                    "Free Map Router route work planning is not loaded yet.",
                );
            }
            return routePlanningContract.buildRoutePlanningProjection(
                routeSnapshot,
                planningRecords,
                options,
            );
        },
    });

    if (root.FMRStartup) root.FMRStartup.onReady(initialize);
    else document.addEventListener("DOMContentLoaded", initialize, { once: true });
})(typeof globalThis !== "undefined" ? globalThis : this);
