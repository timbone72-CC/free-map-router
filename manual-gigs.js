(function attachFreeMapRouterManualGigs(root) {
    "use strict";

    const gigContract = root?.FMRGigContract;
    const routeHistoryContract = root?.FMRRouteHistory;
    const stopContract = root?.FMRContract;
    const backupContract = root?.FMRBackup;
    const manualWorkContract = root?.FMRManualWorkLibrary;
    const manualWorkDrive = root?.FMRManualWorkDrive;
    const googleDrive = root?.FMRGoogleDrive;

    if (!gigContract) {
        throw new Error("Free Map Router gig contract failed to load.");
    }
    if (!routeHistoryContract) {
        throw new Error("Free Map Router route history failed to load.");
    }
    if (!stopContract) {
        throw new Error("Free Map Router stop contract failed to load.");
    }
    if (!backupContract) {
        throw new Error("Free Map Router backup contract failed to load.");
    }
    if (!manualWorkContract) {
        throw new Error("Free Map Router Manual Work Library failed to load.");
    }
    if (!manualWorkDrive || !googleDrive) {
        throw new Error("Free Map Router Manual Work Drive support failed to load.");
    }

    const {
        applyGigEdit,
        createGig,
        deleteGig,
        gigsForStop,
        localCalendarDate,
        readGigs,
        remapGigStopIds,
        writeGigs,
    } = gigContract;
    const { setGigRouteMembership, writeRouteHistory } = routeHistoryContract;
    const { addressKey, normalizeAddress, normalizeStop } = stopContract;
    const {
        DEFAULT_ALERT_LEAD_DAYS,
        MANUAL_WORK_STORAGE_KEY,
        advanceTemplateDue,
        dueCounts,
        dueState,
        emptyLibrary,
        findPropertyForStop,
        mergeManualWorkLibraries,
        parseManualWorkRecord,
        propertyMatchesStop,
        readManualWork,
        restoreLibraryPropertiesToStops,
        setPropertyArchived,
        templateForProperty,
        upsertPropertyFromStop,
        upsertRepeatTemplate,
        writeManualWork,
    } = manualWorkContract;
    const { loadManualWorkFromDrive, saveManualWorkToDrive } = manualWorkDrive;
    const { requestDriveToken } = googleDrive;

    let manualGigs = [];
    let manualWorkLibrary = emptyLibrary(new Date(0));
    let editingGigId = null;
    let editingSchedulePropertyId = null;
    let beforeAddressSubmitJobs = null;
    let pendingStartWasAvailable = false;
    let manualWorkSyncPromise = null;
    let gigMutationBusy = false;

    function currentStopIds() {
        return new Set(jobs.map((job) => job.id));
    }

    function persistManualGigs(nextGigs,ownerEvent=null) {
        manualGigs = writeGigs(localStorage, nextGigs, currentStopIds(),{ownerEvent});
        return manualGigs;
    }

    function persistManualWork(nextLibrary) {
        manualWorkLibrary = writeManualWork(localStorage, nextLibrary);
        return manualWorkLibrary;
    }

    function setManualWorkStatus(message) {
        const status = document.getElementById("manualWorkStatus");
        if (status) status.textContent = String(message || "");
    }

    function refreshActiveRouteFromHistory() {
        routeIds = routeHistory[activeRouteSlot]?.routeIds.slice() || [];
        renderJobsList();
        renderRouteList();
        renderRouteChoice();
        renderNewRouteAvailable();
    }

    function persistRouteHistory(nextHistory) {
        routeHistory = writeRouteHistory(
            localStorage,
            nextHistory,
            currentStopIds(),
        );
        refreshActiveRouteFromHistory();
        return routeHistory;
    }

    function commitCompoundGig(nextGigs,nextHistory,event){
        const ids=currentStopIds(),gate=root.FMRLocalWorkWriterGate;
        const normalized=gigContract.normalizeGigList(nextGigs,{validStopIds:ids});
        const prepared=routeHistoryContract.prepareRouteHistoryWrite(localStorage,nextHistory,ids);
        const b=gate?.prepareCompound(JSON.stringify(normalized),JSON.stringify(prepared),event);
        const writers={
            gigs:()=>persistManualGigs(normalized),
            history:()=>{routeHistory=writeRouteHistory(localStorage,
                routeHistoryContract.markRestoreReplacement(prepared),ids);}
        };
        if(b)gate.finishCompound(b,writers);
        else{writers.gigs();writers.history();}
        refreshActiveRouteFromHistory();
    }

    function changeGigRouteMembership(gig, included) {
        return persistRouteHistory(
            setGigRouteMembership(
                routeHistory,
                gig,
                included,
                currentStopIds(),
            ),
        );
    }

    function stopForGig(gig) {
        return jobs.find((job) => job.id === gig?.stopId) || null;
    }

    function findStopByAddress(address) {
        const key = addressKey(address);
        return jobs.find((job) => job.addressKey === key) || null;
    }

    async function findOrCreateStop(address) {
        const normalizedAddress = normalizeAddress(address);
        if (!normalizedAddress) {
            throw new Error("Address is required.");
        }

        const existing = findStopByAddress(normalizedAddress);
        if (existing) return existing;

        const stop = normalizeStop({
            id: uid(),
            address: normalizedAddress,
            label: "",
            notes: "",
        });
        if (!stop) {
            throw new Error("The manual gig address could not be saved.");
        }

        if(root.FMRSharedAddressControls?.active)return root.FMRSharedAddressControls.ensureLibraryStop(stop);
        await saveLibraryStops([...jobs, stop]);
        return jobs.find((job) => job.id === stop.id) || stop;
    }

    async function saveLibraryStops(next) {
        if (root.FMRSharedAddressControls?.active) return root.FMRSharedAddressControls.saveStops(next, jobs);
        return writeJobs(next);
    }

    function captureGigProperties({ touch = false } = {}) {
        let next = manualWorkLibrary;
        for (const gig of manualGigs) {
            const stop = stopForGig(gig);
            if (!stop) continue;
            next = upsertPropertyFromStop(next, stop, { touch });
        }
        return persistManualWork(next);
    }

    function captureEditedProperties(beforeJobs) {
        let next = manualWorkLibrary;
        for (const property of manualWorkLibrary.properties) {
            const beforeStop = beforeJobs.find((job) =>
                propertyMatchesStop(property, job),
            );
            if (!beforeStop) continue;
            const currentStop =
                jobs.find((job) => job.id === beforeStop.id) ||
                jobs.find((job) =>
                    (job.addressAliases || []).some(
                        (alias) => addressKey(alias) === beforeStop.addressKey,
                    ),
                );
            if (!currentStop) continue;
            next = upsertPropertyFromStop(next, currentStop, { touch: false });
        }
        manualWorkLibrary = next;
        return captureGigProperties({ touch: false });
    }

    async function syncSessionManualWorkLibrary(successMessage, { quiet = false } = {}) {
        // Each invocation gets its own turn. Never coalesce an edit into an
        // earlier request that captured a different library.
        const previous = manualWorkSyncPromise;
        const pending = (previous || Promise.resolve()).catch(() => {}).then(async () => {
            try {
                if(root.FMRLocalWorkWriterGate?.readBoundary()?.kind==="compound-scheduled"){
                    setManualWorkStatus("Finish the interrupted scheduled work save using route synchronization first. Local work is kept.");
                    return {saved:false,deferred:true,restoredCount:0};
                }
                const draftOpen = () => quiet && (editingSchedulePropertyId !== null || editingGigId !== null);
                if (draftOpen()) return {saved:false,deferred:true,restoredCount:0};
                const api = root.FMRPermanentRecords;
                if (!api) throw Error("Google connection is not ready. Tap Sync Properties to retry.");
                const remote = await api.read("manualWork", parseManualWorkRecord);
                if (draftOpen()) return {saved:false,deferred:true,restoredCount:0};
                const observedKey = "fmr_manual_work_observed_v1";
                const observedRaw = localStorage.getItem(observedKey);
                const baseline = JSON.stringify(manualWorkLibrary);
                // The existing API has just authenticated, parsed and verified
                // the remote record. Exact equality with both local copies
                // and the observed baseline means there is nothing to merge.
                // Do not normalize away a different or damaged stored value.
                if (quiet && observedRaw === baseline &&
                    localStorage.getItem(MANUAL_WORK_STORAGE_KEY) === baseline &&
                    JSON.stringify(remote.record) === baseline)
                    return {saved:true,restoredCount:0};
                const local = mergeManualWorkLibraries(readManualWork(localStorage), manualWorkLibrary);
                const storedBaseline = JSON.stringify(readManualWork(localStorage));
                const observed = observedRaw === null ? null : parseManualWorkRecord(observedRaw);
                const delta = api.planDelta("manualWork", observed, local, remote.record);
                if (quiet && delta.changed) return {saved:false,restoredCount:0};
                const result = delta.changed
                    ? await api.save("manualWork", delta.record, remote.digest, parseManualWorkRecord)
                    : remote;
                const newer = JSON.stringify(manualWorkLibrary) !== baseline ||
                    JSON.stringify(readManualWork(localStorage)) !== storedBaseline;
                // A save result must not replace work edited while it was in flight.
                if (newer) {
                    setManualWorkStatus("Earlier changes saved. Newer changes remain on this device; Sync Properties to verify them.");
                    return { saved: false, restoredCount: 0 };
                }
                if (draftOpen()) return {saved:false,deferred:true,restoredCount:0};
                const verified = result.record;
                // Synchronizing properties never creates saved addresses.
                const restored = {restoredCount:0};
                if (JSON.stringify(manualWorkLibrary) !== baseline ||
                    JSON.stringify(readManualWork(localStorage)) !== storedBaseline) {
                    setManualWorkStatus("Newer library changes remain on this device. Sync Properties to review.");
                    return { saved: false, restoredCount: restored.restoredCount };
                }
                // Never advance the observed baseline while a local mutation
                // is still unconfirmed. Persist local data before observation.
                if (draftOpen()) return {saved:false,deferred:true,restoredCount:restored.restoredCount};
                const encoded = JSON.stringify(verified);
                const changed = encoded !== baseline || encoded !== storedBaseline;
                if (!quiet || changed) persistManualWork(verified);
                if (!newer && (!quiet || observedRaw !== encoded)) localStorage.setItem(observedKey, encoded);
                if (!quiet || changed || restored.restoredCount > 0) {
                    renderManualWorkList();
                    renderHomeDueSummary();
                    renderJobsList();
                }
                if (successMessage && (!quiet || changed || restored.restoredCount > 0)) setManualWorkStatus(
                    successMessage + (restored.restoredCount > 0 ? " Restored " + restored.restoredCount + " saved addresses from the library." : "")
                );
                return { saved: true, restoredCount: restored.restoredCount };
            } catch (error) {
                setManualWorkStatus((error?.message || "Shared library save not confirmed.") + " Local work kept; tap Sync Properties to retry.");
                return { saved: false, restoredCount: 0 };
            }
        });
        manualWorkSyncPromise = pending;
        try { return await pending; }
        finally { if (manualWorkSyncPromise === pending) manualWorkSyncPromise = null; }
    }

    async function syncManualWorkLibrary(successMessage, options) {
        if (root.FMRStartup) return syncSessionManualWorkLibrary(successMessage, options);
        if (manualWorkSyncPromise) return manualWorkSyncPromise;

        manualWorkSyncPromise = (async () => {
            const token = await requestDriveToken();
            const remoteRaw = await loadManualWorkFromDrive(token);
            const remote = remoteRaw
                ? parseManualWorkRecord(remoteRaw)
                : emptyLibrary(new Date(0));
            const merged = mergeManualWorkLibraries(remote, manualWorkLibrary);
            const restored = {restoredCount:0};
            persistManualWork(merged);
            await saveManualWorkToDrive(token, manualWorkLibrary);
            renderManualWorkList();
            renderHomeDueSummary();
            renderJobsList();
            if (successMessage) {
                setManualWorkStatus(
                    `${successMessage}${restored.restoredCount > 0 ? ` Restored ${restored.restoredCount} saved address${restored.restoredCount === 1 ? "" : "es"} from the library.` : ""}`,
                );
            }
            return {
                saved: true,
                restoredCount: restored.restoredCount,
            };
        })();

        try {
            return await manualWorkSyncPromise;
        } catch (error) {
            setManualWorkStatus(
                error?.message ||
                    "The manual property is saved on this device, but Google Drive could not save it permanently.",
            );
            return { saved: false, restoredCount: 0 };
        } finally {
            manualWorkSyncPromise = null;
        }
    }

    async function savePropertyPermanently(stop) {
        persistManualWork(
            upsertPropertyFromStop(manualWorkLibrary, stop, { touch: true }),
        );
        renderManualWorkList();
        renderHomeDueSummary();
        setManualWorkStatus("Saving this manual property permanently in Google Drive…");
        const result = await syncManualWorkLibrary(
            "Manual property saved permanently in Google Drive.",
        );
        if (!result.saved) {
            setManualWorkStatus(
                "Gig saved on this device. Its property is not yet saved permanently in Google Drive; tap Sync Properties to retry.",
            );
        }
        return result;
    }

    function moneyLabel(value) {
        return Number.isFinite(value) ? `$${value.toFixed(2)}` : "";
    }

    function gigSummary(gig) {
        const stop = stopForGig(gig);
        const parts = [gig.source];
        if (gig.workOrderId) parts.push(`WO ${gig.workOrderId}`);
        const pay = moneyLabel(gig.expectedPay);
        if (pay) parts.push(pay);
        if (gig.dueDate) parts.push(`Due ${gig.dueDate}`);
        if (gig.completedDate) parts.push(`Completed ${gig.completedDate}`);
        if (stop?.address) parts.push(stop.address);
        if (gig.notes) parts.push(`Notes: ${gig.notes}`);
        return parts.filter(Boolean).join(" — ");
    }

    function recurrenceLabel(template) {
        const unit =
            template.recurrenceCount === 1
                ? template.recurrenceUnit.replace(/s$/, "")
                : template.recurrenceUnit;
        return `Every ${template.recurrenceCount} ${unit}`;
    }

    function scheduleSummary(template) {
        const state = dueState(template, new Date());
        const parts = [template.source];
        const pay = moneyLabel(template.expectedPay);
        if (pay) parts.push(pay);
        parts.push(recurrenceLabel(template));
        if (state) parts.push(state.label);
        parts.push(`Next ${template.nextDueDate}`);
        return parts.filter(Boolean).join(" • ");
    }

    function ensureHomeDueSummary() {
        let summary = document.getElementById("manualDueSummary");
        if (summary) return summary;
        const homeForm = document.getElementById("homeForm");
        if (!homeForm?.parentElement) return null;
        summary = document.createElement("div");
        summary.id = "manualDueSummary";
        summary.className = "subSection manualDueSummary";
        (document.getElementById("homeAddressEditor") || homeForm).insertAdjacentElement("afterend", summary);
        return summary;
    }

    function openDueWork() {
        const pageMenu = document.getElementById("pageMenu");
        const workLibrary = document.getElementById("addressViewWorkLibrary");
        if (pageMenu) {
            pageMenu.value = "addresses";
            pageMenu.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (workLibrary) workLibrary.checked = true;
        document.getElementById("manualWorkList")?.scrollIntoView({
            block: "start",
        });
    }

    function renderHomeDueSummary() {
        const summary = ensureHomeDueSummary();
        if (!summary) return;
        summary.innerHTML = "";
        const counts = dueCounts(manualWorkLibrary, new Date());
        const dueNow = counts.overdue + counts.dueToday + counts.dueSoon;
        const message = document.createElement("span");
        if (manualWorkLibrary.templates.length === 0) {
            message.textContent = "No repeat jobs scheduled yet.";
        } else if (dueNow === 0) {
            message.textContent = `No repeat jobs due in the next ${DEFAULT_ALERT_LEAD_DAYS} days.`;
        } else {
            const parts = [];
            if (counts.overdue) parts.push(`${counts.overdue} overdue`);
            if (counts.dueToday) parts.push(`${counts.dueToday} due today`);
            if (counts.dueSoon) parts.push(`${counts.dueSoon} due soon`);
            message.textContent = `Upcoming repeat jobs: ${parts.join(" • ")}`;
        }
        summary.appendChild(message);

        if (dueNow > 0) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btnSmall";
            button.textContent = "View Due Jobs";
            button.addEventListener("click", openDueWork);
            summary.appendChild(document.createTextNode(" "));
            summary.appendChild(button);
        }
    }

    function resetGigForm() {
        editingGigId = null;
        const form = document.getElementById("gigForm");
        form?.reset();
        const source = document.getElementById("gigSource");
        const cancel = document.getElementById("cancelGigEdit");
        const status = document.getElementById("gigStatus");
        if (source) source.value = "HNP";
        if (cancel) cancel.hidden = true;
        if (status) {
            status.textContent =
                "Manual jobs stay separate from InspectorADE prediction history.";
        }
    }

    function startGigEdit(gigId) {
        const gig = manualGigs.find((item) => item.id === gigId);
        const stop = stopForGig(gig);
        if (!gig || !stop) {
            alert("That manual job is no longer attached to a saved address.");
            return;
        }

        editingGigId = gig.id;
        document.getElementById("gigAddress").value = stop.address;
        document.getElementById("gigSource").value =
            gig.source === "HNP" ? "HNP" : "OTHER";
        document.getElementById("gigWorkOrderId").value = gig.workOrderId || "";
        document.getElementById("gigExpectedPay").value =
            Number.isFinite(gig.expectedPay) ? String(gig.expectedPay) : "";
        document.getElementById("gigDueDate").value = gig.dueDate || "";
        document.getElementById("gigCompletedDate").value =
            gig.completedDate || "";
        document.getElementById("gigNotes").value = gig.notes || "";
        const cancel = document.getElementById("cancelGigEdit");
        const status = document.getElementById("gigStatus");
        if (cancel) cancel.hidden = false;
        if (status) status.textContent = `Editing ${gig.source} manual job.`;
        document.getElementById("gigAddress")?.focus();
    }

    function notifyGigCommit(action,before,after,beforeHistory=null) {
        try {
            root.FMRActiveRouteOwnerEvents?.notify?.({
                kind:"gig",action,
                before:before?{...before}:null,
                after:after?{...after}:null,
                ...(beforeHistory?{beforeHistory}: {})
            });
        } catch { /* keep committed local work */ }
    }

    // A retained checkbox selection is not a route reference. Use the
    // canonical reference owner, including pending and all Day work items.
    function selectedWithoutRouteReference(gig){
        if(!gig.routeIncluded||!root.FMRLocalWorkWriterGate)return false;
        const refs=root.FMRRouteWorkSync;
        if(!refs)throw Error("Route work references unavailable. Saved work is kept.");
        const history=routeHistoryContract.readRouteHistory(localStorage);
        return !refs.refs(history).has("gig:"+gig.id);
    }

    function deleteManualGig(gigId) {
        const gig = manualGigs.find((item) => item.id === gigId);
        if (!gig) return;
        if (!confirm(`Delete this ${gig.source} manual job? The saved address and Saved Properties record will be kept.`)) {
            return;
        }

        if(gig.routeIncluded&&root.FMRLocalWorkWriterGate){
            try{
                if(selectedWithoutRouteReference(gig)){
                    persistManualGigs(deleteGig(manualGigs,gig.id,currentStopIds()),
                        {kind:"gig",action:"delete",before:gig,after:null});
                }else{
                    commitCompoundGig(deleteGig(manualGigs,gig.id,currentStopIds()),
                        setGigRouteMembership(routeHistory,gig,false,currentStopIds()),
                        {kind:"gig",action:"delete",before:gig,after:null});
                }
            }catch(error){alert(error?.message||"The saved gig removal needs recovery.");return;}
        }else{
            if (gig.routeIncluded) changeGigRouteMembership(gig, false);
            persistManualGigs(deleteGig(manualGigs, gig.id, currentStopIds()),
                gig.routeIncluded?null:{kind:"gig",action:"delete",before:gig,after:null});
        }
        if (editingGigId === gig.id) resetGigForm();
        notifyGigCommit("delete",gig,null);
        renderManualGigsList();
        renderManualWorkList();
        renderHomeDueSummary();
    }

    function completeGigToday(gigId) {
        const gig = manualGigs.find((item) => item.id === gigId);
        if (!gig || gig.completedDate) return;
        try {
            const next=applyGigEdit(manualGigs,gig.id,
                {completedDate: localCalendarDate(new Date())},{validStopIds:currentStopIds()});
            persistManualGigs(next,{kind:"gig",action:"edit",before:gig,
                after:next.find(g=>g.id===gig.id)});
            renderManualGigsList();
            if (editingGigId === gig.id) startGigEdit(gig.id);
            notifyGigCommit("edit",gig,
                manualGigs.find(item=>item.id===gig.id));
        } catch (error) {
            alert(error?.message || "The manual gig could not be completed.");
        }
    }

    function setManualGigRouteIncluded(gigId, included) {
        const previous = manualGigs.find((item) => item.id === gigId);
        if (!previous) return;

        const nextIncluded = Boolean(included);
        if (previous.routeIncluded === nextIncluded) return;

        const previousGigs = manualGigs.map((gig) => ({ ...gig }));
        const previousHistory = routeHistory;

        try {
            const nextGigs = applyGigEdit(
                manualGigs,
                previous.id,
                { routeIncluded: nextIncluded },
                { validStopIds: currentStopIds() },
            );
            const nextGig = nextGigs.find((gig) => gig.id === previous.id);
            if (!nextGig) {
                throw new Error("The manual gig is no longer saved.");
            }

            const independentUnselect=!nextIncluded&&selectedWithoutRouteReference(previous);
            if(independentUnselect){
                persistManualGigs(nextGigs,{kind:"gig",action:"edit",before:previous,after:nextGig});
            }else if(root.FMRLocalWorkWriterGate){
                commitCompoundGig(nextGigs,setGigRouteMembership(routeHistory,nextGig,nextIncluded,currentStopIds()),
                    {kind:"gig",action:"membership",before:previous,after:nextGig});
            }else{
                persistManualGigs(nextGigs);
                changeGigRouteMembership(nextGig, nextIncluded);
            }
            try {
                if(independentUnselect)notifyGigCommit("edit",previous,nextGig);
                else root.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"gig-membership"});
            }
            catch { /* keep local commit */ }
            renderManualGigsList();
            renderRouteList();
        } catch (error) {
            try {
                // Do not undo or overwrite the durable partial compound.
                if(!root.FMRLocalWorkWriterGate?.readBoundary?.()){
                    persistManualGigs(previousGigs);
                    persistRouteHistory(previousHistory);
                }
            } catch {
                // Existing backup remains the recovery path.
            }
            renderManualGigsList();
            alert(
                error?.message ||
                    "The manual gig route selection could not be changed.",
            );
        }
    }

    function renderManualGigsList() {
        const list = document.getElementById("gigList");
        if (!list) return;
        list.innerHTML = "";

        if (manualGigs.length === 0) {
            const li = document.createElement("li");
            li.textContent = "No manual jobs yet.";
            list.appendChild(li);
            return;
        }

        for (const gig of manualGigs) {
            const li = document.createElement("li");
            li.dataset.gigId = gig.id;

            const routeControl = document.createElement("label");
            routeControl.className = "gigRouteControl";

            const routeToggle = document.createElement("input");
            routeToggle.type = "checkbox";
            routeToggle.checked = gig.routeIncluded;
            routeToggle.addEventListener("change", () =>
                setManualGigRouteIncluded(gig.id, routeToggle.checked),
            );

            routeControl.appendChild(routeToggle);
            routeControl.appendChild(
                document.createTextNode(" Include in Route"),
            );

            const label = document.createElement("span");
            label.textContent = gigSummary(gig);

            const edit = document.createElement("button");
            edit.type = "button";
            edit.textContent = "Edit";
            edit.style.width = "auto";
            edit.addEventListener("click", () => startGigEdit(gig.id));

            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Delete Job";
            remove.style.width = "auto";
            remove.addEventListener("click", () => deleteManualGig(gig.id));

            li.appendChild(routeControl);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(label);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(edit);
            if (!gig.completedDate) {
                const complete = document.createElement("button");
                complete.type = "button";
                complete.textContent = "Complete Today";
                complete.style.width = "auto";
                complete.addEventListener("click", () => completeGigToday(gig.id));
                li.appendChild(document.createTextNode(" "));
                li.appendChild(complete);
            }
            li.appendChild(document.createTextNode(" "));
            li.appendChild(remove);
            list.appendChild(li);
        }
    }

    function attachedGigCount(stopId) {
        return gigsForStop(manualGigs, stopId).length;
    }

    function startScheduleEdit(propertyId) {
        const property = manualWorkLibrary.properties.find(
            (item) => item.propertyId === propertyId,
        );
        if (!property || property.archived) return;
        editingSchedulePropertyId = propertyId;
        renderManualWorkList();
        document.querySelector("#manualWorkList .manualScheduleEditor input")?.focus();
    }

    function cancelScheduleEdit() {
        editingSchedulePropertyId = null;
        renderManualWorkList();
    }

    function createScheduleEditor(property) {
        const template = templateForProperty(manualWorkLibrary, property.propertyId);
        const li = document.createElement("li");
        li.className = "manualScheduleEditor";
        const form = document.createElement("form");
        form.innerHTML = `
            <strong>${template ? "Edit" : "Add"} Repeat Schedule — <span class="schedulePropertyAddress"></span></strong>
            <div class="row2">
                <label>Company / source *
                    <select name="source" required>
                        <option value="HNP">HNP</option>
                        <option value="OTHER">Other</option>
                    </select>
                </label>
                <label>Expected pay (optional)
                    <input name="expectedPay" type="number" min="0" step="0.01" inputmode="decimal" />
                </label>
            </div>
            <div class="row2">
                <label>Repeat every *
                    <input name="recurrenceCount" type="number" min="1" max="365" step="1" required />
                </label>
                <label>Cadence *
                    <select name="recurrenceUnit" required>
                        <option value="days">Days</option>
                        <option value="weeks">Weeks</option>
                        <option value="months">Months</option>
                    </select>
                </label>
            </div>
            <label>Next due date *
                <input name="nextDueDate" type="date" required />
            </label>
            <label>Default notes (optional)
                <textarea name="notes"></textarea>
            </label>
            <p class="tiny muted">Due Soon starts ${DEFAULT_ALERT_LEAD_DAYS} days before the scheduled date. Due work is never added to a route automatically.</p>
            <div class="btnRow">
                <button type="submit" class="btn btnSmall">Save Repeat Schedule</button>
                <button type="button" class="btn btnSmall" data-action="cancel-schedule">Cancel</button>
            </div>`;
        form.querySelector(".schedulePropertyAddress").textContent = property.address;
        form.elements.source.value = template?.source === "HNP" ? "HNP" : "OTHER";
        form.elements.expectedPay.value = Number.isFinite(template?.expectedPay)
            ? String(template.expectedPay)
            : "";
        form.elements.recurrenceCount.value = String(template?.recurrenceCount || 30);
        form.elements.recurrenceUnit.value = template?.recurrenceUnit || "days";
        form.elements.nextDueDate.value = template?.nextDueDate || "";
        form.elements.notes.value = template?.notes || "";
        form.addEventListener("submit", (event) => {
            void submitRepeatSchedule(event, property.propertyId);
        });
        form.querySelector('[data-action="cancel-schedule"]')?.addEventListener(
            "click",
            cancelScheduleEdit,
        );
        li.appendChild(form);
        return li;
    }

    async function submitRepeatSchedule(event, propertyId) {
        event.preventDefault();
        const form = event.currentTarget;
        try {
            persistManualWork(
                upsertRepeatTemplate(
                    manualWorkLibrary,
                    propertyId,
                    {
                        source: form.elements.source.value,
                        expectedPay: form.elements.expectedPay.value,
                        recurrenceCount: form.elements.recurrenceCount.value,
                        recurrenceUnit: form.elements.recurrenceUnit.value,
                        nextDueDate: form.elements.nextDueDate.value,
                        notes: form.elements.notes.value,
                    },
                    { now: new Date() },
                ),
            );
            editingSchedulePropertyId = null;
            renderManualWorkList();
            renderHomeDueSummary();
            setManualWorkStatus(
                "Repeat schedule saved on this device. Saving it permanently in Google Drive…",
            );
            const result = await syncManualWorkLibrary(
                "Repeat schedule saved permanently in Google Drive.",
            );
            if (!result.saved) {
                setManualWorkStatus(
                    "Repeat schedule is saved on this device, but Google Drive did not save it permanently. Tap Sync Properties to retry.",
                );
            }
        } catch (error) {
            alert(error?.message || "The repeat schedule could not be saved.");
        }
    }

    function verifyScheduledLocal(b){
        const ids=currentStopIds();
        const nextGigs=JSON.parse(b.after.gigs),nextHistory=JSON.parse(b.after.history),
            nextLibrary=JSON.parse(b.libraryAfter);
        const gig=nextGigs.find(g=>g.id===b.event.gigId);
        const template=nextLibrary.templates.find(t=>t.templateId===b.event.templateId);
        const property=nextLibrary.properties.find(p=>p.propertyId===template?.propertyId);
        const stop=jobs.find(j=>j.id===gig?.stopId);
        if(!stop||!property||!propertyMatchesStop(property,stop)||
            JSON.stringify(gigContract.normalizeGigList(nextGigs,{validStopIds:ids}))!==b.after.gigs||
            JSON.stringify(routeHistoryContract.normalizeRouteHistory(nextHistory,ids))!==b.after.history)
            throw Error("Scheduled work references changed. Saved work is kept for review.");
        return true;
    }
    function finishScheduledLocal(b){
        verifyScheduledLocal(b);
        const gate=root.FMRLocalWorkWriterGate,ids=currentStopIds();
        const nextGigs=JSON.parse(b.after.gigs),nextHistory=JSON.parse(b.after.history),
            nextLibrary=JSON.parse(b.libraryAfter);
        gate.finishCompound(b,{
            gigs:()=>persistManualGigs(nextGigs),
            history:()=>{routeHistory=writeRouteHistory(localStorage,routeHistoryContract.markRestoreReplacement(nextHistory),ids);},
            library:()=>persistManualWork(nextLibrary)
        });
        // Refresh all in-memory owners even if a preceding invocation had
        // already written one of these exact values before interruption.
        manualGigs=readSyncGigs();
        manualWorkLibrary=readManualWork(localStorage);
        routeHistory=routeHistoryContract.readRouteHistory(localStorage,ids);
        if(b.localOnly)gate.clearBoundary(b);
        refreshActiveRouteFromHistory();
    }

    async function addScheduledWorkToRoute(templateId) {
        const gate=root.FMRLocalWorkWriterGate;
        if(gate?.readBoundary()?.kind==="compound-scheduled"){
            alert("A scheduled work save is interrupted. Finish route synchronization or reopen the app before adding another occurrence.");
            return;
        }
        const template = manualWorkLibrary.templates.find(
            (item) => item.templateId === templateId,
        );
        const property = manualWorkLibrary.properties.find(
            (item) => item.propertyId === template?.propertyId,
        );
        const state = template ? dueState(template, new Date()) : null;
        if (!template || !property || property.archived || !state) return;
        if (state.code === "upcoming") return;

        if (gigMutationBusy) return;
        if(gate&&(!gate.canWrite()||manualWorkSyncPromise)){
            alert("Finish the current work or library save before adding scheduled work.");
            return;
        }
        gigMutationBusy = true;
        let routeCommitted=false;
        try {
            let stop = jobs.find(job=>propertyMatchesStop(property,job));
            if(!stop){
                const restored=restoreLibraryPropertiesToStops({...manualWorkLibrary,properties:[property],templates:[]},jobs);
                const candidate=restored.stops.find(job=>propertyMatchesStop(property,job));
                if(candidate){
                    if(root.FMRSharedAddressControls?.active)stop=await root.FMRSharedAddressControls.ensureLibraryStop(candidate);
                    else{await saveLibraryStops(restored.stops);stop=jobs.find(job=>propertyMatchesStop(property,job));}
                }
            }
            if (!stop) {
                throw new Error("The scheduled property could not be restored as a saved address.");
            }

            const now=new Date();
            if(gate&&(manualWorkSyncPromise||!gate.canWrite()||
                JSON.stringify(manualWorkLibrary.templates.find(t=>t.templateId===templateId))!==JSON.stringify(template)||
                JSON.stringify(manualWorkLibrary.properties.find(p=>p.propertyId===property.propertyId))!==JSON.stringify(property)||
                JSON.stringify(readManualWork(localStorage))!==JSON.stringify(manualWorkLibrary)||
                JSON.stringify(readSyncGigs())!==JSON.stringify(manualGigs)||
                JSON.stringify(routeHistoryContract.readRouteHistory(localStorage))!==JSON.stringify(routeHistory)))
                throw Error("Scheduled work or saved route changed during preparation. Review and retry.");
            const gig = createGig(
                {
                    stopId: stop.id,
                    source: template.source,
                    workOrderId: "",
                    expectedPay: template.expectedPay,
                    notes: template.notes,
                    routeIncluded: true,
                    dueDate: template.nextDueDate,
                    completedDate: null,
                },
                { validStopIds: currentStopIds(),now:now.toISOString() },
            );
            if(gate){
                const ids=currentStopIds(),at=now.toISOString(),date=localCalendarDate(now);
                const nextLibrary=advanceTemplateDue(manualWorkLibrary, template.templateId,date,{now:at});
                const history=routeHistoryContract.prepareRouteHistoryWrite(localStorage,
                    setGigRouteMembership(routeHistory,gig,true,ids),ids,{timestamp:at});
                const b=gate.prepareScheduled(JSON.stringify(gigContract.normalizeGigList([...manualGigs,gig],{validStopIds:ids})),
                    JSON.stringify(history),JSON.stringify(nextLibrary),
                    {kind:"route",action:"scheduled-gig",templateId,gigId:gig.id,at,date});
                finishScheduledLocal(b);
                // Capture only after all three local owners committed. The
                // permanent library retains its own governed remote writer.
                gigMutationBusy=false;
                if(!b.localOnly)await root.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"scheduled-gig"});
                gigMutationBusy=true;
            }else{
                persistManualGigs([...manualGigs, gig]);
                changeGigRouteMembership(gig, true);
                persistManualWork(
                    advanceTemplateDue(manualWorkLibrary, template.templateId, now),
                );
                routeCommitted=true;
            }

            const advanced = manualWorkLibrary.templates.find(
                (item) => item.templateId === template.templateId,
            );
            renderManualGigsList();
            renderManualWorkList();
            renderHomeDueSummary();
            renderJobsList();
            renderRouteList();
            setManualWorkStatus(
                `${template.source} scheduled work added to both saved routes as a new manual gig. Next due ${advanced?.nextDueDate || "date saved"}. Saving the advanced schedule to Google Drive…`,
            );
            if(gate?.readBoundary()?.kind==="compound-scheduled"){
                setManualWorkStatus("Scheduled work and the next due date are saved on this device. Finish route synchronization before Sync Properties.");
                return;
            }
            const result = await syncManualWorkLibrary(
                `Scheduled work added to the route. Next due ${advanced?.nextDueDate || "date saved"}.`,
            );
            if (!result.saved) {
                setManualWorkStatus(
                    `Scheduled work was added to the route and the next due date is saved on this device, but Google Drive did not save the advanced schedule. Tap Sync Properties to retry.`,
                );
            }
        } catch (error) {
            alert(error?.message || "The scheduled work could not be added to the route.");
        } finally {
            gigMutationBusy = false;
            if(routeCommitted){ try { root.FMRActiveRouteOwnerEvents?.notify?.({kind:"route",action:"scheduled-gig"}); } catch { /* keep committed local work */ } }
        }
    }

    async function setArchived(propertyId, archived) {
        const property = manualWorkLibrary.properties.find(
            (item) => item.propertyId === propertyId,
        );
        if (!property) return;

        const stop = jobs.find((job) => propertyMatchesStop(property, job));
        if (archived && stop && attachedGigCount(stop.id) > 0) {
            alert(
                "This property still has a manual gig. Delete the gig occurrence first; the property itself will still be kept in the Manual Work Library.",
            );
            return;
        }

        if (
            archived &&
            !confirm(
                `Archive ${property.address}? It will stay recoverable in Google Drive and will not be permanently deleted.`,
            )
        ) {
            return;
        }

        persistManualWork(
            setPropertyArchived(
                manualWorkLibrary,
                propertyId,
                archived,
                new Date(),
            ),
        );

        if (editingSchedulePropertyId === propertyId) {
            editingSchedulePropertyId = null;
        }

        // Restore means restore the library property, not every saved address.

        renderManualWorkList();
        renderHomeDueSummary();
        renderJobsList();
        setManualWorkStatus(
            archived
                ? "Property archived locally. Saving archive state to Google Drive…"
                : "Property restored locally. Saving restore state to Google Drive…",
        );
        await syncManualWorkLibrary(
            archived
                ? "Property archived and kept in the permanent Manual Work Library."
                : "Property restored from the permanent Manual Work Library.",
        );
    }

    function renderManualWorkList() {
        const list = document.getElementById("manualWorkList");
        if (!list) return;
        list.innerHTML = "";

        if (manualWorkLibrary.properties.length === 0) {
            const li = document.createElement("li");
            li.textContent = "No permanent manual properties yet.";
            list.appendChild(li);
            return;
        }

        if (editingSchedulePropertyId) {
            const editingProperty = manualWorkLibrary.properties.find(
                (property) => property.propertyId === editingSchedulePropertyId,
            );
            if (editingProperty && !editingProperty.archived) {
                list.appendChild(createScheduleEditor(editingProperty));
            }
        }

        for (const property of manualWorkLibrary.properties) {
            const li = document.createElement("li");
            li.dataset.propertyId = property.propertyId;
            li.dataset.archived = property.archived ? "true" : "false";

            const label = document.createElement("span");
            label.textContent = property.archived
                ? `Archived — ${property.address}`
                : property.address;

            const action = document.createElement("button");
            action.type = "button";
            action.style.width = "auto";
            action.textContent = property.archived ? "Restore" : "Archive";
            action.addEventListener("click", () => {
                void setArchived(property.propertyId, !property.archived);
            });

            li.appendChild(label);
            li.appendChild(document.createTextNode(" "));
            li.appendChild(action);

            if (!property.archived) {
                const template = templateForProperty(
                    manualWorkLibrary,
                    property.propertyId,
                );
                const schedule = document.createElement("button");
                schedule.type = "button";
                schedule.style.width = "auto";
                schedule.textContent = template ? "Edit Schedule" : "Schedule Repeat Job";
                schedule.addEventListener("click", () =>
                    startScheduleEdit(property.propertyId),
                );
                li.appendChild(document.createTextNode(" "));
                li.appendChild(schedule);

                if (template) {
                    const detail = document.createElement("div");
                    detail.className = "manualScheduleDetail tiny";
                    detail.textContent = scheduleSummary(template);
                    li.appendChild(detail);
                    const state = dueState(template, new Date());
                    if (state && state.code !== "upcoming") {
                        const add = document.createElement("button");
                        add.type = "button";
                        add.className = "btn btnSmall manualScheduleAdd";
                        add.textContent = "Add to Route";
                        add.addEventListener("click", () => {
                            void addScheduledWorkToRoute(template.templateId);
                        });
                        li.appendChild(add);
                    }
                }
            }

            list.appendChild(li);
        }
    }

    async function submitManualGig(event) {
        event.preventDefault();

        const address = normalizeAddress(
            document.getElementById("gigAddress")?.value,
        );
        const source = document.getElementById("gigSource")?.value || "OTHER";
        const workOrderId =
            document.getElementById("gigWorkOrderId")?.value || "";
        const expectedPay =
            document.getElementById("gigExpectedPay")?.value || "";
        const notes = document.getElementById("gigNotes")?.value || "";
        const dueDate = document.getElementById("gigDueDate")?.value || "";
        const completedDate =
            document.getElementById("gigCompletedDate")?.value || "";

        if (!address) {
            alert("Address is required.");
            return;
        }

        if (gigMutationBusy) return;
        gigMutationBusy = true;
        let committedGigEvent=null, committedBeforeHistory=null;
        try {
            const stop = await findOrCreateStop(address);
            const previous = editingGigId
                ? manualGigs.find((gig) => gig.id === editingGigId) || null
                : null;

            let nextGig;
            if (previous) {
                const nextGigs = applyGigEdit(
                    manualGigs,
                    previous.id,
                    {
                        stopId: stop.id,
                        source,
                        workOrderId,
                        expectedPay,
                        notes,
                        routeIncluded: previous.routeIncluded,
                        dueDate,
                        completedDate,
                    },
                    { validStopIds: currentStopIds() },
                );
                nextGig = nextGigs.find((gig) => gig.id === previous.id);

                if(root.FMRLocalWorkWriterGate&&selectedWithoutRouteReference(previous)){
                    // Address edits preserve the selection preference without
                    // manufacturing route membership or touching route history.
                    persistManualGigs(nextGigs,{kind:"gig",action:"edit",before:previous,after:nextGig});
                }else if(root.FMRActiveRouteOwnerEvents&&previous.routeIncluded&&previous.stopId!==nextGig.stopId){
                    const priorHistory=routeHistoryContract.readRouteHistory(localStorage,currentStopIds());
                    const movedHistory=root.FMRRouteHistory.prepareRoutedGigMove(
                        priorHistory,previous,nextGig,{validIds:currentStopIds()});
                    committedBeforeHistory=JSON.parse(JSON.stringify(priorHistory));
                    commitCompoundGig(nextGigs,movedHistory,{kind:"gig",action:"edit",
                        before:previous,after:nextGig,beforeHistory:committedBeforeHistory});
                }else{
                if (
                    previous.routeIncluded &&
                    (previous.stopId !== nextGig.stopId || !nextGig.routeIncluded)
                ) {
                    changeGigRouteMembership(previous, false);
                }
                persistManualGigs(nextGigs,previous.stopId===nextGig.stopId||
                    !previous.routeIncluded&&!nextGig.routeIncluded?
                    {kind:"gig",action:"edit",before:previous,after:nextGig}:null);
                if (
                    nextGig.routeIncluded &&
                    (!previous.routeIncluded || previous.stopId !== nextGig.stopId)
                ) {
                    changeGigRouteMembership(nextGig, true);
                }
                }
            } else {
                nextGig = createGig(
                    {
                        stopId: stop.id,
                        source,
                        workOrderId,
                        expectedPay,
                        notes,
                        routeIncluded: false,
                        dueDate,
                        completedDate,
                    },
                    { validStopIds: currentStopIds() },
                );
                persistManualGigs([...manualGigs, nextGig],
                    {kind:"gig",action:"create",before:null,after:nextGig});
                if (nextGig.routeIncluded) {
                    changeGigRouteMembership(nextGig, true);
                }
            }

            committedGigEvent={
                action:previous?"edit":"create",
                before:previous,after:nextGig
            };
            resetGigForm();
            renderManualGigsList();
            renderJobsList();
            renderRouteList();
            await savePropertyPermanently(stopForGig(nextGig) || stop);
        } catch (error) {
            alert(error?.message || "The manual job could not be saved.");
        } finally {
            gigMutationBusy = false;
            if(committedGigEvent){
                const {action,before,after}=committedGigEvent;
                notifyGigCommit(action,before,after,committedBeforeHistory);
            }
        }
    }

    function deriveStopRemap(beforeJobs) {
        const currentById = new Set(jobs.map((job) => job.id));
        const current = jobs.slice();
        const replacements = {};

        for (const gig of manualGigs) {
            if (currentById.has(gig.stopId)) continue;
            const oldStop = beforeJobs.find((job) => job.id === gig.stopId);
            if (!oldStop) continue;
            const oldKey = addressKey(oldStop.address);

            const matches = current.filter((job) => {
                if (job.addressKey === oldKey) return true;
                return (job.addressAliases || []).some(
                    (alias) => addressKey(alias) === oldKey,
                );
            });
            if (matches.length === 1) {
                replacements[gig.stopId] = matches[0].id;
            }
        }

        return replacements;
    }

    function remapGigsAfterAddressSubmit() {
        if (!Array.isArray(beforeAddressSubmitJobs)) return;
        const previousJobs = beforeAddressSubmitJobs;
        const replacements = deriveStopRemap(previousJobs);
        if (Object.keys(replacements).length > 0) {
            persistManualGigs(
                remapGigStopIds(manualGigs, replacements, currentStopIds()),
            );
        }

        const beforeLibrary = JSON.stringify(manualWorkLibrary);
        captureEditedProperties(previousJobs);
        beforeAddressSubmitJobs = null;
        renderManualGigsList();
        renderManualWorkList();
        renderHomeDueSummary();

        if (JSON.stringify(manualWorkLibrary) !== beforeLibrary) {
            setManualWorkStatus(
                "Manual property changed. Saving the updated property permanently…",
            );
            void syncManualWorkLibrary(
                "Updated manual property saved permanently in Google Drive.",
            );
        }
    }

    function activePropertyForStop(stop) {
        const property = findPropertyForStop(manualWorkLibrary, stop);
        return property && !property.archived ? property : null;
    }

    function guardIndividualAddressDelete(event) {
        if (root.FMRSharedAddressControls?.active) return; // guided owner checks every row
        const button = event.target?.closest?.("button");
        if (!button || button.textContent.trim() !== "Delete") return;
        const li = button.closest("li");
        const list = document.getElementById("jobList");
        if (!li || !list) return;
        const index = Array.from(list.children).indexOf(li);
        if (index < 0) return;
        const job = getFilteredJobs()[index];
        const count = attachedGigCount(job?.id);
        if (count > 0) {
            event.preventDefault();
            event.stopImmediatePropagation();
            alert(
                `This address has ${count} manual gig${count === 1 ? "" : "s"}. Delete the manual gig${count === 1 ? "" : "s"} first.`,
            );
            return;
        }


    }

    function guardSelectionDelete(event) {
        const button = event.target?.closest?.("button");
        if (!button) return;
        const buttonText = button.textContent.trim();

        if (buttonText === "Delete All Addresses") {
            if(root.FMRSharedAddressControls?.active)return;
            if (manualGigs.length > 0) {
                event.preventDefault();
                event.stopImmediatePropagation();
                alert(
                    "Resolve attached manual gigs before using Delete All Addresses.",
                );
            }
            return;
        }

        if (buttonText !== "Delete" || root.FMRSharedAddressControls?.active) return;
        const gigBlocked = routeIds.filter((stopId) => attachedGigCount(stopId) > 0);
        if(gigBlocked.length===0)return;

        event.preventDefault();
        event.stopImmediatePropagation();
        alert(
            "One or more selected addresses have attached manual gigs. Resolve those occurrences first.",
        );
    }

    function reapplyIncludedGigsAfterWorkbookStart() {
        if (!pendingStartWasAvailable) return;
        pendingStartWasAvailable = false;
        if (routeHistory.pending?.routeIds.length) return;
        // Configured app owner already committed the combined workbook
        // and selected-gig route. Never write or notify a second time.
        if(root.FMRLocalWorkWriterGate)return;

        let nextHistory = routeHistory;
        let includedCount = 0;
        for (const gig of manualGigs) {
            if (!gig.routeIncluded) continue;
            nextHistory = setGigRouteMembership(
                nextHistory,
                gig,
                true,
                currentStopIds(),
            );
            includedCount += 1;
        }
        if (includedCount > 0) persistRouteHistory(nextHistory);
        try {
            root.FMRActiveRouteOwnerEvents?.notify?.({
                kind: "route",
                action: "workbook-start"
            });
        } catch { /* keep committed local work */ }
    }

    function installBackupRestoreHook() {
        if (typeof restoreRoutes !== "function") return;
        const originalRestoreRoutes = restoreRoutes;
        restoreRoutes = function manualGigAwareRestoreRoutes(routes) {
            const result = originalRestoreRoutes(routes);
            const restoredGigs = backupContract.takeParsedGigsForRestore();
            if (Array.isArray(restoredGigs)) {
                persistManualGigs(restoredGigs);
                captureGigProperties({ touch: false });
                renderManualGigsList();
                renderManualWorkList();
                renderHomeDueSummary();
                const status = document.getElementById("gigStatus");
                if (status) {
                    status.textContent =
                        `Restored ${manualGigs.length} manual gig${manualGigs.length === 1 ? "" : "s"} with the backup.`;
                }
                setManualWorkStatus(
                    "Manual properties and repeat schedules remain in their separate permanent library. Tap Sync Properties if this browser needs the latest Drive copy.",
                );
            }
            return result;
        };
    }

    function initialize() {
        const gate=root.FMRLocalWorkWriterGate;
        const pending=gate?.readBoundary();
        const localCompound=pending?.localOnly===true&&["compound-gig","compound-plan"].includes(pending.kind);
        if(localCompound){
            try{
                if(gate.recoverLocalCompound(currentStopIds())){
                    routeHistory=routeHistoryContract.readRouteHistory(localStorage,currentStopIds());
                    routeIds=routeHistory[activeRouteSlot]?.routeIds.slice()||[];
                }
            }catch(error){
                setManualWorkStatus(error?.message||"Interrupted local work needs review. Saved work is kept.");
            }
        }
        const recovering=gate?.canWrite()===false;
        manualGigs = recovering?readSyncGigs():readGigs(localStorage, currentStopIds());
        if(!recovering&&!localCompound)persistManualGigs(manualGigs);
        manualWorkLibrary = readManualWork(localStorage);
        if(!recovering&&!localCompound)captureGigProperties({ touch: false });
        const scheduled=root.FMRLocalWorkWriterGate?.readBoundary()?.kind==="compound-scheduled";
        if(scheduled){
            try{finishScheduledLocal(root.FMRLocalWorkWriterGate.readBoundary());}
            catch(error){setManualWorkStatus(error?.message||"Interrupted scheduled work needs recovery. Saved work is kept.");}
        }
        installBackupRestoreHook();

        document
            .getElementById("gigForm")
            ?.addEventListener("submit", submitManualGig);
        document.getElementById("cancelGigEdit")?.addEventListener("click", () => {
            resetGigForm();
        });
        document.getElementById("syncManualWork")?.addEventListener("click", () => {
            setManualWorkStatus("Syncing the permanent Manual Work Library…");
            void syncManualWorkLibrary("Manual Work Library is synced with Google Drive.");
        });

        const jobForm = document.getElementById("jobForm");
        jobForm?.addEventListener(
            "submit",
            () => {
                beforeAddressSubmitJobs = jobs.map((job) => ({
                    ...job,
                    addressAliases: (job.addressAliases || []).slice(),
                }));
            },
            true,
        );
        root.FMRSharedAddressSaved = remapGigsAfterAddressSubmit;
        jobForm?.addEventListener("submit", () => {
            if (!root.FMRSharedAddressControls?.active) remapGigsAfterAddressSubmit();
        });

        document
            .getElementById("jobList")
            ?.addEventListener("click", guardIndividualAddressDelete, true);
        document
            .getElementById("fmrSelectionControls")
            ?.addEventListener("click", guardSelectionDelete, true);

        const startNewRoute = document.getElementById("startNewRoute");
        startNewRoute?.addEventListener(
            "click",
            () => {
                pendingStartWasAvailable = Boolean(
                    routeHistory.pending?.routeIds.length,
                );
            },
            true,
        );
        startNewRoute?.addEventListener(
            "click",
            reapplyIncludedGigsAfterWorkbookStart,
        );

        resetGigForm();
        renderManualGigsList();
        renderManualWorkList();
        renderHomeDueSummary();
        if(root.FMRLocalWorkWriterGate?.readBoundary()?.kind==="compound-scheduled"){
            setManualWorkStatus("Scheduled work recovery is kept on this device. Finish route synchronization before another scheduled addition or library sync.");
        }else if (manualWorkLibrary.properties.length > 0) {
            setManualWorkStatus(
                `${manualWorkLibrary.properties.filter((property) => !property.archived).length} active manual propert${manualWorkLibrary.properties.filter((property) => !property.archived).length === 1 ? "y" : "ies"} saved on this device. Sync Properties verifies the permanent Drive copy.`,
            );
        }
    }

    function verifyAddressDeletionGigs(entries) {
        if (gigMutationBusy) throw Error("Finish the current manual gig save before deleting its address.");
        if (!Array.isArray(entries) || !entries.length ||
            new Set(entries.map(entry => entry.stopId)).size !== entries.length)
            throw Error("Invalid reviewed address gig selection.");
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const stored = readGigs(localStorage);
        if (!same(stored, manualGigs))
            throw Error("Manual gigs changed on this device. Review the selected addresses again.");
        for (const entry of entries) {
            if (!Array.isArray(entry.gigs) ||
                !same(stored.filter(gig => gig.stopId === entry.stopId), entry.gigs))
                throw Error("Attached gigs changed during review. Select the address again.");
        }
        return stored;
    }

    function verifyIncomingAddressDeletionGigs(entries) {
        // A busy gig writer must not hold an unrelated address deletion.
        // If none of the removed addresses has an attached occurrence,
        // verify that exact empty membership without writing gig storage.
        // The synchronous projection cannot interleave with a gig write;
        // any later gig creation must still resolve a valid saved stop.
        if (Array.isArray(entries) && entries.length &&
            new Set(entries.map(entry=>entry.stopId)).size===entries.length &&
            entries.every(entry=>Array.isArray(entry.gigs)&&entry.gigs.length===0)) {
            const ids=new Set(entries.map(entry=>entry.stopId));
            const stored=readGigs(localStorage);
            if(stored.some(gig=>ids.has(gig.stopId)) ||
                manualGigs.some(gig=>ids.has(gig.stopId)))
                throw Error("Attached gigs changed during review. Retry shared deletion sync.");
            return stored;
        }
        if (gigMutationBusy || entries.some(entry=>entry.gigs.some(gig=>gig.id===editingGigId)))
            throw Error("Finish or cancel the current manual gig edit before applying shared deletions.");
        return verifyAddressDeletionGigs(entries);
    }

    function removeReviewedAddressGigs(entries) {
        const stored = verifyAddressDeletionGigs(entries);
        const removed = entries.flatMap(entry => entry.gigs);
        const ids = new Set(removed.map(gig => gig.id));
        if (ids.size !== removed.length) throw Error("Duplicate reviewed gig identity.");
        if (!ids.size) return 0;
        const next = stored.filter(gig => !ids.has(gig.id));
        // No valid-stop filtering here: do not discard any unrelated
        // occurrence as a side effect of the selected address deletion.
        manualGigs = writeGigs(localStorage, next);
        if (JSON.stringify(readGigs(localStorage)) !== JSON.stringify(next) ||
            JSON.stringify(manualGigs) !== JSON.stringify(next))
            throw Error("Local manual gig deletion could not be verified.");
        if (ids.has(editingGigId)) resetGigForm();
        renderManualGigsList();
        renderHomeDueSummary();
        return ids.size;
    }

    // Exact local owner adapter for the inactive synchronization journal.
    // No property/template capture or route membership side effects here.
    function readSyncGigs() {
        const raw=localStorage.getItem(gigContract.GIGS_STORAGE_KEY);
        const rows=raw===null?[]:JSON.parse(raw);
        if(!Array.isArray(rows)||JSON.stringify(gigContract.normalizeGigList(rows))!==JSON.stringify(rows))
            throw Error("Invalid saved gig records; keep local work.");
        return rows;
    }
    function canProjectSyncGigs() {
        return !gigMutationBusy&&editingGigId===null&&editingSchedulePropertyId===null&&!manualWorkSyncPromise;
    }
    function applySyncGigs(expected,next) {
        const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
        if(!canProjectSyncGigs()||!equal(readSyncGigs(),expected)||
            !equal(gigContract.normalizeGigList(next,{validStopIds:currentStopIds()}),next))
            throw Error("Saved gigs changed or need review.");
        manualGigs=writeGigs(localStorage,next);
        if(!equal(readSyncGigs(),next))throw Error("Gig projection unconfirmed.");
        renderManualGigsList();renderHomeDueSummary();
    }

    function applySyncScheduledLibrary(before,after){
        const gate=root.FMRLocalWorkWriterGate;
        const b=gate?.readBoundary();
        if(!canProjectSyncGigs()||b?.kind!=="compound-scheduled"||
            b.libraryBefore!==before||b.libraryAfter!==after||
            localStorage.getItem(manualWorkContract.MANUAL_WORK_STORAGE_KEY)!==before)
            throw Error("Scheduled library changed or needs review.");
        persistManualWork(manualWorkContract.parseManualWorkRecord(after));
        if(localStorage.getItem(manualWorkContract.MANUAL_WORK_STORAGE_KEY)!==after)
            throw Error("Scheduled library recovery unconfirmed.");
        renderManualWorkList();renderHomeDueSummary();
    }

    root.FMRManualGigs = Object.freeze({
        readSyncGigs,canProjectSyncGigs,applySyncGigs,verifyScheduledLocal,applySyncScheduledLibrary,
        verifyAddressDeletionGigs,
        verifyIncomingAddressDeletionGigs,
        removeReviewedAddressGigs,

        list() {
            return manualGigs.map((gig) => ({ ...gig }));
        },
        listProperties() {
            return manualWorkLibrary.properties.map((property) => ({
                ...property,
                addressAliases: (property.addressAliases || []).slice(),
            }));
        },
        listSchedules() {
            return manualWorkLibrary.templates.map((template) => ({ ...template }));
        },
        render: renderManualGigsList,
        async reviewSharedLibrary() {
            const api=root.FMRPermanentRecords;
            if (!api) throw Error("Shared library connection unavailable.");
            const local=readManualWork(localStorage);
            const remote=await api.read("manualWork",parseManualWorkRecord);
            const {conflicts,differences}=manualWorkContract.reviewSharedLibraryIdentity(local,remote.record);
            return {local,remote,conflicts,differences};
        },
        async adoptReviewedLibrary(review) {
            const api=root.FMRPermanentRecords;
            if(!api||!review||review.conflicts.length)throw Error("Library consolidation needs review.");
            const fresh=await api.read("manualWork",parseManualWorkRecord);
            if(fresh.digest!==review.remote.digest||
                JSON.stringify(readManualWork(localStorage))!==JSON.stringify(review.local))
                throw Error("Library changed since review. Retry the shared setup.");
            // Approved first-use adoption only. Do not upload or change local gigs,
            // route membership or gig IDs. The reviewed canonical property IDs
            // and exact template identities come from the governed record.
            persistManualWork(fresh.record);
            if(JSON.stringify(readManualWork(localStorage))!==JSON.stringify(fresh.record))
                throw Error("Reviewed library could not be saved on this device.");
            localStorage.setItem("fmr_manual_work_observed_v1",JSON.stringify(fresh.record));
            if(localStorage.getItem("fmr_manual_work_observed_v1")!==JSON.stringify(fresh.record))
                throw Error("Reviewed library baseline could not be saved.");
            renderManualWorkList();renderHomeDueSummary();
            return true;
        },
        canAutoRefresh() { return editingSchedulePropertyId === null && editingGigId === null && !manualWorkSyncPromise; },
        syncManualWork(options) {
            return syncManualWorkLibrary(
                "Manual Work Library is synced with Google Drive.", options,
            );
        },
    });

    if (root.FMRStartup) root.FMRStartup.onReady(initialize);
    else document.addEventListener("DOMContentLoaded", initialize, { once: true });
})(typeof globalThis !== "undefined" ? globalThis : this);
