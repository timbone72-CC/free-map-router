"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { createWorkspaceAuthHttpHandler } = require("../fmr-workspace-auth-http.js");
const { ORIGINS } = require("../fmr-google-authorization.js");
const origin = ORIGINS.candidate, host = new URL(origin).host;
const who = { environment: "candidate", workspaceId: "first", subject: "employee" };
const device = { deviceId: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(43) };
const login = "A".repeat(43), proof = "B".repeat(42) + "A", session = "C".repeat(43);
const csrf = "c".repeat(64), expiresAt = 1800000000000;
const proofCookie = "__Host-fmr-workspace-proof=" + proof, sessionCookie = "__Host-fmr-workspace-session=" + session;
function fixture({ hostEnvironment = "candidate", source = async () => "a".repeat(64), consumeSource, consumeActor, authenticate, issue, management = null, enrollment = null, business = null } = {}) {
    const calls = [];
    const handler = createWorkspaceAuthHttpHandler({
        environment: "candidate", hostEnvironment, sourceKey: source, management, enrollment, business,
        rateLimiter: {
            async consumeSource(lane, key) { calls.push(["source", lane, key]); await consumeSource?.(lane, key); },
            async consumeActor(lane, actor) { calls.push(["actor", lane, actor]); await consumeActor?.(lane, actor); },
        },
        identity: {
            async begin() { calls.push(["begin"]); return { url: "https://accounts.google.com/fixture", cookie: "__Host-fmr-workspace-login=" + login }; },
            async finish(input, admit) { calls.push(["finish", input]); await admit(who); return { cookie: proofCookie }; },
            async verifyIdentity(value) { calls.push(["identity", value]); return who; },
            clearProofCookie: () => "__Host-fmr-workspace-proof=; Max-Age=0",
        },
        sessions: {
            async issue(value, credential) { calls.push(["issue", value, credential]); return issue ? issue() : { token: session, cookie: sessionCookie, expiresAt }; },
            async authenticate(value, credential) { calls.push(["authenticate", value, credential]); return authenticate ? authenticate() : { ...who, deviceId: device.deviceId, expiresAt, csrfToken: csrf }; },
            async revoke(value, credential) { calls.push(["revoke", value, credential]); return "__Host-fmr-workspace-session=; Max-Age=0"; },
        },
    });
    async function send(path, { method = "POST", body = "{}", headers = {} } = {}) {
        const req = Readable.from([Buffer.from(body)]);
        Object.assign(req, { method, url: path, headers: { host, origin, "content-type": "application/json",
            "x-fmr-device-id": device.deviceId, "x-fmr-device-secret": device.secret, ...headers } });
        const result = {};
        await handler(req, { writeHead(status, headers) { Object.assign(result, { status, headers }); },
            end(raw) { result.body = raw ? JSON.parse(raw) : null; } });
        return result;
    }
    return { send, calls };
}
test("workspace login start and callback charge source and verified actor; only fixed redirect and cookies returned", async () => {
    const f = fixture();
    const start = await f.send("/workspace-auth/start");
    assert.equal(start.status, 200);
    assert.deepEqual(f.calls.map(x => x[0]), ["source", "begin"]);
    const callback = await f.send("/workspace-auth/callback?state=" + login + "&code=private-code", {
        method: "GET", headers: { origin: undefined, "sec-fetch-site": "cross-site", cookie: "__Host-fmr-workspace-login=" + login },
    });
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.location, "/?update=1#workspace-identity=VERIFIED");
    assert.deepEqual(f.calls.map(x => x[0]), ["source", "begin", "source", "finish", "actor"]);
    assert.deepEqual(f.calls.at(-1), ["actor", "login", who]);
    assert.equal(callback.body, null);
    assert.ok(!callback.headers.location.includes("private-code"));
    assert.equal(callback.headers["cache-control"], "no-store");
});
test("workspace session issue consumes proof cookie after actor admission and never returns session token in JSON", async () => {
    const f = fixture();
    const result = await f.send("/workspace-auth/session", { headers: { cookie: proofCookie + "; " + sessionCookie } });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { connected: true, expiresAt });
    assert.deepEqual(f.calls.map(x => x[0]), ["source", "identity", "actor", "issue", "revoke"]);
    assert.deepEqual(f.calls[3], ["issue", proof, device]);
    assert.equal(result.headers["set-cookie"][0], sessionCookie);
});
test("workspace status and sign-out bind device, current session and CSRF", async () => {
    const f = fixture();
    const status = await f.send("/workspace-auth/status", { method: "GET", headers: { cookie: sessionCookie } });
    assert.deepEqual(status.body, { connected: true, expiresAt, csrfToken: csrf });
    const denied = await f.send("/workspace-auth/sign-out", { headers: { cookie: sessionCookie } });
    assert.equal(denied.status, 403);
    assert.ok(!f.calls.some(c => c[0] === "revoke"));
    const done = await f.send("/workspace-auth/sign-out", { headers: { cookie: sessionCookie, "x-fmr-csrf": csrf } });
    assert.equal(done.status, 200);
    assert.equal(done.body.connected, false);
    assert.deepEqual(f.calls.at(-1), ["revoke", session, device]);
});
test("workspace HTTP rejects wrong host, origin, method, aliases, query and client identity before protected work", async () => {
    const f = fixture();
    for (const [path, opts, status] of [
        ["/workspace-auth/start", { headers: { host: "foreign.example" } }, 403],
        ["/workspace-auth/start", { headers: { origin: "https://foreign.example" } }, 403],
        ["/workspace-auth/start", { method: "GET" }, 405],
        ["/workspace-auth/start?x=1", {}, 400],
        ["/workspace-auth/x/../start", {}, 400],
        ["/workspace-auth/start", { body: '{"subject":"owner"}' }, 400],
        ["/workspace-auth/start", { body: " ".repeat(16385) }, 413],
        ["/workspace-auth/session", { headers: { cookie: proofCookie, "x-fmr-device-secret": "invalid" } }, 401],
        ["/workspace-auth/callback?state=" + login + "&code=x&code=y", { method: "GET" }, 401],
        ["/auth/start", {}, 404],
    ]) assert.equal((await f.send(path, opts)).status, status);
    assert.ok(f.calls.every(c => c[0] === "source"));
});
test("rate or ingress failure prevents protected actions and does not expose provider errors", async () => {
    const f = fixture({ source: async () => null });
    assert.equal((await f.send("/workspace-auth/start")).status, 503);
    assert.equal(f.calls.length, 0);
    const g = fixture({ consumeActor: async () => { throw Object.assign(Error("secret"), { code: "AUTH_RATE_LIMITED", retryAfterSeconds: 12 }); } });
    const denied = await g.send("/workspace-auth/session", { headers: { cookie: proofCookie } });
    assert.equal(denied.status, 429);
    assert.equal(denied.headers["retry-after"], "12");
    assert.ok(!g.calls.some(c => c[0] === "issue"));
    const h = fixture({ consumeSource: async () => { throw Error("private provider"); } });
    assert.deepEqual((await h.send("/workspace-auth/start")).body, { ok: false, code: "AUTH_UNAVAILABLE" });
    assert.ok(!h.calls.some(c => c[0] === "begin"));
});
test("missing or revoked session cannot reach actor admission or logout mutation", async () => {
    const f = fixture({ authenticate: async () => null });
    assert.deepEqual((await f.send("/workspace-auth/status", { method: "GET", headers: { cookie: sessionCookie } })).body, { connected: false });
    assert.equal((await f.send("/workspace-auth/sign-out", { headers: { cookie: sessionCookie, "x-fmr-csrf": csrf } })).status, 401);
    assert.ok(!f.calls.some(c => ["actor", "revoke"].includes(c[0])));
});

