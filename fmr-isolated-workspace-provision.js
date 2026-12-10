"use strict";

// Private operator-only initial resource creation. No public handler, new
// credentials, grant change, migration, or existing-file write. The caller
// supplies the existing private job's authenticated Drive adapter.
const { createHash, randomUUID } = require("node:crypto");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const { validEntitlements } = require("./fmr-workspace-entitlements.js");
const { GRANTS } = require("./fmr-workspace-role-policy.js");
const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME, DRIVE_CORRECTIONS_NAME,
    DRIVE_ROUTE_ORDER_NAME, DRIVE_BACKUP_NAME } = require("./google-drive.js");
const { WORKBOOK_INBOX_NAME } = require("./workbook-inbox-reader.js");
const { DRIVE_MANUAL_WORK_NAME } = require("./manual-work-drive.js");
const { DRIVE_GIG_HANDOFF_NAME, buildGigHandoff } = require("./gig-handoff.js");
const { createCorrectionRecord, parseCorrectionRecord } = require("./address-corrections.js");
const { emptyLibrary, parseManualWorkRecord } = require("./manual-work-library.js");
const { createBackup, parseBackup } = require("./backup.js");
const { parseAddressInbox } = require("./inbox.js");
const { validateHandoff } = require("./fmr-drive-records.js");
const { LIMITS } = require("./fmr-shared-sync.js");

const BASE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FIELDS = "id,name,mimeType,parents,shared,trashed,driveId,owners(emailAddress),permissions(type,role,emailAddress),appProperties,version,size";
const NAMES = Object.freeze({corrections:DRIVE_CORRECTIONS_NAME,manualWork:DRIVE_MANUAL_WORK_NAME,
    workbookInbox:WORKBOOK_INBOX_NAME,routeOrder:DRIVE_ROUTE_ORDER_NAME,gigHandoff:DRIVE_GIG_HANDOFF_NAME,backup:DRIVE_BACKUP_NAME});
const exact = (v,keys) => v && typeof v==="object" && !Array.isArray(v) &&
    Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const id = v => typeof v==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const file = v => typeof v==="string" && /^[A-Za-z0-9_-]{1,256}$/.test(v) && v!==WORKBOOK_FOLDER_ID;
const subject = v => typeof v==="string" && v.length>0 && v.length<=255 &&
    v.trim()===v && !/[\x00-\x20\x7f]/.test(v);
const hash = v => createHash("sha256").update(v).digest("hex");
const check = (ok,code) => {if(!ok)throw Error(code);};

function config(env,clock=Date.now) {
    check(env.FMR_AUTH_MODE==="candidate" && env.FMR_WORKSPACE_AUTH_MODE==="candidate" &&
        env.FMR_WORKSPACE_ADMIN_JOB==="confirmed" && env.FMR_WORKSPACE_BUSINESS_MODE==="disabled" &&
        env.FMR_WORKSPACE_ROUTING_UI==="disabled" && (env.FMR_WORKSPACE_SHARED_SYNC_MODE??"disabled")==="disabled" &&
        (env.FMR_WORKSPACE_ACTIVE_ROUTE_MODE??"disabled")==="disabled" &&
        env.FMR_WORKSPACE_PROVISION_APPROVED==="confirmed" && env.FMR_ADMIN_QUIESCENT==="confirmed",
        "PRIVATE_ISOLATED_CREATION_APPROVAL_REQUIRED");
    const c=JSON.parse(env.FMR_ISOLATED_WORKSPACE_PROVISIONING||"{}"),w=c.working;
    check(exact(c,["workspaceId","ownerSubject","working","entitlements","ownerGrants","operatorId"]) &&
        id(c.workspaceId) && c.workspaceId===env.FMR_WORKSPACE_ID && subject(c.ownerSubject) &&
        subject(c.operatorId) && exact(w,["workspaceId","folderId","fileIds","sharedFileId"]) &&
        id(w.workspaceId) && c.workspaceId!==w.workspaceId && file(w.folderId) &&
        exact(w.fileIds,FILE_KINDS) && FILE_KINDS.every(k=>file(w.fileIds[k])) && file(w.sharedFileId) &&
        new Set([w.folderId,w.sharedFileId,...Object.values(w.fileIds)]).size===8 &&
        validEntitlements(c.entitlements) && c.entitlements.status==="active" && c.entitlements.expiresAt>clock() &&
        c.entitlements.userAllowance===1 && c.entitlements.deviceAllowance>=2 &&
        c.entitlements.features.includes("routing") && c.entitlements.features.includes("permanentSync") &&
        Array.isArray(c.ownerGrants) && c.ownerGrants.every(g=>GRANTS.includes(g)) &&
        new Set(c.ownerGrants).size===c.ownerGrants.length, "ISOLATED_CREATION_CONFIG_INVALID");
    return c;
}

