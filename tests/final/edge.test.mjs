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
  const body=typeof opts?.body==="string"?JSON.parse(opts.body):opts?.body instanceof FormData ? {caption:opts.body.get("caption")} : null;
  const method=url.slice(providerBase.length);
  globalThis.finalEdgeFixture.sends.push({method,body});
  if(globalThis.finalEdgeFixture.telegramStatus===429 || (globalThis.finalEdgeFixture.captionCooldown && method==="sendMessage"))
    return Response.json({ok:false,error_code:429,parameters:{retry_after:120}},{status:429});
  return Response.json({ok:true,result:{message_id:globalThis.finalEdgeFixture.distinctTelegramIds?41+globalThis.finalEdgeFixture.sends.length:42,chat:{id:801}}});
};
for (const route of ["chat-api","telegram-webhook","telegram-notify","delete-student","student-account-status"]) {
  await import(`../../supabase/functions/${route}/index.ts`);
  handlers[route]=globalThis.lastFixtureHandler;
}
const { deliverOne } = await import("../../supabase/functions/_shared/chatDelivery.ts");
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
        if(!existing) rows.push(table==="student_cleanup_items"
          ? {phase:"media",done_at:null,failure:null,telegram_warnings:0,claim_token:null,...candidate}
          : {...candidate,phase:candidate.phase??"send",attempts:0,claim_token:null});
      }
    } else if(action==="update") { for(const row of matches) Object.assign(row,payload); }
    else if(action==="delete") { state.tables[table]=rows.filter(row=>!matches.includes(row)); }
    matches=matches.slice(0,limit);
    return {...ok(single?matches[0]??null:matches),count:matches.length};
  };
  return {
    select(){return this;},eq(k,v){filters.push(row=>row[k]===v);return this;},
    is(k,v){filters.push(row=>row[k]===v);return this;},
    not(k,op,v){assert.equal(op,"is");filters.push(row=>row[k]!==v);return this;},
    contains(k,v){filters.push(row=>Object.entries(v).every(([name,value])=>row[k]?.[name]===value));return this;},
    lt(k,v){filters.push(row=>row[k]<v);return this;},
    or(){return this;},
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
      admin:{
        deleteUser:async id=>{
          if (state.failDelete) return {data:null,error:new Error("synthetic auth deletion unavailable")};
          state.deleted=id;
          (state.authDeletes ??= []).push(id);
          state.tables.profiles=state.tables.profiles.filter(row=>row.id!==id);
          if (state.loseDeleteResponse) throw new TypeError("synthetic lost Auth response");
          return ok({});
        },
        getUserById:async id=>{
          if (state.failAuthLookup) return {data:null,error:new Error("synthetic Auth lookup unavailable")};
          if (state.authWithoutProfile===id || state.tables.profiles.some(row=>row.id===id)) return ok({user:{id}});
          return {data:null,error:{code:"user_not_found"}};
        },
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
        const job=state.tables.chat_delivery_queue?.find(row=>["send","map"].includes(row.phase)&&row.claim_token==null);
        if(!job)return ok([]);
        Object.assign(job,{claim_token:"fake-claim",attempts:1});
        return ok([job]);
      }
      if(func==="pin_telegram_reply") {
        const rows=state.tables.telegram_reply_routes??(state.tables.telegram_reply_routes=[]);
        let route=rows.find(row=>row.update_id===args.p_update_id);
        if(!route){route={update_id:args.p_update_id,student_id:args.p_student_id};rows.push(route);}
        return ok(route.student_id);
      }
      if(func==="claim_chat_bulk_cleanup") {
        const row=state.tables.admin_bulk_cleanups?.find(item=>item.id===args.p_job&&!item.finished_at&&!item.claim_token);
        if(!row)return ok([]);
        row.claim_token="fixture-chat-lease";
        return ok([{...row}]);
      }
      if(func==="claim_student_cleanup") {
        const row=state.tables.student_cleanup_items?.find(item=>
          (args.p_student ? item.student_id===args.p_student : item.batch_id===args.p_batch) &&
          !item.done_at && !item.failure && !item.claim_token);
        if(!row)return ok([]);
        Object.assign(row,{claim_token:"fake-cleanup-claim"});
        return ok([row]);
      }
      if(func==="student_cleanup_status") {
        const rows=state.tables.student_cleanup_items.filter(item=>item.batch_id===args.p_batch);
        return ok({id:args.p_batch,total:rows.length,done:rows.filter(item=>item.done_at).length,
          failed:rows.filter(item=>item.failure).length,pending:rows.filter(item=>!item.done_at&&!item.failure).length});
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
  assert.equal((await call("delete-student",{studentId:a},{Authorization:admin})).status,409);
  assert.equal(state.rpcCalls.length,0);
  assert.equal((await call("delete-student",{operation:"single",studentId:a},{Authorization:b})).status,403);
  const attempt=await call("delete-student",{operation:"single",studentId:a},{Authorization:admin});
  assert.deepEqual(await attempt.json(),{done:false,failure:"media",telegramWarnings:0,progressed:true});
  assert.equal(state.deleted,undefined);
  state.failMedia=false;
  const resumed=await call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin});
  assert.equal((await resumed.json()).done,true);
  assert.equal(state.deleted,a);
  assert.equal((await (await call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin})).json()).done,true);
});

