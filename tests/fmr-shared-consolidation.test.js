"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {plan,materialize}=require("../fmr-shared-consolidation.js");
const contract=require("../contract.js"),recovery=require("../fmr-device-recovery.js");
const library=require("../manual-work-library.js");
const now=new Date("2026-12-02T12:00:00Z");
function copy(label,stops,home=null,preference=true,lib=library.emptyLibrary(now)){
    const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    contract.writeStops(storage,stops);
    if(home)contract.writeHome(storage,home);
    storage.setItem("fmr_home_by_enabled",String(preference));
    library.writeManualWork(storage,lib);
    return recovery.create(storage,{deviceLabel:label,now});
}
const approval=p=>({confirmed:true,planDigest:p.planDigest,choices:{}});
const scope={workspaceId:"workspace",subject:"owner"};
const empty=JSON.stringify(library.emptyLibrary(now));
test("three original copies are unioned by exact aliases, retain strongest pins and fill missing Home without timestamp winner",()=>{
    const laptop=copy("Laptop",[{id:"a",address:"100 Main St",addressAliases:["100 Mane St"],latitude:35,longitude:-99,pinStatus:"manual",notes:"note"}],{address:"Home"});
    const phone1=copy("Primary",[{id:"b",address:"100 Mane St"},{id:"c",address:"Other"}]);
    const phone2=copy("Second",[{id:"d",address:"Other"}]);
    const p=plan({copies:[laptop,phone1,phone2],remoteLibrary:empty});
    assert.equal(p.groups.length,2);assert.equal(p.issues.length,0);
    assert.throws(()=>materialize(p,approval(p),scope),/Unresolved choice/);
    const choose=approval(p),g=p.groups.find(g=>g.source.some(s=>s.localId==="a"));
    choose.choices[g.options.identity]=p.choices[g.options.identity].options.findIndex(v=>v.address==="100 Main St");
    const result=materialize(p,choose,scope).record;
    const s=Object.values(result.stops).find(s=>s.identity.value.address==="100 Main St");
    assert.ok(s.identity.value.addressAliases.includes("100 Mane St"));
    assert.equal(s.pin.value.pinStatus,"manual");assert.equal(s.notes.value,"note");
    assert.equal(result.ownerPrivate.home.value.identity.address,"Home");
    assert.equal(result.ownerPrivate.preferences.homeByEnabled.value,true);
    assert.throws(()=>materialize(p,{...choose,planDigest:"wrong"},scope),/approve/);
});
test("conflicting manual pins, nonempty notes, Home and preference require explicit choices",()=>{
    const a={address:"One",id:"a",latitude:35,longitude:-99,pinStatus:"manual",notes:"a"};
    const b={...a,id:"b",latitude:36,notes:"b"};
    const p=plan({copies:[copy("Laptop",[a],{address:"Home 1"}),copy("Primary",[b],{address:"Home 2"},false),copy("Second",[])],remoteLibrary:empty});
    assert.equal(Object.values(p.choices).filter(x=>x.selected===null).length,4);
    assert.throws(()=>materialize(p,approval(p),scope),/Unresolved choice/);
    const chosen=approval(p);for(const [k,c] of Object.entries(p.choices))if(c.selected===null)chosen.choices[k]=0;
    assert.equal(Object.keys(materialize(p,chosen,scope).record.stops).length,1);
});
test("private consolidation incorporates existing governed library and does not mutate original recovery files",()=>{
    const l=library.upsertPropertyFromStop(library.emptyLibrary(now),{id:"a",address:"Library only"},{now,idFactory:()=>"prop"});
    const files=[copy("Laptop",[]),copy("Primary",[]),copy("Second",[])],before=files.slice();
    const p=plan({copies:files,remoteLibrary:JSON.stringify(l)});
    const result=materialize(p,approval(p),scope);
    assert.equal(Object.values(result.record.stops)[0].identity.value.address,"Library only");
    assert.equal(result.manualLibrary.properties[0].propertyId,"prop");
    assert.deepEqual(files,before);
    assert.throws(()=>plan({copies:[files[0],files[0],files[2]],remoteLibrary:empty}),/Three distinct/);
});
