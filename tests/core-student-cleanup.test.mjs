import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const serviceUrl = new URL("../src/services/studentCleanupService.js", import.meta.url).href;
const fixture = { invoke: null };
globalThis.studentCleanupFixture = fixture;
const stubs = {
  "../lib/supabaseClient": "export const isBackendConfigured=true; export const requireSupabase=()=>({functions:{invoke:globalThis.studentCleanupFixture.invoke}});",
  "../lib/queryCache": "export const invalidateQueryPrefixes=()=>{};",
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const code = context.parentURL === serviceUrl && stubs[specifier];
    return code ? { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true } : next(specifier, context);
  },
});
const { advanceStudentCleanup, runSingleStudentCleanup, runStudentCleanupBatch } = await import(serviceUrl);
hooks.deregister();
test.after(() => { delete globalThis.studentCleanupFixture; });

function mockCleanup(t, ...replies) {
  const calls = [];
  const waits = [];
  t.mock.method(globalThis, "setTimeout", (callback, ms) => {
    waits.push(ms);
    queueMicrotask(callback);
    return 0;
  });
  fixture.invoke = async (name, { body, signal }) => {
    assert.equal(name, "delete-student");
    signal.throwIfAborted();
    calls.push(body);
    assert.ok(replies.length, "unexpected cleanup request");
    const reply = replies.shift();
    return reply instanceof Response ? { error: { context: reply } } : { data: reply };
  };
  return { calls, waits };
}

test("one single-deletion action follows every saved step and only retries previous failures on entry", async t => {
  const { calls, waits } = mockCleanup(t, { done: false, progressed: true }, { done: false, progressed: true },
    { done: true, telegramWarnings: 1 });
  assert.equal((await runSingleStudentCleanup("student")).telegramWarnings, 1);
  assert.deepEqual(calls, [
    { operation: "single", studentId: "student", retry: true },
    { operation: "single", studentId: "student" },
    { operation: "single", studentId: "student" },
  ]);
  assert.deepEqual(waits, [2100, 2100]);
});

test("a busy lease and HTTP 429 are paced and a real single failure stops the operation", async t => {
  const { calls, waits } = mockCleanup(t, { done: false, progressed: false },
    Response.json({ error: "quota" }, { status: 429 }), { done: false, failure: "auth", progressed: true });
  await assert.rejects(runSingleStudentCleanup("student"), /تعذّر إكمال حذف الطالب/);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1], calls[2]);
  assert.deepEqual(waits, [4200, 2100]);
});

const batch = (done, failed = 0) => ({ id: "batch-1", total: 3, done, failed, pending: 3 - done - failed });

test("a confirmed batch starts once and keeps doing work past four requests even if counts stay unchanged", async t => {
  const { calls } = mockCleanup(t, { batch: batch(0) },
    ...Array.from({ length: 5 }, () => ({ batch: batch(0), progressed: true })),
    { batch: batch(2), progressed: true }, { batch: batch(3), progressed: true });
  const started = await advanceStudentCleanup("start");
  const updates = [];
  assert.deepEqual(await runStudentCleanupBatch(started, { onStatus: value => updates.push(value.done) }), batch(3));
  assert.deepEqual(calls.map(call => call.operation), ["start", ...Array(7).fill("step")]);
  assert.ok(calls.slice(1).every(call => call.batchId === started.id));
  assert.deepEqual(updates.slice(-2), [2, 3]);
});

test("an existing batch retries failures using its own ID, then stops on a new failure", async t => {
  const { calls } = mockCleanup(t, { batch: batch(1) }, { batch: batch(1, 1), progressed: true });
  const result = await runStudentCleanupBatch(batch(1, 1), { retry: true });
  assert.deepEqual(result, batch(1, 1));
  assert.deepEqual(calls, [{ operation: "retry", batchId: "batch-1" }, { operation: "step", batchId: "batch-1" }]);
});

test("a server error is surfaced once and leaving the page prevents the next batch step", async t => {
  const { calls } = mockCleanup(t, Response.json({ error: "تعذّر متابعة الحذف." }, { status: 503 }));
  await assert.rejects(runStudentCleanupBatch(batch(0)), { status: 503 });
  assert.equal(calls.length, 1);

  const controller = new AbortController();
  const running = runStudentCleanupBatch(batch(0), { signal: controller.signal });
  controller.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.equal(calls.length, 1);
});

test("a stalled lease gets time to expire and then exits without sending requests indefinitely", async t => {
  const idle = { done: false, progressed: false };
  const { calls, waits } = mockCleanup(t, ...Array(13).fill(idle));
  await assert.rejects(runSingleStudentCleanup("student"), /تعذّر إحراز تقدم/);
  assert.equal(calls.length, 13);
  assert.ok(waits.every(ms => ms >= 2100 && ms <= 30_000));
  assert.ok(waits.reduce((sum, ms) => sum + ms, 0) >= 4 * 60_000);
});
