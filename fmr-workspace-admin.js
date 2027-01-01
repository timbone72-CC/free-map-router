(function attachWorkspaceAdmin(root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FMRWorkspaceAdmin = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildWorkspaceAdmin() {
    "use strict";
    const categories = [["addresses", "Addresses"], ["pins", "Map pins"], ["corrections", "Address corrections"],
        ["streetRules", "Street corrections"], ["propertyNotes", "Property notes"], ["manualWork", "Manual work"],
        ["recurringSchedules", "Recurring schedules"], ["expectedPay", "Expected pay"]];
    const grants = [...categories.flatMap(([key, label]) => [["read:" + key, "View " + label], ["write:" + key, "Edit " + label]]),
        ["export:shared", "Export shared records"], ["workbook:read", "Receive workbook jobs"], ["workbook:send", "Send route order"]];
    const reasons = [["lost", "Lost"], ["stolen", "Stolen"], ["broken", "Broken"], ["reset", "Reset"],
        ["retired", "Retired"], ["other", "Other"]];
    // Explicit mount by connected workspace startup. The server owns all
    // authorization; this panel never infers role from local storage.
    function mountWorkspaceAdmin({ document, container, controller, window } = {}) {
        if (!document || !container || typeof controller?.managementOverview !== "function" ||
            typeof controller?.changeManagement !== "function" || typeof window?.confirm !== "function") throw Error("Admin controls configuration incomplete.");
        let active = true, busy = false, snapshot = null;
        const panel = document.createElement("section"), title = document.createElement("h3"),
            status = document.createElement("p"), content = document.createElement("div"), edit = document.createElement("div");
        title.textContent = "Manage workspace"; status.setAttribute("role", "status");
        panel.className = "panel"; panel.append(title, status, content, edit); container.append(panel);
        function say(value) { if (active) status.textContent = value; }
        function text(parent, tag, value) { const n = document.createElement(tag); n.textContent = value; parent.append(n); return n; }
        function button(parent, title, action) {
            const b = text(parent, "button", title); b.type = "button"; b.className = "btn btnSmall";
            b.disabled = busy; b.addEventListener("click", () => run(action)); return b;
        }
        function select(parent, label, values) {
            const l = text(parent, "label", label + " "), s = document.createElement("select");
            for (const [value, name] of values) { const o = text(s, "option", name); o.value = value; }
            l.append(s); return s;
        }
        async function run(action) {
            if (!active || busy) return;
            busy = true;
            for (const b of panel.querySelectorAll("button")) b.disabled = true;
            try { await action(); }
            catch (e) {
                // Discard old selectors after uncertain or stale mutations.
                snapshot = null; render();
                say(e?.code === "SESSION_REQUIRED" ? "Reconnect this device before managing the workspace." :
                    "Action not confirmed. Refresh the workspace before trying again.");
            } finally {
                busy = false;
                if (active) for (const b of panel.querySelectorAll("button")) b.disabled = false;
            }
        }
        async function refresh() {
            snapshot = null; render();
            const result = await controller.managementOverview();
            if (!active) return;
            snapshot = result; render(); say("Select the device or member you want to manage.");
        }
        async function change(intent, version, description, prepare = false) {
            if (!snapshot || snapshot.version !== version || !window.confirm(description + " Confirm with your passkey?")) return;
            const result = await (prepare ? controller.changeManagement(intent, version, true) : controller.changeManagement(intent, version));
            if (!active) return;
            if (result.invitationPending) {
                say(result.accepted ? "Invitation accepted. Activate the member now." : "Invitation prepared. Ask the target to sign in and accept it.");
            } else if (result.enrollmentPending) {
                snapshot = null; render(); say("Enrollment authorization delivered. The administrator must complete registration on their device.");
            } else {
                await refresh();
                say(result.changed ? "Change saved." : "No change was needed.");
            }
        }
        async function permissions(member) {
            const result = await controller.permissionSettings(member.subject);
            if (!active) return;
            if (!snapshot || result.version !== snapshot.version) { await refresh(); say("Permissions changed. Select the member again."); return; }
            edit.replaceChildren(); text(edit, "h4", "Sharing permissions — " + member.subject);
            function grantEditor(key, label, action) {
                text(edit, "h4", label);
                const fields = grants.map(([grant, name]) => {
                    const l = text(edit, "label", name + " "), c = document.createElement("input");
                    c.type = "checkbox"; c.checked = result[key].includes(grant); l.append(c); return [grant, c];
                });
                button(edit, "Save " + label.toLowerCase(), () => change({ action, targetSubject: member.subject,
                    grants: fields.filter(([, c]) => c.checked).map(([g]) => g) }, result.version,
                    "Change " + label.toLowerCase() + " for " + member.subject + "."));
            }
            grantEditor("grants", "Permissions", "sharing.manage");
            if (snapshot.self.role === "owner" && member.role === "user") grantEditor("ceiling", "Delegation limits", "sharing.setCeiling");
        }
        function render() {
            if (!active) return;
            content.replaceChildren(); edit.replaceChildren();
            button(content, "Refresh workspace", refresh);
            if (!snapshot) return;
            const { self, devices, members, version } = snapshot;
            const owner = self.role === "owner", bySubject = new Map(members.map(m => [m.subject, m]));
            text(content, "h4", "Devices");
            const ordered = [...devices].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
            for (const device of ordered) {
                const row = document.createElement("div"); content.append(row);
                text(row, "p", device.label + " — " + device.status + (device.current ? " (this device)" : "") + " — " + device.subject);
                if (!snapshot.deviceChangesAvailable || device.current || device.status === "revoked" ||
                    bySubject.get(device.subject)?.status !== "active") continue;
                if (device.status === "pending") button(row, "Approve device", () => change({
                    action: "device.approve", deviceId: device.deviceId, reason: "new" }, version, "Approve " + device.label + " for " + device.subject + "."));
                const reason = select(row, "Reason", reasons);
                button(row, "Revoke device", () => change({ action: "device.revoke", deviceId: device.deviceId, reason: reason.value },
                    version, "Revoke " + device.label + " for " + device.subject + "."));
                const replacements = devices.filter(d => d.subject === device.subject && d.status === "pending" && !d.current);
                if (device.status === "approved" && replacements.length) {
                    const replacement = select(row, "Replacement", replacements.map(d => [d.deviceId, d.label]));
                    button(row, "Replace device", () => change({ action: "device.replace", deviceId: device.deviceId,
                        replacementId: replacement.value, reason: reason.value }, version, "Revoke " + device.label +
                        " and approve " + replacements.find(d => d.deviceId === replacement.value)?.label + "."));
                }
            }
            if (owner && snapshot.ownerProductionEnrollment === "authorize") {
                const targets = devices.filter(d => d.subject === self.subject && d.status === "approved" && !d.current);
                if (targets.length) {
                    const target = select(content, "Approved production installation", targets.map(d => [d.deviceId, d.label]));
                    button(content, "Authorize production passkey", () => change({
                        action: "owner.enrollProductionFactor", targetSubject: self.subject, deviceId: target.value,
                    }, version, "Authorize an additional production passkey for " + targets.find(d => d.deviceId === target.value)?.label + ". Existing access is retained."));
                }
            }
            if (owner && snapshot.ownerProductionEnrollment === "finish" && typeof controller.completeAdminEnrollment === "function") {
                button(content, "Refresh Google verification", () => controller.startSignIn());
                button(content, "Complete production passkey enrollment", async () => {
                    if (!window.confirm("Register an additional production passkey without replacing your original passkey?")) return;
                    await controller.completeAdminEnrollment(); await refresh(); say("Production passkey enrolled and verified. Existing owner access retained.");
                });
            }
            text(content, "h4", "Members");
            if (snapshot.invitationAvailable && snapshot.membershipChangesAvailable) {
                const label = text(content, "label", "Verified Google subject of new member ");
                const input = document.createElement("input"); input.type = "text"; input.maxLength = 255; label.append(input);
                const invite = () => ({ action: "member.invite", targetSubject: input.value.trim() });
                button(content, "Prepare invitation", () => change(invite(), version, "Prepare an invitation for " + input.value.trim() + ".", true));
                button(content, "Activate accepted member", () => change(invite(), version, "Activate accepted member " + input.value.trim() + "."));
            }
            if (!owner && snapshot.enrollmentAvailable && typeof controller.completeAdminEnrollment === "function") {
                button(content, "Refresh Google verification", () => controller.startSignIn());
                button(content, "Complete administrator enrollment", async () => {
                    if (!window.confirm("Register your administrator passkey on this device?")) return;
                    await controller.completeAdminEnrollment(); await refresh(); say("Administrator passkey enrolled.");
                });
            }
            for (const member of members) {
                const row = document.createElement("div"); content.append(row);
                text(row, "p", member.subject + " — " + member.role + " — " + member.status);
                if (member.status !== "active" || member.subject === self.subject || member.role === "owner") continue;
                if (owner || member.role === "user") button(row, "Sharing permissions", () => permissions(member));
                if (!snapshot.membershipChangesAvailable) continue;
                if (owner) button(row, member.role === "admin" ? "Make regular user" : "Make administrator", () => change({
                    action: "member.assignRole", targetSubject: member.subject, role: member.role === "admin" ? "user" : "admin" },
                    version, "Change role for " + member.subject + ". Existing administrator factors are retired on role changes."));
                if (owner || member.role === "user") {
                    const reason = select(row, "Reason", [["departure", "Departure"], ["security", "Security"], ["retired", "Retired"], ["other", "Other"]]);
                    button(row, "Revoke membership", () => change({ action: "member.revoke", targetSubject: member.subject, reason: reason.value },
                        version, "Revoke membership and devices for " + member.subject + "."));
                }
                if (owner && member.role === "admin" && snapshot.enrollmentAvailable) {
                    const approved = devices.filter(d => d.subject === member.subject && d.status === "approved");
                    if (approved.length) {
                        const target = select(row, "Enrollment device", approved.map(d => [d.deviceId, d.label]));
                        button(row, "Authorize passkey enrollment", () => change({ action: "admin.enrollFactor",
                            targetSubject: member.subject, deviceId: target.value }, version, "Authorize new administrator passkey for " +
                            member.subject + " on " + approved.find(d => d.deviceId === target.value)?.label + "."));
                    }
                }
            }
        }
        function dispose() { if (!active) return; active = false; snapshot = null; content.replaceChildren(); edit.replaceChildren(); panel.remove(); window.removeEventListener?.("pagehide", dispose); }
        window.addEventListener?.("pagehide", dispose);
        render(); say("Refresh workspace to manage devices or members.");
        return Object.freeze({ dispose });
    }
    return Object.freeze({ mountWorkspaceAdmin });
});
