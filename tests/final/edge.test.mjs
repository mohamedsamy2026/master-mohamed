import { registerHooks } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";

const adapter=new URL("./edge-adapters.mjs",import.meta.url).href;
const hooks=registerHooks({resolve(specifier,context,next) {
  if (specifier==="npm:@supabase/supabase-js@2" || specifier.endsWith("/firebase.ts")) return {url:adapter,shortCircuit:true};
  return next(specifier,context);
}});
const a="10000000-0000-0000-0000-000000000001", b="10000000-0000-0000-0000-000000000002";
const admin="10000000-0000-0000-0000-000000000099", mid="30000000-0000-0000-0000-000000000001";
const fakeJob="fixture-job-credential-local-only-123456";
const fakeHook="fixture-webhook-local-only";
const providerBase="https://api.telegram.org/botfixture-never-valid/";
const handlers={};
const fixtureValues={
  SUPABASE_URL:"http://127.0.0.1:59999",SUPABASE_SERVICE_ROLE_KEY:"discardable-fixture",
  NOTIFICATION_JOB_SECRET:fakeJob,TELEGRAM_WEBHOOK_SECRET:fakeHook,PUBLIC_SITE_URL:"https://example.invalid",
  TELEGRAM_BOT_TOKEN:"fixture-never-valid",TELEGRAM_ADMIN_USER_ID:"701",TELEGRAM_ADMIN_CHAT_ID:"801",
};
const previousFetch=globalThis.fetch;
globalThis.Deno={env:{get:key=>fixtureValues[key]},serve:fn=>{globalThis.lastFixtureHandler=fn;}};
globalThis.fetch=async (url,opts)=>{
  if(typeof url!=="string"||!url.startsWith(providerBase)) throw Error("outbound network disabled in fixture");
  const body=typeof opts?.body==="string"?JSON.parse(opts.body):null;
  globalThis.finalEdgeFixture.sends.push({method:url.slice(providerBase.length),body});
  if(globalThis.finalEdgeFixture.telegramStatus===429)
    return Response.json({ok:false,error_code:429,parameters:{retry_after:120}},{status:429});
  return Response.json({ok:true,result:{message_id:42,chat:{id:801}}});
};
for (const route of ["chat-api","telegram-webhook","telegram-notify","delete-student","student-account-status"]) {
  await import(`../../supabase/functions/${route}/index.ts`);
  handlers[route]=globalThis.lastFixtureHandler;
}
test.after(()=>{hooks.deregister();globalThis.fetch=previousFetch;delete globalThis.Deno;delete globalThis.lastFixtureHandler;delete globalThis.finalEdgeFixture;});