// Fixed synthetic initial records only: no live record, uploaded seed,
// mounted migration file, workbook producer or caller-supplied payload.
function initialRecords() {
    const date="2000-01-01T00:00:00.000Z";
    const records={
        corrections:createCorrectionRecord([],new Date(date)),
        manualWork:emptyLibrary(new Date(date)),
        workbookInbox:{app:"free-map-router",inboxVersion:1,source:"InspectorADE Repeat Job Predictor - LIVE",updatedAt:null,addresses:[]},
        routeOrder:{app:"free-map-router",routeOrderVersion:2,target:"InspectorADE Repeat Job Predictor - LIVE",
            updatedAt:date,routeSlot:"basic",optimizationStatus:"not_optimized",sourceUpdatedAt:null,routeScope:"active_day",
            routePlan:{planId:"candidate-seed",planRevision:1,dayId:"candidate-day",dayRevision:1,dayNumber:1,dayCount:1,routeDate:"2000-01-01"},
            stops:[{stopNumber:1,address:"CANDIDATE FIXTURE - NOT A REAL ADDRESS",orderIds:[]}]},
        gigHandoff:buildGigHandoff([],[],date),
        backup:createBackup({home:null,stops:[],gigs:[],planning:[],routeIds:[]})
    };
    const raw=Object.fromEntries(FILE_KINDS.map(k=>[k,JSON.stringify(records[k],null,2)]));
    parseCorrectionRecord(raw.corrections);parseManualWorkRecord(raw.manualWork);
    parseAddressInbox(raw.workbookInbox);parseBackup(raw.backup);
    validateHandoff("routeOrder",{routeOrder:records.routeOrder,gigHandoff:null});
    validateHandoff("gigHandoff",records.gigHandoff);
    check(Object.values(raw).every(v=>Buffer.byteLength(v)<=LIMITS.recordBytes),"ISOLATED_SEED_LIMIT");
    return raw;
}

