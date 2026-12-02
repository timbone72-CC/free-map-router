"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {normalizeLibrary,reviewSharedLibraryIdentity}=require("../manual-work-library.js");
const row=(id,address="100 Main St, Elk City, OK 73644",extra={})=>({propertyId:id,address,...extra});
const lib=(properties,templates=[])=>normalizeLibrary({properties,templates});
test("review recognizes exact legacy device property identities without mutating either library",()=>{
    const local=lib([row("local")]), shared=lib([row("cloud"),row("other","200 Main St, Elk City, OK 73644")]);
    const before=JSON.stringify({local,shared});
    const result=reviewSharedLibraryIdentity(local,shared);
    assert.equal(result.conflicts.length,0);
    assert.equal(result.differences.length,1);
    assert.equal(result.differences[0].shared.propertyId,"cloud");
    assert.equal(JSON.stringify({local,shared}),before);
    assert.deepEqual(reviewSharedLibraryIdentity(shared,shared),{conflicts:[],differences:[]});
});
test("review blocks missing, ambiguous, many-to-one or incompatible same-ID identities",()=>{
    const local=lib([row("local")]);
    for(const shared of [lib([]),{...lib([]),properties:[...lib([row("a")]).properties,...lib([row("b")]).properties]},lib([row("local","200 Main St"),row("other")])])
        assert.equal(reviewSharedLibraryIdentity(local,shared).conflicts.length,1);
    assert.equal(reviewSharedLibraryIdentity({...lib([]),properties:[...lib([row("a")]).properties,...lib([row("b")]).properties]},lib([row("c")])).conflicts.length,1);
});
test("review protects local aliases and manual pins",()=>{
    const shared=lib([row("cloud")]);
    for(const local of [lib([row("local",undefined,{addressAliases:["99 Main St"]})]),
        lib([row("local",undefined,{latitude:35,longitude:-99,pinStatus:"manual"})])])
        assert.equal(reviewSharedLibraryIdentity(local,shared).conflicts.length,1);
});
test("a repeat schedule must have the same immutable template identity and mapped property",()=>{
    const local=lib([row("local")]),shared=lib([row("cloud")]);
    const t={templateId:"t",propertyId:"local"};
    local.templates=[t];shared.templates=[{...t,propertyId:"cloud"}];
    assert.equal(reviewSharedLibraryIdentity(local,shared).conflicts.length,0);
    shared.templates=[{...t,propertyId:"other"}];
    assert.equal(reviewSharedLibraryIdentity(local,shared).conflicts.length,1);
});
