"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const Contract=require("../contract.js");
const Filters=require("../address-filters.js");
const app=fs.readFileSync(require.resolve("../app.js"),"utf8");
const source=app.slice(app.indexOf("// Bulk map-pin lookup."),app.indexOf("// SECTION 9 — Address Suggestions"));
const stop=(id,address,extra={})=>Contract.normalizeStop({id,address,...extra});
const fixtures=[
    stop("a","101 Main St, Elk City, OK",{source:"GIS",notes:"keep",label:"job"}),
    stop("b","202 Main St, Elk City, OK"),
    stop("c","303 Main St, Elk City, OK",{latitude:35,longitude:-99,pinStatus:"manual"}),
    stop("d","404 Main St, Elk City, OK",{latitude:35,longitude:-99,pinStatus:"geocoded"}),
    stop("e","505 Main St, Elk City, OK",{latitude:35,longitude:-99,pinStatus:"unverified"}),
    stop("f","606 Main St, Lawton, OK"),
];
const copy=x=>JSON.parse(JSON.stringify(x));
const fail=code=>Object.assign(Error(code),{code});
function setup({rows=fixtures,lookup,offline=false,key="test-key",saveFail=false,filter={},shared=true,storage=new Map(),historyFail=false}={}){
    const nodes=new Map(),calls=[],saves=[],resumes=[];
    let stored=copy(rows),routeRenders=0;
    const node=()=>({
        children:[],listeners:{},style:{},checked:false,disabled:false,open:false,value:"",
        get textContent(){return this.text||"";},set textContent(v){this.text=v;this.children=[];},
        appendChild(child){this.children.push(child);},
        querySelectorAll(){return this.children.flatMap(label=>label.children.filter(x=>x.type==="checkbox"));},
        addEventListener(name,callback){this.listeners[name]=callback;},
        showModal(){this.open=true;},close(){this.open=false;},
    });
    const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
    const ctx={
        pendingBulkPins:null,jobs:copy(stored),routeIds:["a","c"],localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>{
            if(historyFail)throw Error("storage full");storage.set(key,value);
        }},FMRAddressFilters:Filters,
        sharedAddressController:shared?{async resume(){resumes.push(true);}}:null,
        routeProjectionBusyReason:()=>ctx.pendingBulkPins?.running?"busy":null,
        getFilteredAddressRows:()=>Filters.filterRows(Filters.describeStops(ctx.jobs,[],Filters.readPinReviewHistory(ctx.localStorage,ctx.jobs)),filter),
        document:{getElementById:get,createElement:node},
        navigator:{onLine:!offline},readGeoapifyKey:()=>key,
        readStops:()=>({stops:copy(stored)}),normalizeStop:Contract.normalizeStop,
        findAddressWithGeoapify:async(address,apiKey,options)=>{
            assert.equal(apiKey,key);assert.equal(options.requirePropertyMatch,true);
            calls.push(address);
            return lookup?lookup(address):{latitude:35.1,longitude:-99.1};
        },
        saveSharedStopList:async(next,before,options)=>{
            assert.deepEqual(copy(before),stored);assert.equal(options.resumeAfter,false);
            saves.push(copy(next));if(saveFail)throw Error("queue conflict");
            ctx.jobs=copy(next);stored=copy(next);
        },
        renderJobsList(){},refreshAddressSuggestions(){},renderRouteList(){routeRenders++;},els:{},
    };
    vm.runInNewContext(source,ctx);
    return {ctx,get,calls,saves,resumes,routeRenders:()=>routeRenders,
        storage,stored:()=>copy(stored),replace(rows){ctx.jobs=copy(rows);stored=copy(rows);},
        open(){get("bulkPinOpen").listeners.click();},
        all(){get("bulkPinSelectAll").listeners.click();}};
}
test("bulk selection uses visible filtered missing pins, not route selection; saves successful matches once",async()=>{
    const h=setup({filter:{town:"Elk City"},lookup:address=>{
        if(address.startsWith("202"))throw fail("PIN_REVIEW");
        return {latitude:35.1,longitude:-99.1};
    }});
    h.open();const inputs=h.get("bulkPinList").querySelectorAll("input");
    assert.deepEqual(inputs.map(x=>x.value),["a","b","e"]);
    assert.equal(h.get("bulkPinFind").disabled,true);
    h.all();assert.equal(h.get("bulkPinFind").disabled,false);
    await h.ctx.findBulkMissingPins();
    assert.equal(h.calls.length,3);assert.equal(h.saves.length,1);assert.equal(h.resumes.length,1);
    const after=h.stored();
    assert.deepEqual(after[0],{...fixtures[0],latitude:35.1,longitude:-99.1,pinStatus:"geocoded"});
    assert.deepEqual(after[1],fixtures[1]);assert.deepEqual(after[2],fixtures[2]);
    assert.deepEqual(after[3],fixtures[3]);assert.equal(after[4].pinStatus,"geocoded");
    assert.deepEqual(after[5],fixtures[5]);
    assert.deepEqual(h.ctx.routeIds,["a","c"]);
    assert.match(h.get("bulkPinProgress").textContent,/2 pins saved.*1 need manual review/);
    assert.equal(h.routeRenders(),1);assert.equal(h.get("bulkPinFind").disabled,true);
});
test("Saved Addresses explains that route checkboxes are not pin lookup selection",()=>{
    const html=fs.readFileSync(require.resolve("../index.html"),"utf8");
    assert.match(html,/id="bulkPinOpen"[\s\S]*?Use Find Missing Locations to select addresses for pin lookup[\s\S]*?id="jobList"/);
});
test("Needs pin filter: selecting and saving an unrouted address never adds it to the route",async()=>{
    const h=setup({filter:{pin:"Needs pin"}});
    const before=copy(h.ctx.routeIds);
    h.open();
    const input=h.get("bulkPinList").querySelectorAll("input").find(x=>x.value==="b");
    assert.ok(input);
    input.checked=true;input.listeners.change();
    assert.deepEqual(h.ctx.routeIds,before);
    await h.ctx.findBulkMissingPins();
    assert.deepEqual(h.ctx.routeIds,before);
    assert.equal(h.stored().find(s=>s.id==="b").pinStatus,"geocoded");
    h.ctx.closeBulkPinLookup();h.open();
    assert.ok(!h.get("bulkPinList").querySelectorAll("input").some(x=>x.value==="b"));
    assert.deepEqual(h.ctx.routeIds,before);
});
test("individual selection, clear, and select-all are bounded at the existing 100-change limit",()=>{
    const rows=Array.from({length:105},(_,i)=>stop(String(i),String(i+1)+" Main St, Elk City, OK"));
    const h=setup({rows});h.open();const inputs=h.get("bulkPinList").querySelectorAll("input");
    inputs[2].checked=true;inputs[2].listeners.change();
    assert.equal(h.ctx.pendingBulkPins.selected.size,1);
    h.get("bulkPinClear").listeners.click();assert.equal(h.ctx.pendingBulkPins.selected.size,0);
    h.all();assert.equal(h.ctx.pendingBulkPins.selected.size,100);
    inputs[104].checked=true;inputs[104].listeners.change();
    assert.equal(inputs[104].checked,false);assert.equal(h.ctx.pendingBulkPins.selected.size,100);
    assert.equal(h.saves.length,0);assert.equal(h.calls.length,0);
});
test("cancel while lookup is pending discards the provisional result and never saves",async()=>{
    let complete;
    const h=setup({rows:[fixtures[0]],lookup:()=>new Promise(resolve=>{complete=resolve;})});
    h.open();h.all();const running=h.ctx.findBulkMissingPins();
    h.get("bulkPinCancel").listeners.click();complete({latitude:35.1,longitude:-99.1});
    await running;
    assert.equal(h.ctx.pendingBulkPins,null);assert.equal(h.saves.length,0);
    assert.deepEqual(h.stored(),[fixtures[0]]);
});
test("changed manual pins and address edits during lookup cannot be overwritten",async()=>{
    let complete;
    const h=setup({rows:[fixtures[0]],lookup:()=>new Promise(resolve=>{complete=resolve;})});
    h.open();h.all();const running=h.ctx.findBulkMissingPins();
    const manual=stop("a","101 Main St, Elk City, OK",{latitude:35.3,longitude:-99.3,pinStatus:"manual"});
    h.replace([manual]);complete({latitude:35.1,longitude:-99.1});
    await running;assert.equal(h.saves.length,0);assert.deepEqual(h.stored(),[manual]);
});
test("outage stops further lookup, preserves review rows, and saves prior confirmed matches only",async()=>{
    const h=setup({rows:[fixtures[0],fixtures[1],fixtures[4]],lookup:address=>{
        if(address.startsWith("202"))throw fail("PIN_LOOKUP_UNAVAILABLE");
        return {latitude:35.1,longitude:-99.1};
    }});
    h.open();h.all();await h.ctx.findBulkMissingPins();
    assert.equal(h.calls.length,2);assert.equal(h.saves.length,1);
    assert.equal(h.stored()[0].pinStatus,"geocoded");assert.deepEqual(h.stored().slice(1),[fixtures[1],fixtures[4]]);
    assert.match(h.get("bulkPinProgress").textContent,/remaining requests stopped/);
});
test("offline and missing key never query; failed save never claims successful pins",async()=>{
    for(const options of [{offline:true},{key:""}]){
        const h=setup(options);h.open();h.all();await h.ctx.findBulkMissingPins();
        assert.equal(h.calls.length,0);assert.equal(h.saves.length,0);
    }
    const h=setup({rows:[fixtures[0]],saveFail:true});h.open();h.all();await h.ctx.findBulkMissingPins();
    assert.match(h.get("bulkPinProgress").textContent,/not confirmed/);
    assert.deepEqual(h.stored(),[fixtures[0]]);
});

