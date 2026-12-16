import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readLimitedBytes, readLimitedJsonObject } from "../supabase/functions/_shared/limitedJson.mjs";
import { safeErrorCode } from "../supabase/functions/_shared/edgeSafety.mjs";
import { retryChatJob, telegramFailure } from "../supabase/functions/_shared/chatDeliveryPolicy.mjs";
import { SITE_ORIGIN, metadataForRoute, metadataForCourse } from "../src/utils/routeMetadata.js";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("bounded input checks exact byte lengths and rejects oversized streaming uploads", async () => {
  assert.deepEqual(await readLimitedJsonObject(new Response('{"ok":true}'),11), {ok:true});
  await assert.rejects(readLimitedJsonObject(new Response('{"x":"ع"}'),9), {status:413});
  const stream=new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array(4));controller.enqueue(new Uint8Array(4));controller.close();}
  });
  await assert.rejects(readLimitedBytes(new Response(stream,{headers:{"Content-Length":"1"}}),7), {status:413});
  await assert.rejects(readLimitedJsonObject(new Response([])), {status:400});
});

test("Safe log categories contain no provider messages, URLs or account identifiers", () => {
  const sample=new TypeError("https://example.test/credential-example");
  assert.equal(safeErrorCode(sample),"transport");
  assert.equal(safeErrorCode(new Error(sample.message)),"operation_failed");
  assert.equal(safeErrorCode({name:"TimeoutError",message:sample.message}),"timeout");
});

test("Telegram delivery backs off, honors cooldowns, and quarantines ambiguous sends", () => {
  assert.deepEqual(telegramFailure(429,429,120),{outcome:"retry",retryAfter:120});
  assert.deepEqual(telegramFailure(401,401),{outcome:"permanent"});
  assert.deepEqual(telegramFailure(503),{outcome:"uncertain"});
  assert.equal(Date.parse(retryChatJob(2,"retry",0,0).due_at),30_000);
  assert.equal(Date.parse(retryChatJob(2,"retry",120,0).due_at),120_000);
  assert.deepEqual(retryChatJob(8,"retry"),{phase:"failed"});
  assert.deepEqual(retryChatJob(3,"uncertain"),{phase:"uncertain"});
});

test("notification intent precedes message creation and a mapping retry cannot resend", () => {
  const chat=read("supabase/functions/chat-api/index.ts");
  assert.ok(chat.indexOf("enqueueChat(db,uid,id,true)") < chat.indexOf("createDoc(messagePath"));
  const queue=read("supabase/functions/_shared/chatDelivery.ts");
  assert.match(queue,/if \(phase === 'send'\)[\s\S]*?const sent = await sendChatToMaster\([\s\S]*?await update\(\{\s*\.\.\.remote,[^}]*phase: 'map'/);
  assert.match(queue,/await saveTelegramReplyMapping[\s\S]*phase: 'delivered'/);
  const sql=read("supabase/migrations/202612150006_chat_delivery_queue.sql");
  assert.match(sql,/for update skip locked/);
  assert.match(sql,/phase='uncertain'.+claim_token=null/);
});

test("cleanup snapshots server targets, claims once, and requires confirmed completion", () => {
  const sql=read("supabase/migrations/202612150007_student_cleanup.sql");
  assert.match(sql,/select id,v_batch from public.profiles where role='student'/);
  assert.match(sql,/done_at is null and failure is null[\s\S]+for update skip locked/);
  assert.match(sql,/lease_until=now\(\)\+interval '4 minutes'/);
  const edge=read("supabase/functions/delete-student/index.ts");
  assert.match(edge,/eq\('claim_token', job\.claim_token\)/);
  assert.match(edge,/if \(result.error && result.error.code !== 'user_not_found'\)/);
  assert.match(edge,/clearChat\(id, 3\)/);
  assert.doesNotMatch(read("src/services/masterStudentsService.jsx"),/for\(const student of students\)await deleteStudent/);
});

test("media retirement checks references and serializes attachment against deletion", () => {
  const sql=read("supabase/migrations/202612150008_media_lifecycle.sql");
  assert.match(sql,/pg_advisory_xact_lock\(hashtextextended\(new.image_public_id,904\)\)/);
  assert.match(sql,/exists \(select 1 from public.courses where image_public_id=p_public_id[\s\S]+public.books where image_public_id=p_public_id/);
  assert.match(sql,/state in \('retiring','removed'\)/);
  assert.doesNotMatch(read("src/Components/DashboardMaster/Shared/MasterImageField.jsx"),/uploadImage\(/);
  assert.match(read("src/hooks/useCatalogImage.js"),/selection.prepared = isBackendConfigured/);
});

test("production and search headers protect private routes on the existing canonical domain", () => {
  assert.equal(metadataForRoute("/books").canonical,SITE_ORIGIN+"/books");
  assert.equal(metadataForRoute("/dashboard-student").canonical,null);
  assert.equal(metadataForRoute("/books/1/purchase").canonical,null);
  assert.equal(metadataForCourse("a",{id:"a",title:"History"}).canonical,SITE_ORIGIN+"/courses/a");
  assert.equal(metadataForCourse("a",{id:"b",title:"History"}),null);
  assert.match(read("src/main.jsx"),/import.meta.env.PROD && !isBackendConfigured/);
  const config=JSON.parse(read("vercel.json"));
  assert.ok(config.headers.some(route=>route.source.includes("dashboard-student") &&
    route.headers.some(h=>h.key==="X-Robots-Tag" && h.value.includes("noindex"))));
  assert.doesNotMatch(read("public/sitemap.xml"),/dashboard|reset-password|subscription/);
});

test("deployment inventory is SELECT-only and never returns job commands or Vault entries", () => {
  const file=read("supabase/audit/inspect_deployment_readonly.sql");
  assert.match(file,/acquire_notification_worker/);
  assert.match(file,/claim_notification_jobs/);
  assert.match(file,/has_function_privilege/);
  assert.match(file,/begin transaction read only/);
  assert.match(file,/md5\(p\.prosrc\)/);
  assert.doesNotMatch(file,/pg_get_functiondef|redacted_structure/);
  const queries=file.replace(/^--[^\n]*/gm,"");
  assert.doesNotMatch(queries,/\bfrom\s+vault\./i);
  assert.doesNotMatch(queries,/select\s+(?:j\.)?command\b/i);
  assert.doesNotMatch(queries,/^\s*(insert|update|delete|create|alter|drop)\b/im);
});
