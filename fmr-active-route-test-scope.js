"use strict";
// Isolated acceptance pins are derived from the independently
// verified resource receipts, not from browser data or a caller's approval.
// Only the digest is committed; the exact private IDs remain with the owner.
const {createHash}=require("node:crypto");
const {FILE_KINDS}=require("./fmr-workspace-access.js");
const WORKSPACE="frn-284-isolated-acceptance";
const SCOPE_DIGEST="3e919baf5812c6b44912290db4f4bfcbcae1852a5cab4fc7dce8c54ef7151840";
const LICENSE_LIMIT=1797472207726;
const MAX_WINDOW=7*86400000;
function settings(env,workspaceId,clock=Date.now){
    const mode=env.FMR_WORKSPACE_ACTIVE_ROUTE_MODE??"disabled";
    if(mode==="disabled"){
        if(workspaceId===WORKSPACE&&(env.FMR_WORKSPACE_BUSINESS_MODE??"disabled")!=="disabled")
            throw Error("Isolated acceptance workspace requires test-only business configuration.");
        return null;
    }
    const ownerMode=mode==="owner-sync";
    if((mode!=="isolated-test"&&!ownerMode)||env.FMR_AUTH_MODE!=="candidate"||
        env.FMR_WORKSPACE_AUTH_MODE!=="candidate"||(ownerMode?workspaceId===WORKSPACE:workspaceId!==WORKSPACE)||
        env.FMR_WORKSPACE_ID!==workspaceId||env.FMR_WORKSPACE_BUSINESS_MODE!=="owner-migration"||
        env.FMR_WORKSPACE_ROUTING_UI!=="owner-offline"||
        env.FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED!=="confirmed"||
        env.FMR_WORKSPACE_SHARED_SYNC_MODE!=="owner-sync"||
        env.FMR_AUTH_PERMANENT_READS!=="read-only"||
        env.FMR_AUTH_PERMANENT_WRITES!=="exclusive-writer"||
        env.FMR_AUTH_LEGACY_WRITERS_QUIESCED!=="confirmed"||
        env.FMR_WORKSPACE_LEGACY_RESOURCE_ISOLATION!=="confirmed"||
        env.FMR_WORKSPACE_SHARED_SYNC_ISOLATION!=="confirmed")
        throw Error("Active route integration is not approved for activation.");
    const until=ownerMode?null:Number(env.FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL),now=clock();
    if(ownerMode&&env.FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL!==undefined)throw Error("Owner route mode cannot use a test window.");
    if(!ownerMode&&(!/^\d{13}$/.test(env.FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL??"")||
        !Number.isSafeInteger(until)||!Number.isSafeInteger(now)||until<=now||
        until>LICENSE_LIMIT||until-now>MAX_WINDOW))throw Error("Isolated route test window invalid.");
    const subject=env.FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT,folderId=env.FMR_WORKSPACE_DRIVE_FOLDER_ID,
        fileIds={corrections:env.FMR_AUTH_CORRECTIONS_FILE_ID,manualWork:env.FMR_AUTH_MANUAL_WORK_FILE_ID,
            workbookInbox:env.FMR_AUTH_WORKBOOK_INBOX_FILE_ID,routeOrder:env.FMR_AUTH_ROUTE_ORDER_FILE_ID,
            gigHandoff:env.FMR_AUTH_GIG_HANDOFF_FILE_ID,backup:env.FMR_AUTH_BACKUP_FILE_ID},
        sharedFileId=env.FMR_WORKSPACE_SHARED_SYNC_FILE_ID,fileId=env.FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID;
    const ids=[folderId,...FILE_KINDS.slice().sort().map(k=>fileIds[k]),sharedFileId,fileId];
    const tuple=[workspaceId,subject,...ids];
    if(!tuple.every(v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,256}$/.test(v))||
        new Set(ids).size!==9||
        (!ownerMode&&createHash("sha256").update(JSON.stringify(tuple)).digest("hex")!==SCOPE_DIGEST))
        throw Error("Active route resource scope mismatch.");
    return Object.freeze({workspaceId,subject,folderId,fileIds:Object.freeze(fileIds),sharedFileId,fileId,until,...(ownerMode?{ownerMode:true}:{})});
}
module.exports={settings};
