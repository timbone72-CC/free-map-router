"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const {webcrypto,randomUUID}=require("node:crypto");
const routes=require("../route-history.js"),gigs=require("../gig-contract.js"),planning=require("../work-item-planning.js");
const work=require("../fmr-route-work-sync.js"),library=require("../manual-work-library.js");
const {createProjection}=require("../fmr-local-work-projection.js");
const copy=v=>JSON.parse(JSON.stringify(v)),now="2026-12-07T12:00:00Z";
function fixture(){
    const values=new Map(),records=new Map(),ids=new Set(["a","b"]);
    let failPlanning=false,ready=true,targetValid=true;
    const writes=[];
    const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{
        if(failPlanning&&k===planning.PLANNING_STORAGE_KEY)throw Error("interrupted planning");
        writes.push(k);values.set(k,String(v));}};
    const gig=gigs.createGig({id:"g1",stopId:"a",source:"Manual",routeIncluded:true,notes:"old"},{now});
    const independent=gigs.createGig({id:"g2",stopId:"b",source:"Manual",routeIncluded:false,notes:"keep"},{now});
    gigs.writeGigs(storage,[gig,independent]);
    const p=planning.createPlanningRecord({kind:"gig",workItemId:"g1",serviceMinutes:5},{now});
    const p2=planning.createPlanningRecord({kind:"gig",workItemId:"g2",serviceMinutes:12},{now});
    planning.writePlanningRecords(storage,[p,p2]);
    const old=copy(routes.setGigRouteMembership(routes.normalizeRouteHistory(null),gig,true,ids));
    routes.writeRouteHistory(storage,routes.markRestoreReplacement(old),ids);
    storage.setItem("backup-fixture","do not touch");
    storage.setItem(library.MANUAL_WORK_STORAGE_KEY,JSON.stringify(library.emptyLibrary()));
    const originalLibrary=storage.getItem(library.MANUAL_WORK_STORAGE_KEY);
    // Load the actual existing browser owners, with rendering suppressed
    // by absent elements. No startup or remote library sync is invoked.
    const context={FMRGigContract:gigs,FMRRouteHistory:routes,FMRContract:{},FMRBackup:{},
        FMRManualWorkLibrary:library,FMRManualWorkDrive:{},FMRGoogleDrive:{},FMRWorkItemPlanning:planning,
        FMRStartup:{onReady(){}},document:{getElementById:()=>null},localStorage:storage,jobs:[{id:"a"},{id:"b"}]};
    context.globalThis=context;
    for(const file of ["manual-gigs.js","work-item-planning-runtime.js"])vm.runInNewContext(fs.readFileSync(require.resolve("../"+file),"utf8"),context,{filename:file});
    const targetHistory=copy(routes.completeActivePlanStop(old,"a",ids,now));
    const target={history:targetHistory,work:work.capture(targetHistory,[{...gig,notes:"remote",completedDate:"2026-12-07"},independent],
        [{...p,serviceMinutes:20,revision:2},p2]),base:{epoch:randomUUID(),revision:2,digest:"b".repeat(64)}};
    const scope={environment:"candidate",workspaceId:"fixture",subject:"owner",deviceId:randomUUID()};
    const store={read:async k=>copy(records.get(k)??null),replace:async(k,v)=>records.set(k,copy(v))};
    const create=(writerGate=null)=>createProjection({
        writerGate,scope,store,locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,
        routeStorage:storage,gigOwner:context.FMRManualGigs,planningOwner:context.FMRWorkItemPlanningRuntime,
        canProject:()=>ready,validIds:()=>ids,verifyTarget:async v=>targetValid&&JSON.stringify(v)===JSON.stringify(target)});
    return {create,target,storage,records,writes,gig,independent,p,p2,old,context,
        fail:v=>{failPlanning=v;},ready:v=>{ready=v;},valid:v=>{targetValid=v;},
        unchanged:()=>{assert.equal(storage.getItem("backup-fixture"),"do not touch");assert.equal(storage.getItem(library.MANUAL_WORK_STORAGE_KEY),originalLibrary);}};
}
test("actual gig/planning owners apply exact reviewed route work and preserve unrelated records",async()=>{
    const f=fixture(),c=f.create(),review=await c.inspect(f.target);
    assert.equal(review.differences.length,2);
    assert.deepEqual(await c.apply(review),{pending:false,applied:true});
    assert.deepEqual(gigs.readGigs(f.storage),[...f.target.work.gigs,f.independent]);
    assert.deepEqual(planning.readPlanningRecords(f.storage),[...f.target.work.planning,f.p2]);
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.deepEqual(copy(f.context.FMRManualGigs.list()),gigs.readGigs(f.storage));
    f.unchanged();
});
test("partial local write recovery checks exact target and every owner, never overwrites newer edits",async()=>{
    const f=fixture(),review=await f.create().inspect(f.target);
    f.fail(true);await assert.rejects(f.create().apply(review),/interrupted planning/);
    assert.equal(gigs.readGigs(f.storage)[0].notes,"remote");
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.old);
    assert.ok([...f.records.values()].some(Boolean));
    f.fail(false);f.valid(false);
    await assert.rejects(f.create().recover(),{code:"LOCAL_WORK_TARGET_CHANGED"});
    f.valid(true);
    const current=gigs.readGigs(f.storage);
    gigs.writeGigs(f.storage,[{...current[0],notes:"new local edit"},current[1]]);
    await assert.rejects(f.create().recover(),{code:"LOCAL_WORK_CHANGED"});
    assert.equal(gigs.readGigs(f.storage)[0].notes,"new local edit");
    assert.equal(planning.readPlanningRecords(f.storage)[0].serviceMinutes,5);
    gigs.writeGigs(f.storage,current);
    await f.create().recover();
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.equal(planning.readPlanningRecords(f.storage)[0].serviceMinutes,20);
    assert.ok([...f.records.values()].every(v=>v===null));
    f.unchanged();
});
test("stale review, busy owner, and corrupt local records refuse projection",async()=>{
    const f=fixture(),c=f.create(),review=await c.inspect(f.target);
    f.ready(false);await assert.rejects(c.apply(review),{code:"LOCAL_WORK_BUSY"});f.ready(true);
    gigs.writeGigs(f.storage,[{...f.gig,notes:"newer"},f.independent]);
    await assert.rejects(c.apply(review),{code:"LOCAL_WORK_REVIEW_CHANGED"});
    f.storage.setItem(gigs.GIGS_STORAGE_KEY,"corrupt");
    await assert.rejects(c.inspect(f.target));
    assert.equal(f.storage.getItem(gigs.GIGS_STORAGE_KEY),"corrupt");
    f.unchanged();
});

