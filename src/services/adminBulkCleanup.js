import { requireSupabase, unwrap } from "../lib/supabaseClient";
import { invalidateQueryPrefixes } from "../lib/queryCache";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function runAdminBulkCleanup(kind, onProgress, chatStep) {
  const key = `alghazi:admin-cleanup:${kind}`;
  const requestId = localStorage.getItem(key) || crypto.randomUUID();
  localStorage.setItem(key, requestId);
  const rpc = (name, args) => unwrap(requireSupabase().rpc(name, args).abortSignal(AbortSignal.timeout(30_000)));
  let status = await rpc("start_admin_bulk_cleanup", { p_kind: kind, p_request: requestId });
  let idle = 0;
  let requestedChatStep = false;
  try {
    onProgress?.(status);
    while (!status.done) {
      if (chatStep) {
        if (idle >= 12) throw new Error("توقّف التقدّم مؤقتًا. أكّد الحذف مرة أخرى لاستكمال العملية المحفوظة.");
        if (requestedChatStep) await delay(Math.min(30_000, 10_200 * (idle + 1)));
        requestedChatStep = true;
        try {
          status = await chatStep(status.id);
        } catch (error) {
          if (error.status !== 429) throw error;
          idle++;
          continue;
        }
        idle = status.progressed ? 0 : idle + 1;
      } else {
        status = await rpc("step_admin_bulk_cleanup", { p_job: status.id });
      }
      onProgress?.(status);
    }
    if (localStorage.getItem(key) === requestId) localStorage.removeItem(key);
    return status;
  } finally {
    invalidateQueryPrefixes(["master:dashboard:", "student:results:", "student:subscription-requests:",
      "student:book-requests:", "student:book-history:"]);
  }
}
