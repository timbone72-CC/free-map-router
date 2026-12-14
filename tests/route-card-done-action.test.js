"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

class FakeNode {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.dataset = {};
        this.parent = null;
        this.listeners = {};
        this.classList = { add() {} };
    }
    detach(node) {
        if (!node.parent) return;
        node.parent.children = node.parent.children.filter((child) => child !== node);
        node.parent = null;
    }
    appendChild(node) {
        this.detach(node);
        this.children.push(node);
        node.parent = this;
        return node;
    }
    append(...nodes) {
        for (const node of nodes) this.appendChild(node);
    }
    prepend(node) {
        this.detach(node);
        this.children.unshift(node);
        node.parent = this;
    }
    addEventListener(type, handler) {
        this.listeners[type] = handler;
    }
    setAttribute(name, value) {
        this[name] = value;
    }
}

function cardActions(card) {
    return card.children.find((node) => node.className === "plannerCardActions");
}

function setup() {
    const begin = app.indexOf("function plannerCard(card, index, timeZone) {");
    const end = app.indexOf("function clearPlannerMarkers()", begin);
    assert.ok(begin >= 0 && end > begin, "planner card owner found");
    const done = new FakeNode("button");
    done.id = "completeAndNavigateNext";
    const onDone = () => "existing completion handler";
    done.addEventListener("click", onDone);
    const sandbox = {
        document: { createElement: (tag) => new FakeNode(tag) },
        routeIds: ["first", "second"],
        els: { completeAndNavigateNext: done },
        plannerFocusedStopId: null,
        plannerStopHeader: () => new FakeNode("span"),
        plannerWorkRows: () => new FakeNode("div"),
        persistActiveRoute: () => {},
        markRouteManuallyChanged: () => "manually_changed",
        renderRouteList: () => {},
        renderJobsList: () => {},
        focusPlannerStop: () => {},
        beginAssumedRouteLocation: (stopId) => { sandbox.headingHereStopId = stopId; },
    };
    vm.runInNewContext(app.slice(begin, end) + "\nglobalThis.makeCard = plannerCard;", sandbox);
    return { sandbox, done, onDone };
}

test("only current first stop card receives the original completion button", () => {
    const { sandbox, done, onDone } = setup();
    const first = sandbox.makeCard({ stopId: "first" }, 0, "UTC");
    const second = sandbox.makeCard({ stopId: "second" }, 1, "UTC");
    const firstActions = cardActions(first);
    const secondActions = cardActions(second);
    assert.equal(firstActions.children[0], done, "Done comes before Up / Down / Edit / Remove");
    assert.equal(firstActions.children.length, 2);
    assert.equal(secondActions.children.length, 1, "later stop cannot prematurely complete");
    assert.equal(firstActions.children[1].textContent, "Set My Location");
    assert.equal(secondActions.children[0].textContent, "Set My Location");
    for (const card of [first, second]) {
        const manage = card.children.find(n => n.className === "plannerManageStop frnDisclosure");
        assert.ok(manage);
        assert.equal(manage.children[0].textContent, "Manage Stop");
        assert.deepEqual(manage.children[1].children.map(n => n.textContent), ["Up", "Down", "Edit", "Remove"]);
    }
    assert.equal(done.listeners.click, onDone, "existing click handler stays attached");
});

test("Heading Here on any route card only proposes that exact stop without using Done", () => {
    const { sandbox, done } = setup();
    const other = sandbox.makeCard({ stopId: "second", address: "222 Oak St" }, 1, "UTC");
    const headingHere = cardActions(other).children.find((node) => node.textContent === "Set My Location");
    assert.ok(headingHere);
    let stopped = false;
    headingHere.listeners.click({ stopPropagation() { stopped = true; } });
    assert.equal(stopped, true);
    assert.equal(sandbox.headingHereStopId, "second");
    assert.equal(done.parent, null);
    assert.deepEqual(Array.from(sandbox.routeIds), ["first", "second"]);
});

test("after advancing to the next stop, the same Done button moves with it", () => {
    const { sandbox, done, onDone } = setup();
    const first = sandbox.makeCard({ stopId: "first" }, 0, "UTC");
    const previousActions = cardActions(first);
    sandbox.routeIds = ["second"];
    const newCurrent = sandbox.makeCard({ stopId: "second" }, 0, "UTC");
    const nextActions = cardActions(newCurrent);
    assert.equal(nextActions.children[0], done);
    assert.equal(done.parent, nextActions);
    assert.ok(!previousActions.children.includes(done));
    assert.equal(done.listeners.click, onDone, "reparenting doesn't replace navigation logic");
});

test("no Done button on any non-current stop, even if supplied as first card", () => {
    const { sandbox, done } = setup();
    const other = sandbox.makeCard({ stopId: "second" }, 0, "UTC");
    assert.ok(!cardActions(other).children.includes(done));
    assert.equal(done.parent, null);
});

test("same Done control stays accessible on mobile Map as well as the current List card", () => {
    const { sandbox, done, onDone } = setup();
    const first = sandbox.makeCard({ stopId: "first" }, 0, "UTC");
    const actions = cardActions(first);
    first.querySelector = (selector) => selector === ".plannerCardActions" ? actions : null;
    const topDrivingActions = new FakeNode("div");
    sandbox.document.querySelector = (selector) => {
        if (selector === "#routeList > li.plannerStopCard") return first;
        if (selector === "#routePage .plannerExecutionActions") return topDrivingActions;
        return null;
    };
    sandbox.matchMedia = () => ({ matches: true });
    const begin = app.indexOf("function positionCurrentCompletionControl()");
    const end = app.indexOf("function renderPlannerPresentation()", begin);
    assert.ok(begin >= 0 && end > begin, "view-based completion placement exists");
    vm.runInNewContext(app.slice(begin, end) + "\nthis.positionDone = positionCurrentCompletionControl;", sandbox);

    sandbox.plannerViewMode = "list";
    sandbox.positionDone();
    assert.equal(done.parent, actions, "List mode puts Done inside first card");
    sandbox.plannerViewMode = "map";
    sandbox.positionDone();
    assert.equal(done.parent, topDrivingActions, "Map mode keeps Done visible above route");
    sandbox.plannerViewMode = "list";
    sandbox.positionDone();
    assert.equal(done.parent, actions, "returning to List restores the same Done button");
    assert.equal(done.listeners.click, onDone, "no second completion handler was created");

    assert.match(app, /renderPlannerRouteCards\(model\);\s*positionCurrentCompletionControl\(\);/);
    assert.match(app, /function setPlannerView\(mode\)[\s\S]*?positionCurrentCompletionControl\(\);/);
});

test("the existing global Done control and completion function remain unchanged", () => {
    assert.equal(html.split('id="completeAndNavigateNext"').length - 1, 1);
    assert.match(app, /els\.completeAndNavigateNext\.addEventListener\(\s*"click",\s*completeCurrentStopAndNavigate,\s*\);/);
    const begin = app.indexOf("function completeCurrentStopAndNavigate()");
    const end = app.indexOf("function startCurrentStopNavigation()", begin);
    const completion = app.slice(begin, end);
    assert.match(completion, /const currentStopId = routeIds\[0\];/);
    assert.match(completion, /completeActivePlanStop\(/);
    assert.match(completion, /window\.open\(url, "_blank"\);/);
});