test("management HTTP is disabled without configured service and requires current session and CSRF", async () => {
    const disabled = fixture();
    assert.equal((await disabled.send("/workspace-auth/manage/members", { method: "GET" })).status, 404);
    let called = 0;
    const management = { async handle() { called++; return { changed: true }; } };
    const f = fixture({ management });
    assert.equal((await f.send("/workspace-auth/manage/change")).status, 401);
    assert.equal((await f.send("/workspace-auth/manage/change", { headers: { cookie: sessionCookie } })).status, 403);
    assert.equal(called, 0);
    const g = fixture({ management, authenticate: async () => null });
    assert.equal((await g.send("/workspace-auth/manage/members", { method: "GET", headers: { cookie: sessionCookie } })).status, 401);
    assert.equal(called, 0);
});

test("management HTTP uses verified actor and device only and charges privileged lane", async () => {
    const calls = [];
    const f = fixture({ management: { async handle(path, context) { calls.push({ path, context }); return { changed: true }; } } });
    const result = await f.send("/workspace-auth/manage/change", { headers: { cookie: sessionCookie, "x-fmr-csrf": csrf },
        body: JSON.stringify({ intent: { action: "member.revoke", targetSubject: "target", reason: "departure" } }) });
    assert.equal(result.status, 200);
    assert.deepEqual(calls[0].context.actor, who);
    assert.deepEqual(calls[0].context.credential, device);
    assert.deepEqual(f.calls.filter(c => ["source", "actor"].includes(c[0])).map(c => c[1]), ["privileged", "privileged"]);
    assert.deepEqual(result.body, { changed: true });
});