test("unified reviewed runtime revalidates authenticated target and preserves independent local gigs absent from remote",async()=>{
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const {toCanonicalWork}=require("../fmr-device-route-sync.js");
    const f=fixture(),scope={environment:"candidate",workspaceId:"fixture",subject:"owner",deviceId:randomUUID()};
    const mapping={workspaceEpoch:randomUUID(),references:[
        {localId:"a",serverId:"canonical-a",generation:1},{localId:"b",serverId:"canonical-b",generation:1}]};
    const canonical=toCanonicalWork(f.target.history,f.target.work,mapping);
    const incoming=gigs.createGig({id:"g3",stopId:"canonical-b",routeIncluded:false,notes:"new remote gig"},{now});
    const record={schemaVersion:1,workspaceId:scope.workspaceId,subject:scope.subject,epoch:randomUUID(),
        addressEpoch:mapping.workspaceEpoch,revision:2,payload:{...canonical,independentGigs:[{gig:incoming,generation:1}]}};
    let remote=record,reads=0;
    const transport={read:async()=>{
        reads++;
        const digest=remote.revision===2?"a".repeat(64):"b".repeat(64);
        return {record:copy(remote),digest,addressRevision:1,base:{epoch:remote.epoch,revision:remote.revision,digest,token:"c".repeat(64)}};
    }};
    const runtime=createUnifiedWorkRuntime({scope,transport,addressController:{withVerifiedRouteMapping:async(options,fn)=>{
        assert.deepEqual(options,{online:true});return fn(mapping);}},
        store:{read:async k=>copy(f.records.get(k)??null),replace:async(k,v)=>f.records.set(k,copy(v))},
        locks:{request:(_n,_o,fn)=>fn()},crypto:webcrypto,routeStorage:f.storage,
        gigOwner:f.context.FMRManualGigs,planningOwner:f.context.FMRWorkItemPlanningRuntime,canProject:()=>true});
    const review=await runtime.inspect();
    assert.ok(review.differences.some(d=>d.kind==="independentGig"&&d.key==="g3"));
    remote={...record,revision:3};
    await assert.rejects(runtime.apply(review),{code:"LOCAL_WORK_TARGET_CHANGED"});
    assert.deepEqual(gigs.readGigs(f.storage),[f.gig,f.independent]);
    remote=record;
    const confirmed=await runtime.inspect();
    await runtime.apply(confirmed);
    assert.deepEqual(gigs.readGigs(f.storage),[...f.target.work.gigs,f.independent,{...incoming,stopId:"b"}]);
    assert.deepEqual(planning.readPlanningRecords(f.storage),[...f.target.work.planning,f.p2]);
    assert.deepEqual(copy(routes.readRouteHistory(f.storage)),f.target.history);
    assert.ok(reads>=6);
    f.unchanged();
});

