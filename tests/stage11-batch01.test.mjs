import test from "node:test";
import assert from "node:assert/strict";
import { clearProfileCache, rememberProfile, loadProfileCached } from "../src/lib/profileCache.js";
import { csvSafeCell } from "../src/utils/csvSafe.js";

test("profile concurrent callers share one query", async () => {
  clearProfileCache();
  let count = 0;
  const fetcher = async () => { count += 1; return { id: "a", role: "student" }; };
  const [a, b] = await Promise.all([
    loadProfileCached("a", fetcher), loadProfileCached("a", fetcher),
  ]);
  assert.equal(count, 1);
  assert.deepEqual(a, b);
  await loadProfileCached("a", fetcher);
  assert.equal(count, 1);
});

test("profile cache never returns a different account", async () => {
  clearProfileCache();
  rememberProfile("student-a", { id: "student-a" });
  const other = await loadProfileCached("student-b", async () => ({ id: "student-b" }));
  assert.equal(other.id, "student-b");
  clearProfileCache();
  const reloaded = await loadProfileCached("student-b", async () => ({ id: "fresh" }));
  assert.equal(reloaded.id, "fresh");
});

test("profile failed request can be retried", async () => {
  clearProfileCache();
  await assert.rejects(() => loadProfileCached("c", async () => { throw Error("offline"); }));
  assert.equal((await loadProfileCached("c", async () => ({ id: "c" }))).id, "c");
});

test("CSV escapes Excel formulas and quotes, but preserves numeric scores", () => {
  assert.equal(csvSafeCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvSafeCell('  @cmd'), `"'  @cmd"`);
  assert.equal(csvSafeCell('+2'), `"'+2"`);
  assert.equal(csvSafeCell('-10', { numeric: true }), '"-10"');
  assert.equal(csvSafeCell('أحمد "علي"'), '"أحمد ""علي"""');
});

test("an older account request cannot restore data after account switching", async () => {
  clearProfileCache();
  let release;
  const oldFetch = new Promise((resolve) => { release = resolve; });
  const previous = loadProfileCached("old-user", () => oldFetch);
  const current = await loadProfileCached("new-user", async () => ({ id: "new-user" }));
  release({ id: "old-user" });
  await previous;
  const after = await loadProfileCached("new-user", async () => { throw Error("should use cache"); });
  assert.deepEqual(after, current);
});

test("explicit profile refresh bypasses previously loaded profile", async () => {
  clearProfileCache();
  rememberProfile("updated", { name: "old" });
  const result = await loadProfileCached("updated", async () => ({ name: "new" }), { force: true });
  assert.equal(result.name, "new");
});