const ok=data=>({data,error:null});
function memoryTable(state,table) {
  let action="select",payload,filters=[],limit=Infinity, single=false;
  const apply=()=> {
    const rows=state.tables[table]??(state.tables[table]=[]);
    let matches=rows.filter(row=>filters.every(test=>test(row)));
    if(action==="upsert") {
      for(const candidate of Array.isArray(payload)?payload:[payload]) {
        const existing = candidate.student_id && rows.find(row=>row.student_id===candidate.student_id&&row.message_id===candidate.message_id);
        if(!existing) rows.push({...candidate,phase:candidate.phase??"send",attempts:0,claim_token:null});
      }
    } else if(action==="update") { for(const row of matches) Object.assign(row,payload); }
    else if(action==="delete") { state.tables[table]=rows.filter(row=>!matches.includes(row)); }
    matches=matches.slice(0,limit);
    return {...ok(single?matches[0]??null:matches),count:matches.length};
  };
  return {
    select(){return this;},eq(k,v){filters.push(row=>row[k]===v);return this;},
    is(k,v){filters.push(row=>row[k]===v);return this;},
    contains(k,v){filters.push(row=>Object.entries(v).every(([name,value])=>row[k]?.[name]===value));return this;},
    update(value){action="update";payload=value;return this;},
    upsert(value){action="upsert";payload=value;return this;},
    delete(){action="delete";return this;},limit(n){limit=n;return this;},
    maybeSingle(){single=true;return this;},single(){single=true;return this;},
    then(resolve,reject){return Promise.resolve().then(apply).then(resolve,reject);},
  };
}
function setup() {
  const state={ docs:new Map(),sequence:0, readOwners:[],sends:[],rpcCalls:[],tables:{
    profiles:[{id:a,role:"student",name:"Synthetic A"},{id:b,role:"student",name:"Synthetic B"},{id:admin,role:"admin"}],
  }};
  state.db={
    auth:{
      getUser:async token=>ok({user:state.tables.profiles.some(x=>x.id===token)?{id:token}:null}),
      admin:{deleteUser:async id=>{state.deleted=id;return ok({});},
        updateUserById:async (id, attrs)=>{
          (state.authUpdates ??= []).push([id,attrs]);
          const profile=state.tables.profiles.find(row=>row.id===id);
          profile.suspended_until=attrs.ban_duration==='none'?null:new Date(Date.now()+60_000).toISOString();
          return ok({user:{id}});
        }},
    },
    from:table=>memoryTable(state,table),
    async rpc(func,args) {
      state.rpcCalls.push([func,args]);
      if(func==="edge_request_gate") {
        const role=state.tables.profiles.find(row=>row.id===args.p_actor)?.role;
        const studentAction=["chat-list","chat-image","chat-send"].includes(args.p_operation);
        return ok({status:role!==(studentAction?"student":"admin")?403:state.status??200});
      }
      if(func==="claim_chat_delivery") {
        const job=state.tables.chat_delivery_queue?.find(row=>row.phase==="send"&&row.claim_token==null);
        if(!job)return ok([]);
        Object.assign(job,{claim_token:"fake-claim",attempts:1});
        return ok([job]);
      }
      if(func==="claim_student_cleanup") {
        const row=state.tables.student_cleanup_items?.find(item=>item.student_id===args.p_student&&!item.done_at&&!item.failure);
        if(!row)return ok([]);
        Object.assign(row,{claim_token:"fake-cleanup-claim"});
        return ok([row]);
      }
      if(func==="acquire_notification_worker") return ok("synthetic-fixture-lease");
      if(func==="claim_notification_jobs") return ok(state.notices??[]);
      if(["finish_notification_job","release_notification_worker"].includes(func)) return ok(true);
      throw Error("unconfigured synthetic RPC");
    },
  };
  globalThis.finalEdgeFixture=state;
  return state;
}
const call=(route,body,headers={})=>handlers[route](new Request("http://127.0.0.1:59999/"+route,{
  method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),
}));

test("student suspension requires a teacher, preserves teachers and uses the native Auth ban",async()=>{
  const state=setup();
  const change=(actor,studentId,suspended)=>call("student-account-status",{studentId,suspended},{Authorization:actor});
  assert.equal((await change(a,b,true)).status,403);
  assert.equal((await change(admin,admin,true)).status,404);
  assert.equal((await change(admin,a,"true")).status,400);
  assert.equal((await change(admin,a,true)).status,200);
  assert.equal((await change(admin,a,true)).status,200);
  assert.equal((await change(admin,a,false)).status,200);
  assert.deepEqual(state.authUpdates,[[a,{ban_duration:"876000h"}],[a,{ban_duration:"none"}]]);
});

test("closed chat projects account-scoped activity without exposing message content",async()=>{
  const state=setup();
  state.sequence=2;
  state.docs.set(`chats/${a}/messages/${mid}`,{id:mid,text:"fixture body",storagePath:"fixture image",senderRole:"master",sequence:2});
  state.docs.set(`chats/${b}/messages/${mid}`,{id:mid,text:"other holder",senderRole:"master",sequence:2});
  const response=await call("chat-api",{action:"list",cursor:1,changes:true,summary:true,uid:b},{Authorization:a});
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).messages,[{id:mid,senderRole:"master",revision:2}]);
  assert.deepEqual(state.chatReads,[{uid:a,cursor:1,summary:true,keepChanges:true}]);
  assert.equal((await call("chat-api",{action:"list",cursor:1,changes:true,summary:true},{Authorization:admin})).status,403);
});

