import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getCachedQuery, clearQueryCache } from "../src/lib/queryCache.js";
import { mergeChatPage } from "../src/utils/chatMessages.js";
import { readComplete } from "../src/lib/completeRead.js";
import { messagePage, messageQuery, probeMessage, validCursor, RESET_DOCUMENT } from "../supabase/functions/_shared/chatSync.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const at = "2026-12-15T12:00:00.123456Z";
const prefix = "projects/demo/databases/(default)/documents/chats/fixture/messages/";
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const doc = (key, sequence) => ({ document: {
  name: prefix + key, fields: { sequence: { integerValue: String(sequence) } },
} });

test("initial chat opens the legacy 50-message window and empty polls keep the cursor", () => {
  const first = messageQuery(undefined);
  assert.equal(first.limit, 50);
  assert.equal(first.orderBy[0].field.fieldPath, "createdAt");
  const page = messagePage([doc(id(2), 2), doc(id(1), 1)], undefined, 2, d => d.name);
  assert.equal(page.reset, true);
  assert.deepEqual(page.messages, [prefix + id(1), prefix + id(2)]);
  assert.equal(page.cursor, 2);
  const empty = messagePage([], page.cursor, null, d => d.name);
  assert.equal(empty.reset, false);
  assert.deepEqual(empty.messages, []);
  assert.equal(empty.cursor, page.cursor);
});

test("a backlog drains by server-assigned revision without skipping its lookahead", () => {
  const first = messagePage(Array.from({ length: 51 }, (_, i) => doc(id(i + 1), i + 1)), 0, null, d => d.name);
  assert.equal(first.messages.length, 50);
  assert.equal(first.hasMore, true);
  assert.equal(first.cursor, 50);
  assert.deepEqual(messageQuery(first.cursor).startAt, {
    values: [{ integerValue: "50" }], before: false,
  });
  const next = messagePage([doc(id(51), 51)], first.cursor, null, d => d.name);
  assert.deepEqual(next.messages, [prefix + id(51)]);
  assert.equal(next.hasMore, false);
});

test("reset marker requests a fresh window and rejects invalid positions", () => {
  assert.deepEqual(messagePage([doc(RESET_DOCUMENT, 5)], 4, null, d => d.name), { reset: true });
  assert.equal(validCursor({ id: RESET_DOCUMENT }), false);
  for (const invalid of [-1, 1.5, "10", Infinity]) assert.equal(validCursor(invalid), false);
  assert.equal(validCursor(0), true);
});

test("chat updates replace by ID, empty updates are free, and reset drops deleted messages", () => {
  const row = { id: id(1), text: "original", sortAt: at };
  const before = [row];
  assert.equal(mergeChatPage(before, { messages: [] }), before);
  const merged = mergeChatPage(before, { messages: [{ ...row, text: "edited" }, { ...row, id: id(2) }] });
  assert.deepEqual(merged.map(message => message.text), ["edited", "original"]);
  assert.deepEqual(mergeChatPage(merged, { messages: [], reset: true }), []);
  const latest = [{ ...row, revision: 4 }];
  assert.equal(mergeChatPage(latest, { messages: [{ ...row, revision: 3, text: "old" }] }), latest);
  assert.equal(mergeChatPage([], { messages: Array.from({ length: 60 }, (_, i) => ({ ...row, id: id(i) })) }).length, 50);
});

test("lost message write, confirmed missing and failed verification are separate outcomes", async () => {
  assert.deepEqual(await probeMessage(async () => ({ id: id(1) })), { state: "saved", saved: { id: id(1) } });
  assert.deepEqual(await probeMessage(async () => null), { state: "missing" });
  assert.deepEqual(await probeMessage(async () => { throw new Error("offline"); }), { state: "unknown" });
  const browser = read("src/Components/Chat.jsx");
  assert.match(browser, /attempt\.payload \?\?= await prepareMessage\(attempt\)/);
  assert.match(browser, /send\(pendingRef\.current\)/);
  const bridge = read("supabase/functions/_shared/firebase.ts");
  assert.match(bridge, /currentDocument: precondition[\s\S]+\.\.\.build\(next\)/);
  assert.match(bridge, /precondition: \{ updateTime: doc.updateTime \}/);
  for (const path of ["chat-api", "telegram-webhook"]) {
    const source = read(`supabase/functions/${path}/index.ts`);
    assert.match(source, /probeMessage\(\(\) => getDoc\(messagePath\)\)/);
    assert.doesNotMatch(source, /!persisted.+deleteBytes/);
  }
  assert.match(read("src/services/chatService.jsx"), /await import\('browser-image-compression'\)/);
  assert.match(read("src/services/mediaService.jsx"), /await import\('browser-image-compression'\)/);
});

test("complete reads respect an API cap and reject missing or duplicated rows", async () => {
  const dataset = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
  const calls = [];
  const result = await readComplete(count => ({
    async range(first, last) {
      calls.push({ first, count });
      return { data: dataset.slice(first, Math.min(last + 1, first + 2)), count: count ? dataset.length : null };
    },
  }), 4);
  assert.deepEqual(result, dataset);
  assert.deepEqual(calls, [{ first: 0, count: true }, { first: 2, count: false }, { first: 4, count: false }]);
  await assert.rejects(readComplete(() => ({ range: async () => ({ data: [], count: 4 }) })), /اكتمال/);
  await assert.rejects(readComplete(() => ({ range: async () => ({ data: [{ id: 1 }], count: 2 }) })), /تغيّرت/);
});

test("admin pages use the guarded RPCs, stable order and one request for a batch grant", () => {
  const sql = read("supabase/migrations/202612150003_admin_read_efficiency.sql");
  for (const name of ["admin_unread_counts", "admin_lesson_access_summary", "admin_lesson_access_page", "admin_student_picker"]) {
    assert.match(sql.split(`function public.${name}(`)[1]?.split("end $$;")[0], /if not public\.is_admin\(\)/);
  }
  assert.match(sql, /order by a.created_at desc, a.id/);
  assert.match(sql, /order by a.submitted_at desc, a.id/);
  assert.match(read("src/services/masterLessonAccessService.jsx"), /rpc\("grant_lesson_access",[\s\S]+p_lesson_ids: uniqueIds/);
});

test("student cache shares index and contact requests while lesson media stays behind entitlement checks", async () => {
  clearQueryCache();
  let loads = 0;
  const load = async () => ++loads;
  const key = "public:contacts";
  assert.deepEqual(await Promise.all([getCachedQuery(key, load, 60_000), getCachedQuery(key, load, 60_000)]), [1, 1]);
  assert.equal(loads, 1);
  clearQueryCache();
  const lessons = read("src/services/lessonService.jsx");
  assert.doesNotMatch(lessons.split("export async function getUnitsByCourseId")[1].split("export function getStudentLessonContext")[0], /lesson_media/);
  const sql = read("supabase/migrations/202612150004_student_lesson_read.sql");
  assert.match(sql, /l.id = p_lesson_id and c.id = p_course_id and c.published/);
  assert.match(sql, /if v_enrolled or v_granted then[\s\S]+from public.lesson_media/);
  assert.match(sql, /public_contact_links\(\) returns jsonb\s+language sql stable security invoker/);
});
