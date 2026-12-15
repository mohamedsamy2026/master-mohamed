import { isBackendConfigured, requireSupabase } from "../lib/supabaseClient";
import { invalidateQueryPrefixes } from "../lib/queryCache";

// The existing server bucket replenishes one request every two seconds.
const STEP_INTERVAL = 2_100;
const MAX_IDLE_STEPS = 13;

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function studentCleanupRequest(body, { signal } = {}) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(120_000);
  const { data, error } = await requireSupabase().functions.invoke("delete-student", {
    body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  signal?.throwIfAborted();
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw Object.assign(
      new Error(detail?.error || "تعذّر تأكيد حالة الحذف. تم الاحتفاظ بالتقدم المسجّل."),
      { status: error.context?.status },
    );
  }
  if (!data || data.error) throw new Error(data?.error || "تعذّر قراءة حالة الحذف.");
  if (!["active", "items"].includes(body.operation)) invalidateQueryPrefixes("master:dashboard:");
  return data;
}

async function requestCleanupStep(body, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await studentCleanupRequest(body, { signal });
    } catch (error) {
      if (error.status !== 429 || attempt === 3) throw error;
      await wait(STEP_INTERVAL * 2 ** attempt, signal);
    }
  }
}

async function waitForCleanupStep(progressed, idleSteps, signal) {
  const nextIdleSteps = progressed ? 0 : idleSteps + 1;
  // Back off while another request holds a lease. Allow the four-minute lease
  // to expire before giving up on an operation with no confirmed progress.
  if (nextIdleSteps >= MAX_IDLE_STEPS) {
    throw new Error("تعذّر إحراز تقدم في الحذف. يمكن استكماله من آخر خطوة محفوظة.");
  }
  await wait(Math.min(30_000, STEP_INTERVAL * 2 ** nextIdleSteps), signal);
  return nextIdleSteps;
}

export async function runSingleStudentCleanup(studentId, { signal } = {}) {
  let result = await requestCleanupStep({ operation: "single", studentId, retry: true }, signal);
  let idleSteps = 0;
  while (!result.done && !result.failure) {
    idleSteps = await waitForCleanupStep(result.progressed, idleSteps, signal);
    result = await requestCleanupStep({ operation: "single", studentId }, signal);
  }
  if (!result.done) throw new Error("تعذّر إكمال حذف الطالب. يمكن استكماله من آخر خطوة محفوظة.");
  return result;
}

export async function runStudentCleanupBatch(batch, { retry = false, onStatus, signal } = {}) {
  let current = batch;
  if (retry && current.failed > 0) {
    current = await advanceStudentCleanup("retry", current.id, { signal });
  }
  onStatus?.(current);
  const previousFailures = current.failed;
  let idleSteps = 0;
  let progressed = true;
  while (current.pending > 0) {
    idleSteps = await waitForCleanupStep(progressed, idleSteps, signal);
    const result = await requestCleanupStep({ operation: "step", batchId: current.id }, signal);
    current = result.batch;
    progressed = result.progressed;
    onStatus?.(current);
    if (current.failed > previousFailures) break;
  }
  return current;
}

export async function loadActiveStudentCleanup() {
  return isBackendConfigured ? (await studentCleanupRequest({ operation: "active" })).batch : null;
}

export async function advanceStudentCleanup(operation, batchId, { signal } = {}) {
  return (await requestCleanupStep({ operation, batchId }, signal)).batch;
}
