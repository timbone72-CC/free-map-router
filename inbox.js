(function attachFreeMapRouterInbox(root, factory) {
    const contract =
        typeof module === "object" && module.exports
            ? require("./contract.js")
            : root?.FMRContract;
    const inbox = factory(contract);

    if (typeof module === "object" && module.exports) {
        module.exports = inbox;
    }

    if (root) {
        root.FMRInbox = inbox;
    }
})(
    typeof globalThis !== "undefined" ? globalThis : this,
    function buildInbox(contract) {
        "use strict";

        const INBOX_APP = "free-map-router";
        const INBOX_VERSION = 1;
        const INBOX_SOURCE = "InspectorADE Repeat Job Predictor - LIVE";

        if (!contract) {
            throw new Error("Free Map Router contract failed to load.");
        }

        const {
            addressKey,
            normalizeAddress,
            normalizeStop,
            normalizeStopList,
        } = contract;

        function addUnique(values, value) {
            if (value && !values.includes(value)) values.push(value);
        }

        function normalizeOrderIds(values) {
            const result = [];
            for (const value of Array.isArray(values) ? values : []) {
                addUnique(result, String(value ?? "").trim());
            }
            return result;
        }

        function normalizedExpectedPay(raw) {
            const hasPay = Object.hasOwn(raw || {}, "expectedPay");
            const hasComplete = Object.hasOwn(
                raw || {},
                "expectedPayComplete",
            );
            if (!hasPay && !hasComplete) return null;
            if (!hasPay || !hasComplete) {
                throw new Error(
                    "The workbook address inbox has incomplete expected-pay metadata.",
                );
            }

            const expectedPay = Number(raw.expectedPay);
            if (!Number.isFinite(expectedPay) || expectedPay < 0) {
                throw new Error(
                    "The workbook address inbox has invalid expected-pay metadata.",
                );
            }
            if (typeof raw.expectedPayComplete !== "boolean") {
                throw new Error(
                    "The workbook address inbox has invalid expected-pay completeness metadata.",
                );
            }

            return {
                expectedPay:
                    Math.round((expectedPay + Number.EPSILON) * 100) / 100,
                expectedPayComplete: raw.expectedPayComplete,
            };
        }

        function mergeExpectedPay(left, right) {
            if (!left && !right) return null;
            if (!left) return { ...right };
            if (!right) return { ...left };
            return {
                expectedPay:
                    Math.round(
                        (((left.expectedPay || 0) +
                            (right.expectedPay || 0) +
                            Number.EPSILON) *
                            100),
                    ) / 100,
                expectedPayComplete: Boolean(
                    left.expectedPayComplete && right.expectedPayComplete,
                ),
            };
        }

        function originalAliases(raw) {
            const addresses = [];
            const keys = [];
            const candidates = [
                ...(Array.isArray(raw?.originalAddresses)
                    ? raw.originalAddresses
                    : []),
                raw?.originalAddress,
            ];

            for (const candidate of candidates) {
                const address = normalizeAddress(candidate);
                if (!address) continue;
                addUnique(addresses, address);
                addUnique(keys, addressKey(address));
            }

            return { addresses, keys };
        }

        function normalizeInboxAddresses(entries) {
            const result = [];
            const indexByAddress = new Map();

            for (const raw of Array.isArray(entries) ? entries : []) {
                const aliases = originalAliases(raw);
                const normalizedStop = normalizeStop({...raw,addressAliases:[
                    ...(raw?.addressAliases||[]),...aliases.addresses,
                ]});
                if (!normalizedStop) continue;
                const pay = normalizedExpectedPay(raw);
                const stop = {
                    ...normalizedStop,
                    orderIds: normalizeOrderIds(raw?.orderIds),
                    ...(pay || {}),
                };

                const index = indexByAddress.get(stop.addressKey);

                if (index === undefined) {
                    indexByAddress.set(stop.addressKey, result.length);
                    result.push({
                        ...stop,
                        originalAddresses: aliases.addresses,
                        originalAddressKeys: aliases.keys,
                    });
                    continue;
                }

                const existing = result[index];
                const merged = normalizeStopList([existing, stop])[0];
                const orderIds = [...(existing.orderIds || [])];
                const originalAddresses = [
                    ...(existing.originalAddresses || []),
                ];
                const originalAddressKeys = [
                    ...(existing.originalAddressKeys || []),
                ];

                for (const address of aliases.addresses) {
                    addUnique(originalAddresses, address);
                }
                for (const key of aliases.keys) {
                    addUnique(originalAddressKeys, key);
                }
                for (const orderId of stop.orderIds) {
                    addUnique(orderIds, orderId);
                }

                const combinedPay = mergeExpectedPay(
                    normalizedExpectedPay(existing),
                    pay,
                );
                result[index] = {
                    ...merged,
                    orderIds,
                    originalAddresses,
                    originalAddressKeys,
                    ...(combinedPay || {}),
                };
            }

            return result;
        }

        function parseAddressInbox(rawText) {
            let parsed;
            try {
                parsed = JSON.parse(rawText);
            } catch {
                throw new Error("The workbook address inbox contains damaged JSON.");
            }

            if (
                !parsed ||
                parsed.app !== INBOX_APP ||
                parsed.inboxVersion !== INBOX_VERSION ||
                parsed.source !== INBOX_SOURCE ||
                !Array.isArray(parsed.addresses)
            ) {
                throw new Error(
                    "The workbook address inbox has an unexpected structure.",
                );
            }

            // The workbook may provide the chosen route-planning day. An
            // invalid explicit day must never silently become today's date.
            if (Object.hasOwn(parsed, "planningDate")) {
                const value = parsed.planningDate;
                const match = typeof value === "string"
                    ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
                    : null;
                const year = match ? Number(match[1]) : NaN;
                const month = match ? Number(match[2]) : NaN;
                const day = match ? Number(match[3]) : NaN;
                const date = match ? new Date(Date.UTC(year, month - 1, day)) : null;
                if (
                    !date ||
                    date.getUTCFullYear() !== year ||
                    date.getUTCMonth() !== month - 1 ||
                    date.getUTCDate() !== day
                ) {
                    throw new Error("The workbook address inbox has an invalid planning date.");
                }
            }

            const updatedAt = parsed.updatedAt
                ? new Date(parsed.updatedAt)
                : null;
            if (
                (updatedAt && Number.isNaN(updatedAt.getTime())) ||
                (parsed.addresses.length > 0 && !updatedAt)
            ) {
                throw new Error(
                    "The workbook address inbox is missing a valid export time.",
                );
            }

            if (Object.hasOwn(parsed, "routeAddition")) validateRouteAddition(parsed, updatedAt);

            return {
                ...parsed,
                updatedAt: updatedAt ? updatedAt.toISOString() : null,
                addresses: normalizeInboxAddresses(parsed.addresses),
            };
        }

        // The exporter retains the full inbox for the unchanged workbook
        // route-order return. Each explicit addition has its own export
        // boundary; only unaccepted added rows are eligible for insertion.
        function validateRouteAddition(parsed, updatedAt) {
            const addition = parsed.routeAddition;
            const validTime = value => typeof value === "string" &&
                Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
            const validId = value => typeof value === "string" && value.length > 0 && value === value.trim();
            const invalid = () => { throw new Error("The workbook inbox contains invalid added-job information."); };
            if (!addition || !validTime(addition.baseUpdatedAt) || !updatedAt ||
                !Array.isArray(addition.batches) || !addition.batches.length) invalid();
            let time = addition.baseUpdatedAt;
            const marked = new Set();
            const resends = new Set();
            const sourceIds = new Set(parsed.addresses.flatMap(row => row?.orderIds || []));
            for (const batch of addition.batches) {
                if (!batch || !validTime(batch.sourceUpdatedAt) || batch.sourceUpdatedAt <= time ||
                    !Array.isArray(batch.orderIds) || !batch.orderIds.length ||
                    new Set(batch.orderIds).size !== batch.orderIds.length) invalid();
                const repeated = new Set();
                if (Object.hasOwn(batch, "resendAddresses")) {
                    if (!Array.isArray(batch.resendAddresses) || !batch.resendAddresses.length) invalid();
                    for (const row of batch.resendAddresses) {
                        const ids = row?.orderIds;
                        if (!Array.isArray(ids) || ids.length !== 1 || !validId(ids[0]) ||
                            !batch.orderIds.includes(ids[0]) || !sourceIds.has(ids[0]) ||
                            repeated.has(ids[0]) || !normalizeStop(row)) invalid();
                        repeated.add(ids[0]);
                        resends.add(ids[0]);
                    }
                }
                for (const id of batch.orderIds) {
                    if (!validId(id) || !sourceIds.has(id)) invalid();
                    if (repeated.has(id)) continue;
                    if (marked.has(id) || resends.has(id)) invalid();
                    marked.add(id);
                }
                time = batch.sourceUpdatedAt;
            }
            if (time !== updatedAt.toISOString()) invalid();
            const seen = new Set(), tracked = new Set([...marked, ...resends]);
            for (const row of parsed.addresses) {
                const ids = Array.isArray(row?.orderIds) ? row.orderIds : [];
                if (!ids.some(id => tracked.has(id))) continue;
                if (!normalizeStop(row) || (ids.some(id => marked.has(id)) &&
                    !ids.every(id => marked.has(id)))) invalid();
                for (const id of ids) {
                    if (!tracked.has(id)) continue;
                    if (seen.has(id)) invalid();
                    seen.add(id);
                }
            }
            if (seen.size !== tracked.size) invalid();
        }

        function selectWorkbookAddition(rawText, inbox, activeSource, pendingIds = [], knownIds = []) {
            const addition = inbox.routeAddition;
            const times = [addition.baseUpdatedAt, ...addition.batches.map(batch => batch.sourceUpdatedAt)];
            const index = times.indexOf(activeSource);
            if (index < 0) throw new Error("These added jobs belong to a different workbook route. Existing route kept.");
            const known = new Set(knownIds);
            const allAdded = new Set(addition.batches.flatMap(batch => batch.orderIds));
            const wanted = new Set([...pendingIds.filter(id => allAdded.has(id)),
                ...addition.batches.slice(index).flatMap(batch => batch.orderIds)].filter(id => !known.has(id)));
            const rawRows = JSON.parse(rawText).addresses;
            const sourceIds = new Set(rawRows.flatMap(row => Array.isArray(row?.orderIds) ? row.orderIds : []));
            if ([...known].some(id => !sourceIds.has(id))) {
                throw new Error("The workbook addition is missing current route work. Existing route kept.");
            }
            // A resend supplies exact single-job data, even when the historical
            // row grouped several assignments at one address. Never count both.
            const resendRows = new Map();
            for (const batch of addition.batches) {
                for (const row of batch.resendAddresses || []) {
                    resendRows.set(row.orderIds[0], row);
                }
            }
            const rows = [];
            for (const row of rawRows) {
                const ids = Array.isArray(row?.orderIds) ? row.orderIds : [];
                const selected = ids.filter(id => wanted.has(id));
                if (!selected.length) continue;
                if (selected.length === ids.length && selected.some(id => !resendRows.has(id))) {
                    rows.push(row);
                    for (const id of selected) wanted.delete(id);
                } else if (selected.some(id => !resendRows.has(id))) {
                    throw new Error("The added jobs overlap with previously assigned work. Existing route kept.");
                }
            }
            for (const id of wanted) {
                const row = resendRows.get(id);
                if (!row) throw new Error("The added jobs overlap with previously assigned work. Existing route kept.");
                rows.push(row);
            }
            return { ...inbox, addresses: normalizeInboxAddresses(rows) };
        }

        function isAddressInboxExportedToday(inbox, now = new Date()) {
            const updatedAt = inbox?.updatedAt
                ? new Date(inbox.updatedAt)
                : null;
            const currentDate = now instanceof Date ? now : new Date(now);

            if (
                !updatedAt ||
                Number.isNaN(updatedAt.getTime()) ||
                Number.isNaN(currentDate.getTime())
            ) {
                return false;
            }

            return (
                updatedAt.getFullYear() === currentDate.getFullYear() &&
                updatedAt.getMonth() === currentDate.getMonth() &&
                updatedAt.getDate() === currentDate.getDate()
            );
        }

        function formatInboxImportStatus(
            inbox,
            importedCount,
            formatDate = (date) => date.toLocaleString(),
        ) {
            const jobCount = Array.isArray(inbox?.addresses)
                ? inbox.addresses.length
                : 0;
            const source = inbox?.source || "Unknown source";
            const updated = inbox?.updatedAt
                ? formatDate(new Date(inbox.updatedAt))
                : "not yet exported";

            if (jobCount === 0) {
                return (
                    `Inbox ready — 0 jobs. Source: ${source}. ` +
                    `Updated: ${updated}. Import status: no jobs to import.`
                );
            }

            return (
                `Import successful — ${importedCount} of ${jobCount} job${jobCount === 1 ? "" : "s"}. ` +
                `Source: ${source}. Updated: ${updated}.`
            );
        }

        function applyAddressInbox(existingStops, inbox) {
            const savedStops = normalizeStopList(existingStops);
            const incomingStops = normalizeInboxAddresses(inbox?.addresses);
            const migrationByOriginalKey = new Map();

            for (const incoming of incomingStops) {
                for (const originalAddressKey of
                    incoming.originalAddressKeys || []) {
                    if (
                        originalAddressKey &&
                        originalAddressKey !== incoming.addressKey
                    ) {
                        migrationByOriginalKey.set(
                            originalAddressKey,
                            incoming,
                        );
                    }
                }
            }

            const migratedSavedStops = savedStops.map((stop) => {
                const incoming = migrationByOriginalKey.get(stop.addressKey);
                if (!incoming) return stop;

                return normalizeStop({
                    ...stop,
                    address: incoming.address,
                    addressAliases: [
                        ...(stop.addressAliases || []),
                        stop.address,
                    ],
                    source: incoming.source || stop.source,
                });
            });

            const savedAliasOwnerByKey = new Map();
            const ambiguousSavedAliases = new Set();
            for (const stop of migratedSavedStops) {
                for (const alias of stop.addressAliases || []) {
                    const aliasKey = addressKey(alias);
                    const currentOwner = savedAliasOwnerByKey.get(aliasKey);
                    if (currentOwner && currentOwner.id !== stop.id) {
                        ambiguousSavedAliases.add(aliasKey);
                        savedAliasOwnerByKey.delete(aliasKey);
                    } else if (!ambiguousSavedAliases.has(aliasKey)) {
                        savedAliasOwnerByKey.set(aliasKey, stop);
                    }
                }
            }

            const resolvedIncomingStops = incomingStops.map((incoming) => {
                const aliasOwner = savedAliasOwnerByKey.get(
                    incoming.addressKey,
                );
                if (!aliasOwner) return incoming;

                const pay = normalizedExpectedPay(incoming);
                return {
                    ...aliasOwner,
                    source: incoming.source || aliasOwner.source,
                    orderIds: incoming.orderIds.slice(),
                    originalAddresses: [
                        ...(incoming.originalAddresses || []),
                    ],
                    originalAddressKeys: [
                        ...(incoming.originalAddressKeys || []),
                    ],
                    ...(pay || {}),
                };
            });
            const stops = normalizeStopList([
                ...migratedSavedStops,
                ...resolvedIncomingStops,
            ]);
            const idByAddress = new Map(
                stops.map((stop) => [stop.addressKey, stop.id]),
            );
            const routeIds = [];
            const orderIdsByStopId = {};
            const workbookPayByStopId = {};
            const selected = new Set();

            for (const stop of resolvedIncomingStops) {
                const id = idByAddress.get(addressKey(stop.address));
                if (!id) continue;
                if (!selected.has(id)) {
                    selected.add(id);
                    routeIds.push(id);
                }
                if (stop.orderIds.length > 0) {
                    const combinedOrderIds = orderIdsByStopId[id] || [];
                    for (const orderId of stop.orderIds) {
                        addUnique(combinedOrderIds, orderId);
                    }
                    orderIdsByStopId[id] = combinedOrderIds;
                }

                const pay = normalizedExpectedPay(stop);
                if (pay) {
                    workbookPayByStopId[id] = mergeExpectedPay(
                        workbookPayByStopId[id] || null,
                        pay,
                    );
                }
            }

            return {
                stops,
                routeIds,
                orderIdsByStopId,
                workbookPayByStopId,
                importedCount: routeIds.length,
            };
        }

        return Object.freeze({
            INBOX_APP,
            INBOX_SOURCE,
            INBOX_VERSION,
            applyAddressInbox,
            formatInboxImportStatus,
            isAddressInboxExportedToday,
            normalizeInboxAddresses,
            parseAddressInbox,
            selectWorkbookAddition,
        });
    },
);
