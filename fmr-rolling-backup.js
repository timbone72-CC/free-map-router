"use strict";
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { createRollingBackupTransport, DriveRecordError, MAX_BYTES } = require("./fmr-drive-records.js");
const { parseBackup, routeReferenceIds } = require("./backup.js");
const { normalizeHome, normalizeStopList } = require("./contract.js");
const { normalizeRouteHistory, replaceRoute, setRouteOptimizationStatus } = require("./route-history.js");
const { WORKBOOK_FOLDER_ID } = require("./google-drive.js");

const hash = s => createHash("sha256").update(s, "utf8").digest("hex");
const plain = x => x !== null && typeof x === "object" && !Array.isArray(x);
const exact = (x, keys) => plain(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const hex = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const id = x => typeof x === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(x);
const operationId = x => typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const revision = x => Number.isSafeInteger(x) && x >= 1;
const version = x => typeof x === "string" && /^[1-9]\d{0,39}$/.test(x);
const timestamp = x => typeof x === "string" && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
const label = x => typeof x === "string" && x.trim() === x && x.length > 0 && x.length <= 80 && !/[\x00-\x1f\x7f]/.test(x);
const jsonCopy = x => JSON.parse(JSON.stringify(x));
const err = (status,code,message) => new DriveRecordError(status,code,message);
const invalid = () => err(400,"BACKUP_INVALID","The backup or clear request is invalid. No replacement was attempted.");
const stale = () => err(409,"BACKUP_STALE","The shared backup changed. Keep local work and review the latest backup before replacing it.");
const blocked = () => err(503,"BACKUP_RECOVERY_REQUIRED","A shared backup operation needs verification. Keep local work; no other write or restore can proceed.");
const missing = () => err(409,"BACKUP_NOT_INITIALIZED","The existing shared backup has not been verified. No new file was created.");
const changed = () => err(409,"BACKUP_EXTERNAL_CHANGE","The shared backup changed outside its verified revision. No replacement was attempted.");
const mismatch = () => err(409,"BACKUP_ROUTE_MISMATCH","The shared backup does not contain the exact route version being cleared. Other work was kept.");

function parseReadable(raw) {
    if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_BYTES) throw invalid();
    try {
        const record = JSON.parse(raw);
        parseBackup(raw); // existing v1–v5 compatibility
        if (!plain(record) || (Object.hasOwn(record,"createdAt") && !timestamp(record.createdAt))) throw invalid();
        return record;
    } catch { throw invalid(); }
}
function parseWritable(raw) {
    const record = parseReadable(raw);
    const legacyKeys=["app","backupVersion","createdAt","home","stops","gigs","planning","routeIds","routes"];
    const provenanceKeys=[...legacyKeys,"routeIdentity"];
    if (!(exact(record,legacyKeys)||exact(record,provenanceKeys)) ||
        record.backupVersion !== 5 || !timestamp(record.createdAt) || !Array.isArray(record.gigs) || !Array.isArray(record.planning) ||
        !Array.isArray(record.stops) || !Array.isArray(record.routeIds)) throw invalid();
    const parsed = parseBackup(raw);
    const ids = new Set(record.stops.map(s=>s?.id));
    const normal = normalizeRouteHistory(record.routes,ids);
    const routeIds = normal.google?.routeIds.length ? normal.google.routeIds : normal.basic?.routeIds || [];
    if (ids.size !== record.stops.length || ids.has("home") ||
        !isDeepStrictEqual(record.stops,jsonCopy(normalizeStopList(record.stops))) ||
        (record.home !== null && !isDeepStrictEqual(record.home,jsonCopy(normalizeHome(record.home)))) ||
        !isDeepStrictEqual(record.gigs,parsed.gigs) || !isDeepStrictEqual(record.planning,parsed.planning) ||
        !isDeepStrictEqual(record.routes,jsonCopy(normal)) || !isDeepStrictEqual(record.routeIds,routeIds)) throw invalid();
    const gigMap = new Map(record.gigs.map(g=>[g.id,g.stopId]));
    for (const snapshot of [normal.pending,...(normal.activePlan?.days||[]).flatMap(d=>[d.google,d.basic])]) {
        for (const [stopId,gigIds] of Object.entries(snapshot?.gigIdsByStopId||{})) {
            if (gigIds.some(g=>gigMap.get(g)!==stopId)) throw invalid();
        }
    }
    for (const item of normal.activePlan?.workItems||[]) if (item.kind==="gig" && gigMap.get(item.workItemId)!==item.stopId) throw invalid();
    return record;
}
function routeTarget(value) {
    return exact(value,["planId","planRevision","dayId","dayRevision","slot"]) &&
        typeof value.planId==="string" && value.planId.length>0 && value.planId.length<=256 &&
        typeof value.dayId==="string" && value.dayId.length>0 && value.dayId.length<=256 &&
        revision(value.planRevision) && revision(value.dayRevision) && ["google","basic"].includes(value.slot);
}
function clearMatchingRoute(record,target,now) {
    if (!routeTarget(target)) throw invalid();
    const ids = new Set(record.stops.map(s=>s.id));
    const history = normalizeRouteHistory(record.routes,ids);
    const plan = history.activePlan, day = plan?.days.find(d=>d.dayId===target.dayId);
    if (!plan || plan.planId!==target.planId || plan.revision!==target.planRevision ||
        plan.activeDayId!==target.dayId || !day || day.revision!==target.dayRevision || !day[target.slot]?.routeIds.length) throw mismatch();
    let next = replaceRoute(history,target.slot,[],ids);
    next = setRouteOptimizationStatus(next,target.slot,"not_optimized",ids);
    const nextPlan = next.activePlan;
    // Refuse if the compatibility helper would change another day, slot,
    // pending import or remove a saved address. No replacement on mismatch.
    const nextDay = nextPlan?.days.find(d=>d.dayId===day.dayId);
    const other = target.slot==="google" ? "basic" : "google";
    if (!nextDay || nextDay[target.slot]?.routeIds.length ||
        !isDeepStrictEqual(jsonCopy(next.pending),jsonCopy(history.pending)) ||
        !isDeepStrictEqual(jsonCopy(nextDay[other]),jsonCopy(day[other])) ||
        !isDeepStrictEqual(jsonCopy(nextPlan.days.filter(d=>d.dayId!==day.dayId)),jsonCopy(plan.days.filter(d=>d.dayId!==day.dayId)))) throw mismatch();
    const result={ ...record, createdAt: now, routes: jsonCopy(next),
        routeIds: next.google?.routeIds.length ? next.google.routeIds.slice() : next.basic?.routeIds.slice() || [] };
    if(record.routeIdentity){
        const remaining=routeReferenceIds(next,record.gigs);
        result.routeIdentity={...record.routeIdentity,
            references:record.routeIdentity.references.filter(ref=>remaining.has(ref.localId))};
    }
    return result;
}
function validOperation(x) {
    return x===null || (exact(x,["id","requestDigest"]) && operationId(x.id) && hex(x.requestDigest));
}
function validPending(x) {
    return x===null || (exact(x,["id","requestDigest","targetDigest","deviceLabel","updatedAt"]) &&
        operationId(x.id) && hex(x.requestDigest) && hex(x.targetDigest) && label(x.deviceLabel) && timestamp(x.updatedAt));
}
function validState(x) {
    return exact(x,["revision","fileId","fileVersion","digest","deviceLabel","updatedAt","lastOperation","pending"]) &&
        revision(x.revision) && id(x.fileId) && version(x.fileVersion) && hex(x.digest) &&
        label(x.deviceLabel) && timestamp(x.updatedAt) && validOperation(x.lastOperation) && validPending(x.pending);
}
function validateMutation(kind,input) {
    if (!["save","clear"].includes(kind)) throw invalid();
    const fields=["expectedRevision","operationId","deviceLabel",kind==="save"?"backup":"target"];
    if (!exact(input,fields) || !revision(input.expectedRevision) ||
        !revision(input.expectedRevision+1) || !operationId(input.operationId) || !label(input.deviceLabel)) throw invalid();
    if (kind==="save") {
        if (!plain(input.backup)) throw invalid();
        parseWritable(JSON.stringify(input.backup));
    } else if (!routeTarget(input.target)) throw invalid();
}
function validateReceipt(kind,result,input) {
    const failure=()=>err(503,"BACKUP_UNCONFIRMED","The shared backup operation could not be verified. Keep local work and check the latest backup.");
    const read=kind==="read";
    if (!exact(result,["revision","digest","deviceLabel","updatedAt",read?"contents":"operationId"]) ||
        !revision(result.revision) || !hex(result.digest) || !label(result.deviceLabel) || !timestamp(result.updatedAt)) throw failure();
    if (read) {
        try {
            parseReadable(result.contents);
            if (hash(result.contents)!==result.digest) throw failure();
        } catch { throw failure(); }
    } else if (result.operationId!==input.operationId || result.revision!==input.expectedRevision+1 ||
        result.deviceLabel!==input.deviceLabel ||
        (kind==="save" && result.digest!==hash(JSON.stringify(input.backup,null,2)))) throw failure();
    return result;
}
function publicMeta(state) {
    return { revision: state.revision, digest: state.digest, deviceLabel: state.deviceLabel, updatedAt: state.updatedAt };
}