test("student removal confirms an Auth deletion after a lost reply and never deletes twice",async()=>{
  const state=setup();
  state.loseDeleteResponse=true;
  state.tables.student_cleanup_items=[{student_id:a,phase:"auth",failure:null,done_at:null,telegram_warnings:0}];
  const remove=()=>call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin});

  assert.deepEqual(await (await remove()).json(),{done:true,failure:null,telegramWarnings:0,progressed:true});
  assert.deepEqual(await (await remove()).json(),{done:true,failure:null,telegramWarnings:0,progressed:false});
  assert.deepEqual(state.authDeletes,[a]);
  assert.ok(state.tables.profiles.some(row=>row.id===b));
});

test("student removal keeps uncertain Auth operations retryable and protects users without a student profile",async()=>{
  const state=setup();
  state.failDelete=true;
  state.failAuthLookup=true;
  state.tables.student_cleanup_items=[{student_id:a,phase:"auth",failure:null,done_at:null,telegram_warnings:0}];
  const remove=()=>call("delete-student",{operation:"single",studentId:a,retry:true},{Authorization:admin});
  assert.deepEqual(await (await remove()).json(),{done:false,failure:"auth",telegramWarnings:0,progressed:true});
  assert.equal(state.authDeletes,undefined);

  state.tables.profiles=state.tables.profiles.filter(row=>row.id!==a);
  state.failAuthLookup=false;
  state.authWithoutProfile=a;
  assert.deepEqual(await (await remove()).json(),{done:false,failure:"profile_missing",telegramWarnings:0,progressed:true});
  assert.equal(state.authDeletes,undefined);
  state.authWithoutProfile=null;
  assert.deepEqual(await (await remove()).json(),{done:true,failure:null,telegramWarnings:0,progressed:true});
  assert.equal(state.authDeletes,undefined);
});

test("batch removal distinguishes progress, completion and failed items, then retries only failures",async()=>{
  const state=setup();
  state.failMedia=b;
  state.tables.student_cleanup_items=[
    {student_id:a,batch_id:mid,phase:"telegram",failure:null,done_at:null,telegram_warnings:0,claim_token:null},
    {student_id:b,batch_id:mid,phase:"media",failure:null,done_at:null,telegram_warnings:0,claim_token:null},
  ];
  for(let id=1;id<=15;id++) state.docs.set(`telegram_ref/${a}/messages/${id}`,{id:String(id),chatId:"801"});
  const step=()=>call("delete-student",{operation:"step",batchId:mid},{Authorization:admin});
  const first=await (await step()).json();
  assert.deepEqual(first,{batch:{id:mid,total:2,done:0,failed:0,pending:2},progressed:true});
  assert.equal(state.authDeletes,undefined);
  const partial={id:mid,total:2,done:1,failed:1,pending:0};
  assert.deepEqual(await (await step()).json(),{batch:partial,progressed:true});
  assert.deepEqual(await (await step()).json(),{batch:partial,progressed:false});
  assert.deepEqual(state.authDeletes,[a]);
  assert.ok(state.tables.profiles.some(row=>row.id===b));

  state.failMedia=false;
  const retry=await call("delete-student",{operation:"retry",batchId:mid},{Authorization:admin});
  assert.deepEqual((await retry.json()).batch,{id:mid,total:2,done:1,failed:0,pending:1});
  assert.deepEqual(await (await step()).json(),{batch:{id:mid,total:2,done:2,failed:0,pending:0},progressed:true});
  assert.deepEqual(state.authDeletes,[a,b]);
});