test("chat endpoint authenticates, scopes lists, enforces origin and quota",async()=>{
  const state=setup();
  state.docs.set(`chats/${b}/messages/${mid}`,{id:mid,text:"other account",sequence:1});
  assert.equal((await call("chat-api",{action:"list"})).status,401);
  assert.equal((await call("chat-api",{action:"count"},{Authorization:a})).status,403);
  assert.equal((await call("chat-api",{action:"list"},{Authorization:a,Origin:"https://example.invalid"})).status,403);
  const list=await call("chat-api",{action:"list"},{Authorization:a,Origin:"http://localhost:5173"});
  assert.deepEqual((await list.json()).messages,[]);
  assert.deepEqual(state.readOwners,[a]);
  state.status=429;
  assert.equal((await call("chat-api",{action:"list"},{Authorization:a})).status,429);
  assert.equal(state.sends.length,0);
});

test("same chat send ID stays one message and one Telegram copy with fake transport",async()=>{
  const state=setup();
  const body={action:"send",clientMessageId:mid,text:"synthetic message"};
  const first=await call("chat-api",body,{Authorization:a});
  assert.equal(first.status,200);
  assert.equal((await first.json()).telegramDelivered,true);
  assert.equal((await (await call("chat-api",body,{Authorization:a})).json()).alreadySaved,true);
  assert.equal(state.sends.filter(entry=>entry.method==="sendMessage").length,1);
  assert.equal(state.docs.get(`chats/${a}/messages/${mid}`).text,body.text);
  assert.equal(state.tables.chat_delivery_queue[0].phase,"delivered");
});

test("Telegram webhook verifies actor and maps an idempotent reply",async()=>{
  const state=setup();
  state.docs.set(`chats/${a}`,{id:a});
  state.docs.set("telegram_map/42",{id:"42",uid:a,chatId:"801"});
  const message={update_id:300,message:{from:{id:701},chat:{id:801},text:"synthetic reply",reply_to_message:{message_id:42}}};
  assert.equal((await call("telegram-webhook",message)).status,403);
  const headers={"X-Telegram-Bot-Api-Secret-Token":fakeHook};
  assert.equal((await call("telegram-webhook",{...message,message:{...message.message,from:{id:702}}},headers)).status,200);
  assert.equal(state.sequence,0);
  assert.equal((await call("telegram-webhook",message,headers)).status,200);
  assert.equal((await (await call("telegram-webhook",message,headers)).json()).duplicate,true);
  assert.equal(state.sequence,1);
});

test("notification worker retries a provider cooldown, skips stale records and releases its fixture lease",async()=>{
  const state=setup();
  state.telegramStatus=429;
  state.notices=[{id:"waiting",claim_token:"token-a",entity_id:mid,event_type:"book_request",payload:{title:"Fixture"}},
    {id:"obsolete",claim_token:"token-b",entity_id:a,event_type:"book_request",payload:{}}];
  state.tables.book_purchase_requests=[{id:mid,status:"pending",transaction_id:"fictional"},
    {id:a,status:"approved"}];
  state.tables.notification_outbox=[{id:"obsolete",claim_token:"token-b",delivered_at:null,failed_at:null}];
  assert.equal((await call("telegram-notify",{})).status,403);
  const html=await call("telegram-notify",{},{"x-job-secret":fakeJob});
  assert.equal(html.status,200);
  const data=await html.json();
  assert.equal(data.retried,1);
  assert.equal(data.skipped,1);
  assert.equal(state.sends.length,1);
  assert.ok(state.rpcCalls.some(([key,p])=>key==="finish_notification_job"&&p.p_delivered===false));
  assert.equal(state.rpcCalls.at(-1)[0],"release_notification_worker");
});

test("student removal pauses for failed media and resumes without claiming success early",async()=>{
  const state=setup();
  state.failMedia=true;
  state.tables.student_cleanup_items=[{student_id:a,phase:"media",failure:null,done_at:null,telegram_warnings:0}];
  assert.equal((await call("delete-student",{studentId:a},{Authorization:admin})).status,409);
  assert.equal(state.rpcCalls.length,0);
  assert.equal((await call("delete-student",{operation:"single",studentId:a},{Authorization:b})).status,403);
  const attempt=await call("delete-student",{operation:"single",studentId:a},{Authorization:admin});
  assert.deepEqual(await attempt.json(),{done:false,failure:"media",telegramWarnings:0});
  assert.equal(state.deleted,undefined);
  state.failMedia=false;
  const resumed=await call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin});
  assert.equal((await resumed.json()).done,true);
  assert.equal(state.deleted,a);
  assert.equal((await (await call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin})).json()).done,true);
});