// Only one current revision and one pending operation are stored. The Drive
// file itself remains ordinary backup v5 (older backups may be read/adopted).
// All writers must cooperate with this reservation; no external writer CAS.
function createRollingBackupCoordinator({ fileId, store, fetchImpl, folderId=WORKBOOK_FOLDER_ID, clock=Date.now, allowIdenticalVersionAdvance=false }={}) {
    if (!id(fileId) || fileId===WORKBOOK_FOLDER_ID || !store) throw Error("Verified existing backup file and metadata store required.");
    if (allowIdenticalVersionAdvance && folderId===WORKBOOK_FOLDER_ID) throw Error("Isolated backup folder required for version reconciliation.");
    const drive=createRollingBackupTransport({fetchImpl,parse:parseReadable,folderId,fileId});
    async function current() {
        const row=await store.read();
        if (row!==null && (!row || typeof row.version!=="string" || !row.version || !validState(row.state) || row.state.fileId!==fileId)) throw blocked();
        return row;
    }
    async function snapshot(token) {
        const result=await drive.read(token);
        if (!result.file || result.file.id!==fileId) throw missing();
        return { ...result, digest:hash(result.contents) };
    }
    function matches(state,snap) {
        return state.fileVersion===snap.file.version && state.digest===snap.digest;
    }
    // Drive versions can advance without changing content. Only the isolated
    // candidate may accept a newer, stable, pinned snapshot with exact bytes.
    // Reads never modify metadata. Mutations bind the observed version in the
    // existing conditional reservation and then use the strict version check.
    function matchesBase(state,snap) {
        return matches(state,snap) || (allowIdenticalVersionAdvance &&
            state.digest===snap.digest && BigInt(snap.file.version)>BigInt(state.fileVersion));
    }
    async function stableRead(token,row) {
        if (!row) throw missing();
        if (row.state.pending) throw blocked();
        const snap=await snapshot(token);
        if (!matchesBase(row.state,snap)) throw changed();
        const check=await current();
        if (check?.version!==row.version) throw stale();
        return { ...publicMeta(row.state), contents:snap.contents };
    }
    // Internal adoption only after the existing exact Drive file and legacy
    // writer shutdown are verified. Never initialize from an empty search.
    async function initialize(token,{confirmedQuiescent=false,deviceLabel="Existing backup"}={}) {
        if (confirmedQuiescent!==true || !label(deviceLabel)) throw missing();
        if (await current()) throw stale();
        const snap=await snapshot(token);
        const record=parseReadable(snap.contents);
        const state={revision:1,fileId,fileVersion:snap.file.version,digest:snap.digest,
            deviceLabel,updatedAt:record.createdAt || new Date(clock()).toISOString(),lastOperation:null,pending:null};
        if (!await store.compareAndSet(null,state)) throw stale();
        return publicMeta(state);
    }
    async function read(token) { return stableRead(token,await current()); }
    async function finish(row,snap) {
        const p=row.state.pending;
        if (!p || snap.digest!==p.targetDigest || !revision(row.state.revision+1)) throw blocked();
        const state={...row.state,revision:row.state.revision+1,fileVersion:snap.file.version,digest:snap.digest,
            deviceLabel:p.deviceLabel,updatedAt:p.updatedAt,lastOperation:{id:p.id,requestDigest:p.requestDigest},pending:null};
        if (!await store.compareAndSet(row.version,state)) throw blocked();
        return {...publicMeta(state),operationId:p.id};
    }
    async function mutate(token,input,kind) {
        validateMutation(kind,input);
        const requestDigest=hash(JSON.stringify({kind,input}));
        const row=await current();
        if (!row) throw missing();
        if (row.state.pending) throw blocked();
        if (row.state.lastOperation?.id===input.operationId) {
            if (row.state.lastOperation.requestDigest!==requestDigest) throw invalid();
            await stableRead(token,row);
            return {...publicMeta(row.state),operationId:input.operationId};
        }
        if (row.state.revision!==input.expectedRevision) throw stale();
        const base=await snapshot(token);
        if (!matchesBase(row.state,base)) throw changed();
        const verifiedBase={...row.state,fileVersion:base.file.version};
        const now=new Date(clock()).toISOString();
        const record=kind==="save" ? parseWritable(JSON.stringify(input.backup)) :
            clearMatchingRoute(parseWritable(base.contents),input.target,now);
        const contents=JSON.stringify(record,null,2);
        parseWritable(contents);
        if (Buffer.byteLength(contents)>MAX_BYTES) throw invalid();
        const pending={id:input.operationId,requestDigest,targetDigest:hash(contents),deviceLabel:input.deviceLabel,updatedAt:now};
        if (!validPending(pending) || !revision(row.state.revision+1)) throw invalid();
        if (!await store.compareAndSet(row.version,{...verifiedBase,pending})) throw stale();
        let attempted=false;
        try {
            const locked=await current();
            if (locked?.state.pending?.id!==pending.id || locked.state.pending.requestDigest!==requestDigest) throw blocked();
            const fresh=await snapshot(token);
            if (!matches(verifiedBase,fresh)) throw changed();
            let verified=fresh;
            if (fresh.digest!==pending.targetDigest) {
                attempted=true;
                const updated=await drive.update(token,fresh.file,contents);
                verified=await snapshot(token);
                if (verified.file.version!==updated.version || verified.digest!==pending.targetDigest) throw blocked();
            }
            // From here, even an ambiguous metadata write must not be undone.
            attempted=true;
            return await finish(locked,verified);
        } catch (error) {
            if (attempted) throw blocked();
            try {
                const locked=await current();
                if (locked?.state.pending?.id!==pending.id ||
                    !await store.compareAndSet(locked.version,{...locked.state,pending:null})) throw blocked();
            } catch { throw blocked(); }
            throw error;
        }
    }
    // Only trusted recovery after confirmed writer quiescence. Never run on a
    // timer, never repeat a potentially dispatched PATCH.
    async function reconcile(token,{operationId:op,confirmedQuiescent=false}={}) {
        const row=await current();
        if (confirmedQuiescent!==true || !row?.state.pending || row.state.pending.id!==op) throw blocked();
        const actual=await snapshot(token);
        if (actual.digest===row.state.pending.targetDigest) return {saved:true,...await finish(row,actual)};
        if (!matches(row.state,actual) || !await store.compareAndSet(row.version,{...row.state,pending:null})) throw blocked();
        return {saved:false,...publicMeta(row.state),operationId:op};
    }
    return Object.freeze({initialize,read,save:(token,input)=>mutate(token,input,"save"),clear:(token,input)=>mutate(token,input,"clear"),reconcile});
}
function createFirestoreRollingBackupStore({environment,request,workspaceId=null}={}) {
    if (workspaceId!==null && (environment!=="candidate" || typeof workspaceId!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)))
        throw Error("Candidate workspace backup scope required.");
    const scope=workspaceId===null?environment:"candidate-workspace-"+require("node:crypto").createHash("sha256").update(workspaceId).digest("hex");
    if (!["candidate","production"].includes(environment)) throw Error("Backup environment required.");
    if (!request) {
        const {GoogleAuth}=require("google-auth-library");
        const auth=new GoogleAuth({scopes:["https://www.googleapis.com/auth/datastore"]});
        request=async options=>(await auth.request({...options,timeout:10000,retry:false})).data;
    }
    const url="https://firestore.googleapis.com/v1/projects/free-map-router/databases/fmr-auth/documents/fmr_rolling_backup/"+scope;
    async function call(options,conflicts) {
        try {return {data:await request(options)};}
        catch(e) {if(conflicts.includes(e?.response?.data?.error?.status))return null;throw blocked();}
    }
    return Object.freeze({
        async read() {
            const result=await call({method:"GET",url},["NOT_FOUND"]);
            if(!result)return null;
            try {
                const raw=result.data.fields.state.stringValue;
                if(typeof raw!=="string"||raw.length>4096||typeof result.data.updateTime!=="string")throw Error();
                const state=JSON.parse(raw);
                if(!validState(state))throw Error();
                return {version:result.data.updateTime,state};
            }catch{throw blocked();}
        },
        async compareAndSet(expected,state) {
            if(!validState(state)||(expected!==null&&(typeof expected!=="string"||!expected)))throw blocked();
            const precondition=expected===null?"currentDocument.exists=false":"currentDocument.updateTime="+encodeURIComponent(expected);
            return Boolean(await call({method:"PATCH",url:url+"?"+precondition,
                data:{fields:{state:{stringValue:JSON.stringify(state)}}}},["ALREADY_EXISTS","FAILED_PRECONDITION","NOT_FOUND","ABORTED"]));
        },
    });
}
module.exports={createRollingBackupCoordinator,createFirestoreRollingBackupStore,parseReadable,parseWritable,clearMatchingRoute,validateMutation,validateReceipt};
