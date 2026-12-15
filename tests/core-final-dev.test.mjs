import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { inspectDisposable, summarize } from "../scripts/final-dev.mjs";
import { assertNativeIdentity, connectNative } from "../scripts/final-dev-postgres.mjs";

const id="a".repeat(64);
test("test harness rejects unlabelled, non-isolated and bind-mounted containers",()=>{
  assert.equal(inspectDisposable(id+"|true|none|volume,|{}"),id);
  for(const input of [
    id+"|false|none|volume,|{}",id+"|true|bridge|volume,|{}",
    id+"|true|none|bind,volume,|{}",id+'|true|none||{"5432/tcp":[]}',"unknown|true|none||{}",
  ]) assert.throws(()=>inspectDisposable(input),/isolated/);
});

test("load report uses measured transactions only and exposes failed requests",()=>{
  assert.deepEqual(summarize("0 0 1000 0 0 0\n1 0 5000 0 0 0\n2 0 failed 0 0 0\n",4),
    {attempted:4,successful:2,errorRate:0.5,p50Ms:1,p95Ms:5,p99Ms:5});
  assert.deepEqual(summarize("",10),
    {attempted:10,successful:0,errorRate:1,p50Ms:null,p95Ms:null,p99Ms:null});
});

test("native PostgreSQL requires an explicit binary path and verifies the fresh cluster",async()=>{
  await assert.rejects(connectNative("relative/bin",()=>assert.fail("runner must not start")),/absolute/);
  const data=resolve("synthetic-cluster");
  assert.doesNotThrow(()=>assertNativeIdentity(`known-run|${data}\n`,"known-run",data));
  assert.throws(()=>assertNativeIdentity(`different-run|${data}`,"known-run",data),/disposable/);
  assert.throws(()=>assertNativeIdentity(`known-run|${resolve("another-cluster")}`,"known-run",data),/disposable/);
});

test("initial RLS replay does not require a Supabase platform helper",async()=>{
  const [migration,fixture]=await Promise.all([
    readFile(new URL("../supabase/migrations/202611180016_secure_trigger_permissions.sql",import.meta.url),"utf8"),
    readFile(new URL("./final/auth-fixture.sql",import.meta.url),"utf8"),
  ]);
  assert.match(migration,/IF to_regprocedure\('public\.rls_auto_enable\(\)'\) IS NOT NULL THEN\s+EXECUTE 'REVOKE EXECUTE ON FUNCTION public\.rls_auto_enable\(\) FROM PUBLIC, anon, authenticated';\s+END IF;/);
  assert.doesNotMatch(fixture,/rls_auto_enable/);
});
