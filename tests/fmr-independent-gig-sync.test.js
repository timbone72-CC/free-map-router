"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {prepare}=require("../fmr-independent-gig-sync.js");
const {createGig}=require("../gig-contract.js");
const now="2026-12-07T12:00:00Z",epoch=randomUUID();
const row=(id,stopId="a")=>({gig:createGig({id,stopId,source:"Manual",routeIncluded:false},{now}),generation:1});
const a=row("gig-a"),b=row("gig-b","b");
const ctx={addressEpoch:epoch,generations:{a:1,b:1},protectedGigIds:new Set()};
const snap=(gigs,revision=2)=>({addressEpoch:epoch,revision,gigs});
test("independent gig update preserves unrelated concurrent changes and does not require a route",()=>{
    const changed={...a,gig:{...a.gig,notes:"updated",completedDate:"2026-12-07"}};
    const other={...b,gig:{...b.gig,notes:"other device edit"}};
    const r=prepare(snap([a,other]),{kind:"edit",observedRevision:1,id:a.gig.id,before:a,after:changed},ctx);
    assert.deepEqual(r,{gigs:[changed,other],changed:true,revision:3});
    assert.deepEqual(prepare(snap([other]),{kind:"create",observedRevision:2,id:a.gig.id,before:null,after:a},ctx).gigs,[other,a]);
});
test("same-gig conflict, stale deletion, reused address generation and route membership fail closed",()=>{
    const intent={kind:"edit",observedRevision:1,id:a.gig.id,before:a,after:{...a,gig:{...a.gig,notes:"new"}}};
    assert.throws(()=>prepare(snap([]),intent,ctx),{code:"GIG_SYNC_CONFLICT"});
    assert.throws(()=>prepare(snap([{...a,gig:{...a.gig,notes:"other"}}]),intent,ctx),{code:"GIG_SYNC_CONFLICT"});
    assert.throws(()=>prepare(snap([a]),intent,{...ctx,generations:{a:2,b:1}}),{code:"GIG_SYNC_GENERATION"});
    assert.throws(()=>prepare(snap([a]),intent,{...ctx,protectedGigIds:new Set([a.gig.id])}),{code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.throws(()=>prepare(snap([a]),{...intent,after:{...a,gig:{...a.gig,routeIncluded:true}}},ctx),{code:"GIG_SYNC_ROUTE_REVIEW"});
    const del={kind:"delete",observedRevision:2,id:a.gig.id,before:a,after:null};
    assert.throws(()=>prepare(snap([a,b]),del,ctx),{code:"GIG_SYNC_DELETE_REVIEW"});
    assert.deepEqual(prepare(snap([a,b]),del,{...ctx,approvedDeletion:true}).gigs,[b]);
    assert.throws(()=>prepare(snap([b]),del,{...ctx,approvedDeletion:true}),{code:"GIG_SYNC_CONFLICT"});
});

test("delayed creation cannot recreate a removed gig after the collection advances",()=>{
    const intent={kind:"create",observedRevision:2,id:a.gig.id,before:null,after:a};
    const created=prepare(snap([b]),intent,ctx);
    const deleted=prepare(snap(created.gigs,created.revision),{kind:"delete",observedRevision:3,id:a.gig.id,before:a,after:null},
        {...ctx,approvedDeletion:true});
    assert.equal(deleted.revision,4);
    assert.throws(()=>prepare(snap(deleted.gigs,4),intent,ctx),{code:"GIG_SYNC_CONFLICT"});
});

test("independent move is explicit exact-revision CAS across two verified generations",()=>{
    const moved={...a,generation:3,gig:{...a.gig,stopId:"b",notes:"corrected assignment"}};
    const intent={kind:"move",observedRevision:2,id:a.gig.id,before:a,after:moved};
    const c={...ctx,generations:{a:1,b:3}};
    assert.deepEqual(prepare(snap([a]),intent,c).gigs,[moved]);
    assert.throws(()=>prepare(snap([a]),{...intent,kind:"edit"},c),{code:"GIG_SYNC_IDENTITY"});
    assert.throws(()=>prepare(snap([a]),{...intent,observedRevision:1},c),{code:"GIG_SYNC_CONFLICT"});
    assert.throws(()=>prepare(snap([a]),intent,{...c,generations:{a:2,b:3}}),{code:"GIG_SYNC_GENERATION"});
    assert.throws(()=>prepare(snap([a]),intent,{...c,generations:{a:1,b:4}}),{code:"GIG_SYNC_GENERATION"});
    assert.throws(()=>prepare(snap([a]),{...intent,after:{...moved,gig:{...moved.gig,routeIncluded:true}}},c),
        {code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.throws(()=>prepare(snap([moved]),intent,c),{code:"GIG_SYNC_CONFLICT"});
});

test("retained selection is independent only when there are no protected route references",()=>{
    const selected={...a,gig:{...a.gig,routeIncluded:true}};
    const moved={...selected,generation:3,gig:{...selected.gig,stopId:"b",notes:"corrected assignment"}};
    const intent={kind:"move",observedRevision:2,id:a.gig.id,before:selected,after:moved};
    const c={...ctx,generations:{a:1,b:3}};
    assert.deepEqual(prepare(snap([selected,b]),intent,c).gigs,[moved,b]);
    assert.throws(()=>prepare(snap([selected,b]),intent,{...c,protectedGigIds:new Set([a.gig.id])}),
        {code:"GIG_SYNC_ROUTE_REVIEW"});
    assert.throws(()=>prepare(snap([selected,b]),{...intent,observedRevision:1},c),{code:"GIG_SYNC_CONFLICT"});
    assert.throws(()=>prepare(snap([selected,b]),intent,{...c,generations:{a:1,b:4}}),{code:"GIG_SYNC_GENERATION"});
    assert.throws(()=>prepare(snap([selected,b]),{...intent,after:{...moved,gig:{...moved.gig,routeIncluded:false}}},c),
        {code:"GIG_SYNC_IDENTITY"});
    const off={...selected,gig:{...selected.gig,routeIncluded:false}};
    assert.deepEqual(prepare(snap([selected,b]),{kind:"edit",observedRevision:2,id:a.gig.id,before:selected,after:off},c).gigs,[off,b]);
    assert.deepEqual(prepare(snap([selected,b]),{kind:"delete",observedRevision:2,id:a.gig.id,before:selected,after:null},
        {...c,approvedDeletion:true}).gigs,[b]);
});