async function provision(c,{store,call,checkGrant,email,ownerOnly,clock=Date.now}) {
    const {workspaceId,ownerSubject,working,entitlements,ownerGrants,operatorId}=c;
    const raw=initialRecords(), w={workspaceId:working.workspaceId,ownerSubject,
        folderId:working.folderId,fileIds:working.fileIds};
    const inspectWorking=()=>store.inspectSharedSyncProvisioning(w,working.sharedFileId);
    const before=await inspectWorking();
    const guard=async()=>{
        await checkGrant();
        check((await inspectWorking()).version===before.version && entitlements.expiresAt>clock(),
            "WORKING_SCOPE_OR_TEST_LICENSE_CHANGED");
    };
    const list=async q=>{
        const r=await call(BASE+"?"+new URLSearchParams({q,spaces:"drive",
            fields:"nextPageToken,incompleteSearch,files(id)",pageSize:"100"}));
        check(r.incompleteSearch!==true&&!r.nextPageToken&&Array.isArray(r.files),"ISOLATED_LIST_INCOMPLETE");
        return r.files;
    };
    const marker="appProperties has { key='workspace' and value='"+workspaceId+"' }";
    // Existing/trashed/partial target is a recovery stop, never adoption.
    check((await list(marker)).length===0,"ISOLATED_TARGET_EXISTS_INSPECT");
    const generated=await call(BASE+"/generateIds?count=7&space=drive&type=files");
    const ids=generated.ids,excluded=new Set([working.folderId,working.sharedFileId,...Object.values(working.fileIds)]);
    check(Array.isArray(ids)&&ids.length===7&&new Set(ids).size===7&&
        ids.every(v=>file(v)&&v.length<=96&&!excluded.has(v)),"ISOLATED_ID_COLLISION");
    const folderId=ids[0],fileIds=Object.fromEntries(FILE_KINDS.map((k,i)=>[k,ids[i+1]]));
    const input={workspaceId,ownerSubject,folderId,fileIds};
    const absent=async()=>check((await store.inspectCandidateProvisioning(input)).exists===false,"ISOLATED_WORKSPACE_EXISTS");
    await absent();await guard();
    check((await list(marker)).length===0,"ISOLATED_TARGET_EXISTS_INSPECT");
    // Persist the exact generated identity set in the new folder metadata.
    // This is a recovery receipt, not a lock or authorization. An uncertain
    // outcome must be inspected by the operator; never rerun blindly.
    const folderProperties={workspace:workspaceId,...Object.fromEntries(FILE_KINDS.map(k=>["planned_"+k,fileIds[k]]))};
    check(Object.entries(folderProperties).every(([k,v])=>Buffer.byteLength(k+v)<=124),"ISOLATED_MARKER_LIMIT");
    const meta=id=>call(BASE+"/"+encodeURIComponent(id)+"?fields="+encodeURIComponent(FIELDS));
    const folderOk=f=>f?.id===folderId&&f.name===DRIVE_FOLDER_NAME&&
        f.mimeType==="application/vnd.google-apps.folder"&&ownerOnly(f,email)&&
        Object.entries(folderProperties).every(([k,v])=>f.appProperties?.[k]===v);
    const fileOk=(f,k)=>f?.id===fileIds[k]&&f.name===NAMES[k]&&f.mimeType==="application/json"&&
        f.parents?.length===1&&f.parents[0]===folderId&&f.appProperties?.workspace===workspaceId&&ownerOnly(f,email);
    const created=await call(BASE+"?fields="+encodeURIComponent(FIELDS),{method:"POST",
        headers:{"content-type":"application/json"},body:JSON.stringify({id:folderId,name:DRIVE_FOLDER_NAME,
            mimeType:"application/vnd.google-apps.folder",appProperties:folderProperties})});
    check(folderOk(created)&&folderOk(await meta(folderId)),"ISOLATED_FOLDER_READBACK");
    for(const k of FILE_KINDS){
        await guard();await absent();
        check(folderOk(await meta(folderId)),"ISOLATED_FOLDER_CHANGED");
        const boundary=randomUUID(),metadata={id:fileIds[k],name:NAMES[k],mimeType:"application/json",
            parents:[folderId],appProperties:{workspace:workspaceId}};
        const body=["--"+boundary,"Content-Type: application/json","",JSON.stringify(metadata),
            "--"+boundary,"Content-Type: application/json","",raw[k],"--"+boundary+"--",""].join("\r\n");
        const f=await call(UPLOAD+"?uploadType=multipart&fields="+encodeURIComponent(FIELDS),{method:"POST",
            headers:{"content-type":"multipart/related; boundary="+boundary},body});
        check(fileOk(f,k),"ISOLATED_FILE_CREATE_UNVERIFIED");
        check(fileOk(await meta(fileIds[k]),k)&&hash(await call(BASE+"/"+fileIds[k]+"?alt=media",{},false))===hash(raw[k]),
            "ISOLATED_FILE_READBACK");
    }
    await guard();await absent();
    check(folderOk(await meta(folderId)),"ISOLATED_FOLDER_CHANGED");
    const children=await list("'"+folderId+"' in parents and trashed = false");
    check(children.length===6&&new Set(children.map(f=>f.id)).size===6&&
        children.every(f=>Object.values(fileIds).includes(f.id)),"ISOLATED_CHILDREN_CHANGED");
    for(const k of FILE_KINDS)check(fileOk(await meta(fileIds[k]),k)&&
        hash(await call(BASE+"/"+fileIds[k]+"?alt=media",{},false))===hash(raw[k]),"ISOLATED_FINAL_READBACK");
    await guard();await absent();
    // Reuse the existing atomic create-only workspace+seven-claim transaction.
    // Collision, unknown commit or orphan must stop. No repair/overwrite/delete.
    check(await store.createInitialOwnerWorkspace(input,{entitlements,ownerGrants,operatorId}),"ISOLATED_CLAIM_COLLISION_INSPECT");
    const after=await store.inspectCandidateProvisioning(input);
    check(after.exists===true&&after.licensed===true&&after.approvedDevices===0&&after.pendingDevices===0,
        "ISOLATED_REGISTRATION_UNVERIFIED");
    return {environment:"candidate",command:"create-isolated",created:true,registered:true,resourceCount:7,syncEnabled:false};
}
module.exports={config,initialRecords,provision};
