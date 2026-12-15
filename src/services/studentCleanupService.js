import { isBackendConfigured, requireSupabase } from "../lib/supabaseClient";
import { invalidateQueryPrefixes } from "../lib/queryCache";

export async function studentCleanupRequest(body) {
  const { data, error } = await requireSupabase().functions.invoke("delete-student", { body, signal: AbortSignal.timeout(120_000) });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || "تعذّر تأكيد حالة الحذف. أعد فتح العملية لمتابعتها.");
  }
  if (!data || data.error) throw new Error(data?.error || "تعذّر قراءة حالة الحذف.");
  if (!["active", "items"].includes(body.operation)) invalidateQueryPrefixes("master:dashboard:");
  return data;
}

export async function loadActiveStudentCleanup() {
  return isBackendConfigured ? (await studentCleanupRequest({ operation: "active" })).batch : null;
}

export async function advanceStudentCleanup(operation, batchId) {
  return (await studentCleanupRequest({ operation, batchId })).batch;
}
