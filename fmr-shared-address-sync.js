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
    function createController({scope,store,locks,crypto,request,canUseLocal,isConnected,local,onState=()=>{}}={}){
        requireOk(scope?.environment==="candidate"&&id(scope.workspaceId)&&id(scope.subject)&&uuid(scope.deviceId)&&
            typeof store?.read==="function"&&typeof store?.replace==="function"&&typeof locks?.request==="function"&&
            typeof crypto?.randomUUID==="function"&&typeof request==="function"&&typeof canUseLocal==="function"&&
            typeof isConnected==="function"&&["readStops","readHome","writeStops","writeHome","canProject"].every(k=>typeof local?.[k]==="function"),
            "SYNC_CONFIGURATION_INVALID");
        scope=Object.freeze({...scope});
        const key="address-baseline:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        const serial=fn=>locks.request("fnr-address-sync:"+key,{mode:"exclusive"},fn);
        const authorized=()=>requireOk(canUseLocal()===true,"SYNC_LOCAL_DENIED");
        async function baseline(){
            authorized();
            const state=await store.read(key);
            requireOk(exact(state,["version","snapshot","mapping","applied","journal"])&&state.version===2);
            validateSnapshot(state.snapshot,scope);validateMappings(state.mapping,state.snapshot);
            requireOk(exact(state.applied,["stops","home"])&&exact(state.applied.stops,Object.keys(state.mapping))&&
                Object.entries(state.applied.stops).every(([k,v])=>v?.id===k&&equal(contract.normalizeStop(v),v))&&
                (state.applied.home===null||equal(contract.normalizeHome(state.applied.home),state.applied.home)));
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
            checkProgress(state.snapshot,snapshot);
            const applied=clone(state.applied),c=envelope.operation.changes[0];
            if(c.kind==="create"){
                applied.stops[c.localId]=contract.normalizeStop({id:c.localId,...flatten(c)});
            }else if(c.kind==="private"){
                applied.home=contract.normalizeHome({...c.value.identity,...c.value.pin});
            }else{
                const localId=Object.keys(mapping).find(k=>mapping[k]===c.id);
                requireOk(localId&&applied.stops[localId],"SYNC_MAPPING_REQUIRED");
                const g=groups(applied.stops[localId]);
                for(const [f,d] of Object.entries(c.fields))g[f]=d.value;
                applied.stops[localId]=contract.normalizeStop({id:localId,...flatten(g)});
            }
            // Keep the acknowledged local values separate from the latest
            // server snapshot, which may include other devices' changes.
            await persist({version:2,snapshot,mapping,applied,journal:null});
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
                await persist({version:2,snapshot,mapping,applied:{stops:Object.fromEntries(stops.map(s=>[s.id,s])),home:local.readHome()},journal:null});
                return true;
            });
        }
        async function submit(build){
            const result=await serial(async()=>{
                const state=await recoverProjection(),pending=await queue.inspect();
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
        function checkProgress(before,after){
            const a=before.record,b=after.record;
            requireOk(a.epoch===b.epoch&&b.revision>=a.revision,"SYNC_EPOCH_REVIEW");
            requireOk(b.revision!==a.revision||equal(a,b),"SYNC_SNAPSHOT_CONFLICT");
            for(const [k,old] of Object.entries(a.stops)){
                const next=b.stops[k];
                requireOk(next&&next.generation===old.generation,"SYNC_DELETION_REVIEW");
                for(const f of FIELDS)requireOk(next[f].revision>=old[f].revision&&
                    (next[f].revision!==old[f].revision||equal(next[f].value,old[f].value)),"SYNC_SNAPSHOT_CONFLICT");
            }
            requireOk(b.ownerPrivate.home.revision>=a.ownerPrivate.home.revision&&
                (b.ownerPrivate.home.revision!==a.ownerPrivate.home.revision||
                equal(a.ownerPrivate.home.value,b.ownerPrivate.home.value)),"SYNC_SNAPSHOT_CONFLICT");
            for(const [k,v] of Object.entries(a.tombstones))
                requireOk(equal(b.tombstones[k],v),"SYNC_DELETION_REVIEW");
        }
        const byId=stops=>{
            requireOk(Array.isArray(stops)&&stops.every(s=>id(s.id))&&new Set(stops.map(s=>s.id)).size===stops.length,"SYNC_LOCAL_CONFLICT");
            return Object.fromEntries(stops.map(s=>[s.id,s]));
        };
        const changedIds=(before,after)=>Object.keys(after).filter(k=>!equal(before[k]??null,after[k]));
        // The journal is persisted before touching separate localStorage keys.
        // A restart accepts only the exact before or target of each write.
        // No external local edits are overwritten, including during recovery.
        async function recoverProjection(){
            const state=await baseline();
            if(!state.journal)return state;
            const j=state.journal;
            requireOk(exact(j,["snapshot","mapping","target"])&&exact(j.target,["stops","home"]),"SYNC_PROJECTION_REVIEW");
            validateSnapshot(j.snapshot,scope);validateMappings(j.mapping,j.snapshot);
            checkProgress(state.snapshot,j.snapshot);
            requireOk(Object.keys(j.mapping).length===Object.keys(j.snapshot.record.stops).length&&
                exact(j.target.stops,Object.keys(j.mapping))&&
                Object.keys(state.mapping).every(k=>j.mapping[k]===state.mapping[k])&&
                Object.entries(j.target.stops).every(([k,v])=>v?.id===k&&
                    equal(groups(v),remoteGroups(j.snapshot.record.stops[j.mapping[k]])))&&
                equal(homeValue(j.target.home),j.snapshot.record.ownerPrivate.home.value),"SYNC_PROJECTION_REVIEW");
            const before=state.applied,target=j.target;
            const current=byId(local.readStops()),h=local.readHome();
            requireOk(equal(current,before.stops)||equal(current,target.stops),"SYNC_LOCAL_CONFLICT");
            requireOk(equal(h,before.home)||equal(h,target.home),"SYNC_LOCAL_CONFLICT");
            const ids=changedIds(before.stops,target.stops),homeChanged=!equal(before.home,target.home);
            const needsStops=!equal(current,target.stops),needsHome=!equal(h,target.home);
            if(needsStops||needsHome){
                authorized();
                requireOk(local.canProject({changedLocalIds:ids,homeChanged})===true,"SYNC_ROUTE_REVIEW");
                // Existing app persistence callbacks are synchronous. No
                // await between the safety check and the two local writes.
                if(needsStops)requireOk(local.writeStops(Object.values(target.stops))===true,"SYNC_LOCAL_APPLY_REQUIRED");
                if(needsHome)requireOk(local.writeHome(target.home)===true,"SYNC_LOCAL_APPLY_REQUIRED");
            }
            requireOk(equal(byId(local.readStops()),target.stops)&&equal(local.readHome(),target.home),"SYNC_LOCAL_APPLY_REQUIRED");
            const next={version:2,snapshot:j.snapshot,mapping:j.mapping,applied:target,journal:null};
            await persist(next);
            if(typeof local.onProjection==="function")local.onProjection({changedLocalIds:ids,homeChanged});
            return next;
        }
        async function pull(){
            const state=await recoverProjection();
            if(!isConnected())return {projected:false,code:"OFFLINE"};
            const snapshot=validateSnapshot(await request("sharedSync"),scope);
            authorized();checkProgress(state.snapshot,snapshot);
            const current=local.readStops(),before=state.applied;
            requireOk(equal(byId(current),before.stops)&&equal(local.readHome(),before.home),"SYNC_LOCAL_CONFLICT");
            const mapping={...state.mapping},reverse=new Map(Object.entries(mapping).map(([k,v])=>[v,k]));
            const target={stops:{},home:null};
            for(const old of current){
                const remote=snapshot.record.stops[mapping[old.id]];
                requireOk(remote,"SYNC_DELETION_REVIEW");
                target.stops[old.id]=contract.normalizeStop({id:old.id,...flatten(remoteGroups(remote))});
            }
            for(const remote of Object.values(snapshot.record.stops)){
                if(reverse.has(remote.id))continue;
                // A server-created stop gets a new stable local identity;
                // existing local IDs and their references never change.
                const localId="job_"+crypto.randomUUID();
                requireOk(!Object.hasOwn(target.stops,localId),"SYNC_MAPPING_REQUIRED");
                mapping[localId]=remote.id;
                target.stops[localId]=contract.normalizeStop({id:localId,...flatten(remoteGroups(remote))});
            }
            const claimed=new Set();
            for(const stop of Object.values(target.stops))for(const k of keys(stop)){
                requireOk(!claimed.has(k),"SYNC_DUPLICATE_REVIEW");claimed.add(k);
            }
            const h=snapshot.record.ownerPrivate.home.value;
            requireOk(h!==null||before.home===null,"SYNC_HOME_CLEAR_REVIEW");
            target.home=h===null?null:contract.normalizeHome({...h.identity,...h.pin});
            validateMappings(mapping,snapshot);
            const ids=changedIds(before.stops,target.stops),homeChanged=!equal(before.home,target.home);
            if(!ids.length&&!homeChanged){
                if(!equal(state.snapshot,snapshot))await persist({...state,snapshot});
                return {projected:false};
            }
            requireOk(local.canProject({changedLocalIds:ids,homeChanged})===true,"SYNC_ROUTE_REVIEW");
            await persist({...state,journal:{snapshot,mapping,target}});
            await recoverProjection();
            return {projected:true,changed:ids.length,homeChanged};
        }
        function resume(){
            return serial(async()=>{
                let result={pending:0,paused:false};
                try{
                    await recoverProjection();
                    result=await queue.resume();
                    if(result.pending||result.paused||!isConnected())return result;
                    return {...result,...await pull()};
                }catch(e){
                    const code=e?.code||"SYNC_PULL_UNCONFIRMED";
                    try{onState({status:"paused",count:result.pending,code});}catch{}
                    return {...result,paused:true,code};
                }
            });
        }
        return Object.freeze({initialize,saveStop,saveHome,resume,inspect:()=>queue.inspect(),dispose:()=>queue.dispose()});
    }
    return Object.freeze({createController});
});