test("acknowledged deletion protects local-only work and recovers interrupted projection",async()=>{
    const {createUnifiedWorkRuntime}=require("../fmr-unified-work-runtime.js");
    const {toCanonicalWork}=require("../fmr-device-route-sync.js");
    const f=fixture();
    const scope={
        environment:"candidate",workspaceId:"fixture",
        subject:"owner",deviceId:randomUUID()
    };
    const mapping={
        workspaceEpoch:randomUUID(),
        references:[
            {localId:"a",serverId:"canonical-a",generation:1},
            {localId:"b",serverId:"canonical-b",generation:1}
        ]
    };
    const localOnly=gigs.createGig({
        id:"local-only",stopId:"b",routeIncluded:false
    },{now});
    gigs.writeGigs(f.storage,[f.gig,f.independent,localOnly]);

    const canonical=toCanonicalWork(
        f.target.history,f.target.work,mapping
    );
    let record={
        schemaVersion:1,workspaceId:scope.workspaceId,
        subject:scope.subject,epoch:randomUUID(),
        addressEpoch:mapping.workspaceEpoch,revision:2,
        payload:{...canonical,independentGigs:[{
            gig:{...f.independent,stopId:"canonical-b"},
            generation:1,planning:f.p2
        }]}
    };

    let failAcknowledgment=true;
    let loseAcknowledgment=false;

    let failPresentation=true,presentationCalls=0;
    const runtime=createUnifiedWorkRuntime({
        refreshPresentation(history){
            presentationCalls++;
            assert.deepEqual(copy(routes.readRouteHistory(f.storage)),history);
            if(failPresentation)throw Error("presentation interrupted");
            return true;
        },
        scope,
        transport:{
            read:async()=>{
                const digest=String(record.revision).repeat(64);
                return {record:copy(record),digest,
                    base:{epoch:record.epoch,
                        revision:record.revision,digest,
                        token:"c".repeat(64)}};
            },
            prepareIntent:async()=>{throw Error("unexpected write");},
            save:async()=>{throw Error("unexpected write");}
        },
        addressController:{
            withVerifiedRouteMapping:async(_options,fn)=>fn(mapping)
        },
        store:{
            read:async k=>copy(f.records.get(k)??null),
            replace:async(k,v)=>f.records.set(k,copy(v)),
            replacePair:async(k1,v1,k2,v2)=>{
                if(failAcknowledgment)
                    throw Error("acknowledgment interrupted");

                f.records.set(k1,copy(v1));
                f.records.set(k2,copy(v2));

                if(loseAcknowledgment)
                    throw Error("acknowledgment response lost");
            }
        },
        locks:{request:(_n,_o,fn)=>fn()},
        crypto:webcrypto,
        routeStorage:f.storage,
        gigOwner:f.context.FMRManualGigs,
        planningOwner:f.context.FMRWorkItemPlanningRuntime,
        canProject:()=>true,
        canUseLocal:()=>true,
        isConnected:()=>true
    });

    const initialReview=await runtime.inspect();

    await assert.rejects(runtime.apply(initialReview),/presentation interrupted/);
    assert.equal(presentationCalls,1);
    assert.equal((await runtime.status()).joined,false);
    assert.ok([...f.records.entries()].some(([key,value])=>
        key.startsWith("active-route-local-work:")&&value));
    const presentationWrites=f.writes.length;
    failPresentation=false;
    await assert.rejects(runtime.recover(),/acknowledgment interrupted/);
    assert.equal(presentationCalls,2);
    assert.equal(f.writes.length,presentationWrites);

    assert.equal((await runtime.status()).joined,false);

    assert.ok([...f.records.entries()].some(([key,value])=>
        key.startsWith("active-route-local-work:")&&value
    ));

    const appliedWrites=f.writes.length;

    failAcknowledgment=false;
    loseAcknowledgment=true;

    await assert.rejects(
        runtime.recover(),
        /acknowledgment response lost/
    );

    assert.equal((await runtime.status()).joined,true);

    assert.ok([...f.records.entries()].every(([key,value])=>
        !key.startsWith("active-route-local-work:")||
        value===null
    ));

    loseAcknowledgment=false;
    await runtime.recover();

    assert.equal(f.writes.length,appliedWrites);

    assert.deepEqual(await runtime.receiveNewer(),{status:"unchanged"});
    const unchangedWrites=f.writes.length;
    const originalRecord=copy(record);
    const beforeAutomatic=gigs.readGigs(f.storage);
    record={...record,revision:3,payload:{
        ...record.payload,independentGigs:[
            ...record.payload.independentGigs,
            {gig:{...localOnly,stopId:"canonical-b",notes:"remote collision"},generation:1}
        ]
    }};
    await assert.rejects(runtime.receiveNewer(),{code:"ROUTE_DEVICE_LOCAL_ONLY_REVIEW"});
    assert.deepEqual(gigs.readGigs(f.storage),beforeAutomatic);
    assert.equal(f.writes.length,unchangedWrites);
    record=originalRecord;

    const before=gigs.readGigs(f.storage);
    const {independentGigs,...missingCollection}=record.payload;
    record={...record,revision:3,payload:missingCollection};

    await assert.rejects(runtime.inspect(),{
        code:"GIG_SYNC_DELETE_REVIEW"
    });

    const updatedPlanning={
        ...canonical.work.planning[0],
        serviceMinutes:25,revision:3
    };
    record={...record,payload:{
        ...canonical,
        work:{...canonical.work,planning:[updatedPlanning]},
        independentGigs:[]
    }};

    gigs.writeGigs(f.storage,before.map(g=>
        g.id===f.independent.id?{...g,notes:"local edit"}:g));

    await assert.rejects(runtime.inspect(),{
        code:"GIG_SYNC_DELETE_REVIEW"
    });

    gigs.writeGigs(f.storage,before);

    const review=await runtime.inspect();
    assert.ok(review.differences.some(d=>
        d.kind==="independentGigDeletion"&&
        d.key===f.independent.id));

    f.fail(true);
    await assert.rejects(runtime.receiveNewer(),/interrupted planning/);

    assert.ok(!gigs.readGigs(f.storage).some(g=>
        g.id===f.independent.id));

    // Another device advances the revision while recovery is pending.
    record={
        ...record,
        revision:4,
        payload:{
            ...record.payload,
            work:{
                ...record.payload.work,
                planning:[{
                    ...updatedPlanning,
                    serviceMinutes:35,revision:4
                }]
            }
        }
    };

    f.fail(false);

    await assert.rejects(runtime.recover(),{
        code:"LOCAL_WORK_TARGET_CHANGED"
    });

    const replacement=await runtime.inspectSuperseded();

    assert.equal(replacement.previousBase.revision,3);
    assert.equal(replacement.target.base.revision,4);

    const partial=gigs.readGigs(f.storage);

    gigs.writeGigs(f.storage,partial.map(g=>
        g.id===localOnly.id?{...g,notes:"unexpected edit"}:g
    ));

    await assert.rejects(
        runtime.acceptSuperseded(replacement),
        {code:"LOCAL_WORK_CHANGED"}
    );

    gigs.writeGigs(f.storage,partial);

    // Even replacement recovery must survive another interruption.
    f.fail(true);

    await assert.rejects(
        runtime.acceptSuperseded(replacement),
        /interrupted planning/
    );

    f.fail(false);
    await runtime.recover();

    assert.equal(
        planning.readPlanningRecords(f.storage)
            .find(p=>p.workItemId===f.p.workItemId)
            .serviceMinutes,
        35
    );

    assert.ok(gigs.readGigs(f.storage).some(g=>
        g.id===localOnly.id));
    assert.ok(gigs.readGigs(f.storage).some(g=>
        g.id===f.gig.id));
    assert.ok(planning.readPlanningRecords(f.storage).some(p=>
        p.workItemId===f.p2.workItemId));
    assert.equal((await runtime.status()).pending,false);
    f.unchanged();
});