test("Telegram retries remain pinned when the selected student changes after a failed write or acknowledgement", async()=>{
  const state=setup();
  state.docs.set(`chats/${a}`,{id:a});
  state.docs.set(`chats/${b}`,{id:b});
  const select=uid=>state.docs.set("telegram_selected/701",{uid,updatedAt:new Date().toISOString()});
  const update={update_id:432,message:{from:{id:701},chat:{id:801},text:"Synthetic pinned reply"}};
  const send=()=>call("telegram-webhook",update,{"X-Telegram-Bot-Api-Secret-Token":fakeHook});
  select(a);
  state.failChatWrite=true;
  assert.equal((await send()).status,500);
  select(b);
  state.failChatWrite=false;
  state.failWriteDoc="telegram_processed/432";
  const responses=await Promise.all([send(),send()]);
  assert.ok(responses.every(response=>response.status===200));
  assert.equal([...state.docs.keys()].filter(path=>path.startsWith(`chats/${a}/messages/`)).length,1);
  assert.equal([...state.docs.keys()].filter(path=>path.startsWith(`chats/${b}/messages/`)).length,0);
});

test("Telegram cancel acknowledges real deletion and a replay preserves a newer selection",async()=>{
  const state=setup();
  const selection="telegram_selected/701";
  state.docs.set(selection,{uid:a,updateTime:"old"});
  state.failDeleteDoc=selection;
  const cancel={update_id:433,message:{from:{id:701},chat:{id:801},text:"/cancel"}};
  const send=()=>call("telegram-webhook",cancel,{"X-Telegram-Bot-Api-Secret-Token":fakeHook});
  assert.equal((await send()).status,500);
  assert.equal(state.sends.length,0);
  state.failDeleteDoc=null;
  state.docs.set(selection,{uid:b,updateTime:"new"});
  assert.equal((await send()).status,200);
  assert.equal(state.docs.get(selection).uid,b);
});

test("chat bulk deletion resumes a failed attachment and leaves messages created after confirmation",async()=>{
  const state=setup();
  const oldPath=`chats/${a}/messages/${mid}`;
  const newPath=`chats/${b}/messages/${mid}`;
  state.docs.set(oldPath,{id:mid,createTime:"2026-01-01T00:00:01Z",updateTime:"v1",storagePath:`chats/${a}/${mid}.webp`});
  state.docs.set(newPath,{id:mid,createTime:"2026-01-01T00:00:03Z",updateTime:"v2",createdAt:"2025-01-01T00:00:00Z"});
  state.tables.admin_bulk_cleanups=[{id:mid,kind:"chat",started_at:"2026-01-01T00:00:02Z",removed:0,warnings:0}];
  const step=()=>call("chat-api",{action:"deleteAll",jobId:mid},{Authorization:admin});
  state.failBulkMedia=true;
  assert.equal((await step()).status,500);
  assert.equal(state.tables.admin_bulk_cleanups[0].removed,0);
  assert.ok(state.docs.has(newPath));
  state.failBulkMedia=false;
  assert.deepEqual(await (await step()).json(),{id:mid,removed:1,warnings:0,done:true,progressed:true});
  assert.equal((await (await step()).json()).removed,1);
  assert.equal(state.removedMedia.length,1);
  assert.ok(state.docs.has(newPath));
});

test("legacy bulk chat deletion requests a refresh without claiming or creating a batch",async()=>{
  const state=setup();
  const message=`chats/${a}/messages/${mid}`;
  const batch={id:mid,kind:"chat",removed:0,started_at:"2026-01-01T00:00:02Z"};
  state.docs.set(message,{id:mid,createTime:"2026-01-01T00:00:01Z"});
  state.tables.admin_bulk_cleanups=[{...batch}];
  const legacy={action:"deleteAll"};
  assert.equal((await call("chat-api",legacy,{Authorization:a})).status,403);
  const response=await call("chat-api",legacy,{Authorization:admin});
  assert.equal(response.status,409);
  assert.deepEqual(await response.json(),{error:"حدّث الصفحة ثم أكّد حذف المحادثات من جديد."});
  const malformed=await call("chat-api",{...legacy,jobId:[mid]},{Authorization:admin});
  assert.equal(malformed.status,400);
  assert.ok(state.docs.has(message));
  assert.deepEqual(state.tables.admin_bulk_cleanups,[batch]);
  assert.ok(state.rpcCalls.every(([name])=>name==="edge_request_gate"));
  assert.equal(state.sends.length,0);
});

