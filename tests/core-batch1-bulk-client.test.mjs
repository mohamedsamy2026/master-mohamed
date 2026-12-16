import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const serviceUrl = new URL("../src/services/adminBulkCleanup.js", import.meta.url).href;
const stubs = {
  "../lib/supabaseClient": "export const requireSupabase=()=>({rpc:globalThis.batch1BulkRpc}); export const unwrap=async result=>result;",
  "../lib/queryCache": "export const invalidateQueryPrefixes=()=>{};",
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const code = context.parentURL === serviceUrl && stubs[specifier];
    return code ? { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true } : next(specifier, context);
  },
});
const { runAdminBulkCleanup } = await import(serviceUrl);
hooks.deregister();

test("bulk-delete retries recover the same snapshot after losing start and progress replies", async () => {
  const requests = [];
  const saved = new Map();
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: {
      getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key),
    },
  });
  try {
    let replyLostOnStart = true;
    let replyLostOnStep = true;
    const job = { id: "saved-snapshot", total: 2, removed: 0, done: false };
    globalThis.batch1BulkRpc = (operation, args) => ({
      async abortSignal() {
        requests.push({ operation, ...args });
        if (operation === "start_admin_bulk_cleanup" && replyLostOnStart) {
          replyLostOnStart = false;
          throw new TypeError("start reply lost");
        }
        if (operation === "step_admin_bulk_cleanup") {
          job.removed++;
          if (replyLostOnStep) {
            replyLostOnStep = false;
            throw new TypeError("step reply lost");
          }
          job.done = true;
        }
        return { ...job };
      },
    });
    await assert.rejects(runAdminBulkCleanup("results"), /start reply lost/);
    await assert.rejects(runAdminBulkCleanup("results"), /step reply lost/);
    const progress = [];
    const result = await runAdminBulkCleanup("results", status => progress.push(status.removed));
    assert.deepEqual(progress, [1, 2]);
    assert.equal(result.removed, 2);
    assert.equal(new Set(requests.filter(call => call.p_request).map(call => call.p_request)).size, 1);
    assert.ok(requests.filter(call => call.p_job).every(call => call.p_job === "saved-snapshot"));
    assert.equal(saved.size, 0);
  } finally {
    delete globalThis.batch1BulkRpc;
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete globalThis.localStorage;
  }
});
