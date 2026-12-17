(function attach(root,factory){
    "use strict";
    const node=typeof module==="object"&&module.exports;
    const api=factory(node?require("./route-history.js"):root.FMRRouteHistory,
        node?require("./fmr-route-work-sync.js"):root.FMRRouteWorkSync,
        node?require("./fmr-independent-gig-sync.js"):root.FMRIndependentGigSync);
    if(node)module.exports=api;else root.FMRLocalWorkProjection=api;
})(typeof globalThis!=="undefined"?globalThis:this,function build(routes,work,independent){
    "use strict";
    const copy=v=>JSON.parse(JSON.stringify(v));
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
    const check=(v,c="LOCAL_WORK_REVIEW")=>{if(!v)throw Object.assign(Error(c),{code:c});};
    const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).length;
    const fields=["gigs","planning","history"];
    const max=3*1024*1024;
    function history(value){
        const h=copy(routes.normalizeRouteHistory(value));
        check(equal(h,value),"LOCAL_WORK_HISTORY");
        return h;
    }
    function createProjection({scope,store,locks,crypto,routeStorage,gigOwner,planningOwner,canProject,validIds,verifyTarget,returnSnapshot=false,writerGate=null,addressDeletion=null,
        commitProjection=null}={}){
        check(exact(scope,["environment","workspaceId","subject","deviceId"])&&scope.environment==="candidate"&&
            Object.values(scope).every(v=>typeof v==="string"&&v.length>0)&&
            typeof store?.read==="function"&&typeof store?.replace==="function"&&typeof locks?.request==="function"&&
            typeof crypto?.subtle?.digest==="function"&&typeof routeStorage?.getItem==="function"&&
            typeof routeStorage?.setItem==="function"&&typeof gigOwner?.readSyncGigs==="function"&&
            typeof gigOwner?.applySyncGigs==="function"&&typeof gigOwner?.canProjectSyncGigs==="function"&&
            typeof planningOwner?.readSyncPlanning==="function"&&typeof planningOwner?.applySyncPlanning==="function"&&
            [canProject,validIds,verifyTarget].every(f=>typeof f==="function"),"LOCAL_WORK_CONFIG");
        scope=Object.freeze({...scope});
        const key="active-route-local-work:"+JSON.stringify(
            Object.fromEntries(["environment","workspaceId","subject","deviceId"].map(k=>[k,scope[k]]))
        );
        const allowed=()=>check(canProject()===true&&gigOwner.canProjectSyncGigs()===true,"LOCAL_WORK_BUSY");
        const serial=fn=>locks.request("fnr-active-route-local-work:"+key,{mode:"exclusive"},fn);
        async function digest(v){
            const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(v)));
            return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,"0")).join("");
        }
        function read(){
            allowed();
            const raw=routeStorage.getItem(routes.STORAGE_KEY);
            const h=raw===null?copy(routes.normalizeRouteHistory(null)):history(JSON.parse(raw));
            return {gigs:copy(gigOwner.readSyncGigs()),planning:copy(planningOwner.readSyncPlanning()),history:h};
        }
        function validateTarget(target){
            check(exact(target,["history","work","base",...(Object.hasOwn(target,"independentGigs")?["independentGigs"]:[]),
                ...(Object.hasOwn(target,"deletedIndependentGigs")
                    ?["deletedIndependentGigs"]:[]),
                ...(Object.hasOwn(target,"deletedRoutedGigs")?["deletedRoutedGigs"]:[]),
                ...(Object.hasOwn(target,"movedIndependentGigs")?["movedIndependentGigs"]:[]),
                ...(Object.hasOwn(target,"movedRoutedGigs")?["movedRoutedGigs"]:[])])&&exact(target.base,["epoch","revision","digest"])&&
                typeof target.base.epoch==="string"&&Number.isSafeInteger(target.base.revision)&&target.base.revision>=0&&
                typeof target.base.digest==="string"&&/^[0-9a-f]{64}$/.test(target.base.digest),"LOCAL_WORK_TARGET");
            history(target.history);work.validate(target.history,target.work);
            const rows=target.independentGigs??[];
            independent.validateCollection(rows);
            const refs=new Set([...work.refs(target.history).values()].filter(r=>r.kind==="gig").map(r=>r.workItemId));
            check(rows.every(r=>validIds().has(r.gig.stopId)&&!refs.has(r.gig.id)),"LOCAL_WORK_MAPPING");
            const deleted=[...(target.deletedIndependentGigs??[]),...(target.deletedRoutedGigs??[])];
            independent.validateCollection(deleted);
            const present=new Set(rows.map(row=>row.gig.id));
            const routedMoves=target.movedRoutedGigs??[];
            independent.validateCollection(routedMoves);
            check(routedMoves.every(old=>{
                const next=target.work.gigs.find(g=>g.id===old.gig.id);
                return validIds().has(old.gig.stopId)&&next&&old.gig.stopId!==next.stopId&&
                    old.gig.createdAt===next.createdAt;
            }),"LOCAL_WORK_MAPPING");
            const moved=target.movedIndependentGigs??[];
            independent.validateCollection(moved);
            check(moved.every(old=>{
                const next=rows.find(row=>row.gig.id===old.gig.id);
                return validIds().has(old.gig.stopId)&&next&&
                    old.gig.stopId!==next.gig.stopId&&old.gig.createdAt===next.gig.createdAt;
            }),"LOCAL_WORK_MAPPING");
            check(deleted.every(row=>validIds().has(row.gig.stopId)&&
                !refs.has(row.gig.id)&&!present.has(row.gig.id)),
                "LOCAL_WORK_MAPPING");
            check(equal(copy(routes.normalizeRouteHistory(target.history,validIds())),target.history),"LOCAL_WORK_MAPPING");
            check(bytes(target)<=1024*1024,"LOCAL_WORK_LIMIT");
        }
        async function confirmTarget(target){
            validateTarget(target);
            // Must be a fresh exact authenticated route target, not a client
            // assertion. This owner adapter is not itself the HTTP verifier.
            check(await verifyTarget(copy(target))===true,"LOCAL_WORK_TARGET_CHANGED");
            allowed();
        }
        function plan(before,target){
            for(const incoming of target.work.gigs){
                const local=before.gigs.find(g=>g.id===incoming.id);
                if(!local||local.stopId===incoming.stopId)continue;
                const old=(target.movedRoutedGigs??[]).find(row=>row.gig.id===incoming.id);
                check(old&&equal(old.gig,local)&&
                    equal(before.planning.find(p=>p.kind==="gig"&&p.workItemId===incoming.id)??null,old.planning??null),
                    "LOCAL_WORK_GIG_IDENTITY");
            }
            const differences=work.review(target.history,target.work,before.gigs,before.planning);
            const next=work.adopt(target.history,target.work,before.gigs,before.planning,differences);
            // Exact reviewed independent upserts only. Absence in a remote
            // snapshot is not proof that a local occurrence should be deleted.
            // Deletion projection needs its own acknowledged before state.
            const byId=new Map(next.gigs.map(g=>[g.id,g]));
            const plans=new Map(next.planning.map(p=>[p.kind+":"+p.workItemId,p]));
            for(const row of target.independentGigs??[]){
                const incoming=row.gig,local=byId.get(incoming.id)??null;
                const moved=(target.movedIndependentGigs??[]).find(v=>v.gig.id===incoming.id);
                check(!local||local.createdAt===incoming.createdAt&&(
                    local.stopId===incoming.stopId||
                    moved&&equal(local,moved.gig)&&
                    equal(plans.get("gig:"+incoming.id)??null,moved.planning??null)),
                    "LOCAL_WORK_GIG_IDENTITY");
                if(!equal(local,incoming)){
                    differences.push({kind:"independentGig",key:incoming.id,local,incoming});
                    byId.set(incoming.id,copy(incoming));
                }
                // A transferred independent gig carries its exact planning.
                // Older independent rows without this field convey no intent
                // to change an existing local planning record.
                if(Object.hasOwn(row,"planning")){
                    const key="gig:"+incoming.id,prior=plans.get(key)??null;
                    if(!equal(prior,row.planning)){
                        differences.push({kind:"independentPlanning",key,local:prior,incoming:row.planning});
                        if(row.planning===null)plans.delete(key);else plans.set(key,copy(row.planning));
                    }
                }
            }
            const localRefs=new Set(
                [...work.refs(before.history).values()]
                    .filter(ref=>ref.kind==="gig")
                    .map(ref=>ref.workItemId));
            const routedDeletions=new Set((target.deletedRoutedGigs??[]).map(row=>row.gig.id));
            for(const row of [...(target.deletedIndependentGigs??[]),...(target.deletedRoutedGigs??[])]){
                const id=row.gig.id,local=byId.get(id),wasRouted=routedDeletions.has(id);
                if(localRefs.has(id)){
                    const prior=work.refs(before.history).get("gig:"+id);
                    check(wasRouted&&prior?.stopId===row.gig.stopId,"GIG_SYNC_DELETE_REVIEW");
                }
                if(!local)continue;

                check(equal(local,row.gig),"GIG_SYNC_DELETE_REVIEW");
                check(equal(plans.get("gig:"+id)??null,
                    row.planning??null),"GIG_SYNC_DELETE_REVIEW");

                differences.push({
                    kind:wasRouted?"routedGigDeletion":"independentGigDeletion",
                    key:id,local,incoming:null
                });
                byId.delete(id);
                // Preserve planning, matching existing local deletion.
            }
            return {differences,after:{gigs:[...byId.values()],planning:[...plans.values()],history:copy(target.history)}};
        }
        async function inspect(target){return serial(async()=>{
            check(await store.read(key)===null,"LOCAL_WORK_PENDING");
            target=copy(target);await confirmTarget(target);
            const before=read(),p=plan(before,target);
            return {target,beforeDigest:await digest(before),differences:p.differences};
        });}
        const guarded=fn=>writerGate
            ?writerGate.runProjection(fn,addressDeletion):fn();

        async function apply(review){return serial(()=>guarded(async()=>{
            review=copy(review);
            check(await store.read(key)===null,"LOCAL_WORK_PENDING");
            check(exact(review,["target","beforeDigest","differences"]),"LOCAL_WORK_REVIEW");
            await confirmTarget(review.target);
            const before=read(),p=plan(before,review.target);
            check(await digest(before)===review.beforeDigest&&equal(p.differences,review.differences)&&equal(read(),before),
                "LOCAL_WORK_REVIEW_CHANGED");
            const content={version:1,target:review.target,before,after:p.after};
            check(bytes(content)<=max,"LOCAL_WORK_LIMIT");
            const journal={...content,digest:await digest(content)};
            check(equal(read(),before),"LOCAL_WORK_REVIEW_CHANGED");
            await store.replace(key,journal);
            return recoverInternal();
        }));}
        async function readJournal(){
            const j=await store.read(key);
            if(j===null)return null;

            const names=["version","target","before","after","digest"];

            check((j.version===1&&exact(j,names)||
                j.version===2&&exact(j,[...names,"basis"]))&&
                bytes(j)<=max,"LOCAL_WORK_JOURNAL");

            const {digest:stored,...content}=j;
            const basis=j.version===2?j.basis:j.before;

            check(await digest(content)===stored&&
                equal(plan(basis,j.target).after,j.after),
                "LOCAL_WORK_JOURNAL");

            return j;
        }

        async function recoverInternal(){
            const j=await readJournal();
            if(j===null)return {pending:false};
            await confirmTarget(j.target);
            const current=read();
            // Before/after exact checks for ALL owners before the first
            // synchronous write; an unknown edit stops without rollback.
            check(fields.every(k=>equal(current[k],j.before[k])||equal(current[k],j.after[k])),"LOCAL_WORK_CHANGED");
            for(const k of fields){
                allowed();
                const now=read();
                check(fields.every(x=>equal(now[x],j.before[x])||equal(now[x],j.after[x])),"LOCAL_WORK_CHANGED");
                if(equal(now[k],j.after[k]))continue;
                const write=()=>{
                    if(k==="gigs")
                        gigOwner.applySyncGigs(now.gigs,copy(j.after.gigs));
                    else if(k==="planning")
                        planningOwner.applySyncPlanning(
                            now.planning,copy(j.after.planning)
                        );
                    else routes.writeRouteHistory(
                        routeStorage,
                        routes.markRestoreReplacement(copy(j.after.history)),
                        validIds()
                    );
                };

                if(writerGate)writerGate.writeProjection(k,write);
                else write();
                check(equal(read()[k],j.after[k]),"LOCAL_WORK_UNCONFIRMED");
            }
            check(equal(read(),j.after),"LOCAL_WORK_UNCONFIRMED");
            if(commitProjection){
                await commitProjection({
                    journalKey:key,
                    target:copy(j.target),
                    snapshot:copy(j.after)
                });
            }else{
                await store.replace(key,null);
            }

            return {pending:false,applied:true,...(returnSnapshot?{snapshot:copy(j.after)}:{})};
        }
        async function supersededReview(target){
            const j=await readJournal();

            check(j,"LOCAL_WORK_PENDING");

            target=copy(target);
            await confirmTarget(target);

            check(target.base.epoch===j.target.base.epoch&&
                target.base.revision>j.target.base.revision,
                "LOCAL_WORK_TARGET_CHANGED");

            const current=read();

            check(fields.every(k=>
                equal(current[k],j.before[k])||
                equal(current[k],j.after[k])),
                "LOCAL_WORK_CHANGED");

            // Preserve the original pre-projection basis across successive
            // interruptions. Do not adopt stale partially received work.
            const basis=j.version===2?j.basis:j.before;
            const next=plan(basis,target);

            const review={
                journalDigest:j.digest,
                previousBase:copy(j.target.base),
                target,
                current,
                proposed:next.after
            };

            check(equal(read(),current),
                "LOCAL_WORK_REVIEW_CHANGED");

            return {review,basis};
        }

        function inspectSuperseded(target){
            return serial(async()=>
                (await supersededReview(target)).review
            );
        }

        function acceptSuperseded(review){
            review=copy(review);

            return serial(()=>guarded(async()=>{
                const v=await supersededReview(review.target);

                check(equal(review,v.review),
                    "LOCAL_WORK_REVIEW_CHANGED");

                const content={
                    version:2,
                    target:review.target,
                    before:review.current,
                    after:review.proposed,
                    basis:v.basis
                };

                const journal={
                    ...content,
                    digest:await digest(content)
                };

                check(bytes(journal)<=max,
                    "LOCAL_WORK_LIMIT");

                check(equal(read(),review.current)&&
                    (await readJournal())?.digest===review.journalDigest,
                    "LOCAL_WORK_REVIEW_CHANGED");

                // Replace atomically under the same journal lock.
                // Never clear the old journal before saving its successor.
                await store.replace(key,journal);

                return recoverInternal();
            }));
        }

        return Object.freeze({
            inspect,apply,
            recover:()=>serial(()=>guarded(recoverInternal)),
            inspectSuperseded,acceptSuperseded,
            pending:()=>serial(async()=>await store.read(key)!==null)
        });
    }
    return Object.freeze({createProjection});
});
