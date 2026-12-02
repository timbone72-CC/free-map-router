"use strict";
// Private, offline owner migration. No provider calls, no credentials,
// no original file mutation. Review exact input digests before materializing.
const fs=require("node:fs"),path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const recovery=require("./fmr-device-recovery.js");
const contract=require("./contract.js");
const library=require("./manual-work-library.js");
const {createRecord,validateRecord}=require("./fmr-shared-sync.js");
const FIELDS=["identity","pin","label","source","notes"];
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const json=v=>JSON.stringify(canonical(v));
const hash=s=>createHash("sha256").update(s).digest("hex");
const equal=(a,b)=>json(a)===json(b);
const keys=s=>[s.address,...(s.addressAliases||[])].map(contract.addressKey);
const pin=s=>({latitude:s.latitude,longitude:s.longitude,placeId:s.placeId,pinStatus:s.pinStatus});
const home=s=>s===null?null:{identity:{address:s.address,addressAliases:s.addressAliases},pin:pin(s)};
const rank=p=>p.pinStatus==="manual"?3:p.pinStatus==="geocoded"?2:1;
function plan({copies,remoteLibrary}={}){
    if(!Array.isArray(copies)||copies.length!==3||new Set(copies.map(hash)).size!==3)
        throw Error("Three distinct original device recovery files required.");
    const devices=copies.map(recovery.inspect);
    if(new Set(devices.map(d=>d.deviceLabel)).size!==3)throw Error("Use distinct labels for laptop and both phones.");
    const currentLibrary=library.parseManualWorkRecord(remoteLibrary);
    const choices={},groups=[],issues=[],nodes=[];
    function offer(key,values){
        const options=[];
        for(const value of values)if(!options.some(v=>equal(v,value)))options.push(value);
        if(!options.length)throw Error("Missing reviewed values.");
        choices[key]={options,selected:options.length===1?0:null};
        return key;
    }
    // Group only by exact normalized full address/aliases, never coordinates.
    for(const [i,d] of devices.entries())for(const s of d.data[contract.STOPS_STORAGE_KEY])
        nodes.push({device:i,stop:s});
    const parent=nodes.map((_,i)=>i),find=i=>parent[i]===i?i:(parent[i]=find(parent[i]));
    const seen=new Map();
    for(const [i,n] of nodes.entries())for(const k of keys(n.stop)){
        if(seen.has(k)){const a=find(i),b=find(seen.get(k));if(a!==b)parent[a]=b;}
        else seen.set(k,i);
    }
    const clusters=new Map();
    for(const [i,n] of nodes.entries()){
        const r=find(i);if(!clusters.has(r))clusters.set(r,[]);clusters.get(r).push(n);
    }
    for(const rows of clusters.values()){
        const aliases=Array.from(new Set(rows.flatMap(n=>[n.stop.address,...n.stop.addressAliases])));
        const groupId=hash(json(Array.from(new Set(aliases.map(contract.addressKey))).sort())).slice(0,24);
        const source=rows.map(n=>({device:devices[n.device].deviceLabel,localId:n.stop.id,stop:n.stop}));
        if(new Set(rows.map(n=>n.device)).size!==rows.length)
            issues.push({groupId,reason:"One device has multiple local IDs for the same alias group. Resolve duplicate identities on that device first."});
        const options=Object.fromEntries(FIELDS.map(f=>{
            let values;
            if(f==="identity")values=rows.map(n=>({address:n.stop.address,
                addressAliases:contract.normalizeAddressAliases(aliases,n.stop.address)}));
            else if(f==="pin"){
                const pins=rows.map(n=>pin(n.stop)),best=Math.max(...pins.map(rank));
                values=pins.filter(p=>rank(p)===best);
            }else{
                const all=rows.map(n=>n.stop[f]);
                values=all.some(Boolean)?all.filter(Boolean):all;
            }
            return [f,offer("address:"+groupId+":"+f,values)];
        }));
        groups.push({groupId,source,options});
    }
    const homes=devices.map(d=>home(d.data[contract.HOME_STORAGE_KEY]));
    const nonempty=homes.filter(Boolean);
    // Different nonempty Home identities/pins require an explicit choice;
    // an empty device is missing data, not an instruction to clear Home.
    const homeKey=offer("private:home",nonempty.length?nonempty:[null]);
    const preferenceKey=offer("private:homeByEnabled",devices.map(d=>d.data.fmr_home_by_enabled!=="false"));
    const libraries=[...devices.map(d=>d.data[library.MANUAL_WORK_STORAGE_KEY]),currentLibrary];
    const libraryRows={properties:[],templates:[]};
    for(const [field,id] of [["properties","propertyId"],["templates","templateId"]]){
        const byId=new Map();
        for(const l of libraries)for(const row of l[field]){
            if(!byId.has(row[id]))byId.set(row[id],[]);
            byId.get(row[id]).push(row);
        }
        for(const [idValue,rows] of byId){
            // Identical content with different clocks is not a conflict.
            // Different archive, address, pin or schedule values are.
            const variants=[];
            for(const row of rows){
                const semantic=Object.fromEntries(Object.entries(row).filter(([k])=>k!=="updatedAt"));
                const index=variants.findIndex(v=>equal(semantic,Object.fromEntries(Object.entries(v).filter(([k])=>k!=="updatedAt"))));
                if(index<0)variants.push(row);
                else if(row.updatedAt>variants[index].updatedAt)variants[index]=row;
            }
            libraryRows[field].push({id:idValue,choice:offer("library:"+field+":"+hash(idValue).slice(0,24),variants)});
        }
    }
    const result={version:1,inputDigests:[...copies.map(hash),hash(remoteLibrary)],devices:devices.map(d=>({
        label:d.deviceLabel,createdAt:d.createdAt,addressCount:d.data[contract.STOPS_STORAGE_KEY].length,
        hasHome:d.data[contract.HOME_STORAGE_KEY]!==null})),groups,choices,homeKey,preferenceKey,libraryRows,issues};
    return {...result,planDigest:hash(json(result))};
}
function materialize(review,approval,{workspaceId,subject}={}){
    const {planDigest,...contents}=review;
    if(hash(json(contents))!==planDigest||!approval||approval.confirmed!==true||approval.planDigest!==planDigest||review.issues.length)
        throw Error("Resolve blocking issues and explicitly approve this exact private review.");
    const selected=approval.choices??{};
    if(Object.keys(selected).some(k=>!Object.hasOwn(review.choices,k)))throw Error("Unknown review choice.");
    function choose(key){
        const c=review.choices[key],i=Object.hasOwn(selected,key)?selected[key]:c.selected;
        if(!Number.isInteger(i)||i<0||i>=c.options.length)throw Error("Unresolved choice: "+key);
        return structuredClone(c.options[i]);
    }
    const record=createRecord({workspaceId,subject});
    record.revision=1;
    for(const g of review.groups){
        const id=randomUUID();
        record.stops[id]={id,generation:1,...Object.fromEntries(FIELDS.map(f=>[f,{value:choose(g.options[f]),revision:1}]))};
    }
    record.ownerPrivate.home={value:choose(review.homeKey),revision:1};
    record.ownerPrivate.preferences={homeByEnabled:{value:choose(review.preferenceKey),revision:1}};
    const rawLibrary={...library.emptyLibrary(new Date()),properties:review.libraryRows.properties.map(r=>choose(r.choice)),
        templates:review.libraryRows.templates.map(r=>choose(r.choice))};
    const mergedLibrary=library.parseManualWorkRecord(JSON.stringify(rawLibrary));
    if(mergedLibrary.properties.length!==rawLibrary.properties.length||mergedLibrary.templates.length!==rawLibrary.templates.length)
        throw Error("Library normalization would lose a property or template. Resolve the duplicate before activation.");
    const active=mergedLibrary.properties.filter(p=>!p.archived);
    const activeKeys=new Set();
    for(const p of active){
        const pk=keys(p);
        if(pk.some(k=>activeKeys.has(k)))throw Error("Multiple active library properties share an exact alias. Resolve their identities first.");
        pk.forEach(k=>activeKeys.add(k));
        const matches=Object.values(record.stops).filter(s=>keys(s.identity.value).some(k=>pk.includes(k)));
        if(matches.length>1)throw Error("Library property matches multiple consolidated addresses.");
        if(!matches.length){
            const id=randomUUID(),stop=contract.normalizeStop({...p,id});
            const values={identity:{address:stop.address,addressAliases:stop.addressAliases},pin:pin(stop),label:"",source:"",notes:""};
            record.stops[id]={id,generation:1,...Object.fromEntries(FIELDS.map(f=>[f,{value:values[f],revision:1}]))};
        }else{
            const match=matches[0];
            // Do not silently pick a different verified physical property pin.
            if(p.pinStatus==="manual"&&(!equal(pin(p),match.pin.value)))
                throw Error("Active library manual pin differs from the selected address pin. Review the source records first.");
        }
    }
    validateRecord(record);
    return {record,manualLibrary:mergedLibrary};
}
function readPrivate(file){
    const stat=fs.statSync(file);
    if(!stat.isFile()||stat.size>10*1024*1024)throw Error("Invalid private recovery input.");
    return fs.readFileSync(file,"utf8");
}
function writePrivate(file,value){fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n",{mode:0o600,flag:"wx"});}
if(require.main===module){
    try{
        const [mode,output,...args]=process.argv.slice(2);
        const apply=mode==="materialize";
        if((mode!=="plan"&&!apply)||args.length!==(apply?7:4))
            throw Error("Usage: node fmr-shared-consolidation.js plan PRIVATE_REVIEW.json LAPTOP.json PHONE1.json PHONE2.json GOVERNED_LIBRARY.json\nor: node fmr-shared-consolidation.js materialize PRIVATE_NEW_DIR WORKSPACE OWNER APPROVAL.json LAPTOP.json PHONE1.json PHONE2.json GOVERNED_LIBRARY.json");
        const input=apply?args.slice(3):args;
        const review=plan({copies:input.slice(0,3).map(readPrivate),remoteLibrary:readPrivate(input[3])});
        if(!apply){
            writePrivate(output,review);
            console.log(JSON.stringify({devices:3,groups:review.groups.length,unresolved:Object.values(review.choices).filter(x=>x.selected===null).length,blockingIssues:review.issues.length}));
        }else{
            const [workspaceId,subject,approvalFile]=args;
            const result=materialize(review,JSON.parse(readPrivate(approvalFile)),{workspaceId,subject});
            fs.mkdirSync(output,{mode:0o700});
            writePrivate(path.join(output,"shared-record.json"),result.record);
            writePrivate(path.join(output,"reviewed-manual-library.json"),result.manualLibrary);
            writePrivate(path.join(output,"approval-receipt.json"),{planDigest:review.planDigest,inputDigests:review.inputDigests,
                recordDigest:hash(json(result.record)),libraryDigest:hash(json(result.manualLibrary))});
            console.log(JSON.stringify({addresses:Object.keys(result.record.stops).length,libraryProperties:result.manualLibrary.properties.length}));
        }
    }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={plan,materialize};