test("admin enrollment finish takes identity proof only from protected cookie and applies enrollment admission", async () => {
    const calls = [];
    const f = fixture({ management: { async handle(path, context) { calls.push({ path, context }); return { enrolled: true }; } } });
    const path = "/workspace-auth/manage/admin-enrollment/finish";
    const h = { cookie: sessionCookie, "x-fmr-csrf": csrf };
    assert.equal((await f.send(path, { headers: h })).status, 401);
    assert.equal(calls.length, 0);
    const result = await f.send(path, { headers: { ...h, cookie: sessionCookie + "; " + proofCookie } });
    assert.equal(result.status, 200);
    assert.equal(calls[0].context.loginProof, proof);
    assert.deepEqual(calls[0].context.actor, who);
    assert.deepEqual(f.calls.filter(c => ["source", "actor"].includes(c[0])).map(c => c[1]), Array(4).fill("enrollment"));
});

test("enrollment HTTP is disabled by default; valid identity cookie required without business session", async () => {
    const path = "/workspace-auth/device/register";
    const absent = fixture();
    assert.equal((await absent.send(path)).status, 404);
    const calls = [];
    const f = fixture({ enrollment: { async handle(path, context) { calls.push({ path, context }); return { device: { status: "pending" }, secret: "fixture" }; } } });
    assert.equal((await f.send(path, { body: '{"label":"Phone"}' })).status, 401);
    assert.equal(calls.length, 0);
    const result = await f.send(path, { headers: { cookie: proofCookie }, body: '{"label":"Phone"}' });
    assert.equal(result.status, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(result.headers["set-cookie"], undefined);
    assert.deepEqual(calls[0].context, { actor: who, credential: null, loginProof: proof, input: { label: "Phone" } });
    assert.ok(!f.calls.some(c => ["authenticate", "issue"].includes(c[0])));
});
test("restricted recovery and code delivery require verified identity, device headers and separate rate lanes", async () => {
    const calls = [];
    const f = fixture({ enrollment: { async handle(path, context) { calls.push({ path, context }); return { acknowledgmentRequired: true }; } } });
    for (const [path, lane] of [["/workspace-auth/owner/recovery/finish", "recovery"], ["/workspace-auth/owner/codes/finish", "delivery"]]) {
        const result = await f.send(path, { headers: { cookie: proofCookie }, body: '{"version":"fixture"}' });
        assert.equal(result.status, 200);
        assert.equal(result.headers["cache-control"], "no-store");
        assert.deepEqual(calls.at(-1).context.credential, device);
        assert.equal(f.calls.filter(c => c[0] === "actor").at(-1)[1], lane);
        assert.equal((await f.send(path, { headers: { cookie: proofCookie, "x-fmr-device-secret": "invalid" } })).status, 401);
    }
    assert.equal(calls.length, 2);
    assert.equal((await f.send("/workspace-auth/owner/recovery/finish", { headers: { cookie: proofCookie, origin: "https://wrong.example" } })).status, 403);
    assert.equal(calls.length, 2);
});

test("installation resume endpoint requires identity and exact device headers, not a business session", async () => {
    const calls = [];
    const f = fixture({ enrollment: { async handle(path, context) { calls.push(context); return { stage: "recovery", version: "2026-11-30T12:00:00Z" }; } } });
    const path = "/workspace-auth/device/inspect";
    assert.equal((await f.send(path)).status, 401);
    assert.equal((await f.send(path, { headers: { cookie: proofCookie, "x-fmr-device-secret": "invalid" } })).status, 401);
    const result = await f.send(path, { headers: { cookie: proofCookie } });
    assert.equal(result.body.stage, "recovery");
    assert.deepEqual(calls[0].credential, device);
    assert.ok(!f.calls.some(c => ["authenticate", "issue"].includes(c[0])));
});

test("workspace HTTP never trusts injected error status or code properties", async () => {
    const f = fixture({ source: async () => { throw Object.assign(Error("private"), { httpStatus: 200, httpCode: "PRIVATE_TOKEN" }); } });
    const result = await f.send("/workspace-auth/start");
    assert.equal(result.status, 503);
    assert.deepEqual(result.body, { ok: false, code: "AUTH_UNAVAILABLE" });
});

test("business HTTP uses exact approved session, device and CSRF before dispatch, no legacy fallback", async () => {
    const path = "/workspace-auth/business/optimize", calls = [];
    assert.equal((await fixture().send(path)).status, 404);
    const f = fixture({ business: { async handle(path, method, context) { calls.push({ path, method, context }); return { ok: true }; } } });
    assert.equal((await f.send(path)).status, 401);
    assert.equal((await f.send(path, { headers: { cookie: sessionCookie }, body: "invalid" })).status, 403);
    assert.equal((await f.send(path + "?workspaceId=other", { headers: { cookie: sessionCookie, "x-fmr-csrf": csrf } })).status, 400);
    assert.equal(calls.length, 0);
    const result = await f.send(path, { headers: { cookie: sessionCookie, "x-fmr-csrf": csrf }, body: '{"requestId":"fixture"}' });
    assert.equal(result.status, 200);
    assert.deepEqual(calls, [{ path, method: "POST", context: { actor: who, credential: device, input: { requestId: "fixture" } } }]);
});

test("three-device sync traffic cannot spend the routing or authentication budgets", async () => {
    const {createAuthRateLimiter,POLICIES}=require("../fmr-auth-rate-limit.js");
    const rows=new Map(), start=Date.parse("2026-12-02T20:00:00Z");
    let version=0;
    const limiter=createAuthRateLimiter({environment:"candidate",clock:()=>start,store:{
        async read(key){return structuredClone(rows.get(key)??null);},
        async write(key,prior,record){
            if((rows.get(key)?.version??null)!==prior)return false;
            rows.set(key,{version:new Date(start+(++version)).toISOString(),record});return true;
        }
    }});
    const calls=[];
    const f=fixture({consumeSource:(lane,key)=>limiter.consumeSource(lane,key),
        consumeActor:(lane,actor)=>limiter.consumeActor(lane,actor),
        business:{async handle(path,method){calls.push([path,method]);return {ok:true};}}});
    const request=(kind,method="GET")=>f.send("/workspace-auth/business/"+kind,{method,
        headers:{cookie:sessionCookie,"x-fmr-csrf":csrf}});
    const reads=["shared-sync","address-corrections","manual-work"];
    for(let i=0;i<3*10;i++)for(const kind of reads)assert.equal((await request(kind)).status,200);
    assert.equal((await request("workbook-inbox")).status,200);
    for(let i=91;i<POLICIES.syncRead.actor;i++)assert.equal((await request(reads[i%3])).status,200);
    const blocked=await request("shared-sync");
    assert.equal(blocked.status,429);assert.equal(blocked.headers["retry-after"],"300");
    for(const kind of ["shared-sync","address-corrections","manual-work"])assert.equal((await request(kind,"POST")).status,200);
    for(const kind of ["optimize","gig-handoff","route-order"])assert.equal((await request(kind,"POST")).status,200);
    assert.equal((await f.send("/workspace-auth/status",{method:"GET",headers:{cookie:sessionCookie}})).status,200);
    for(let i=3;i<POLICIES.routing.actor;i++)assert.equal((await request("optimize","POST")).status,200);
    assert.equal((await request("optimize","POST")).status,429);
    assert.equal(calls.filter(c=>c[0].endsWith("/optimize")).length,POLICIES.routing.actor-2);
    assert.equal((await f.send("/workspace-auth/status",{method:"GET",headers:{cookie:sessionCookie}})).status,200);
});

test("business admission lanes are selected by exact method and kind, never request data", async () => {
    const f=fixture({business:{async handle(){return {ok:true};}}});
    for(const [kind,method,lane] of [
        ["shared-sync","GET","syncRead"],["shared-sync","POST","syncWrite"],
        ["address-corrections","GET","syncRead"],["address-corrections","POST","syncWrite"],
        ["manual-work","GET","syncRead"],["manual-work","POST","syncWrite"],
        ["workbook-inbox","GET","syncRead"],["optimize","POST","routing"],
        ["route-order","POST","routing"],["gig-handoff","POST","routing"],
        ["backup","GET","session"],["backup","POST","session"],["backup/clear","POST","session"],
        ["app-entry","GET","session"]
    ]){
        f.calls.length=0;
        assert.equal((await f.send("/workspace-auth/business/"+kind,{method,body:'{"lane":"privileged"}',
            headers:{cookie:sessionCookie,"x-fmr-csrf":csrf}})).status,200);
        assert.deepEqual(f.calls.filter(c=>c[0]==="source"||c[0]==="actor").map(c=>c[1]),[lane,lane]);
    }
});

test("active route HTTP reuses exact device session and CSRF, bounded bodies and sync admission lanes",async()=>{
    let valid=true;
    const dispatched=[];
    const f=fixture({authenticate:async()=>valid?{...who,deviceId:device.deviceId,expiresAt,csrfToken:csrf}:null,
        business:{async handle(path,method,context){
            dispatched.push({path,method,context});
            return {confirmed:await context.revalidateSession()};
        }}});
    const path="/workspace-auth/business/active-route",h={cookie:sessionCookie,"x-fmr-csrf":csrf};
    assert.equal((await f.send(path,{method:"GET"})).status,401);
    assert.equal((await f.send(path,{headers:{cookie:sessionCookie},body:"invalid"})).status,403);
    assert.equal((await f.send(path+"/retire",{headers:h,body:JSON.stringify({extra:"x".repeat(1024)})})).status,413);
    assert.equal((await f.send(path+"?scope=foreign",{method:"GET",headers:h})).status,400);
    assert.equal(dispatched.length,0);
    for(const [suffix,method,lane] of [["","GET","syncRead"],["/combined","GET","syncRead"],["/intent","POST","syncWrite"],["","POST","syncWrite"],["/retire","POST","syncWrite"]]){
        f.calls.length=0;
        const response=await f.send(path+suffix,{method,headers:h});
        assert.equal(response.status,200);assert.deepEqual(response.body,{confirmed:true});
        assert.equal(response.headers["cache-control"],"no-store");
        const c=dispatched.at(-1).context;
        assert.deepEqual(c.actor,who);assert.deepEqual(c.credential,device);assert.equal(c.sessionExpiresAt,expiresAt);
        assert.deepEqual(f.calls.filter(x=>["source","actor"].includes(x[0])).map(x=>x[1]),[lane,lane]);
    }
    valid=false;
    assert.equal(await dispatched[0].context.revalidateSession(),false);
    assert.equal((await f.send(path,{headers:h})).status,401);
    assert.equal(dispatched.length,5);
});

test("canonical workspace HTTP accepts only its configured host and same-origin request", async () => {
    const f = fixture({ hostEnvironment: "production" });
    const canonical = { host: new URL(ORIGINS.production).host, origin: ORIGINS.production };
    assert.equal((await f.send("/workspace-auth/start", { headers: canonical })).status, 200);
    assert.equal((await f.send("/workspace-auth/start")).status, 403);
    assert.equal((await f.send("/workspace-auth/start", { headers: { ...canonical, origin } })).status, 403);
    assert.deepEqual(f.calls.map(x => x[0]), ["source", "begin"]);
});