test("chat batch reports unavailable Telegram copies once and does not rescan a completed job",async()=>{
  const state=setup();
  const ref=`telegram_ref/${a}/messages/42`;
  state.docs.set(ref,{chatId:"801",createTime:"2026-01-01T00:00:01Z",updateTime:"v1"});
  state.tables.admin_bulk_cleanups=[{id:mid,kind:"chat",started_at:"2026-01-01T00:00:02Z",removed:0,warnings:0}];
  state.telegramStatus=429;
  const step=()=>call("chat-api",{action:"deleteAll",jobId:mid},{Authorization:admin});
  assert.deepEqual(await (await step()).json(),{id:mid,removed:0,warnings:1,done:true,progressed:true});
  assert.equal((await (await step()).json()).warnings,1);
  assert.equal(state.sends.length,1);
});

test("a legacy client can upload an image with maximum text and retry after a caption cooldown",async()=>{
  const state=setup();
  const text="س".repeat(4000);
  const path=`chats/${a}/${mid}.webp`;
  const body={action:"send",type:"image",clientMessageId:mid,text,image:"UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA=="};
  const send=()=>call("chat-api",body,{Authorization:a});
  state.distinctTelegramIds=true;
  state.captionCooldown=true;
  const first=await send();
  assert.equal(first.status,200);
  const saved=await first.json();
  assert.equal(saved.message.text,text);
  assert.equal(saved.telegramQueued,true);
  assert.equal(state.docs.get(`chats/${a}/messages/${mid}`).text,text);
  assert.equal(state.tables.chat_delivery_queue[0].phase,"map");
  assert.equal(state.tables.chat_delivery_queue[0].remote_message_id,42);
  state.captionCooldown=false;
  assert.equal(await deliverOne(state.db,a,mid),"delivered");
  assert.equal((await (await send()).json()).alreadySaved,true);
  assert.deepEqual(state.uploads,[path]);
  assert.deepEqual(state.sends.map(note=>note.method),["sendDocument","sendMessage","sendMessage"]);
  assert.match(state.sends[0].body.caption,/رسالة منفصلة/);
  assert.equal(state.sends.at(-1).body.text,text);
  assert.equal(state.docs.get("telegram_map/42").uid,a);
  assert.equal(state.docs.get("telegram_map/44").uid,a);
});

test("chat enforces the text, attachment format and size, and quota bounds for legacy uploads",async()=>{
  const state=setup();
  const headers={Authorization:a};
  const image={action:"send",type:"image",text:"س".repeat(4000)};
  const callImage=data=>call("chat-api",{...image,...data},headers);
  assert.equal((await callImage({text:"س".repeat(4001),image:btoa("RIFF\x04\x00\x00\x00WEBP")})).status,400);
  assert.equal((await callImage({image:btoa("wrong format")})).status,400);
  assert.equal((await callImage({image:"A".repeat(700004)})).status,413);
  assert.equal((await callImage({image:btoa("RIFF\x04\x00\x00\x00WEBP"+"a".repeat(500000))})).status,400);
  state.status=429;
  assert.equal((await callImage({image:btoa("RIFF\x04\x00\x00\x00WEBP")})).status,429);
  assert.equal(state.docs.size,0);
  assert.equal(state.tables.chat_delivery_queue,undefined);
  assert.equal(state.uploads,undefined);
  assert.equal(state.sends.length,0);
  state.status=200;
  const text="س".repeat(4000);
  assert.equal((await call("chat-api",{action:"send",type:"text",clientMessageId:mid,text},headers)).status,200);
  assert.ok(state.sends.at(-1).body.text.endsWith(text));
  assert.ok(state.sends.at(-1).body.text.length<=4096);
});