test("exclusive tab ownership protects interrupted work projection",async()=>{
    const {createWriterGate}=require(
        "../fmr-local-work-writer-gate.js"
    );

    const f=fixture();
    let owner="first";

    const config={
        storage:f.storage,
        readPending:async()=>
            [...f.records.values()].some(Boolean)
    };

    const first=createWriterGate({
        ...config,ownsStorage:()=>owner==="first"
    });
    const second=createWriterGate({
        ...config,ownsStorage:()=>owner==="second"
    });

    try{
        assert.equal(await first.start(),true);
        assert.equal(await second.start(),false);

        globalThis.FMRLocalWorkWriterGate=second;

        assert.throws(()=>gigs.writeGigs(
            f.storage,[f.gig]
        ),{code:"LOCAL_WRITER_NOT_OWNER"});

        globalThis.FMRLocalWorkWriterGate=first;
        assert.equal(first.canWrite(),true);

        const runtime=f.create(first);
        const review=await runtime.inspect(f.target);

        f.fail(true);

        await assert.rejects(
            runtime.apply(review),/interrupted planning/
        );

        assert.equal(first.canWrite(),false);

        assert.throws(()=>gigs.writeGigs(
            f.storage,[f.gig]
        ),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});

        assert.throws(()=>planning.writePlanningRecords(
            f.storage,[f.p]
        ),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});

        assert.throws(()=>routes.writeRouteHistory(
            f.storage,f.old
        ),{code:"LOCAL_WRITER_RECOVERY_REQUIRED"});

        // Simulate closing the original tab and opening a new tab.
        await first.dispose();
        owner="reopened";
        const reopened=createWriterGate({
            ...config,ownsStorage:()=>owner==="reopened"
        });

        try{
            assert.equal(await reopened.start(),true);
            assert.equal(reopened.canWrite(),false);

            globalThis.FMRLocalWorkWriterGate=reopened;

            f.fail(false);
            await f.create(reopened).recover();

            assert.equal(reopened.canWrite(),true);

            assert.deepEqual(
                gigs.readGigs(f.storage),
                [...f.target.work.gigs,f.independent]
            );

            assert.deepEqual(
                planning.readPlanningRecords(f.storage),
                [...f.target.work.planning,f.p2]
            );

            assert.deepEqual(
                copy(routes.readRouteHistory(f.storage)),
                f.target.history
            );

            f.unchanged();
        }finally{
            await reopened.dispose();
        }
    }finally{
        delete globalThis.FMRLocalWorkWriterGate;
        await first.dispose();
        await second.dispose();
    }
});
