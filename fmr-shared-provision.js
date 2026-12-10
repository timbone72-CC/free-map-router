"use strict";
// Private Cloud Run operator only. Never an HTTP or browser operation.
// Existing app grant and fixed resource pins; no permission changes.
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const { addressKey } = require("./contract.js");
const { parseManualWorkRecord, mergeManualWorkLibraries } = require("./manual-work-library.js");
const { createHash, randomUUID } = require("node:crypto");
const { createFirestoreWorkspaceStore } = require("./fmr-workspace-store.js");
const { createSharedSyncTransport, createFirestoreDriveSaveStore, createGovernedDriveWriter } = require("./fmr-drive-records.js");
const { validateRecord, LIMITS } = require("./fmr-shared-sync.js");
const { createCredentialVault, createGoogleAuthorization } = require("./fmr-google-authorization.js");
const { createGrantCoordinator, createFirestoreGrantStore } = require("./fmr-grant-coordinator.js");
const { FILE_KINDS } = require("./fmr-workspace-access.js");
const { WORKBOOK_FOLDER_ID, DRIVE_FOLDER_NAME } = require("./google-drive.js");
const NAME = "Field Route Navigator Shared Data.json";
const BASE = "https://www.googleapis.com/drive/v3/files";
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_-]{1,256}$/;
const hash = raw => createHash("sha256").update(raw).digest("hex");
const check = (ok, code) => { if (!ok) throw Error(code); };
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
function config(env) {
    check(env.FMR_AUTH_MODE === "candidate" && env.FMR_WORKSPACE_AUTH_MODE === "candidate" &&
        env.FMR_WORKSPACE_ADMIN_JOB === "confirmed" && env.FMR_WORKSPACE_BUSINESS_MODE === "disabled" &&
        env.FMR_WORKSPACE_ROUTING_UI === "disabled" && (env.FMR_WORKSPACE_SHARED_SYNC_MODE ?? "disabled") === "disabled" &&
        env.FMR_WORKSPACE_PROVISION_APPROVED === "confirmed" &&
        env.FMR_WORKSPACE_ISOLATED_RESOURCES_VERIFIED === "confirmed" &&
        env.FMR_ADMIN_QUIESCENT === "confirmed", "PRIVATE_PROVISION_APPROVAL_REQUIRED");
    const c = JSON.parse(env.FMR_SHARED_PROVISIONING || "{}");
    check(exact(c, ["workspaceId","ownerSubject","folderId","fileIds","seedDigest","libraryDigest"]) &&
        typeof c.workspaceId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(c.workspaceId) &&
        c.workspaceId === env.FMR_WORKSPACE_ID && typeof c.ownerSubject === "string" && ID.test(c.ownerSubject) &&
        typeof c.folderId === "string" && ID.test(c.folderId) && c.folderId !== WORKBOOK_FOLDER_ID &&
        exact(c.fileIds, FILE_KINDS) && FILE_KINDS.every(k => typeof c.fileIds[k] === "string" &&
            ID.test(c.fileIds[k]) && c.fileIds[k] !== c.folderId && c.fileIds[k] !== WORKBOOK_FOLDER_ID) &&
        new Set(Object.values(c.fileIds)).size === 6 && typeof c.seedDigest === "string" && HASH.test(c.seedDigest) &&
        typeof c.libraryDigest === "string" && HASH.test(c.libraryDigest), "PROVISIONING_CONFIG_INVALID");
    return c;
}
function ownerOnly(m, email) {
    return m?.shared === false && m.trashed === false && !m.driveId &&
        Array.isArray(m.owners) && m.owners.length === 1 && m.owners[0].emailAddress === email &&
        Array.isArray(m.permissions) && m.permissions.length === 1 && m.permissions[0].type === "user" &&
        m.permissions[0].role === "owner" && m.permissions[0].emailAddress === email;
}
function readSeed() {
    const p = "/mnt/fnr-migration/shared-record.json";
    const stat = fs.statSync(p);
    check(stat.isFile() && stat.size <= LIMITS.recordBytes, "SEED_INVALID");
    return fs.readFileSync(p, "utf8");
}
function readReviewedLibrary() {
    const p="/mnt/fnr-migration/reviewed-manual-library.json";
    const stat=fs.statSync(p);
    check(stat.isFile() && stat.size<=LIMITS.recordBytes,"LIBRARY_TARGET_INVALID");
    return fs.readFileSync(p,"utf8");
}
function checkedLibrary(raw) {
    check(typeof raw==="string" && Buffer.byteLength(raw)<=LIMITS.recordBytes,"LIBRARY_TARGET_INVALID");
    const parsed=parseManualWorkRecord(raw);
    check(isDeepStrictEqual(JSON.parse(raw),parsed),"LIBRARY_TARGET_INVALID");
    return parsed;
}
function validateLibraryMigration(original,target,seed) {
    for(const [field,id] of [["properties","propertyId"],["templates","templateId"]])
        for(const row of original[field])
            check(target[field].some(p=>p[id]===row[id] && isDeepStrictEqual(p,row)),"EXISTING_LIBRARY_ROW_CHANGED");
    const used=new Set();
    const keys=v=>[v.address,...v.addressAliases].map(addressKey);
    for(const row of target.properties) {
        const aliases=keys(row);
        check(aliases.every(k=>!used.has(k)),"LIBRARY_IDENTITY_AMBIGUOUS");
        aliases.forEach(k=>used.add(k));
        if(row.archived)continue;
        const matches=Object.values(seed.stops).filter(stop=>keys(stop.identity.value).some(k=>aliases.includes(k)));
        check(matches.length===1,"LIBRARY_ADDRESS_UNMATCHED");
        const pin=matches[0].pin.value;
        if(row.pinStatus==="manual")check(pin.pinStatus==="manual" && row.latitude===pin.latitude && row.longitude===pin.longitude,"LIBRARY_MANUAL_PIN_CONFLICT");
    }
    const merged=mergeManualWorkLibraries(original,target,new Date());
    check(isDeepStrictEqual(merged.properties,target.properties) && isDeepStrictEqual(merged.templates,target.templates),"LIBRARY_MERGE_CHANGED_TARGET");
}
async function authorizedDrive(env, ownerSubject, deps) {
    const email = String(env.FMR_ALLOWED_EMAIL ?? "").trim().toLowerCase();
    check(email.length > 0, "OWNER_EMAIL_REQUIRED");
    let grant = deps.grant;
    if (!grant) {
        const vault = createCredentialVault({environment:"candidate",clientSecretVersion:env.FMR_AUTH_CLIENT_SECRET_VERSION});
        grant = createGrantCoordinator({store:createFirestoreGrantStore({environment:"candidate"}),vault,allowedEmail:email,
            authorization:createGoogleAuthorization({environment:"candidate",allowedEmail:email,readClientSecret:()=>vault.readClientSecret()})});
    }
    const binding = await grant.currentBinding();
    check(binding?.subject === ownerSubject && binding.email === email, "OWNER_GRANT_MISMATCH");
    const { accessToken } = await grant.access(binding);
    const checkGrant = async () => {
        const current = await grant.currentBinding();
        check(current?.subject === binding.subject && current.email === binding.email &&
            current.generation === binding.generation, "OWNER_GRANT_CHANGED");
    };
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    const call = async (url, opts = {}, json = true) => {
        const r = await fetchImpl(url,{...opts,headers:{authorization:"Bearer "+accessToken,...opts.headers},
            redirect:"error",signal:AbortSignal.timeout(15000)});
        check(r.ok,"DRIVE_REQUEST_FAILED");
        const chunks = [];
        let bytes = 0;
        check(r.body && typeof r.body[Symbol.asyncIterator] === "function","DRIVE_RESPONSE_INVALID");
        for await (const chunk of r.body) {
            bytes += chunk.byteLength;
            check(bytes <= LIMITS.recordBytes,"DRIVE_RESPONSE_LIMIT");
            chunks.push(Buffer.from(chunk));
        }
        const text = new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
        return json ? JSON.parse(text) : text;
    };
    return { email, checkGrant, call, accessToken, fetchImpl };
}
async function run(args, env, deps = {}) {
    if (Array.isArray(args) && args.length === 1 && args[0] === "create-isolated") {
        const isolated = require("./fmr-isolated-workspace-provision.js");
        const c = isolated.config(env,deps.clock ?? Date.now);
        const store = deps.store ?? createFirestoreWorkspaceStore({environment:"candidate",allowProvisioning:true});
        // All private Drive access stays inside the existing authorized job.
        const {email,checkGrant,call} = await authorizedDrive(env,c.ownerSubject,deps);
        return isolated.provision(c,{store,email,checkGrant,call,ownerOnly,clock:deps.clock ?? Date.now});
    }
    check(Array.isArray(args) && args.length === 1 && ["provision","migrate-library"].includes(args[0]), "ADMIN_INVALID_COMMAND");
    const c = config(env), { workspaceId, ownerSubject, folderId, fileIds } = c;
    const migration=args[0]==="migrate-library";
    const registeredFileId=migration?env.FMR_SHARED_FILE_ID:null;
    if(migration)check(typeof registeredFileId==="string" && ID.test(registeredFileId) &&
        registeredFileId!==folderId && registeredFileId!==WORKBOOK_FOLDER_ID && !Object.values(fileIds).includes(registeredFileId) &&
        typeof env.FMR_SHARED_LIBRARY_TARGET_DIGEST==="string" && HASH.test(env.FMR_SHARED_LIBRARY_TARGET_DIGEST),"LIBRARY_MIGRATION_CONFIG_INVALID");
    const raw = (deps.readSeed ?? readSeed)();
    check(typeof raw === "string" && Buffer.byteLength(raw) <= LIMITS.recordBytes &&
        hash(raw) === c.seedDigest, "SEED_DIGEST_MISMATCH");
    const seed = validateRecord(JSON.parse(raw));
    check(seed.workspaceId === workspaceId && seed.ownerPrivate.subject === ownerSubject &&
        seed.revision === 1 && Object.keys(seed.stops).length > 0 &&
        Object.keys(seed.receipts).length === 0 && Object.keys(seed.tombstones).length === 0 &&
        seed.ownerPrivate.preferences.homeByEnabled?.revision === 1, "SEED_SCOPE_INVALID");
    const store = deps.store ?? createFirestoreWorkspaceStore({ environment:"candidate",allowProvisioning:true });
    const saves = deps.saves ?? createFirestoreDriveSaveStore({environment:"candidate",workspaceId});
    const input = {workspaceId,ownerSubject,folderId,fileIds};
    const inspect = () => migration ? store.inspectSharedSyncProvisioning(input,registeredFileId) : store.inspectSharedSyncProvisioning(input);
    const before = await inspect();
    const noPending = async () => {
        for (const k of ["manualWork","corrections","sharedSync"])
            check(!(await saves.read(k))?.pending, "PENDING_WRITE");
    };
    await noPending();
    const { email, checkGrant, call, accessToken, fetchImpl } = await authorizedDrive(env,ownerSubject,deps);
    const fields = "id,name,mimeType,parents,shared,trashed,version,size,driveId,owners(emailAddress),permissions(type,role,emailAddress)";
    const meta = id => call(BASE+"/"+encodeURIComponent(id)+"?fields="+encodeURIComponent(fields));
    const folder = await meta(folderId);
    check(folder.id === folderId && folder.name === DRIVE_FOLDER_NAME &&
        folder.mimeType === "application/vnd.google-apps.folder" && ownerOnly(folder,email), "FOLDER_NOT_PRIVATE");
    for (const id of Object.values(fileIds)) {
        const f = await meta(id);
        check(f.id === id && f.mimeType === "application/json" && f.parents?.length === 1 &&
            f.parents[0] === folderId && ownerOnly(f,email), "RESOURCE_NOT_PRIVATE");
    }
    const library = () => call(BASE+"/"+encodeURIComponent(fileIds.manualWork)+"?alt=media",{},false);
    const originalRaw=await library();
    check(hash(originalRaw) === c.libraryDigest,"LIBRARY_CHANGED");
    if(migration) {
        const targetRaw=(deps.readReviewedLibrary??readReviewedLibrary)();
        check(hash(targetRaw)===env.FMR_SHARED_LIBRARY_TARGET_DIGEST,"LIBRARY_TARGET_DIGEST_MISMATCH");
        const original=checkedLibrary(originalRaw), target=checkedLibrary(targetRaw);
        validateLibraryMigration(original,target,seed);
        const f=await meta(registeredFileId);
        check(f.id===registeredFileId && f.name===NAME && f.mimeType==="application/json" &&
            f.parents?.length===1 && f.parents[0]===folderId && ownerOnly(f,email),"SHARED_RESOURCE_NOT_PRIVATE");
        const transport=createSharedSyncTransport({folderId,fileId:registeredFileId,existingFileIds:Object.values(fileIds),fetchImpl,
            parse:t=>validateRecord(JSON.parse(t))});
        check(hash((await transport.read(accessToken)).contents)===c.seedDigest,"SHARED_SEED_CHANGED");
        await checkGrant();await noPending();
        check((await inspect()).version===before.version && hash(await library())===c.libraryDigest,"STALE_LIBRARY_MIGRATION");
        const writer=createGovernedDriveWriter({folderId,fileIds:{manualWork:fileIds.manualWork,corrections:fileIds.corrections},store:saves,fetchImpl,
            validateTarget:async(kind,token,merged)=>{
                await checkGrant();
                check(kind==="manualWork" && (await inspect()).version===before.version &&
                    hash((await transport.read(token)).contents)===c.seedDigest &&
                    ownerOnly(await meta(fileIds.manualWork),email) && ownerOnly(await meta(registeredFileId),email),"STALE_LIBRARY_MIGRATION");
                check(isDeepStrictEqual(merged.properties,target.properties) && isDeepStrictEqual(merged.templates,target.templates),"LIBRARY_TARGET_CHANGED");
            }});
        const saved=await writer.manualWork(accessToken,{expectedDigest:c.libraryDigest,record:target});
        const actual=await library(), parsed=checkedLibrary(actual);
        check(hash(actual)===saved.digest && isDeepStrictEqual(parsed.properties,target.properties) &&
            isDeepStrictEqual(parsed.templates,target.templates) && ownerOnly(await meta(fileIds.manualWork),email),"LIBRARY_READBACK_UNVERIFIED");
        return {environment:"candidate",migrated:true,properties:parsed.properties.length,templates:parsed.templates.length,
            libraryDigest:saved.digest,syncEnabled:false};
    }
    const list = await call(BASE+"?"+new URLSearchParams({q:"name = '"+NAME+"' and '"+folderId+"' in parents and trashed = false",
        fields:"nextPageToken,incompleteSearch,files(id,name)",pageSize:"100"}));
    check(list.incompleteSearch !== true && !list.nextPageToken && Array.isArray(list.files) && list.files.length === 0,
        "EXISTING_SHARED_FILE_INSPECT");
    const generated = await call(BASE+"/generateIds?count=1&space=drive&type=files");
    const fileId = generated.ids?.[0];
    check(generated.ids?.length === 1 && typeof fileId === "string" && ID.test(fileId) &&
        fileId !== WORKBOOK_FOLDER_ID && fileId !== folderId && !Object.values(fileIds).includes(fileId),"INVALID_FILE_ID");
    await checkGrant();
    await noPending();
    check((await store.inspectSharedSyncProvisioning(input)).version === before.version &&
        hash(await library()) === c.libraryDigest,"STALE_PROVISIONING");
    // No overwrite, retry, adoption, or delete. If dispatch is uncertain,
    // inspect privately; exact-name preflight blocks duplicate creation.
    const boundary = randomUUID();
    const metadata = {id:fileId,name:NAME,mimeType:"application/json",parents:[folderId],appProperties:{workspace:workspaceId}};
    const body = ["--"+boundary,"Content-Type: application/json","",JSON.stringify(metadata),
        "--"+boundary,"Content-Type: application/json","",raw,"--"+boundary+"--",""].join("\r\n");
    const created = await call("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields="+encodeURIComponent(fields),
        {method:"POST",headers:{"content-type":"multipart/related; boundary="+boundary},body});
    check(created.id === fileId && created.name === NAME && created.mimeType === "application/json" &&
        created.parents?.length === 1 && created.parents[0] === folderId && ownerOnly(created,email),"CREATED_FILE_UNVERIFIED");
    const transport = createSharedSyncTransport({folderId,fileId,existingFileIds:Object.values(fileIds),fetchImpl,
        parse:t=>validateRecord(JSON.parse(t))});
    const verified = await transport.read(accessToken);
    check(hash(verified.contents) === c.seedDigest && ownerOnly(await meta(fileId),email),"SEED_READBACK_MISMATCH");
    await checkGrant();
    await noPending();
    check((await store.inspectSharedSyncProvisioning(input)).version === before.version &&
        hash(await library()) === c.libraryDigest,"STALE_PROVISIONING_INSPECT");
    const result = await store.registerSharedSyncResource({workspaceId,ownerSubject,folderId,fileId,expectedVersion:before.version});
    return {environment:"candidate",created:true,registered:true,version:result.version,
        addressCount:Object.keys(seed.stops).length,seedDigest:c.seedDigest,syncEnabled:false};
}
async function main(args=process.argv.slice(2),env=process.env,io=console) {
    try { io.log(JSON.stringify(await run(args,env))); return 0; }
    catch { io.error("Private shared provisioning not confirmed. Inspect before retrying."); return 1; }
}
if (require.main === module) void main().then(code=>{process.exitCode=code;});
module.exports = {run,main,validateLibraryMigration,ownerOnly};
