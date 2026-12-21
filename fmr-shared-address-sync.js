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
    function matchingHistory(record,stop){
        const latest=contract.latestAddressTombstones(record);
        return [...new Set(keys(stop).map(key=>latest.get(key)).filter(Boolean))];
    }
    function relevantHistory(record,serverId,stop){
        const live=record.stops[serverId],liveKeys=live?keys(live.identity.value):[];
        return Object.values(record.tombstones).filter(t=>t.id===serverId||
            t.addressKeys.some(k=>keys(stop).includes(k)&&
                !(live&&liveKeys.includes(k)&&live.identity.revision>t.deletedRevision&&!record.stops[t.id])));
    }
    // Corrections retain every old key. A route may use an earlier spelling,
    // but never a partially overlapping or unrelated identity.
    function routeIdentityMatches(source,dest){
        const known=new Set(keys(dest));
        return keys(source).every(key=>key&&known.has(key));
    }
    function validateSnapshot(snapshot,scope){
        const {record:r,proofs:p}=snapshot??{};
        requireOk(exact(snapshot,["record","proofs"])&&r?.schemaVersion===1&&r.workspaceId===scope.workspaceId&&
            r.ownerPrivate?.subject===scope.subject&&uuid(r.epoch)&&rev(r.revision)&&
            r.stops&&typeof r.stops==="object"&&!Array.isArray(r.stops)&&r.tombstones&&
            exact(p,["root","home","stops","preferences","removals"])&&hash(p.root)&&hash(p.home)&&
            exact(p.preferences,["homeByEnabled"])&&hash(p.preferences.homeByEnabled)&&
            r.ownerPrivate.preferences&&typeof r.ownerPrivate.preferences==="object"&&!Array.isArray(r.ownerPrivate.preferences)&&
            Object.keys(r.ownerPrivate.preferences).every(k=>k==="homeByEnabled")&&
            (!Object.hasOwn(r.ownerPrivate.preferences,"homeByEnabled")||
                (exact(r.ownerPrivate.preferences.homeByEnabled,["revision","value"])&&
                 typeof r.ownerPrivate.preferences.homeByEnabled.value==="boolean"&&
                 rev(r.ownerPrivate.preferences.homeByEnabled.revision)&&r.ownerPrivate.preferences.homeByEnabled.revision>0&&
                 r.ownerPrivate.preferences.homeByEnabled.revision<=r.revision))&&
            rev(r.ownerPrivate.home?.revision)&&r.ownerPrivate.home.revision<=r.revision&&
            exact(p.stops,Object.keys(r.stops))&&exact(p.removals,["deletes","readds"])&&
            exact(p.removals.deletes,Object.keys(r.stops))&&exact(p.removals.readds,Object.keys(r.tombstones))&&
            Object.values(p.removals.deletes).every(hash)&&Object.values(p.removals.readds).every(hash));
        requireOk(typeof r.tombstones==="object"&&!Array.isArray(r.tombstones));
        for(const [k,t] of Object.entries(r.tombstones)){
            requireOk(exact(t,["id","generation","addressKeys","deletedRevision"])&&id(t.id)&&
                rev(t.generation)&&t.generation>0&&k===t.id+":"+t.generation&&
                rev(t.deletedRevision)&&t.deletedRevision>0&&t.deletedRevision<=r.revision&&
                Array.isArray(t.addressKeys)&&t.addressKeys.length>0&&
                t.addressKeys.every(a=>typeof a==="string"&&a&&contract.addressKey(a)===a));
        }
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
    const pref=r=>r.ownerPrivate.preferences.homeByEnabled??{value:null,revision:0};
    function validateMappings(mapping,snapshot,allowDeleted=false){
        requireOk(mapping&&typeof mapping==="object"&&!Array.isArray(mapping)&&
            Object.keys(mapping).every(id)&&Object.values(mapping).every(v=>id(v)&&(Object.hasOwn(snapshot.record.stops,v)||
                allowDeleted&&Object.values(snapshot.record.tombstones).some(t=>t.id===v)))&&
            new Set(Object.values(mapping)).size===Object.keys(mapping).length,"SYNC_MAPPING_REQUIRED");
    }
    // Permanent data is addressed by server ID; device route/gig identifiers
    // remain local. Map only explicit approved initial matches and receipts.
    function createController({scope,store,locks,crypto,request,canUseLocal,isConnected,local,onState=()=>{}}={}){
        requireOk(scope?.environment==="candidate"&&id(scope.workspaceId)&&id(scope.subject)&&uuid(scope.deviceId)&&
            typeof store?.read==="function"&&typeof store?.replace==="function"&&typeof locks?.request==="function"&&
            typeof crypto?.randomUUID==="function"&&typeof request==="function"&&typeof canUseLocal==="function"&&
            typeof isConnected==="function"&&["readStops","readHome","writeStops","writeHome","readPreference","writePreference","canProject","canRemove"].every(k=>typeof local?.[k]==="function"),
            "SYNC_CONFIGURATION_INVALID");
        scope=Object.freeze({...scope});
        const key="address-baseline:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
        const serial=fn=>locks.request("fnr-address-sync:"+key,{mode:"exclusive"},fn);
        const authorized=()=>requireOk(canUseLocal()===true,"SYNC_LOCAL_DENIED");
        async function baseline(){
            authorized();
            const state=await store.read(key);
            requireOk(exact(state,["version","snapshot","mapping","applied","journal"])&&state.version===3);
            validateSnapshot(state.snapshot,scope);validateMappings(state.mapping,state.snapshot,true);
            requireOk(exact(state.applied,["stops","home","homeByEnabled"])&&typeof state.applied.homeByEnabled==="boolean"&&exact(state.applied.stops,Object.keys(state.mapping))&&
                Object.entries(state.applied.stops).every(([k,v])=>v?.id===k&&equal(contract.normalizeStop(v),v))&&
                (state.applied.home===null||equal(contract.normalizeHome(state.applied.home),state.applied.home)));
            checkDeletedMappings(state.mapping,state.snapshot,state.applied);
            return state;
        }
        function checkDeletedMappings(mapping,snapshot,applied){
            for(const [k,v] of Object.entries(mapping))if(!snapshot.record.stops[v]){
                const history=Object.values(snapshot.record.tombstones).filter(t=>t.id===v);
                requireOk(history.some(t=>keys(applied.stops[k]).every(key=>t.addressKeys.includes(key))),
                    "SYNC_DELETION_REVIEW");
            }
        }
        // A skipped generation is a deletion of the old local identity, not
        // an edit or a remap of its route/work references. Only the normal
        // projection owner may apply that verified retirement.
        function verifyRetiredChain(before,after,serverId,firstGeneration,firstRevision,priorKeys,previousKeys=null){
            const next=after.stops[serverId];
            requireOk(next&&next.generation>firstGeneration&&next.generation-firstGeneration<=10000,
                "SYNC_DELETION_REVIEW");
            let lastRevision=firstRevision;
            for(let generation=firstGeneration;generation<next.generation;generation++){
                const tomb=after.tombstones[serverId+":"+generation];
                requireOk(tomb&&tomb.id===serverId&&tomb.generation===generation&&
                    tomb.deletedRevision>lastRevision&&
                    (generation!==firstGeneration||priorKeys.every(k=>tomb.addressKeys.includes(k)))&&
                    (!previousKeys||previousKeys.some(k=>tomb.addressKeys.includes(k))),
                    "SYNC_DELETION_REVIEW");
                lastRevision=tomb.deletedRevision;
                previousKeys=tomb.addressKeys;
            }
            requireOk(FIELDS.every(f=>next[f].revision>lastRevision)&&
                keys(next.identity.value).some(k=>previousKeys.includes(k)),"SYNC_DELETION_REVIEW");
            // All older tombstones must remain immutable (also checked by
            // checkProgress); never treat a different server ID as this one.
            requireOk(Object.entries(before.tombstones).every(([k,t])=>
                t.id!==serverId||equal(after.tombstones[k],t)),"SYNC_DELETION_REVIEW");
            return true;
        }
        function checkMappedGenerations(state,snapshot,allowRetirement=false){
            for(const [localId,v] of Object.entries(state.mapping)){
                if(state.snapshot.record.stops[v]||!snapshot.record.stops[v])continue;
                requireOk(allowRetirement,"SYNC_DELETION_REVIEW");
                const before=state.snapshot.record,after=snapshot.record;
                const prior=Object.values(before.tombstones).filter(t=>t.id===v)
                    .sort((a,b)=>b.generation-a.generation)[0];
                requireOk(prior&&equal(after.tombstones[v+":"+prior.generation],prior)&&
                    Object.values(before.tombstones).some(t=>t.id===v&&
                        keys(state.applied.stops[localId]).every(k=>t.addressKeys.includes(k))),
                    "SYNC_DELETION_REVIEW");
                const next=after.stops[v];
                requireOk(next.generation>prior.generation,"SYNC_DELETION_REVIEW");
                if(next.generation===prior.generation+1){
                    requireOk(FIELDS.every(f=>next[f].revision>prior.deletedRevision)&&
                        keys(next.identity.value).some(k=>prior.addressKeys.includes(k)),"SYNC_DELETION_REVIEW");
                }else verifyRetiredChain(before,after,v,prior.generation+1,before.revision,[],prior.addressKeys);
            }
        }
        async function persist(state){authorized();await store.replace(key,clone(state));}
        const assertUnique=(stops,stop,exclude)=>requireOk(!stops.some(s=>s.id!==exclude&&
            keys(s).some(k=>keys(stop).includes(k))),"SYNC_DUPLICATE_REVIEW");
        function rejectTombstone(snapshot,stop){
            const history=Object.values(snapshot.record.tombstones);
            requireOk(!history.some(t=>t.addressKeys.some(k=>keys(stop).includes(k))),"SYNC_DELETION_REVIEW");
        }
        const isRemoval=op=>op.changes.some(c=>["delete","readd"].includes(c.kind));
        const findLocal=(state,serverId)=>Object.keys(state.mapping).find(k=>state.mapping[k]===serverId);
        const deletionGate=()=>local.addressDeletionGate?.()??null;
        function deletionBoundary(){
            const b=deletionGate()?.readBoundary();
            return b?.kind==="compound-address-delete"?b:null;
        }
        function deletionEvent(state,ids,operationId){
            return {kind:"route",action:"address-delete",addressEpoch:state.snapshot.record.epoch,
                operationId,references:ids.slice().sort().map(localId=>{
                    const serverId=state.mapping[localId],row=state.snapshot.record.stops[serverId];
                    requireOk(row,"SYNC_DELETION_REVIEW");
                    return {localId,serverId,generation:row.generation};
                })};
        }
        async function prepareDeletion(event,expected,{incoming=false}={}){
            const gate=deletionGate(),raw=gate.readAddressDeletionWork();
            requireOk(gate.canWrite()&&gate.readBoundary()===null&&equal(raw,expected),"SYNC_DELETION_REVIEW");
            const deviceKey="active-route-device:"+JSON.stringify([scope.environment,scope.workspaceId,scope.subject,scope.deviceId]);
            const journalKey="active-route-local-work:"+JSON.stringify(Object.fromEntries(
                ["environment","workspaceId","subject","deviceId"].map(k=>[k,scope[k]])));
            const acknowledged=await store.read(deviceKey);
            const work={history:JSON.parse(raw.history??'{"version":7,"activePlan":null,"pending":null}'),
                gigs:JSON.parse(raw.gigs??"[]"),planning:JSON.parse(raw.planning??"[]")};
            const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
                new TextEncoder().encode(JSON.stringify(canonical(value))))),b=>b.toString(16).padStart(2,"0")).join("");
            requireOk(acknowledged?.version===2&&acknowledged.pending===null&&!acknowledged.tail&&
                acknowledged.addressEpoch===event.addressEpoch&&hash(acknowledged.payloadDigest)&&
                await digest(acknowledged.payload)===acknowledged.payloadDigest&&
                await digest(work)===acknowledged.localDigest&&await store.read(journalKey)===null,
                "SYNC_DELETION_REVIEW");
            if(incoming){
                const prior=acknowledged.payload;
                for(const ref of event.references){
                    const known=[...(prior.work?.gigs??[]).filter(g=>g.stopId===ref.serverId&&prior.generations[ref.serverId]===ref.generation),
                        ...(prior.independentGigs??[]).filter(r=>r.gig.stopId===ref.serverId&&r.generation===ref.generation).map(r=>r.gig)];
                    requireOk(work.gigs.filter(g=>g.stopId===ref.localId).every(g=>
                        known.some(k=>equal(g,{...k,stopId:ref.localId}))),"SYNC_DELETION_REVIEW");
                }
            }
            authorized();
            return gate.prepareAddressDeletion(event,new Date().toISOString(),raw);
        }
        function matchesDeletionOperation(b,op){
            return b.event.operationId===op.operationId&&b.event.addressEpoch===op.epoch&&
                op.changes.length===b.event.references.length&&op.changes.every(c=>c.kind==="delete"&&
                    b.event.references.some(ref=>ref.serverId===c.id&&ref.generation===c.generation));
        }
        function matchesDeletionReceipt(b,op){
            // An ordinary unused-address receipt may share an incoming
            // projection, but never acquire that projection's authority.
            // The queue and applyReceipt still verify its original receipt.
            return matchesDeletionOperation(b,op)||
                b.event.operationId===null&&b.event.addressEpoch===op.epoch&&
                op.changes.every(c=>c.kind==="delete"&&b.event.references.some(ref=>
                    ref.serverId===c.id&&ref.generation===c.generation));
        }
        function verifyDeletionIntent(state,envelope){
            const b=deletionBoundary();
            if(!b)return false; // legacy pending operation
            const ids=envelope.operation.changes.map(c=>findLocal(state,c.id));
            requireOk(ids.every(Boolean)&&matchesDeletionOperation(b,envelope.operation)&&
                equal(b.event,deletionEvent(state,ids,envelope.operation.operationId))&&
                deletionGate().verifyAddressDeletion(b)&&equal(deletionGate().readAddressDeletionWork(),b.before),
                "SYNC_DELETION_REVIEW");
            return true;
        }
        function checkRemoval(state,change,reviewed=false){
            if(change.kind==="delete"){
                const localId=findLocal(state,change.id);
                const stop=local.readStops().find(s=>s.id===localId);
                requireOk(stop&&equal(stop,state.applied.stops[localId])&&(reviewed||local.canRemove(stop)===true),
                    "SYNC_PROTECTED_REFERENCE");
            }else{
                requireOk(!findLocal(state,change.id),"SYNC_DELETION_REVIEW");
                const next=contract.normalizeStop({id:change.id,...flatten(change)});
                assertUnique(local.readStops(),next,next.id);
                requireOk(!local.readStops().some(s=>s.id===next.id),"SYNC_MAPPING_REQUIRED");
            }
            return true;
        }
        async function beforeDispatch(envelope){
            if(!isRemoval(envelope.operation))return true;
            const state=await baseline();
            const reviewed=envelope.operation.changes.every(c=>c.kind==="delete")&&verifyDeletionIntent(state,envelope);
            return envelope.operation.changes.every(c=>checkRemoval(state,c,reviewed));
        }
        async function applyIntent(envelope){
            const state=await baseline(),r=state.snapshot.record;
            requireOk(envelope.operation.epoch===r.epoch);
            const changes=envelope.operation.changes;
            if(isRemoval(envelope.operation)){
                const reviewed=changes.every(c=>c.kind==="delete")&&verifyDeletionIntent(state,envelope);
                return changes.every(c=>checkRemoval(state,c,reviewed));
            }
            if(changes.some(c=>c.kind==="private")){
                requireOk(changes.length===1,"SYNC_OPERATION_INVALID");
                const c=changes[0];
                if(c.field==="homeByEnabled"){
                    const current=local.readPreference();
                    if(current===c.value)return true;
                    requireOk(c.baseFieldRevision===pref(r).revision&&
                        current===state.applied.homeByEnabled,"SYNC_LOCAL_CONFLICT");
                    authorized();return await local.writePreference(c.value)===true;
                }
                const current=local.readHome();
                if(equal(homeValue(current),c.value))return true;
                requireOk(c.baseFieldRevision===r.ownerPrivate.home.revision&&equal(homeValue(current),r.ownerPrivate.home.value)&&c.value!==null,"SYNC_LOCAL_CONFLICT");
                const next=contract.normalizeHome({...c.value.identity,...c.value.pin});
                authorized();return await local.writeHome(next)===true;
            }
            const before=local.readStops(),stops=clone(before);
            for(const c of changes){
                if(c.kind==="create"){
                    const next=contract.normalizeStop({id:c.localId,...flatten(c)});
                    requireOk(next&&equal(groups(next),Object.fromEntries(FIELDS.map(f=>[f,c[f]]))),"SYNC_LOCAL_CONFLICT");
                    rejectTombstone(state.snapshot,next);
                    const old=stops.find(s=>s.id===c.localId);
                    if(old){requireOk(equal(groups(old),groups(next)),"SYNC_LOCAL_CONFLICT");continue;}
                    assertUnique(stops,next,c.localId);
                    stops.push(next);continue;
                }
                requireOk(c.kind==="edit","SYNC_OPERATION_INVALID");
                const localId=Object.keys(state.mapping).find(k=>state.mapping[k]===c.id);
                const i=stops.findIndex(s=>s.id===localId),old=stops[i],remote=r.stops[c.id];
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
                stops[i]=next;
            }
            if(equal(before,stops))return true;
            authorized();return await local.writeStops(stops)===true;
        }
        async function applyReceipt(envelope,receipt){
            const state=await baseline();
            const snapshot=validateSnapshot(await request("sharedSync"),scope);
            requireOk(snapshot.record.epoch===envelope.operation.epoch&&snapshot.record.revision>=receipt.revision,"SYNC_BASELINE_REQUIRED");
            if(envelope.proof.workbook){
                // The proof-bearing readd receipt installs only its new
                // generation; never project unrelated pending edits.
                return applyWorkbookReaddReceipt(state,snapshot,envelope,receipt);
            }
            if(isRemoval(envelope.operation)){
                const onlyConfirmedRemovals=hasRemovalOwner&&envelope.operation.changes.every(c=>c.kind==="delete");
                if(onlyConfirmedRemovals)
                    for(const c of envelope.operation.changes)
                        requireOk(!snapshot.record.stops[c.id]&&
                            snapshot.record.tombstones[c.id+":"+c.generation]?.deletedRevision===receipt.revision,
                            "SYNC_DELETION_REVIEW");
                const b=deletionBoundary();
                if(b)requireOk(onlyConfirmedRemovals&&matchesDeletionReceipt(b,envelope.operation),"SYNC_DELETION_REVIEW");
                else if(deletionGate()&&onlyConfirmedRemovals)
                    requireOk(envelope.operation.changes.every(c=>{
                        const id=findLocal(state,c.id);
                        return !id||local.canRemove(state.applied.stops[id])===true;
                    }),"SYNC_DELETION_REVIEW");
                if(b&&onlyConfirmedRemovals&&b.event.references.every(ref=>
                    !findLocal(state,ref.serverId)&&!local.readStops().some(row=>row.id===ref.localId))){
                    requireOk(state.journal===null&&deletionGate().verifyAddressDeletion(b)&&
                        deletionGate().boundaryState(b)==="committed","SYNC_DELETION_REVIEW");
                    return true;
                }
                await projectSnapshot(state,snapshot,{onlyConfirmedRemovals});
                if(onlyConfirmedRemovals){
                    const after=await baseline();
                    requireOk(envelope.operation.changes.every(c=>!findLocal(after,c.id)),"SYNC_LOCAL_APPLY_REQUIRED");
                }
                return true;
            }
            const mapping={...state.mapping};
            for(const [localId,serverId] of Object.entries(receipt.idRemap??{})){
                requireOk(local.readStops().some(s=>s.id===localId)&&(!Object.hasOwn(mapping,localId)||mapping[localId]===serverId),
                    "SYNC_MAPPING_REQUIRED");
                mapping[localId]=serverId;
            }
            validateMappings(mapping,snapshot,true);
            checkProgress(state.snapshot,snapshot);
            checkMappedGenerations(state,snapshot);
            const applied=clone(state.applied);
            for(const c of envelope.operation.changes){
                if(c.kind==="create"){
                    applied.stops[c.localId]=contract.normalizeStop({id:c.localId,...flatten(c)});
                }else if(c.kind==="private"){
                    if(c.field==="homeByEnabled")applied.homeByEnabled=c.value;
                    else applied.home=contract.normalizeHome({...c.value.identity,...c.value.pin});
                }else{
                    const localId=Object.keys(mapping).find(k=>mapping[k]===c.id);
                    requireOk(localId&&applied.stops[localId],"SYNC_MAPPING_REQUIRED");
                    const g=groups(applied.stops[localId]);
                    for(const [f,d] of Object.entries(c.fields))g[f]=d.value;
                    applied.stops[localId]=contract.normalizeStop({id:localId,...flatten(g)});
                }
            }
            checkDeletedMappings(mapping,snapshot,applied);
            // Keep the acknowledged local values separate from the latest
            // server snapshot, which may include other devices' changes.
            await persist({version:3,snapshot,mapping,applied,journal:null});
            return true;
        }
        function workbookReaddRow(envelope){
            const change=envelope.operation.changes[0];
            requireOk(envelope.proof.workbook&&envelope.operation.changes.length===1&&change.kind==="readd",
                "SYNC_OPERATION_INVALID");
            // This ID is durable in the original operation, and is not the
            // retired local ID or the canonical server ID. Replays use it.
            const row=contract.normalizeStop({id:"job_"+envelope.operation.operationId,...flatten(change)});
            requireOk(row&&equal(groups(row),Object.fromEntries(FIELDS.map(f=>[f,change[f]]))),"SYNC_LOCAL_CONFLICT");
            return row;
        }
        async function applyWorkbookReaddReceipt(state,snapshot,envelope,receipt){
            const c=envelope.operation.changes[0],row=workbookReaddRow(envelope),remote=snapshot.record.stops[c.id];
            checkProgress(state.snapshot,snapshot);checkMappedGenerations(state,snapshot);
            requireOk(state.journal===null&&remote?.generation===c.generation+1&&
                snapshot.record.tombstones[c.id+":"+c.generation]?.deletedRevision===c.deletedRevision&&
                FIELDS.every(f=>remote[f].revision===receipt.revision&&equal(remote[f].value,c[f]))&&
                (!findLocal(state,c.id)||findLocal(state,c.id)===row.id)&&
                (!Object.hasOwn(state.mapping,row.id)||state.mapping[row.id]===c.id),
                "SYNC_DELETION_REVIEW");
            requireOk(!matchingHistory(snapshot.record,row).some(t=>t.id!==c.id)&&
                !Object.values(snapshot.record.tombstones).some(t=>t.id===c.id&&t.generation>c.generation)&&
                Object.values(snapshot.record.stops).filter(s=>keys(s.identity.value).some(k=>keys(row).includes(k))).length===1,
                "SYNC_DELETION_REVIEW");
            const before=local.readStops(),current=before.find(s=>s.id===row.id);
            assertUnique(before,row,row.id);
            requireOk(!current||equal(current,row),"SYNC_LOCAL_CONFLICT");
            requireOk(!Object.hasOwn(state.applied.stops,row.id)||equal(state.applied.stops[row.id],row),"SYNC_LOCAL_CONFLICT");
            const mapping={...state.mapping,[row.id]:c.id},applied=clone(state.applied);
            applied.stops[row.id]=row;
            validateMappings(mapping,snapshot,true);checkDeletedMappings(mapping,snapshot,applied);
            const projection={changedLocalIds:[row.id],homeChanged:false,preferenceChanged:false};
            if(!current){
                authorized();
                requireOk(isConnected()&&local.canProject(projection)===true,"SYNC_ROUTE_REVIEW");
                requireOk(local.writeStops([...before,row])===true,"SYNC_LOCAL_APPLY_REQUIRED");
            }
            // A crash between this local write and baseline persistence is
            // recoverable via the durable receipt and deterministic ID.
            const expected=current?before:[...before,row];
            requireOk(equal(local.readStops(),expected),"SYNC_LOCAL_APPLY_REQUIRED");
            await persist({version:3,snapshot,mapping,applied,journal:null});
            if(typeof local.onProjection==="function")local.onProjection(projection);
            return true;
        }
        async function applyResolution(envelope,snapshot){
            const state=await baseline();
            validateSnapshot(snapshot,scope);checkProgress(state.snapshot,snapshot);
            checkMappedGenerations(state,snapshot);
            const current=byId(local.readStops()),home=local.readHome(),preference=local.readPreference();
            const applied=clone(state.applied);
            // Restore only the protected Home after the exact queued request
            // was definitively rejected. Later address intents and their
            // local rows stay untouched. The durable reviewed snapshot
            // allows retry after a crash before the baseline commit.
            const change=envelope.operation.changes[0],shared=snapshot.record.ownerPrivate.home.value;
            if(envelope.operation.changes.length===1&&change.kind==="private"&&change.field==="home"&&
                change.value&&change.value.pin.pinStatus!=="manual"&&shared?.pin?.pinStatus==="manual"){
                requireOk(state.journal===null&&isConnected(),"SYNC_PENDING_REVIEW");
                requireOk(equal(homeValue(home),change.value)||equal(homeValue(home),shared),"SYNC_LOCAL_CONFLICT");
                validateMappings(state.mapping,snapshot,true);
                checkDeletedMappings(state.mapping,snapshot,applied);
                const target=contract.normalizeHome({...shared.identity,...shared.pin});
                const projection={changedLocalIds:[],homeChanged:true,preferenceChanged:false,verifiedHomeChange:true};
                if(!equal(home,target)){
                    authorized();
                    requireOk(local.canProject(projection)===true,"SYNC_ROUTE_REVIEW");
                    requireOk(local.writeHome(target)===true,"SYNC_LOCAL_APPLY_REQUIRED");
                }
                requireOk(equal(local.readHome(),target)&&equal(byId(local.readStops()),current)&&
                    local.readPreference()===preference,"SYNC_LOCAL_APPLY_REQUIRED");
                applied.home=target;
                await persist({...state,snapshot,applied});
                if(typeof local.onProjection==="function")local.onProjection(projection);
                return true;
            }
            // If a previous attempt already completed local projection but
            // crashed before queue removal, recognize the exact committed result.
            if(equal(state.snapshot,snapshot)&&Object.keys(state.mapping).length===Object.keys(snapshot.record.stops).length&&
                Object.entries(state.mapping).every(([k,v])=>snapshot.record.stops[v]&&
                    equal(groups(state.applied.stops[k]),remoteGroups(snapshot.record.stops[v])))&&
                equal(homeValue(state.applied.home),snapshot.record.ownerPrivate.home.value)&&
                (pref(snapshot.record).value===null||pref(snapshot.record).value===state.applied.homeByEnabled)&&
                equal(current,state.applied.stops)&&equal(home,state.applied.home)&&preference===state.applied.homeByEnabled)return true;
            if(envelope.operation.changes.every(c=>c.kind==="delete")){
                const b=deletionBoundary();
                if(b&&matchesDeletionOperation(b,envelope.operation)&&b.event.references.every(ref=>
                    snapshot.record.stops[ref.serverId]?.generation===ref.generation))
                    deletionGate().clearAddressDeletion(b,{cancel:true});
                // Delete intents make no local changes before confirmation.
                // Adopt only the reviewed shared snapshot on rejection.
                await projectSnapshot(state,snapshot);
                return true;
            }
            for(const c of envelope.operation.changes){
                if(c.kind==="private"){
                    if(c.field==="homeByEnabled")applied.homeByEnabled=c.value;
                    else applied.home=c.value===null?null:contract.normalizeHome({...c.value.identity,...c.value.pin});
                }else if(c.kind==="edit"){
                    const localId=findLocal(state,c.id),remote=snapshot.record.stops[c.id];
                    requireOk(localId&&remote&&remote.generation===c.generation,"SYNC_DELETION_REVIEW");
                    const g=groups(applied.stops[localId]);
                    for(const [f,d] of Object.entries(c.fields))g[f]=d.value;
                    applied.stops[localId]=contract.normalizeStop({id:localId,...flatten(g)});
                }else throw fail("SYNC_PENDING_REVIEW");
            }
            requireOk(equal(current,applied.stops)&&equal(home,applied.home)&&preference===applied.homeByEnabled,"SYNC_LOCAL_CONFLICT");
            // The original intent is already durable. Record it as the local
            // before-image, not a server acknowledgement. Projection journals
            // the approved shared target before writing any local field.
            const next={...state,applied};
            await persist(next);
            await projectSnapshot(next,snapshot);
            return true;
        }
        // The queue deliberately does not persist a rejection as a receipt.
        // Retain only this controller's observed definitive field rejection.
        // Unknown outcomes and a restarted controller do not qualify.
        let rejectedRouteEdit=null;
        async function queueRequest(kind,envelope){
            rejectedRouteEdit=null;
            try{return await request(kind,envelope);}
            catch(error){
                if(kind==="sharedSync"&&error?.statusCode===409&&error.code==="FIELD_CONFLICT"&&
                    envelope?.operation?.changes.length===1&&envelope.operation.changes[0].kind==="edit")
                    rejectedRouteEdit=clone(envelope);
                throw error;
            }
        }
        const queue=queueApi.createQueue({scope,store,locks,crypto,request:queueRequest,canUseLocal,isConnected,applyIntent,applyReceipt,applyResolution,beforeDispatch,onState});
        let lastReview=null;
        async function acceptSharedReview(operationId){
            return serial(async()=>{
                requireOk(lastReview?.operationId===operationId,"SYNC_REVIEW_CHANGED");
                const reviewed=lastReview.snapshot,entries=lastReview.entries;lastReview=null;
                if(entries)requireOk(equal(await queue.inspect(),entries),"SYNC_REVIEW_CHANGED");
                return queue.resolveRejected(operationId,reviewed,async snapshot=>{
                    const fresh=validateSnapshot(await request("sharedSync"),scope);
                    return equal(snapshot,fresh);
                });
            });
        }
        function compareInitial(snapshot){
            validateSnapshot(snapshot,scope);
            const stops=local.readStops(), mapping={}, conflicts=[], differences=[];
            const remote=Object.values(snapshot.record.stops);
            for(const stop of stops){
                const matches=remote.filter(s=>keys(flatten(remoteGroups(s))).some(k=>keys(stop).includes(k)));
                if(matches.length!==1 || Object.values(mapping).includes(matches[0]?.id)){
                    conflicts.push({type:"address",address:stop.address,reason:matches.length===0?"not in shared record":"ambiguous identity"});
                    continue;
                }
                mapping[stop.id]=matches[0].id;
                const remoteValues=remoteGroups(matches[0]), localValues=groups(stop);
                if(localValues.pin.pinStatus==="manual"&&remoteValues.pin.pinStatus!=="manual")
                    conflicts.push({type:"address",address:stop.address,reason:"Shared record would downgrade a manual pin"});
                for(const f of FIELDS)if(!equal(localValues[f],remoteValues[f]))
                    differences.push({type:"address",address:stop.address,field:f,local:localValues[f],shared:remoteValues[f]});
            }
            if(!equal(homeValue(local.readHome()),snapshot.record.ownerPrivate.home.value)){
                if(snapshot.record.ownerPrivate.home.value===null)conflicts.push({type:"home",reason:"Shared Home is missing"});
                else {
                    const localHome=homeValue(local.readHome()),sharedHome=snapshot.record.ownerPrivate.home.value;
                    if(localHome?.pin.pinStatus==="manual"&&sharedHome.pin.pinStatus!=="manual"&&
                        keys(localHome.identity).some(k=>keys(sharedHome.identity).includes(k)))
                        conflicts.push({type:"home",reason:"Shared Home would downgrade a manual pin"});
                    differences.push({type:"home",field:"home",local:localHome,shared:sharedHome});
                }
            }
            if(pref(snapshot.record).value===null)conflicts.push({type:"preference",reason:"Shared Home By is uninitialized"});
            else if(pref(snapshot.record).value!==local.readPreference())
                differences.push({type:"preference",field:"homeByEnabled",local:local.readPreference(),shared:pref(snapshot.record).value});
            return {mapping,conflicts,differences,localCount:stops.length,sharedCount:remote.length};
        }
        async function onboarding(){
            return serial(async()=>{
                authorized();
                if(await store.read(key)!==null){await baseline();return {initialized:true};}
                requireOk(isConnected(),"SYNC_CONSOLIDATION_REQUIRED");
                const snapshot=validateSnapshot(await request("sharedSync"),scope);
                return {initialized:false,...compareInitial(snapshot),revision:snapshot.record.revision,epoch:snapshot.record.epoch};
            });
        }
        async function joinReviewed(review){
            return serial(async()=>{
                authorized();requireOk(isConnected()&&await store.read(key)===null,"SYNC_CONSOLIDATION_REQUIRED");
                requireOk((await queue.inspect()).length===0,"SYNC_PENDING_REVIEW");
                const snapshot=validateSnapshot(await request("sharedSync"),scope), current=compareInitial(snapshot);
                requireOk(review&&review.epoch===snapshot.record.epoch&&review.revision===snapshot.record.revision&&
                    equal(review.mapping,current.mapping)&&equal(review.differences,current.differences)&&
                    review.localCount===current.localCount&&review.sharedCount===current.sharedCount&&!current.conflicts.length,"SYNC_CONSOLIDATION_REQUIRED");
                const applied={stops:byId(local.readStops()),home:local.readHome(),homeByEnabled:local.readPreference()};
                await persist({version:3,snapshot,mapping:current.mapping,applied,journal:null});
                // Additional remote addresses are projected on the normal path.
                return true;
            });
        }
        async function initialize(snapshot,mapping){
            snapshot=clone(snapshot);mapping=clone(mapping);
            return serial(async()=>{
                authorized();requireOk(await store.read(key)===null,"SYNC_BASELINE_EXISTS");
                requireOk((await queue.inspect()).length===0,"SYNC_PENDING_REVIEW");
                validateSnapshot(snapshot,scope);validateMappings(mapping,snapshot);
                const stops=local.readStops();
                requireOk(stops.length===Object.keys(mapping).length&&Object.keys(mapping).length===Object.keys(snapshot.record.stops).length&&
                    stops.every(s=>Object.hasOwn(mapping,s.id)&&equal(groups(s),remoteGroups(snapshot.record.stops[mapping[s.id]])))&&
                    equal(homeValue(local.readHome()),snapshot.record.ownerPrivate.home.value)&&
                    typeof local.readPreference()==="boolean"&&
                    (pref(snapshot.record).value===null||pref(snapshot.record).value===local.readPreference()),"SYNC_CONSOLIDATION_REQUIRED");
                await persist({version:3,snapshot,mapping,applied:{stops:Object.fromEntries(stops.map(s=>[s.id,s])),home:local.readHome(),homeByEnabled:local.readPreference()},journal:null});
                return true;
            });
        }
        async function submit(build,reviewedDeletion=null){
            const result=await serial(async()=>{
                const state=await recoverProjection(),pending=await queue.inspect();
                requireOk(pending.every(e=>e.intentApplied&&!e.resolution&&!isRemoval(e.envelope.operation)),"SYNC_PENDING_REVIEW");
                const built=build(state,pending);
                const changes=Array.isArray(built)?built:built?[built]:[];
                if(!changes.length)return false;
                const {record:r,proofs:p}=state.snapshot;
                // Validate all rows before any local mutation; the engine's
                // bounded operation limit applies to each actual import batch.
                requireOk(changes.length<=100,"SYNC_IMPORT_LIMIT");
                const envelope={operation:{schemaVersion:1,epoch:r.epoch,operationId:crypto.randomUUID(),baseRevision:r.revision,changes:changes.map(x=>x.change)},
                    proof:{root:p.root,changes:changes.map(x=>x.proof)}};
                if(reviewedDeletion!==null){
                    const ids=envelope.operation.changes.map(c=>findLocal(state,c.id));
                    const gate=deletionGate();
                    requireOk(typeof gate?.prepareAddressDeletion==="function"&&gate.canWrite()&&
                        equal(gate.readAddressDeletionWork(),reviewedDeletion),"SYNC_DELETION_REVIEW");
                    // The ordinary queue already durably records an unused
                    // address deletion. Do not create a route-work fence
                    // when the existing owner verifies there is no work.
                    if(ids.some(id=>local.canRemove(state.applied.stops[id])!==true))
                        await prepareDeletion(deletionEvent(state,ids,envelope.operation.operationId),reviewedDeletion);
                }
                await queue.enqueue(envelope);return true;
            });
            return result;
        }
        function buildStop(next,expected,state,pending,stops){
                const old=stops.find(s=>s.id===next.id)||null;
                requireOk(equal(old,expected),"SYNC_LOCAL_CONFLICT");
                requireOk(equal(contract.normalizeStop(next),next),"SYNC_OPERATION_INVALID");
                assertUnique(stops,next,next.id);
                if(old?.pinStatus==="manual" && next.pinStatus!=="manual")throw fail("MANUAL_PIN_PROTECTED");
                const g=groups(next),serverId=state.mapping[next.id],r=state.snapshot.record,p=state.snapshot.proofs;
                if(!old){
                    rejectTombstone(state.snapshot,next);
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
        }
        function saveStop(next,expected){
            next=clone(next);expected=expected?clone(expected):null;
            return submit((state,pending)=>buildStop(next,expected,state,pending,local.readStops()));
        }
        function saveStops(next,expected){
            next=clone(next);expected=clone(expected);
            return submit((state,pending)=>{
                const current=local.readStops(),before=byId(expected),after=byId(next);
                requireOk(equal(byId(current),before),"SYNC_LOCAL_CONFLICT");
                requireOk(Object.keys(before).every(k=>Object.hasOwn(after,k)),"SYNC_DELETION_REVIEW");
                const claimed=new Set();
                for(const stop of next)for(const k of keys(stop)){
                    requireOk(!claimed.has(k),"SYNC_DUPLICATE_REVIEW");claimed.add(k);
                }
                return next.filter(s=>!equal(s,before[s.id]??null)).map(s=>
                    buildStop(s,before[s.id]??null,state,pending,current)).filter(Boolean);
            });
        }
        // A route backup may carry obsolete permanent data. A synchronized
        // restore must not replace it, silently remap it, or revive a tombstone.
        async function verifyRestore(stops,home){
            return serial(async()=>{
                const state=await recoverProjection();
                requireOk((await queue.inspect()).length===0&&isConnected(),"SYNC_PENDING_REVIEW");
                const fresh=validateSnapshot(await request("sharedSync"),scope);
                authorized();checkProgress(state.snapshot,fresh);
                requireOk(equal(fresh.record,state.snapshot.record)&&
                    equal(byId(stops),state.applied.stops)&&equal(home,state.applied.home)&&
                    equal(byId(local.readStops()),state.applied.stops)&&equal(local.readHome(),state.applied.home)&&
                    Object.keys(state.mapping).length===Object.keys(fresh.record.stops).length&&
                    Object.entries(state.mapping).every(([k,v])=>equal(groups(state.applied.stops[k]),remoteGroups(fresh.record.stops[v])))&&
                    equal(homeValue(state.applied.home),fresh.record.ownerPrivate.home.value)&&
                    local.readPreference()===state.applied.homeByEnabled&&
                    (pref(fresh.record).value===null||pref(fresh.record).value===state.applied.homeByEnabled),
                    "SYNC_RESTORE_REVIEW");
                return true;
            });
        }
        // Verify only referenced route/gig identities against the current
        // authorized snapshot. Never project, dispatch, clear or rebase the
        // permanent-data queue during the exclusive route restore.
        // Read-only inbox staging while an unrelated shared field conflict is
        // awaiting review. No queue dispatch, baseline rewrite or new address.
        // Hold the same controller lock through the synchronous route commit.
        function verifiedLiveWorkbookGeneration(snapshot,sid,stop,{currentReaddIds=[]}={}){
            const row=snapshot.record.stops[sid];
            if(!row)return false;
            const tombs=relevantHistory(snapshot.record,sid,stop);
            if(row.generation===1)return tombs.length===0;
            // A current, already mapped, unambiguously live generation is
            // a reference, not resurrection. Never authorize an edit or
            // a generation jump using this condition.
            return currentReaddIds.includes(stop.id)&&tombs.length>0&&tombs.every(t=>t.id===sid&&t.generation<row.generation)&&
                tombs.some(t=>t.generation===row.generation-1&&t.addressKeys.some(k=>keys(stop).includes(k)));
        }
        function withVerifiedWorkbookReferences(expectedStops,referencedIds,commit,{currentReaddIds=[]}={}){
            const expected=clone(expectedStops),ids=clone(referencedIds);
            return serial(async()=>{
                const state=await baseline();
                requireOk(isConnected()&&state.journal===null&&typeof commit==="function"&&
                    Array.isArray(ids)&&ids.length>0&&ids.every(id)&&new Set(ids).size===ids.length,
                    "SYNC_WORKBOOK_REVIEW");
                const pending=await queue.inspect(),current=byId(local.readStops());
                requireOk(equal(current,byId(expected)),"SYNC_LOCAL_CONFLICT");
                const fresh=validateSnapshot(await request("sharedSync"),scope);
                checkProgress(state.snapshot,fresh);
                checkMappedGenerations(state,fresh);
                requireOk(isConnected()&&equal(byId(local.readStops()),current),"SYNC_WORKBOOK_REVIEW");
                for(const localId of ids){
                    const stop=current[localId],sid=state.mapping[localId],prior=state.snapshot.record.stops[sid],
                        next=fresh.record.stops[sid],applied=state.applied.stops[localId];
                    requireOk(stop&&applied&&prior&&next&&prior.generation===next.generation&&
                        verifiedLiveWorkbookGeneration(fresh,sid,stop,{currentReaddIds})&&
                        ["identity","pin","source"].every(f=>equal(groups(stop)[f],groups(applied)[f])&&
                            equal(groups(stop)[f],prior[f].value)&&equal(groups(stop)[f],next[f].value))&&
                        Object.values(fresh.record.stops).filter(s=>keys(flatten(remoteGroups(s)))
                            .some(k=>keys(stop).includes(k))).length===1&&
                        !pending.some(e=>e.envelope.operation.changes.some(c=>c.id===sid||c.localId===localId||
                            ((c.kind==="create"||c.kind==="readd")&&keys(c.identity).some(k=>keys(stop).includes(k))))),
                        "SYNC_WORKBOOK_REVIEW");
                }
                authorized();
                requireOk(isConnected()&&equal(byId(local.readStops()),current),"SYNC_WORKBOOK_REVIEW");
                return commit();
            });
        }
        function withVerifiedWorkbookWrites(expectedStops,proposedStops,referencedIds,commit,options={}){
            return serial(()=>verifiedWorkbookWrites(expectedStops,proposedStops,referencedIds,commit,options));
        }
        async function verifiedWorkbookWrites(expectedStops,proposedStops,referencedIds,commit,{currentReaddIds=[]}={}){
            const expected=clone(expectedStops),proposed=clone(proposedStops),ids=clone(referencedIds);
            const state=await baseline(),pending=await queue.inspect(),current=byId(local.readStops());
            // A prior durable create owns its local ID, including if
            // interruption preceded the first local write. Match only
            // its complete exact intent, never merely the address.
            const retry=pending.length===2?pending[1]:null;
            for(const c of retry?.envelope.operation.changes||[]){
                if(c.kind!=="create"||current[c.localId]||proposed.some(s=>s.id===c.localId))continue;
                const candidates=proposed.filter(s=>!current[s.id]&&ids.includes(s.id)&&
                    equal(groups(s),Object.fromEntries(FIELDS.map(f=>[f,c[f]]))));
                requireOk(candidates.length===1,"SYNC_PENDING_REVIEW");
                const stop=candidates[0],index=ids.indexOf(stop.id);
                stop.id=c.localId;ids[index]=c.localId;
            }
            const target=byId(proposed);
            requireOk(isConnected()&&state.journal===null&&typeof commit==="function"&&
                equal(current,byId(expected))&&Array.isArray(ids)&&ids.length>0&&ids.every(id)&&
                new Set(ids).size===ids.length&&ids.every(k=>Object.hasOwn(target,k))&&
                Object.keys(current).every(k=>Object.hasOwn(target,k))&&
                Object.keys(target).every(k=>ids.includes(k)||equal(target[k],current[k]))&&
                pending.length<=2,"SYNC_WORKBOOK_REVIEW");
            const head=pending[0],tail=pending[1];
            requireOk(!head||(head.intentApplied&&!head.receipt&&!head.resolution&&
                head.envelope.operation.changes.every(c=>c.kind==="edit"||c.kind==="private")),"SYNC_PENDING_REVIEW");
            requireOk(!tail||(!tail.resolution&&tail.independentWorkbook===true&&tail.envelope.operation.changes.every(c=>c.kind==="create"||c.kind==="edit")),
                "SYNC_PENDING_REVIEW");
            const fresh=validateSnapshot(await request("sharedSync"),scope);
            checkProgress(state.snapshot,fresh);checkMappedGenerations(state,fresh);
            const claimed=new Set(),built=[],matchedTail=new Set();
            for(const stop of proposed){
                requireOk(equal(contract.normalizeStop(stop),stop),"SYNC_OPERATION_INVALID");
                for(const key of keys(stop)){requireOk(!claimed.has(key),"SYNC_DUPLICATE_REVIEW");claimed.add(key);}
            }
            function overlapsHead(localId,stop){
                const sid=state.mapping[localId],stopKeys=new Set(keys(stop));
                return Boolean(head?.envelope.operation.changes.some(c=>
                    (c.kind==="edit"&&(c.id===sid||
                        (c.fields.identity&&keys(c.fields.identity.value).some(k=>stopKeys.has(k)))||
                        (fresh.record.stops[c.id]&&keys(fresh.record.stops[c.id].identity.value).some(k=>stopKeys.has(k)))))));
            }
            for(const localId of ids){
                const stop=target[localId],old=current[localId],sid=state.mapping[localId],prior=state.snapshot.record.stops[sid],
                    remote=fresh.record.stops[sid],applied=state.applied.stops[localId],stopKeys=keys(stop);
                const currentReadd=Boolean(old&&prior&&remote&&prior.generation===remote.generation&&
                    remote.generation>1&&equal(old,stop)&&verifiedLiveWorkbookGeneration(fresh,sid,stop,{currentReaddIds}));
                requireOk(!overlapsHead(localId,stop)&&(currentReadd||relevantHistory(fresh.record,sid,stop).length===0),"SYNC_WORKBOOK_REVIEW");
                const matches=Object.values(fresh.record.stops).filter(s=>keys(s.identity.value).some(k=>stopKeys.includes(k)));
                const queued=tail?.envelope.operation.changes.find(c=>c.kind==="create"?c.localId===localId:c.id===sid);
                if(queued){
                    matchedTail.add(queued);
                    // Recover the exact durable tail, never manufacture a
                    // replacement request or discard an uncertain receipt.
                    if(queued.kind==="create"){
                        requireOk(equal(groups(stop),Object.fromEntries(FIELDS.map(f=>[f,queued[f]])))&&
                            (!old||equal(old,stop))&&matches.length<=1&&
                            (!matches.length||matches[0].generation===1&&equal(remoteGroups(matches[0]),groups(stop)))&&
                            (!sid||matches[0]?.id===sid),"SYNC_WORKBOOK_REVIEW");
                    }else{
                        requireOk(old&&prior&&remote&&prior.generation===1&&remote.generation===1&&
                            queued.generation===1&&matches.length===1&&matches[0].id===sid&&
                            Object.entries(queued.fields).every(([f,d])=>equal(groups(stop)[f],d.value)&&
                                (remote[f].revision===d.baseFieldRevision||equal(remote[f].value,d.value)))&&
                            FIELDS.filter(f=>!Object.hasOwn(queued.fields,f)).every(f=>
                                equal(groups(stop)[f],groups(old)[f])&&equal(groups(stop)[f],remote[f].value)),
                            "SYNC_WORKBOOK_REVIEW");
                    }
                    continue;
                }
                if(old){
                    requireOk(applied&&prior&&remote&&(currentReadd||prior.generation===1&&remote.generation===1)&&
                        matches.length===1&&matches[0].id===sid&&
                        ["identity","pin","source"].every(f=>equal(groups(old)[f],groups(applied)[f])&&
                            equal(groups(old)[f],prior[f].value)&&equal(groups(old)[f],remote[f].value)),
                        "SYNC_WORKBOOK_REVIEW");
                }else requireOk(!sid&&!matches.length,"SYNC_WORKBOOK_REVIEW");
                if(!equal(old??null,stop)){
                    requireOk(!tail,"SYNC_PENDING_REVIEW");
                    const change=buildStop(stop,old??null,state,pending,Object.values(current));
                    requireOk(change&&(change.change.kind==="create"||
                        Object.keys(change.change.fields).every(f=>prior[f].revision===remote[f].revision&&
                            equal(prior[f].value,remote[f].value))),"SYNC_WORKBOOK_REVIEW");
                    built.push(change);
                }
            }
            requireOk(!tail||matchedTail.size===tail.envelope.operation.changes.length,"SYNC_PENDING_REVIEW");
            requireOk(equal(byId(local.readStops()),current)&&equal(await queue.inspect(),pending)&&isConnected(),"SYNC_WORKBOOK_REVIEW");
            authorized();
            let operationId=tail?.envelope.operation.operationId;
            if(built.length){
                requireOk(built.length<=100,"SYNC_IMPORT_LIMIT");
                const changed=ids.filter(k=>!equal(current[k]??null,target[k]));
                requireOk(local.canProject({changedLocalIds:changed,homeChanged:false,preferenceChanged:false})===true,
                    "SYNC_ROUTE_REVIEW");
                const {record:r,proofs:p}=state.snapshot;
                operationId=crypto.randomUUID();
                await queue.enqueue({operation:{schemaVersion:1,epoch:r.epoch,operationId,baseRevision:r.revision,
                    changes:built.map(x=>x.change)},proof:{root:p.root,changes:built.map(x=>x.proof)}},
                    {independentWorkbook:Boolean(head)});
            }
            if(operationId){
                if(head){
                    const result=await queue.resumeIndependent(operationId,async(h,e)=>
                        equal(h,head)&&e.envelope.operation.operationId===operationId&&
                        e.envelope.operation.changes.every(c=>c.kind==="create"||c.kind==="edit")&&
                        isConnected()&&canUseLocal()===true);
                    requireOk(result.independentApplied===true,"SYNC_PENDING_REVIEW");
                }else{
                    const result=await queue.resume();
                    requireOk(!result.pending&&!result.paused,"SYNC_PENDING_REVIEW");
                }
            }
            // A confirmed receipt updates the existing baseline without
            // pulling over the rejected head. Re-read exact references
            // and all other pending entries before staging.
            const after=await baseline(),remaining=await queue.inspect(),actual=byId(local.readStops());
            const verified=validateSnapshot(await request("sharedSync"),scope);
            checkProgress(after.snapshot,verified);checkMappedGenerations(after,verified);
            requireOk(equal(remaining,head?[head]:[])&&equal(actual,target)&&isConnected()&&
                ids.every(k=>{
                    const sid=after.mapping[k],remote=verified.record.stops[sid],base=after.snapshot.record.stops[sid];
                    return remote&&base&&remote.generation===base.generation&&
                        verifiedLiveWorkbookGeneration(verified,sid,actual[k],{currentReaddIds})&&
                        ["identity","pin","source"].every(f=>equal(groups(actual[k])[f],remote[f].value)&&
                            equal(groups(actual[k])[f],base[f].value));
                })&&equal(byId(local.readStops()),actual),"SYNC_WORKBOOK_REVIEW");
            authorized();
            return commit(Object.values(actual));
        }
        // Recovery depends on the exact durable tail, not on whichever
        // workbook export is now current. Never stage a route from recovery.
        // A proved readd may follow one disjoint, definitively rejected
        // edit/private head. Never apply that head's shared projection here.
        async function verifyIndependentReadd(head,entry){
            const state=await baseline(),envelope=entry.envelope,c=envelope.operation.changes[0],row=workbookReaddRow(envelope);
            requireOk(isConnected()&&state.journal===null&&head.intentApplied&&!head.receipt&&!head.resolution&&
                head.envelope.operation.changes.every(x=>x.kind==="edit"||x.kind==="private")&&
                envelope.operation.epoch===state.snapshot.record.epoch,"SYNC_PENDING_REVIEW");
            const fresh=validateSnapshot(await request("sharedSync"),scope);
            checkProgress(state.snapshot,fresh);checkMappedGenerations(state,fresh);
            requireOk(fresh.record.tombstones[c.id+":"+c.generation]?.deletedRevision===c.deletedRevision&&
                !matchingHistory(fresh.record,row).some(t=>t.id!==c.id)&&
                !Object.values(fresh.record.tombstones).some(t=>t.id===c.id&&t.generation>c.generation)&&
                !head.envelope.operation.changes.some(x=>x.kind==="edit"&&(x.id===c.id||
                    (x.fields.identity&&keys(x.fields.identity.value).some(k=>keys(row).includes(k)))||
                    (fresh.record.stops[x.id]&&keys(fresh.record.stops[x.id].identity.value).some(k=>keys(row).includes(k))))),
                "SYNC_WORKBOOK_REVIEW");
            const live=fresh.record.stops[c.id],mapped=findLocal(state,c.id),current=local.readStops(),existing=current.find(s=>s.id===row.id);
            requireOk((!live||live.generation===c.generation+1&&FIELDS.every(f=>equal(live[f].value,c[f])))&&
                (!mapped||mapped===row.id&&Boolean(entry.receipt))&&
                (!existing||Boolean(entry.receipt)&&equal(existing,row))&&
                !Object.values(fresh.record.stops).some(s=>s.id!==c.id&&keys(s.identity.value).some(k=>keys(row).includes(k))),
                "SYNC_DELETION_REVIEW");
            assertUnique(current,row,row.id);
            requireOk(equal(local.readStops(),current)&&isConnected()&&
                (existing||local.canProject({changedLocalIds:[row.id],homeChanged:false,preferenceChanged:false})===true),
                "SYNC_ROUTE_REVIEW");
            authorized();return true;
        }
        async function resumeIndependentReadd(head,entry){
            return queue.resumeIndependent(entry.envelope.operation.operationId,async(h,e)=>
                equal(h,head)&&equal(e.envelope,entry.envelope)&&await verifyIndependentReadd(h,e));
        }
        async function recoverIndependentWorkbookTail(){
            const entries=await queue.inspect(),head=entries[0],tail=entries[1];
            if(entries.length!==2||tail.independentWorkbook!==true||head.receipt||head.resolution)return false;
            if(tail.envelope.proof.workbook){
                const result=await resumeIndependentReadd(head,tail);
                return result.independentApplied===true||result.independentRejected===true;
            }
            const state=await baseline(),before=local.readStops(),target=byId(before),ids=[];
            requireOk(state.journal===null&&isConnected(),"SYNC_PENDING_REVIEW");
            for(const change of tail.envelope.operation.changes){
                if(change.kind==="create"){
                    const expected=contract.normalizeStop({id:change.localId,...flatten(change)});
                    requireOk(!target[change.localId]||equal(target[change.localId],expected),"SYNC_LOCAL_CONFLICT");
                    target[change.localId]=expected;ids.push(change.localId);
                }else{
                    const localId=findLocal(state,change.id),old=target[localId],applied=state.applied.stops[localId];
                    requireOk(old&&applied,"SYNC_MAPPING_REQUIRED");
                    const values=groups(old);
                    for(const [f,d] of Object.entries(change.fields)){
                        requireOk(equal(values[f],d.value)||equal(values[f],groups(applied)[f]),"SYNC_LOCAL_CONFLICT");
                        values[f]=d.value;
                    }
                    target[localId]=contract.normalizeStop({id:localId,...flatten(values)});ids.push(localId);
                }
            }
            // Recheck local busy/protected-reference guard before retry.
            const changed=ids.filter(k=>!equal(byId(before)[k]??null,target[k]));
            if(changed.length)requireOk(local.canProject({changedLocalIds:changed,homeChanged:false,preferenceChanged:false})===true,
                "SYNC_ROUTE_REVIEW");
            await verifiedWorkbookWrites(before,Object.values(target),ids,()=>true);
            return true;
        }
        async function verifyRouteRestore(stops,home,referencedIds=stops.map(s=>s.id),provenance=null,reviewLegacy=null){
            return serial(async()=>{
                const state=await baseline(),pending=await queue.inspect();
                requireOk(isConnected(),"SYNC_RESTORE_OFFLINE");
                const fresh=validateSnapshot(await request("sharedSync"),scope);
                authorized();
                const old=state.snapshot.record,record=fresh.record;
                requireOk(record.epoch===old.epoch&&record.revision>=old.revision&&
                    (record.revision!==old.revision||equal(record,old)),"SYNC_EPOCH_REVIEW");
                const current=byId(local.readStops()),source=byId(stops);
                requireOk(Array.isArray(referencedIds)&&new Set(referencedIds).size===referencedIds.length&&
                    referencedIds.every(k=>Object.hasOwn(source,k)),"SYNC_RESTORE_IDENTITY");
                const currentHome=local.readHome();
                requireOk(currentHome&&record.ownerPrivate.home.value,"SYNC_RESTORE_HOME");
                let proven = null;
                if (provenance !== null && provenance !== undefined) {
                    requireOk(provenance && typeof provenance === "object" && !Array.isArray(provenance) &&
                        Object.keys(provenance).length === 2 && typeof provenance.workspaceEpoch === "string" &&
                        uuid(provenance.workspaceEpoch) && Array.isArray(provenance.references),
                        "SYNC_RESTORE_IDENTITY");
                    requireOk(provenance.workspaceEpoch===record.epoch&&provenance.references.length===referencedIds.length,
                        "SYNC_RESTORE_DELETED");
                    proven = new Map();
                    for (const ref of provenance.references) {
                        requireOk(ref&&typeof ref === "object"&&!Array.isArray(ref)&&Object.keys(ref).length===3&&
                            id(ref.localId)&&id(ref.serverId)&&Number.isSafeInteger(ref.generation)&&ref.generation>0&&
                            !proven.has(ref.localId),"SYNC_RESTORE_IDENTITY");
                        proven.set(ref.localId,ref);
                    }
                    requireOk(referencedIds.every(id=>proven.has(id)),"SYNC_RESTORE_IDENTITY");
                }
                let invalidateTiming=!equal(homeValue(home),homeValue(currentHome))||
                    !equal(homeValue(currentHome),record.ownerPrivate.home.value)||
                    local.readPreference()!==state.applied.homeByEnabled||
                    (pref(record).value!==null&&pref(record).value!==local.readPreference());
                const remap=Object.create(null),used=new Set(),reviewed=[];
                const preferenceBefore=local.readPreference();
                for(const k of referencedIds){
                    const stop=source[k],identity=groups(stop).identity;
                    const candidates=Object.values(current).filter(s=>keys(s).some(key=>keys(stop).includes(key)));
                    requireOk(candidates.length===1&&routeIdentityMatches(stop,candidates[0]),"SYNC_RESTORE_IDENTITY");
                    const dest=candidates[0],sid=state.mapping[dest.id],prior=old.stops[sid],server=record.stops[sid];
                    let ref=proven?.get(k);
                    // An older backup cannot establish a generation. Only
                    // an explicit, one-use review of the current active
                    // binding may recover its route membership; it is not
                    // historical provenance and is never saved to the backup.
                    if(!proven && typeof reviewLegacy==="function" && prior && server &&
                        server.generation>1 && prior.generation===server.generation &&
                        equal(identity,groups(dest).identity) &&
                        equal(groups(dest),remoteGroups(server)) &&
                        equal(state.applied.stops[dest.id],dest) &&
                        record.tombstones[sid+":"+(server.generation-1)] &&
                        pending.length===0 && state.journal===null){
                        ref={localId:k,serverId:sid,generation:server.generation};
                        reviewed.push({...ref,address:dest.address});
                    }
                    const tombstoneOverlaps=(snapshot,serverId,stop)=>(
                        Object.values(snapshot.tombstones).some(t=>
                            (!ref||t.id!==serverId||t.generation>=ref.generation)&&
                            t.addressKeys.some(key=>keys(stop).includes(key)))
                    );
                    requireOk(!used.has(dest.id)&&prior&&server&&
                        (ref ? ref.serverId===sid&&ref.generation===prior.generation&&server.generation===ref.generation :
                            prior.generation===1&&server.generation===1)&&
                        !tombstoneOverlaps(record,sid,stop)&&!tombstoneOverlaps(old,sid,stop),
                        "SYNC_RESTORE_DELETED");
                    const currentIdentity=groups(dest).identity;
                    requireOk(equal(prior.identity.value,currentIdentity)&&equal(server.identity.value,currentIdentity)&&
                        server.identity.revision>=prior.identity.revision&&
                        Object.values(record.stops).filter(s=>keys(flatten(remoteGroups(s))).some(key=>keys(stop).includes(key))).length===1,
                        "SYNC_RESTORE_IDENTITY");
                    // Only overlapping pending operations block this restore.
                    requireOk(!pending.some(e=>e.envelope.operation.changes.some(c=>
                        c.id===sid||c.localId===dest.id||((c.kind==="create"||c.kind==="readd")&&
                        keys(c.identity).some(key=>keys(stop).includes(key))))),"SYNC_RESTORE_PENDING_ADDRESS");
                    if(state.journal){
                        const j=state.journal,target=j.target?.stops?.[dest.id];
                        requireOk(target&&j.mapping?.[dest.id]===sid&&equal(groups(target).identity,currentIdentity)&&
                            j.snapshot?.record?.stops?.[sid]?.generation===server.generation,"SYNC_RESTORE_PENDING_ADDRESS");
                    }
                    invalidateTiming ||= !equal(identity,currentIdentity)||!equal(groups(dest).pin,server.pin.value);
                    used.add(dest.id);remap[k]=dest.id;
                }
                if(reviewed.length){
                    // Review is allowed only against a fully current
                    // generation baseline, not a skipped deletion or re-add.
                    checkProgress(state.snapshot,fresh);
                    checkMappedGenerations(state,fresh);
                    requireOk(await reviewLegacy(clone(reviewed))===true,"SYNC_RESTORE_REVIEW_CANCELLED");
                    requireOk(isConnected(),"SYNC_RESTORE_OFFLINE");
                    const again=validateSnapshot(await request("sharedSync"),scope);
                    requireOk(equal(again.record,record)&&equal(await baseline(),state)&&
                        equal(await queue.inspect(),pending)&&equal(byId(local.readStops()),current)&&
                        equal(local.readHome(),currentHome)&&local.readPreference()===preferenceBefore,
                        "SYNC_RESTORE_REVIEW_CHANGED");
                    authorized();
                    return {remap,invalidateTiming:true,reviewedLegacy:true};
                }
                authorized();
                return {remap,invalidateTiming};
            });
        }
        // Capture provenance from the authorized shared snapshot at backup
        // creation. Local IDs are deliberately retained as the route file's
        // keys; the server ID and generation make their meaning portable.
        // Inactive route-sync mapping boundary. Reuse the existing approved
        // mapping and address lock; never infer a match from address text.
        function withVerifiedRouteMapping({online,allowDisplayPending=false,allowUnrelated=false,allowLocationPending=false,recoveryPins=false,readFresh=null},commit){
            return serial(async()=>{
                const state=await baseline();
                requireOk(typeof online==="boolean"&&typeof commit==="function"&&
                    state.journal===null&&(!online||isConnected()),"SYNC_ROUTE_REVIEW");
                const pending=await queue.inspect(),head=pending[0];
                const displayOnly=Boolean(allowDisplayPending===true&&online&&pending.length===1&&
                    head.intentApplied&&!head.receipt&&!head.resolution&&
                    head.envelope.operation.epoch===state.snapshot.record.epoch&&
                    head.envelope.operation.changes.length>0&&
                    head.envelope.operation.changes.every(c=>c.kind==="edit"&&
                        Object.keys(c.fields).length>0&&
                        Object.keys(c.fields).every(f=>f==="label"||f==="notes")));
                const isolated=allowUnrelated===true&&online;
                const change=head?.envelope.operation.changes[0];
                const disjointEdit=Boolean(isolated&&allowDisplayPending===true&&!displayOnly&&
                    pending.length===1&&head.intentApplied&&!head.receipt&&!head.resolution&&!head.independentWorkbook&&
                    rejectedRouteEdit&&equal(head.envelope,rejectedRouteEdit)&&
                    head.envelope.operation.epoch===state.snapshot.record.epoch&&
                    head.envelope.operation.baseRevision===state.snapshot.record.revision&&
                    head.envelope.operation.changes.length===1&&change?.kind==="edit"&&
                    Object.keys(change.fields).every(f=>["identity","pin","label","notes"].includes(f))&&
                    (Object.hasOwn(change.fields,"identity")||Object.hasOwn(change.fields,"pin")));
                // Offline route capture may use the existing verified
                // generation for exact queued same-address corrections.
                // No remote write is authorized until normal receipt/mapping
                // verification runs online again.
                const offlineEdits=allowLocationPending===true&&!online&&pending.some(e=>
                    e.envelope.operation.changes.some(c=>c.kind==="edit"&&
                        (Object.hasOwn(c.fields,"identity")||Object.hasOwn(c.fields,"pin"))))&&pending.every(e=>
                    e.intentApplied&&!e.receipt&&!e.resolution&&!e.independentWorkbook&&
                    e.envelope.operation.epoch===state.snapshot.record.epoch&&
                    e.envelope.operation.changes.every(c=>c.kind==="edit"&&
                        Object.keys(c.fields).length>0&&
                        Object.keys(c.fields).every(f=>["identity","pin","label","notes"].includes(f))));
                requireOk(pending.length===0||displayOnly||disjointEdit||offlineEdits,"SYNC_PENDING_REVIEW");
                const current=byId(local.readStops());
                // Only the ordinary empty-queue receiver may supply an
                // authenticated paired snapshot. Pending edits and offline
                // mapping keep the existing separate read.
                requireOk(readFresh===null||typeof readFresh==="function","SYNC_ROUTE_REVIEW");
                const paired=online&&pending.length===0&&readFresh?await readFresh():null;
                const fresh=online?validateSnapshot(paired??await request("sharedSync"),scope):state.snapshot;
                // In the isolated route reader only, validate the entire
                // retirement chain without projecting it. A changed generation
                // is never a usable mapping until the address owner reconciles it.
                checkProgress(state.snapshot,fresh,isolated&&hasRemovalOwner);
                checkMappedGenerations(state,fresh,isolated&&hasRemovalOwner);
                const expected=clone(state.applied.stops);
                const excludedKeys=new Set();
                if(displayOnly||disjointEdit||offlineEdits){
                    // Reconstruct only exact queued local edits. No
                    // guessing, dispatch, resolution or baseline change.
                    const entries=offlineEdits?pending:[head];
                    for(const c of entries.flatMap(e=>e.envelope.operation.changes)){
                        const localId=findLocal(state,c.id),old=expected[localId],
                            prior=state.snapshot.record.stops[c.id];
                        requireOk(old&&prior?.generation===c.generation&&
                            Object.entries(c.fields).every(([f,d])=>
                                d.baseFieldRevision===prior[f].revision&&
                                equal(groups(old)[f],prior[f].value)),"SYNC_PENDING_REVIEW");
                        const fields={...groups(old),...Object.fromEntries(Object.entries(c.fields).map(([f,d])=>[f,d.value]))};
                        const next=contract.normalizeStop({id:localId,...flatten(fields)});
                        requireOk(next&&equal(groups(next),fields)&&
                            (!offlineEdits||routeIdentityMatches(old,next)),"SYNC_PENDING_REVIEW");
                        expected[localId]=next;
                        if(disjointEdit){
                            const remote=fresh.record.stops[c.id];
                            requireOk(remote?.generation===c.generation&&
                                Object.entries(c.fields).some(([f,d])=>remote[f].revision>d.baseFieldRevision&&
                                    !equal(remote[f].value,d.value)),"SYNC_PENDING_REVIEW");
                            for(const row of [old,next,flatten(remoteGroups(prior)),flatten(remoteGroups(remote))])
                                for(const key of keys(row))excludedKeys.add(key);
                        }
                    }
                    requireOk(equal(local.readHome(),state.applied.home)&&
                        equal(homeValue(state.applied.home),fresh.record.ownerPrivate.home.value)&&
                        local.readPreference()===state.applied.homeByEnabled&&
                        (pref(fresh.record).value===null||pref(fresh.record).value===state.applied.homeByEnabled),
                        "SYNC_ROUTE_REVIEW");
                }
                requireOk(exact(current,Object.keys(state.mapping))&&
                    equal(current,expected)&&
                    (isolated||Object.keys(state.mapping).length===Object.keys(fresh.record.stops).length),
                    "SYNC_ROUTE_REVIEW");
                const references=[],deferredPins=[];
                const recoveringPins=recoveryPins===true&&isolated&&!pending.length&&
                    !deletionBoundary()&&deletionGate()?.canWrite?.()===false;
                for(const [localId,serverId] of Object.entries(state.mapping)){
                    const stop=current[localId],prior=state.snapshot.record.stops[serverId],
                        next=fresh.record.stops[serverId];
                    const fields=displayOnly||isolated?["identity","pin","source"]:FIELDS;
                    // A disputed identity, including either side's aliases,
                    // is never a portable dependency even if another row
                    // still has matching coordinates or a matching key.
                    if(disjointEdit&&(serverId===change.id||
                        [stop,prior&&flatten(remoteGroups(prior)),next&&flatten(remoteGroups(next))]
                            .filter(Boolean).some(row=>keys(row).some(k=>excludedKeys.has(k)))))continue;
                    const verifiedStop=offlineEdits?state.applied.stops[localId]:stop;
                    let verified=prior&&next&&prior.generation===next.generation&&
                        fields.every(f=>equal(groups(verifiedStop)[f],prior[f].value)&&
                            equal(groups(verifiedStop)[f],next[f].value));
                    // A confirmed pin correction does not change the identity
                    // or generation of the journal's work. The recovery owner
                    // may resolve that work before ordinary pin projection.
                    // Report any deferred pin so it cannot validate timing.
                    if(!verified&&recoveringPins&&prior&&next&&prior.generation===next.generation){
                        const compatible=row=>{
                            const canonical=contract.normalizeStop({id:localId,...flatten(remoteGroups(row))});
                            return fields.every(f=>equal(groups(stop)[f],row[f].value))||
                                verifiedPinOnlyIds({[localId]:stop},{[localId]:canonical},[localId]).length===1;
                        };
                        if(compatible(prior)&&compatible(next)){
                            verified=true;
                            if(!equal(groups(stop).pin,next.pin.value))deferredPins.push(serverId);
                        }
                    }
                    if(isolated&&!verified)continue;
                    requireOk(verified,"SYNC_ROUTE_REVIEW");
                    references.push({localId,serverId,generation:next.generation});
                }
                const unchangedQueue=equal(await queue.inspect(),pending);
                authorized();
                requireOk((!online||isConnected())&&unchangedQueue&&equal(byId(local.readStops()),current)&&
                    (!disjointEdit||(equal(rejectedRouteEdit,head.envelope)&&
                        equal(local.readHome(),state.applied.home)&&local.readPreference()===state.applied.homeByEnabled)),
                    "SYNC_ROUTE_REVIEW");
                const mapping={workspaceEpoch:fresh.record.epoch,references};
                if(!isolated)return commit(mapping);
                // The second argument is evidence from the authenticated
                // address owner, not additional portable route identities.
                // No remap or local deletion is authorized here.
                return commit(mapping,{retired:Object.values(fresh.record.tombstones).map(t=>({
                    serverId:t.id,generation:t.generation
                })),...(deferredPins.length?{deferredPins}: {})});
            });
        }
        async function captureRouteIdentity(stops,routes,gigs=[]){
            return serial(async()=>{
                const state=await baseline();
                requireOk(isConnected(),"SYNC_RESTORE_OFFLINE");
                const fresh=validateSnapshot(await request("sharedSync"),scope);
                authorized();checkProgress(state.snapshot,fresh);
                const ids=new Set(),add=s=>{for(const id of s?.routeIds||[])ids.add(id);};
                const plan=routes?.activePlan;add(routes?.pending);
                for(const item of [...(plan?.workItems||[]),...(plan?.standaloneStops||[]),...gigs])if(item?.stopId)ids.add(item.stopId);
                for(const day of plan?.days||[]){add(day.google);add(day.basic);
                    for(const item of [...(day.completedWorkItems||[]),...(day.completedStandaloneStops||[])])if(item?.stopId)ids.add(item.stopId);}
                const local=byId(stops),references=[];
                for(const localId of ids){
                    const stop=local[localId],serverId=state.mapping[localId],server=fresh.record.stops[serverId];
                    requireOk(stop&&serverId&&server&&state.snapshot.record.stops[serverId]&&
                        state.snapshot.record.stops[serverId].generation===server.generation&&
                        equal(groups(stop).identity,server.identity.value),"SYNC_RESTORE_IDENTITY");
                    requireOk(!Object.values(fresh.record.tombstones).some(t=>t.id===serverId&&t.generation>=server.generation),"SYNC_RESTORE_DELETED");
                    references.push({localId,serverId,generation:server.generation});
                }
                references.sort((a,b)=>a.localId.localeCompare(b.localId));
                return {workspaceEpoch:fresh.record.epoch,references};
            });
        }
        function saveHome(next,expected){
            next=clone(next);expected=expected?clone(expected):null;
            return submit((state,pending)=>{
                requireOk(equal(local.readHome(),expected),"SYNC_LOCAL_CONFLICT");
                const value=homeValue(next),before=homeValue(expected),h=state.snapshot.record.ownerPrivate.home;
                if(equal(value,before))return null;
                requireOk(next&&equal(contract.normalizeHome(next),next)&&equal(before,h.value)&&
                    !pending.some(e=>e.envelope.operation.changes.some(c=>c.kind==="private"&&c.field==="home")),"SYNC_PENDING_REVIEW");
                return {change:{kind:"private",field:"home",baseFieldRevision:h.revision,value},proof:{home:state.snapshot.proofs.home}};
            });
        }
        function savePreference(value,expected){
            return submit((state,pending)=>{
                requireOk(typeof value==="boolean"&&typeof expected==="boolean"&&local.readPreference()===expected,
                    "SYNC_LOCAL_CONFLICT");
                const old=pref(state.snapshot.record);
                if(old.value===value&&expected===value)return null;
                requireOk(expected===state.applied.homeByEnabled&&(old.value===null||old.value===expected)&&
                    !pending.some(e=>e.envelope.operation.changes.some(c=>c.kind==="private"&&c.field==="homeByEnabled")),
                    "SYNC_PENDING_REVIEW");
                return {change:{kind:"private",field:"homeByEnabled",baseFieldRevision:old.revision,value},
                    proof:{homeByEnabled:state.snapshot.proofs.preferences.homeByEnabled}};
            });
        }
        function deleteStops(stops,reviewedDeletion=null){
            stops=clone(stops);reviewedDeletion=reviewedDeletion===null?null:clone(reviewedDeletion);
            requireOk(typeof deletionGate()?.prepareAddressDeletion!=="function"||reviewedDeletion!==null,"SYNC_DELETION_REVIEW");
            return submit((state,pending)=>{
                requireOk(isConnected()&&pending.length===0,"SYNC_PENDING_REVIEW");
                requireOk(Array.isArray(stops)&&stops.length>0&&stops.length<=100&&
                    new Set(stops.map(s=>s.id)).size===stops.length,"SYNC_OPERATION_INVALID");
                const r=state.snapshot.record;
                return stops.map(stop=>{
                    const serverId=state.mapping[stop.id],remote=r.stops[serverId];
                    requireOk(remote&&equal(state.applied.stops[stop.id],stop)&&
                        equal(groups(stop),remoteGroups(remote)),"SYNC_LOCAL_CONFLICT");
                    const change={kind:"delete",id:serverId,generation:remote.generation,
                        baseRecordRevision:Math.max(...FIELDS.map(f=>remote[f].revision))};
                    checkRemoval(state,change,reviewedDeletion!==null&&!!deletionGate());
                    return {change,proof:{removal:state.snapshot.proofs.removals.deletes[serverId]}};
                });
            },reviewedDeletion);
        }
        function deleteStop(stop,reviewedDeletion=null){return deleteStops([stop],reviewedDeletion);}
        function deletedMatch(state,stop){
            const matching=matchingHistory(state.snapshot.record,stop);
            if(!matching.length)return null;
            requireOk(new Set(matching.map(t=>t.id)).size===1,"SYNC_DELETION_REVIEW");
            const latest=Object.values(state.snapshot.record.tombstones).filter(t=>t.id===matching[0].id)
                .sort((a,b)=>b.generation-a.generation)[0];
            requireOk(!state.snapshot.record.stops[latest.id]&&latest.addressKeys.some(k=>keys(stop).includes(k)),
                "SYNC_DELETION_REVIEW");
            return latest;
        }
        function wasDeleted(stop){return serial(async()=>Boolean(deletedMatch(await recoverProjection(),stop)));}
        function readdStop(stop){
            stop=clone(stop);
            return submit((state,pending)=>{
                requireOk(isConnected()&&pending.length===0,"SYNC_PENDING_REVIEW");
                const tomb=deletedMatch(state,stop);
                requireOk(tomb,"SYNC_DELETION_REVIEW");
                const change={kind:"readd",id:tomb.id,generation:tomb.generation,deletedRevision:tomb.deletedRevision,...groups(stop)};
                checkRemoval(state,change);
                return {change,proof:{removal:state.snapshot.proofs.removals.readds[tomb.id+":"+tomb.generation]}};
            });
        }
        async function readdWorkbookStop(stop,rawInbox,updatedAt,orderIds,{independent=false}={}){
            stop=clone(stop);orderIds=clone(orderIds);
            return serial(async()=>{
                const state=await recoverProjection(),pending=await queue.inspect();
                requireOk(isConnected()&&state.journal===null&&pending.length===(independent?1:0),"SYNC_PENDING_REVIEW");
                const tomb=deletedMatch(state,stop);
                requireOk(tomb,"SYNC_DELETION_REVIEW");
                const change={kind:"readd",id:tomb.id,generation:tomb.generation,deletedRevision:tomb.deletedRevision,...groups(stop)};
                checkRemoval(state,change);
                const {record:r,proofs:p}=state.snapshot;
                const digestBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(canonical(JSON.parse(rawInbox)))));
                const digest=Array.from(new Uint8Array(digestBytes),b=>b.toString(16).padStart(2,"0")).join("");
                const envelope={operation:{schemaVersion:1,epoch:r.epoch,operationId:crypto.randomUUID(),baseRevision:r.revision,changes:[change]},
                    proof:{root:p.root,changes:[{removal:p.removals.readds[tomb.id+":"+tomb.generation]}],
                        workbook:{digest,updatedAt,orderIds}}};
                if(independent)await verifyIndependentReadd(pending[0],{envelope,receipt:null});
                const check=await request("sharedSync",{workbookCheck:envelope});
                requireOk(exact(check,["eligible"])&&typeof check.eligible==="boolean","SYNC_WORKBOOK_REVIEW");
                if(!check.eligible)return false;
                authorized();requireOk(isConnected(),"SYNC_WORKBOOK_REVIEW");
                if(independent){
                    requireOk(equal(await queue.inspect(),pending),"SYNC_PENDING_REVIEW");
                    await queue.enqueue(envelope,{independentWorkbook:true});
                    const tail=(await queue.inspect())[1];
                    const result=await resumeIndependentReadd(pending[0],tail);
                    if(result.independentRejected===true)return false;
                    requireOk(result.independentApplied===true,"SYNC_PENDING_REVIEW");
                    return true;
                }
                await queue.enqueue(envelope);return true;
            });
        }
        function checkProgress(before,after,allowRetirement=false){
            const a=before.record,b=after.record;
            requireOk(a.epoch===b.epoch&&b.revision>=a.revision,"SYNC_EPOCH_REVIEW");
            if(b.revision===a.revision){
                requireOk(equal(a,b),"SYNC_SNAPSHOT_CONFLICT");
                // Exact validated record equality already proves every
                // field revision, generation and tombstone unchanged.
                return true;
            }
            for(const [k,old] of Object.entries(a.stops)){
                const next=b.stops[k];
                if(!next){
                    const tomb=b.tombstones[k+":"+old.generation];
                    requireOk(tomb&&tomb.deletedRevision>a.revision&&
                        keys(flatten(remoteGroups(old))).every(key=>tomb.addressKeys.includes(key)),"SYNC_DELETION_REVIEW");
                    continue;
                }
                if(next.generation!==old.generation){
                    requireOk(allowRetirement,"SYNC_DELETION_REVIEW");
                    verifyRetiredChain(a,b,k,old.generation,a.revision,keys(flatten(remoteGroups(old))));
                    continue;
                }
                for(const f of FIELDS)requireOk(next[f].revision>=old[f].revision&&
                    (next[f].revision!==old[f].revision||equal(next[f].value,old[f].value)),"SYNC_SNAPSHOT_CONFLICT");
            }
            requireOk(b.ownerPrivate.home.revision>=a.ownerPrivate.home.revision&&
                (b.ownerPrivate.home.revision!==a.ownerPrivate.home.revision||
                equal(a.ownerPrivate.home.value,b.ownerPrivate.home.value)),"SYNC_SNAPSHOT_CONFLICT");
            requireOk(pref(b).revision>=pref(a).revision&&(pref(b).revision!==pref(a).revision||pref(b).value===pref(a).value),
                "SYNC_SNAPSHOT_CONFLICT");
            for(const [k,v] of Object.entries(a.tombstones))
                requireOk(equal(b.tombstones[k],v),"SYNC_DELETION_REVIEW");
            return false;
        }
        const byId=stops=>{
            requireOk(Array.isArray(stops)&&stops.every(s=>id(s.id))&&new Set(stops.map(s=>s.id)).size===stops.length,"SYNC_LOCAL_CONFLICT");
            return Object.fromEntries(stops.map(s=>[s.id,s]));
        };
        const changedIds=(before,after)=>Array.from(new Set([...Object.keys(before),...Object.keys(after)]))
            .filter(k=>!equal(before[k]??null,after[k]??null));
        // Only existing normalized stops with exactly unchanged non-display
        // fields qualify. Adds, removals, source, identity and pin changes
        // remain route-sensitive; do not trust a caller-supplied classification.
        function metadataOnlyIds(before,after,ids){
            return ids.filter(k=>{
                if(!Object.hasOwn(before,k)||!Object.hasOwn(after,k))return false;
                const {label:oldLabel,notes:oldNotes,...oldRest}=before[k];
                const {label:newLabel,notes:newNotes,...newRest}=after[k];
                return equal(oldRest,newRest)&&(oldLabel!==newLabel||oldNotes!==newNotes);
            });
        }
        // Same-generation canonical pins may change after a verified owner
        // edit. Never treat an identity/source change or a missing/downgraded
        // pin as a harmless location update. Existing conflict checks precede this.
        function verifiedPinOnlyIds(before,after,ids){
            return ids.filter(k=>{
                if(!Object.hasOwn(before,k)||!Object.hasOwn(after,k))return false;
                const old=groups(before[k]),next=groups(after[k]),pin=next.pin;
                return equal(old.identity,next.identity)&&old.source===next.source&&
                    !equal(old.pin,pin)&&["manual","geocoded"].includes(pin.pinStatus)&&
                    Number.isFinite(pin.latitude)&&Number.isFinite(pin.longitude)&&
                    Math.abs(pin.latitude)<=90&&Math.abs(pin.longitude)<=180&&
                    (old.pin.pinStatus!=="manual"||pin.pinStatus==="manual");
            });
        }
        // Canonical same-generation corrections retain every former address
        // key, exact local ID and source. A changed pin must be valid and
        // must not downgrade a manual pin. No approximate address matching.
        function verifiedCorrectionIds(before,after,ids){
            return ids.filter(k=>{
                if(!Object.hasOwn(before,k)||!Object.hasOwn(after,k))return false;
                const old=groups(before[k]),next=groups(after[k]),pin=next.pin;
                return !equal(old.identity,next.identity)&&old.source===next.source&&
                    routeIdentityMatches(before[k],after[k])&&
                    (equal(old.pin,pin)||(["manual","geocoded"].includes(pin.pinStatus)&&
                        Number.isFinite(pin.latitude)&&Number.isFinite(pin.longitude)&&
                        Math.abs(pin.latitude)<=90&&Math.abs(pin.longitude)<=180&&
                        (old.pin.pinStatus!=="manual"||pin.pinStatus==="manual")));
            });
        }
        function verifiedPrivateChanges(before,target){
            // Only reached after validated snapshot/progress/mapping checks.
            // A verified geocoded pin at a genuinely different Home is a
            // replacement, not a downgrade of the former physical Home.
            // Missing Home or same-identity manual downgrade remains review.
            const differentLocatedHome=before.home&&target.home&&
                target.home.pinStatus==="geocoded"&&
                Number.isFinite(target.home.latitude)&&Number.isFinite(target.home.longitude)&&
                !keys(before.home).some(k=>keys(target.home).includes(k));
            return {
                ...(!equal(before.home,target.home)&&target.home!==null&&
                    (before.home?.pinStatus!=="manual"||target.home.pinStatus==="manual"||differentLocatedHome)?{verifiedHomeChange:true}:{}),
                ...(before.homeByEnabled!==target.homeByEnabled&&
                    typeof target.homeByEnabled==="boolean"?{verifiedPreferenceChange:true}:{})
            };
        }
        const hasRemovalOwner=typeof local.applyConfirmedRemovals==="function";
        function confirmedRemovedIds(state,snapshot){
            // Progress and mapped-generation checks precede this helper.
            return Object.keys(state.mapping).filter(k=>{
                const serverId=state.mapping[k];
                const old=state.snapshot.record.stops[serverId],next=snapshot.record.stops[serverId];
                if(next&&old&&next.generation===old.generation)return false;
                // A verified newer generation retires this local ID exactly
                // like canonical absence. The subsequent normal projection
                // allocates a fresh local ID, never inheriting old work.
                if(next){
                    requireOk(hasRemovalOwner,"SYNC_DELETION_REVIEW");
                    if(old)verifyRetiredChain(state.snapshot.record,snapshot.record,serverId,
                        old.generation,state.snapshot.record.revision,keys(flatten(remoteGroups(old))));
                    else checkMappedGenerations(state,snapshot,true);
                    return true;
                }
                const candidates=old?[snapshot.record.tombstones[serverId+":"+old.generation]]:
                    Object.values(snapshot.record.tombstones).filter(t=>t.id===serverId);
                requireOk(candidates.some(t=>t&&t.id===serverId&&
                    (!old||t.deletedRevision>state.snapshot.record.revision)&&
                    keys(old?flatten(remoteGroups(old)):state.applied.stops[k]).every(key=>t.addressKeys.includes(key))),
                    "SYNC_DELETION_REVIEW");
                return true;
            });
        }
        function reviewedRemovalIds(state,removed,b){
            if(!b)return removed;
            const reviewed=b.event.references.map(ref=>ref.localId);
            requireOk(reviewed.every(id=>removed.includes(id))&&
                equal(b.event,deletionEvent(state,reviewed,b.event.operationId))&&
                removed.every(id=>reviewed.includes(id)||local.canRemove(state.applied.stops[id])===true),
                "SYNC_DELETION_REVIEW");
            return reviewed;
        }
        function deletionTarget(state,removed){
            const absent=new Set(removed);
            return {
                mapping:Object.fromEntries(Object.entries(state.mapping).filter(([k])=>!absent.has(k))),
                target:{...state.applied,stops:Object.fromEntries(Object.entries(state.applied.stops).filter(([k])=>!absent.has(k)))}
            };
        }
        // The journal is persisted before touching separate localStorage keys.
        // A restart accepts only the exact before or target of each write.
        // No external local edits are overwritten, including during recovery.
        // An interrupted incoming route may need address identities that are
        // not yet on this device. The app's existing projection guard still
        // applies to address identities, without its location/timing
        // invalidation allowances. Defer private inputs until ordinary pull.
        function recoveryPinTarget(before,target){
            if(deletionGate()?.canWrite?.()!==false)return target;
            const ids=verifiedPinOnlyIds(before.stops,target.stops,changedIds(before.stops,target.stops));
            return {...target,stops:{...target.stops,...Object.fromEntries(ids.map(id=>[id,before.stops[id]]))}};
        }
        function checkRecoveryPrerequisites(before,target,removed){
            
            const ids=changedIds(before.stops,target.stops);
            if(ids.length)requireOk(local.canProject({changedLocalIds:ids,
                homeChanged:false,preferenceChanged:false,
                metadataOnlyIds:metadataOnlyIds(before.stops,target.stops,ids)})===true,
                "SYNC_ROUTE_REVIEW");
        }
        async function recoverProjection({recoveryPrerequisitesOnly=false}={}){
            const state=await baseline();
            if(!state.journal)return state;
            const j=state.journal;
            const deletionsOnly=j.deletionsOnly===true;
            requireOk((exact(j,["snapshot","mapping","target"])||
                deletionsOnly&&hasRemovalOwner&&exact(j,["snapshot","mapping","target","deletionsOnly"]))&&
                exact(j.target,["stops","home","homeByEnabled"])&&typeof j.target.homeByEnabled==="boolean","SYNC_PROJECTION_REVIEW");
            validateSnapshot(j.snapshot,scope);validateMappings(j.mapping,j.snapshot);
            checkProgress(state.snapshot,j.snapshot,hasRemovalOwner);
            checkMappedGenerations(state,j.snapshot,hasRemovalOwner);
            const removed=confirmedRemovedIds(state,j.snapshot);
            if(deletionsOnly){
                reviewedRemovalIds(state,removed,deletionBoundary());
                const expected=deletionTarget(state,removed);
                requireOk(removed.length>0&&equal(j.mapping,expected.mapping)&&equal(j.target,expected.target),
                    "SYNC_PROJECTION_REVIEW");
            }else requireOk((!hasRemovalOwner||removed.length===0)&&
                Object.keys(j.mapping).length===Object.keys(j.snapshot.record.stops).length&&
                exact(j.target.stops,Object.keys(j.mapping))&&
                Object.keys(state.mapping).every(k=>j.snapshot.record.stops[state.mapping[k]]
                    ? j.mapping[k]===state.mapping[k] : !Object.hasOwn(j.mapping,k))&&
                Object.entries(j.target.stops).every(([k,v])=>v?.id===k&&
                    equal(groups(v),remoteGroups(j.snapshot.record.stops[j.mapping[k]])))&&
                equal(homeValue(j.target.home),j.snapshot.record.ownerPrivate.home.value)&&
                j.target.homeByEnabled===(pref(j.snapshot.record).value??state.applied.homeByEnabled),"SYNC_PROJECTION_REVIEW");
            const before=state.applied;
            const current=byId(local.readStops()),h=local.readHome(),preference=local.readPreference();
            const prerequisite=recoveryPrerequisitesOnly?recoveryPinTarget(before,j.target):j.target;
            // Accept the deterministic prerequisite target after interrupted
            // readback, as well as the original and fully applied journal.
            requireOk(equal(current,before.stops)||equal(current,j.target.stops)||
                equal(current,prerequisite.stops),"SYNC_LOCAL_CONFLICT");
            if(recoveryPrerequisitesOnly)checkRecoveryPrerequisites(before,prerequisite,removed);
            requireOk(equal(h,before.home)||equal(h,j.target.home),"SYNC_LOCAL_CONFLICT");
            requireOk(preference===before.homeByEnabled||preference===j.target.homeByEnabled,"SYNC_LOCAL_CONFLICT");
            // The interrupted incoming route owns its exact history. Do not
            // invalidate that history for unrelated private input changes.
            // Keep the actual private values in the applied baseline; the
            // normal pull checks them even at the same shared revision.
            const target=recoveryPrerequisitesOnly&&deletionGate()?.canWrite?.()===false?
                {...prerequisite,stops:equal(current,j.target.stops)?j.target.stops:prerequisite.stops,
                    home:h,homeByEnabled:preference}:j.target;
            const ids=changedIds(before.stops,target.stops),homeChanged=!equal(before.home,target.home);
            const displayOnly=metadataOnlyIds(before.stops,target.stops,ids);
            const pinOnly=verifiedPinOnlyIds(before.stops,target.stops,ids);
            const correctionIds=verifiedCorrectionIds(before.stops,target.stops,ids);
            const privateChanges=verifiedPrivateChanges(before,target);
            const preferenceChanged=before.homeByEnabled!==target.homeByEnabled;
            const needsStops=!equal(current,target.stops),needsHome=!equal(h,target.home),needsPreference=preference!==target.homeByEnabled;
            if(needsStops||needsHome||needsPreference){
                authorized();
                const projection={changedLocalIds:ids,homeChanged,preferenceChanged,...privateChanges,
                    ...(correctionIds.length?{verifiedCorrectionIds:correctionIds}: {}),
                    ...(displayOnly.length?{metadataOnlyIds:displayOnly}: {}),
                    ...(pinOnly.length?{verifiedPinOnlyIds:pinOnly}: {}),
                    ...(hasRemovalOwner&&removed.length?{confirmedRemovedIds:removed.slice()}: {})};
                requireOk(local.canProject(projection)===true,"SYNC_ROUTE_REVIEW");
                if(!hasRemovalOwner){
                    for(const k of removed)
                        requireOk(local.canRemove(before.stops[k])===true,"SYNC_PROTECTED_REFERENCE");
                }else if(needsStops&&removed.length){
                    // Only verified canonical absence in the durable journal
                    // authorizes incoming local work cleanup.
                    const gate=deletionGate();
                    let b=deletionBoundary();
                    const workIds=reviewedRemovalIds(state,removed,b);
                    if(b||typeof gate?.prepareAddressDeletion==="function"&&
                        workIds.some(id=>local.canRemove(before.stops[id])!==true)){
                        const event=deletionEvent(state,workIds,b?.event.operationId??null);
                        requireOk(event.references.every(ref=>j.snapshot.record.tombstones[ref.serverId+":"+ref.generation]),
                            "SYNC_DELETION_REVIEW");
                        if(!b)b=await prepareDeletion(event,gate.readAddressDeletionWork(),{incoming:true});
                        requireOk(equal(b.event,event)&&gate.verifyAddressDeletion(b),"SYNC_DELETION_REVIEW");
                    }
                    requireOk(local.applyConfirmedRemovals(workIds.map(k=>clone(before.stops[k])),b)===true,
                        "SYNC_LOCAL_APPLY_REQUIRED");
                }
                // A verified multi-input projection has one derived route
                // transition, not a separate route write per input field.
                if(!removed.length&&typeof local.prepareTimingProjection==="function")
                    requireOk(local.prepareTimingProjection(target)===true,"SYNC_LOCAL_APPLY_REQUIRED");
                // No await between dependency removal and address write.
                if(needsStops)requireOk(local.writeStops(Object.values(target.stops))===true,"SYNC_LOCAL_APPLY_REQUIRED");
                if(needsHome)requireOk(local.writeHome(target.home)===true,"SYNC_LOCAL_APPLY_REQUIRED");
                if(needsPreference)requireOk(local.writePreference(target.homeByEnabled)===true,"SYNC_LOCAL_APPLY_REQUIRED");
            }
            const deletion=deletionsOnly?deletionBoundary():null;
            if(deletion)requireOk(deletionGate().verifyAddressDeletion(deletion)&&
                deletionGate().boundaryState(deletion)==="committed","SYNC_LOCAL_APPLY_REQUIRED");
            requireOk(equal(byId(local.readStops()),target.stops)&&equal(local.readHome(),target.home)&&local.readPreference()===target.homeByEnabled,"SYNC_LOCAL_APPLY_REQUIRED");
            const next={version:3,snapshot:j.snapshot,mapping:j.mapping,applied:target,journal:null};
            await persist(next);
            if(typeof local.onProjection==="function")local.onProjection({changedLocalIds:ids,homeChanged,preferenceChanged,
                ...(correctionIds.length?{verifiedCorrectionIds:correctionIds}: {}),
                ...(displayOnly.length?{metadataOnlyIds:displayOnly}: {}),
                ...(pinOnly.length?{verifiedPinOnlyIds:pinOnly}: {}),
                ...(hasRemovalOwner&&removed.length?{confirmedRemovedIds:removed.slice()}: {})});
            return next;
        }
        async function pull(recovered=null,{recoveryPrerequisitesOnly=false}={}){
            // A quiet pass already recovered and validated this baseline
            // under the same address lock. A sending pass may have changed
            // it through a receipt and must obtain a new baseline.
            const state=recovered??await recoverProjection({recoveryPrerequisitesOnly});
            if(!isConnected())return {projected:false,code:"OFFLINE"};
            const snapshot=validateSnapshot(await request("sharedSync"),scope);
            return projectSnapshot(state,snapshot,{recoveryPrerequisitesOnly});
        }
        async function projectSnapshot(state,snapshot,{onlyConfirmedRemovals=false,recoveryPrerequisitesOnly=false}={}){
            authorized();
            const unchangedRecord=checkProgress(state.snapshot,snapshot,hasRemovalOwner);
            checkMappedGenerations(state,snapshot,hasRemovalOwner);
            const current=local.readStops(),before=state.applied;
            requireOk(equal(byId(current),before.stops)&&equal(local.readHome(),before.home)&&
                local.readPreference()===before.homeByEnabled,"SYNC_LOCAL_CONFLICT");
            const removed=confirmedRemovedIds(state,snapshot);
            
            if(hasRemovalOwner&&removed.length){
                reviewedRemovalIds(state,removed,deletionBoundary());
                const projection={changedLocalIds:removed.slice(),homeChanged:false,preferenceChanged:false,
                    confirmedRemovedIds:removed.slice()};
                requireOk(local.canProject(projection)===true,"SYNC_ROUTE_REVIEW");
                const {mapping,target}=deletionTarget(state,removed);
                await persist({...state,journal:{snapshot,mapping,target,deletionsOnly:true}});
                const next=await recoverProjection();
                const remaining=onlyConfirmedRemovals||deletionBoundary()?{projected:false}:await projectSnapshot(next,snapshot,{recoveryPrerequisitesOnly});
                return {...remaining,projected:true,changed:removed.length+(remaining.changed||0),
                    deleted:removed.length};
            }
            if(onlyConfirmedRemovals)return {projected:false};
            // A same-revision record is not by itself proof of a complete
            // local projection: receipts/recovery may leave work to apply.
            // Only reuse the normalized applied values if every mapped
            // identity and field, Home and preference agree with the fresh
            // validated record. Retain the duplicate-address check.
            if(unchangedRecord&&
                Object.keys(state.mapping).length===Object.keys(snapshot.record.stops).length&&
                Object.entries(state.mapping).every(([k,v])=>snapshot.record.stops[v]&&
                    equal(groups(before.stops[k]),remoteGroups(snapshot.record.stops[v])))&&
                equal(before.home,snapshot.record.ownerPrivate.home.value===null?null:
                    contract.normalizeHome({...snapshot.record.ownerPrivate.home.value.identity,
                        ...snapshot.record.ownerPrivate.home.value.pin}))&&
                before.homeByEnabled===(pref(snapshot.record).value??before.homeByEnabled)){
                const claimed=new Set();
                for(const stop of current)for(const k of keys(stop)){
                    requireOk(!claimed.has(k),"SYNC_DUPLICATE_REVIEW");claimed.add(k);
                }
                if(!equal(state.snapshot,snapshot))await persist({...state,snapshot});
                return {projected:false};
            }
            const mapping={...state.mapping},reverse=new Map(Object.entries(mapping).map(([k,v])=>[v,k]));
            const target={stops:{},home:null,homeByEnabled:pref(snapshot.record).value??before.homeByEnabled};
            for(const old of current){
                const remote=snapshot.record.stops[mapping[old.id]];
                if(!remote){
                    requireOk(local.canRemove(old)===true,"SYNC_PROTECTED_REFERENCE");
                    delete mapping[old.id];continue;
                }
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
            const displayOnly=metadataOnlyIds(before.stops,target.stops,ids);
            const pinOnly=verifiedPinOnlyIds(before.stops,target.stops,ids);
            const correctionIds=verifiedCorrectionIds(before.stops,target.stops,ids);
            const privateChanges=verifiedPrivateChanges(before,target);
            const preferenceChanged=before.homeByEnabled!==target.homeByEnabled;
            if(!ids.length&&!homeChanged&&!preferenceChanged){
                if(!equal(state.snapshot,snapshot))await persist({...state,snapshot});
                return {projected:false};
            }
            if(recoveryPrerequisitesOnly)checkRecoveryPrerequisites(before,recoveryPinTarget(before,target),removed);
            else requireOk(local.canProject({changedLocalIds:ids,homeChanged,preferenceChanged,...privateChanges,
                ...(correctionIds.length?{verifiedCorrectionIds:correctionIds}: {}),
                ...(displayOnly.length?{metadataOnlyIds:displayOnly}: {}),
                ...(pinOnly.length?{verifiedPinOnlyIds:pinOnly}: {})})===true,"SYNC_ROUTE_REVIEW");
            await persist({...state,journal:{snapshot,mapping,target}});
            const next=await recoverProjection({recoveryPrerequisitesOnly});
            return {projected:true,changed:changedIds(before.stops,next.applied.stops).length,homeChanged:!equal(before.home,next.applied.home),
                preferenceChanged:before.homeByEnabled!==next.applied.homeByEnabled};
        }
        function reviewPending(){
            return serial(async()=>{
                const state=await baseline(),entries=await queue.inspect();
                requireOk(isConnected(),"SYNC_PENDING_REVIEW");
                const snapshot=validateSnapshot(await request("sharedSync"),scope);
                checkProgress(state.snapshot,snapshot);
                const only=entries.length===1?entries[0]:null;
                const staleDeletion=Boolean(only&&only.envelope.operation.changes.every(c=>c.kind==="delete")&&
                    only.envelope.operation.changes.some(c=>{
                        const row=snapshot.record.stops[c.id];
                        return !row||row.generation!==c.generation||
                            Math.max(...FIELDS.map(f=>row[f].revision))!==c.baseRecordRevision;
                    }));
                const homePinResolution=Boolean(!entries[0]?.resolution&&queueApi.homePinReview(entries,snapshot));
                const resolvable=homePinResolution||Boolean(only&&only.intentApplied&&!only.receipt&&!only.resolution&&
                    (staleDeletion||only.envelope.operation.changes.every(c=>c.kind==="edit"||c.kind==="private")));
                lastReview=resolvable?{operationId:entries[0].envelope.operation.operationId,snapshot,
                    ...(homePinResolution?{entries}:{})}:null;
                return {resolvable,staleDeletion,...(homePinResolution?{homePinResolution:true}:{}),entries:entries.map(e=>({operationId:e.envelope.operation.operationId,
                    confirmed:e.receipt!==null,resolving:Boolean(e.resolution),changes:e.envelope.operation.changes.map(c=>{
                        const remote=snapshot.record.stops[c.id];
                        if(c.kind==="edit")return {kind:c.kind,address:remote?.identity.value.address??"Removed address",
                            fields:Object.entries(c.fields).map(([field,d])=>({field,local:d.value,shared:remote?.[field]?.value??null}))};
                        if(c.kind==="private")return {kind:c.kind,fields:[{field:c.field,local:c.value,
                            shared:c.field==="home"?snapshot.record.ownerPrivate.home.value:pref(snapshot.record).value}]};
                        return {kind:c.kind,address:c.identity?.address??remote?.identity.value.address??"Saved address"};
                    })})),revision:snapshot.record.revision,localCount:local.readStops().length,
                    sharedCount:Object.keys(snapshot.record.stops).length};
            });
        }
        // Verify equivalence of a single already-applied ordinary intent.
        // This is permission to retry the original signed request, NOT proof
        // of its disposition or permission to invent a receipt or mapping.
        async function equivalentAddressIntent(state,envelope){
            const op=envelope.operation,base=state.snapshot.record;
            if(op.epoch!==base.epoch||op.baseRevision!==base.revision)return false;
            // An older app may have committed a workbook preview before sending
            // its exact address batch. Only that committed boundary may retry
            // an unposted create/source/identity intent. The original signed
            // operation and server field/generation validation remain in force.
            const gate=deletionGate(),boundary=gate?.readBoundary?.();
            let workbookIds=null;
            if(boundary?.kind==="route-slot"&&boundary.action==="workbook-pending"&&
                gate.boundaryState(boundary)==="committed"){
                const pending=JSON.parse(boundary.afterHistory).pending;
                if(pending?.routeIds?.length&&pending.routeIds.every(id=>
                    Array.isArray(pending.orderIdsByStopId?.[id])&&pending.orderIdsByStopId[id].length))
                    workbookIds=new Set(pending.routeIds);
            }
            const workbookPending=!!workbookIds&&op.changes.length>0&&op.changes.every(c=>
                c.kind==="create"?workbookIds.has(c.localId):
                c.kind==="edit"&&workbookIds.has(findLocal(state,c.id))&&
                Object.keys(c.fields).every(f=>f==="identity"||f==="source"));
            if(!workbookPending&&(!op.changes.some(c=>c.kind==="create")||
                !op.changes.some(c=>c.kind==="edit")))return false;
            const fresh=validateSnapshot(await request("sharedSync"),scope);
            checkProgress(state.snapshot,fresh);checkMappedGenerations(state,fresh);
            const expected=clone(state.applied.stops);
            const touched=new Set(),used=new Set(Object.values(state.mapping));
            for(const c of op.changes){
                if(c.kind==="edit"){
                    const localId=findLocal(state,c.id),prior=base.stops[c.id],remote=fresh.record.stops[c.id];
                    if(!localId||!expected[localId]||prior?.generation!==c.generation||
                        remote?.generation!==c.generation||touched.has(c.id))return false;
                    const fields=groups(expected[localId]);
                    if(!equal(fields,remoteGroups(prior)))return false;
                    for(const [f,d] of Object.entries(c.fields)){
                        if(d.baseFieldRevision!==prior[f].revision||
                            (!equal(remote[f].value,d.value)&&!(workbookPending&&
                                remote[f].revision===d.baseFieldRevision&&equal(remote[f].value,prior[f].value))))return false;
                        fields[f]=d.value;
                    }
                    const next=contract.normalizeStop({id:localId,...flatten(fields)});
                    if(!next||!equal(groups(next),fields)||
                        (!equal(fields,remoteGroups(remote))&&!(workbookPending&&
                            equal(remoteGroups(prior),remoteGroups(remote)))))return false;
                    expected[localId]=next;touched.add(c.id);
                }else if(c.kind==="create"){
                    if(Object.hasOwn(expected,c.localId)||Object.hasOwn(state.mapping,c.localId))return false;
                    const next=contract.normalizeStop({id:c.localId,...flatten(c)});
                    if(!next||!equal(groups(next),Object.fromEntries(FIELDS.map(f=>[f,c[f]]))))return false;
                    const matches=Object.values(fresh.record.stops).filter(row=>
                        keys(row.identity.value).some(k=>keys(next).includes(k)));
                    if(workbookPending&&matches.length===0){
                        if(Object.values(fresh.record.tombstones).some(t=>
                            t.addressKeys.some(k=>keys(next).includes(k))))return false;
                        expected[c.localId]=next;
                        continue;
                    }
                    if(matches.length!==1)return false;
                    const row=matches[0];
                    if(row.generation!==1||used.has(row.id)||touched.has(row.id)||
                        Object.hasOwn(base.stops,row.id)||!equal(groups(next),remoteGroups(row))||
                        Object.values(fresh.record.tombstones).some(t=>t.id===row.id||
                            t.addressKeys.some(k=>keys(next).includes(k))))return false;
                    expected[c.localId]=next;
                    touched.add(row.id);used.add(row.id);
                }else return false;
            }
            // The queued intent must still describe the exact local rows.
            // Other shared changes remain for the ordinary projection owner;
            // they are not dependencies of this receipt.
            const claimed=new Set();
            for(const row of Object.values(expected))for(const k of keys(row)){
                if(claimed.has(k))return false;claimed.add(k);
            }
            authorized();
            return isConnected()&&equal(byId(local.readStops()),expected)&&
                equal(local.readHome(),state.applied.home)&&local.readPreference()===state.applied.homeByEnabled;
        }
        // Reconcile an existing receipt, or obtain one for the exact
        // already-equivalent mixed intent, while route recovery is fenced.
        // Never run recoverProjection/pull here or replace an address journal.
        function reconcileConfirmedAddressReceipt(){
            return serial(async()=>{
                authorized();
                const state=await baseline();
                if(state.journal!==null)
                    return {pending:(await queue.inspect()).length,paused:true,applied:false,code:"SYNC_ROUTE_REVIEW"};
                return queue.reconcileConfirmedAddressReceipt(envelope=>equivalentAddressIntent(state,envelope));
            });
        }
        function resume({incomingOnly=false,settleOnly=false,recoveryPrerequisitesOnly=false}={}){
            return serial(async()=>{
                let result={pending:0,paused:false};
                try{
                    if(recoveryPrerequisitesOnly)requireOk(incomingOnly&&!settleOnly&&!deletionBoundary(),"SYNC_ROUTE_REVIEW");
                    if(incomingOnly){
                        const pending=await queue.inspect();
                        if(pending.length){
                            if(recoveryPrerequisitesOnly)return {pending:pending.length,paused:false};
                            const b=deletionBoundary();
                            // Automatic refresh may settle the one exact
                            // authorized deletion already recorded locally.
                            // It must not drain any unrelated pending work.
                            const entry=pending[0];
                            if(!b||pending.length!==1||!(matchesDeletionOperation(b,entry.envelope.operation)||
                                entry.receipt&&matchesDeletionReceipt(b,entry.envelope.operation)))
                                return {pending:pending.length,paused:false};
                            incomingOnly=false;
                        }
                    }
                    const recovered=await recoverProjection({recoveryPrerequisitesOnly});
                    if(!incomingOnly){
                        result=await queue.resume();
                        if(result.code==="FIELD_CONFLICT"&&result.pending===2&&isConnected()&&
                            await recoverIndependentWorkbookTail()){
                            // The original conflict still exists; only the
                            // independent durable tail has been acknowledged.
                            return {pending:1,paused:true,code:"FIELD_CONFLICT"};
                        }
                    }
                    if(deletionBoundary()){
                        const b=deletionBoundary(),gate=deletionGate();
                        if(!result.pending&&!result.paused&&isConnected()&&
                            equal(gate.readAddressDeletionWork(),b.before)){
                            const pending=await queue.inspect(),state=await baseline();
                            const fresh=validateSnapshot(await request("sharedSync"),scope);
                            checkProgress(state.snapshot,fresh,hasRemovalOwner);
                            if(!pending.length&&!state.journal&&b.event.references.every(ref=>
                                state.mapping[ref.localId]===ref.serverId&&fresh.record.stops[ref.serverId]?.generation===ref.generation))
                                gate.clearAddressDeletion(b,{cancel:true});
                        }
                        if(deletionBoundary())return result;
                    }
                    if(settleOnly||result.pending||result.paused||!isConnected())return result;
                    return {...result,...await pull(incomingOnly?recovered:null,{recoveryPrerequisitesOnly})};
                }catch(e){
                    const code=e?.code||"SYNC_PULL_UNCONFIRMED";
                    try{onState({status:"paused",count:result.pending,code});}catch{}
                    return {...result,paused:true,code};
                }
            });
        }
        return Object.freeze({initialize,onboarding,joinReviewed,saveStop,saveStops,saveHome,savePreference,deleteStop,deleteStops,wasDeleted,readdStop,readdWorkbookStop,verifyRestore,verifyRouteRestore,withVerifiedWorkbookReferences,withVerifiedWorkbookWrites,captureRouteIdentity,withVerifiedRouteMapping,reconcileConfirmedAddressReceipt,resume,reviewPending,acceptSharedReview,inspect:()=>queue.inspect(),dispose:()=>queue.dispose()});
    }
    return Object.freeze({createController});
});
