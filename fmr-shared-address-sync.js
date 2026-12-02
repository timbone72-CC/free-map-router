(function attach(root,factory){
    "use strict";
    const api=factory(typeof module==="object"&&module.exports?require("./contract.js"):root.FMRContract,
        typeof module==="object"&&module.exports?require("./fmr-shared-sync-queue.js"):root.FMRSharedSyncQueue);
    if(typeof module==="object"&&module.exports) module.exports=api; else root.FMRSharedAddressSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(contract,queueApi){
    "use strict";
    const FIELDS=["identity","pin","label","source","notes"];
    const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
    const clone=v=>JSON.parse(JSON.stringify(v));
    const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
    const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
    const fail=code=>Object.assign(Error("Shared address save needs review. Local work is kept."),{code});
    const requireOk=(ok,code="SYNC_BASELINE_REQUIRED")=>{if(!ok)throw fail(code);};
    const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!Object.hasOwn(Object.prototype,v)&&v!=="prototype";
    const rev=v=>Number.isSafeInteger(v)&&v>=0;
    const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
    const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
    function groups(s){
        return {identity:{address:s.address,addressAliases:s.addressAliases},pin:{latitude:s.latitude,longitude:s.longitude,
            placeId:s.placeId,pinStatus:s.pinStatus},label:s.label,source:s.source,notes:s.notes};
    }
    function homeValue(h){if(!h)return null;const g=groups(h);return {identity:g.identity,pin:g.pin};}
    const flatten=g=>({...g.identity,...g.pin,label:g.label,source:g.source,notes:g.notes});
    const remoteGroups=s=>Object.fromEntries(FIELDS.map(f=>[f,s[f].value]));
    function keys(s){return [s.address,...(s.addressAliases||[])].map(contract.addressKey);}
    function validateSnapshot(snapshot,scope){
        const {record:r,proofs:p}=snapshot??{};
        requireOk(exact(snapshot,["record","proofs"])&&r?.schemaVersion===1&&r.workspaceId===scope.workspaceId&&
            r.ownerPrivate?.subject===scope.subject&&uuid(r.epoch)&&rev(r.revision)&&
            r.stops&&typeof r.stops==="object"&&!Array.isArray(r.stops)&&r.tombstones&&
            exact(p,["root","home","stops"])&&hash(p.root)&&hash(p.home)&&
            rev(r.ownerPrivate.home?.revision)&&r.ownerPrivate.home.revision<=r.revision&&
            exact(p.stops,Object.keys(r.stops)));
        for(const [k,s] of Object.entries(r.stops)){
            requireOk(id(k)&&s.id===k&&rev(s.generation)&&s.generation>0&&exact(p.stops[k],FIELDS));
            for(const f of FIELDS)requireOk(rev(s[f]?.revision)&&s[f].revision>0&&s[f].revision<=r.revision&&
                Object.hasOwn(s[f],"value")&&hash(p.stops[k][f]));
            const normalized=contract.normalizeStop({id:k,...flatten(remoteGroups(s))});
            requireOk(normalized&&equal(groups(normalized),remoteGroups(s)));
        }
        const h=r.ownerPrivate.home.value;
        if(h!==null) requireOk(h&&equal(homeValue(contract.normalizeHome({...h.identity,...h.pin})),h));
        return snapshot;
    }
    function validateMappings(mapping,snapshot){
        requireOk(mapping&&typeof mapping==="object"&&!Array.isArray(mapping)&&
            Object.keys(mapping).every(id)&&Object.values(mapping).every(v=>id(v)&&Object.hasOwn(snapshot.record.stops,v))&&
            new Set(Object.values(mapping)).size===Object.keys(mapping).length,"SYNC_MAPPING_REQUIRED");
    }
    // Permanent data is addressed by server ID; device route/gig identifiers
    // remain local. Map only explicit approved initial matches and receipts.
    function createController({scope,store,locks,crypto,request,canUseLocal,isConnected,local,onState}={}){
        requireOk(scope?.environment==="candidate"&&id(scope.workspaceId)&&id(scope.subject)&&uuid(scope.deviceId)&&
            typeof store?.read==="function"&&typeof store?.replace==="function"&&typeof locks?.request==="function"&&
            typeof crypto?.randomUUID==="function"&&typeof request==="function"&&typeof canUseLocal==="function"&&
            typeof isConnected==="function"&&["readStops","readHome","writeStops","writeHome"].every(k=>typeof local?.[k]==="function"),
            "SYNC_CONFIGURATION_INVALID");
        scope=Object.freeze({...scope});
        const key="address-baseline:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        const serial=fn=>locks.request("fnr-address-sync:"+key,{mode:"exclusive"},fn);
        const authorized=()=>requireOk(canUseLocal()===true,"SYNC_LOCAL_DENIED");
        async function baseline(){
            authorized();
            const state=await store.read(key);
            requireOk(exact(state,["version","snapshot","mapping"])&&state.version===1);
            validateSnapshot(state.snapshot,scope);validateMappings(state.mapping,state.snapshot);
            return state;
        }
        async function persist(state){authorized();await store.replace(key,clone(state));}
        const assertUnique=(stops,stop,exclude)=>requireOk(!stops.some(s=>s.id!==exclude&&
            keys(s).some(k=>keys(stop).includes(k))),"SYNC_DUPLICATE_REVIEW");
        async function applyIntent(envelope){
            const state=await baseline(),r=state.snapshot.record;
            requireOk(envelope.operation.epoch===r.epoch&&envelope.operation.changes.length===1);
            const c=envelope.operation.changes[0];
            if(c.kind==="private"){
                const current=local.readHome();
                if(equal(homeValue(current),c.value))return true;
                requireOk(c.baseFieldRevision===r.ownerPrivate.home.revision&&equal(homeValue(current),r.ownerPrivate.home.value)&&c.value!==null,"SYNC_LOCAL_CONFLICT");
                const next=contract.normalizeHome({...c.value.identity,...c.value.pin});
                authorized();return await local.writeHome(next)===true;
            }
            const stops=local.readStops();
            if(c.kind==="create"){
                const next=contract.normalizeStop({id:c.localId,...flatten(c)});
                requireOk(next&&equal(groups(next),Object.fromEntries(FIELDS.map(f=>[f,c[f]]))),"SYNC_LOCAL_CONFLICT");
                const old=stops.find(s=>s.id===c.localId);
                if(old){requireOk(equal(groups(old),groups(next)),"SYNC_LOCAL_CONFLICT");return true;}
                assertUnique(stops,next,c.localId);
                authorized();return await local.writeStops([...stops,next])===true;
            }
            requireOk(c.kind==="edit","SYNC_OPERATION_INVALID");
            const localId=Object.keys(state.mapping).find(k=>state.mapping[k]===c.id);
            const old=stops.find(s=>s.id===localId),remote=r.stops[c.id];
            requireOk(old&&remote?.generation===c.generation,"SYNC_LOCAL_CONFLICT");
            const nextGroups=groups(old);
            for(const [f,d] of Object.entries(c.fields)){
                if(equal(nextGroups[f],d.value))continue;
                requireOk(remote[f].revision===d.baseFieldRevision&&equal(nextGroups[f],remote[f].value),"SYNC_LOCAL_CONFLICT");
                nextGroups[f]=d.value;
            }
            const next=contract.normalizeStop({id:localId,...flatten(nextGroups)});
            requireOk(next&&equal(groups(next),nextGroups),"SYNC_LOCAL_CONFLICT");
            assertUnique(stops,next,localId);
            if(equal(old,next))return true;
            authorized();return await local.writeStops(stops.map(s=>s.id===localId?next:s))===true;
        }
        async function applyReceipt(envelope,receipt){
            const state=await baseline();
            const snapshot=validateSnapshot(await request("sharedSync"),scope);
            requireOk(snapshot.record.epoch===envelope.operation.epoch&&snapshot.record.revision>=receipt.revision,"SYNC_BASELINE_REQUIRED");
            const mapping={...state.mapping};
            for(const [localId,serverId] of Object.entries(receipt.idRemap??{})){
                requireOk(local.readStops().some(s=>s.id===localId)&&(!Object.hasOwn(mapping,localId)||mapping[localId]===serverId),
                    "SYNC_MAPPING_REQUIRED");
                mapping[localId]=serverId;
            }
            validateMappings(mapping,snapshot);
            // No remote snapshot overwrite here. Later projection reconciles
            // changes against local/pending data. Never rewrite routes or gigs.
            await persist({version:1,snapshot,mapping});
            return true;
        }
        const queue=queueApi.createQueue({scope,store,locks,crypto,request,canUseLocal,isConnected,applyIntent,applyReceipt,onState});
        async function initialize(snapshot,mapping){
            snapshot=clone(snapshot);mapping=clone(mapping);
            return serial(async()=>{
                authorized();requireOk(await store.read(key)===null,"SYNC_BASELINE_EXISTS");
                requireOk((await queue.inspect()).length===0,"SYNC_PENDING_REVIEW");
                validateSnapshot(snapshot,scope);validateMappings(mapping,snapshot);
                const stops=local.readStops();
                requireOk(stops.length===Object.keys(mapping).length&&Object.keys(mapping).length===Object.keys(snapshot.record.stops).length&&
                    stops.every(s=>Object.hasOwn(mapping,s.id)&&equal(groups(s),remoteGroups(snapshot.record.stops[mapping[s.id]])))&&
                    equal(homeValue(local.readHome()),snapshot.record.ownerPrivate.home.value),"SYNC_CONSOLIDATION_REQUIRED");
                await persist({version:1,snapshot,mapping});
                return true;
            });
        }
        async function submit(build){
            const result=await serial(async()=>{
                const state=await baseline(),pending=await queue.inspect();
                requireOk(pending.every(e=>e.intentApplied),"SYNC_PENDING_REVIEW");
                const change=build(state,pending);
                if(!change)return false;
                const {record:r,proofs:p}=state.snapshot;
                const envelope={operation:{schemaVersion:1,epoch:r.epoch,operationId:crypto.randomUUID(),baseRevision:r.revision,changes:[change.change]},
                    proof:{root:p.root,changes:[change.proof]}};
                await queue.enqueue(envelope);return true;
            });
            return result;
        }
        function saveStop(next,expected){
            next=clone(next);expected=expected?clone(expected):null;
            return submit((state,pending)=>{
                const stops=local.readStops(),old=stops.find(s=>s.id===next.id)||null;
                requireOk(equal(old,expected),"SYNC_LOCAL_CONFLICT");
                requireOk(equal(contract.normalizeStop(next),next),"SYNC_OPERATION_INVALID");
                assertUnique(stops,next,next.id);
                const g=groups(next),serverId=state.mapping[next.id],r=state.snapshot.record,p=state.snapshot.proofs;
                if(!old){
                    requireOk(!serverId&&!Object.values(r.stops).some(s=>keys(flatten(remoteGroups(s))).some(k=>keys(next).includes(k))),
                        "SYNC_DUPLICATE_REVIEW");
                    return {change:{kind:"create",localId:next.id,...g},proof:{}};
                }
                requireOk(serverId&&Object.hasOwn(r.stops,serverId),"SYNC_MAPPING_REQUIRED");
                const remote=r.stops[serverId],before=groups(old),fields={},evidence={};
                for(const f of FIELDS){
                    if(equal(before[f],g[f]))continue;
                    requireOk(equal(before[f],remote[f].value)&&!pending.some(e=>e.envelope.operation.changes.some(c=>
                        c.kind==="edit"&&c.id===serverId&&Object.hasOwn(c.fields,f))),"SYNC_PENDING_REVIEW");
                    fields[f]={baseFieldRevision:remote[f].revision,value:g[f]};evidence[f]=p.stops[serverId][f];
                }
                return Object.keys(fields).length?{change:{kind:"edit",id:serverId,generation:remote.generation,fields},proof:evidence}:null;
            });
        }
        function saveHome(next,expected){
            next=clone(next);expected=expected?clone(expected):null;
            return submit((state,pending)=>{
                requireOk(equal(local.readHome(),expected),"SYNC_LOCAL_CONFLICT");
                const value=homeValue(next),before=homeValue(expected),h=state.snapshot.record.ownerPrivate.home;
                if(equal(value,before))return null;
                requireOk(next&&equal(contract.normalizeHome(next),next)&&equal(before,h.value)&&
                    !pending.some(e=>e.envelope.operation.changes.some(c=>c.kind==="private")),"SYNC_PENDING_REVIEW");
                return {change:{kind:"private",field:"home",baseFieldRevision:h.revision,value},proof:{home:state.snapshot.proofs.home}};
            });
        }
        return Object.freeze({initialize,saveStop,saveHome,resume:()=>serial(()=>queue.resume()),inspect:()=>queue.inspect(),dispose:()=>queue.dispose()});
    }
    return Object.freeze({createController});
});