test("uncertain results persist across reopening, stay out of automatic batches, and allow one explicit retry",async()=>{
    const h=setup({rows:[fixtures[0],fixtures[1]],lookup:address=>{
        if(address.startsWith("202"))throw fail("PIN_REVIEW");
        return {latitude:35.1,longitude:-99.1};
    }});
    h.open();h.all();await h.ctx.findBulkMissingPins();
    assert.equal(h.calls.length,2);
    const history=h.storage.get(Filters.PIN_REVIEW_KEY);
    assert.deepEqual(JSON.parse(history),[["b",fixtures[1].addressKey]]);
    const reopened=setup({rows:h.stored(),storage:h.storage});
    reopened.open();assert.equal(reopened.get("bulkPinList").querySelectorAll("input").length,0);
    reopened.all();await reopened.ctx.findBulkMissingPins();assert.equal(reopened.calls.length,0);
    reopened.ctx.closeBulkPinLookup();
    reopened.ctx.openBulkPinLookup("b");
    assert.equal(reopened.ctx.pendingBulkPins.selected.size,1);
    await reopened.ctx.findBulkMissingPins();
    assert.equal(reopened.calls.length,1);assert.equal(reopened.stored()[1].pinStatus,"geocoded");
    assert.deepEqual(JSON.parse(h.storage.get(Filters.PIN_REVIEW_KEY)),[]);
});
test("review-only batches need no shared write, and outages never mark unattempted rows",async()=>{
    const h=setup({rows:[fixtures[0],fixtures[1],fixtures[4]],lookup:address=>{
        throw fail(address.startsWith("101")?"PIN_REVIEW":"PIN_LOOKUP_UNAVAILABLE");
    }});
    h.open();h.all();await h.ctx.findBulkMissingPins();
    assert.equal(h.calls.length,2);assert.equal(h.saves.length,0);assert.equal(h.resumes.length,0);
    assert.deepEqual(JSON.parse(h.storage.get(Filters.PIN_REVIEW_KEY)),[["a",fixtures[0].addressKey]]);
    assert.deepEqual(h.stored(),[fixtures[0],fixtures[1],fixtures[4]]);
    const reopened=setup({rows:h.stored(),storage:h.storage});reopened.open();
    assert.deepEqual(reopened.get("bulkPinList").querySelectorAll("input").map(x=>x.value),["b","e"]);
});
test("cancelled or stale weak matches do not enter review history",async()=>{
    for(const cancel of [true,false]){
        let rejectLookup;
        const h=setup({rows:[fixtures[0]],lookup:()=>new Promise((_,reject)=>{rejectLookup=reject;})});
        h.open();h.all();const running=h.ctx.findBulkMissingPins();
        if(cancel)h.ctx.closeBulkPinLookup();
        else h.replace([stop("a","New address, Elk City, OK")]);
        rejectLookup(fail("PIN_REVIEW"));await running;
        assert.equal(h.storage.has(Filters.PIN_REVIEW_KEY),false);
    }
});
test("history write failure is disclosed and does not claim reviews were remembered",async()=>{
    const h=setup({rows:[fixtures[0]],historyFail:true,lookup:()=>{throw fail("PIN_REVIEW");}});
    h.open();h.all();await h.ctx.findBulkMissingPins();
    assert.match(h.get("bulkPinProgress").textContent,/Review history could not be saved/);
    assert.equal(h.storage.has(Filters.PIN_REVIEW_KEY),false);assert.equal(h.saves.length,0);
});
