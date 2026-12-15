// Only the server establishes the window. The browser counts elapsed time on a
// monotonic clock, including across rerenders, without consulting its wall clock.
export function examDeadline(session, receivedAt) {
  const start = Date.parse(session.started_at);
  const end = Date.parse(session.deadline_at);
  const now = Date.parse(session.server_now);
  if (![start, end, now, receivedAt].every(Number.isFinite)) {
    throw new Error("تعذّر التحقق من وقت الاختبار.");
  }
  return receivedAt + Math.max(0, end - now);
}

export function secondsLeft(deadline, now) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function draftKey(studentId, examId) {
  return `alghazi:exam-draft:${studentId}:${examId}`;
}

export function removeDraft(key) {
  try { sessionStorage.removeItem(key); } catch { /* storage may be unavailable */ }
}

export function clearStudentDrafts(studentId) {
  if (!studentId) return;
  try {
    const prefix = draftKey(studentId, "");
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* blocked storage */ }
}

// Restore only edits made against this attempt. Preserve a newer server edit
// from another tab and flag the conflict for review instead of overwriting it.
export function restoreAnswers(session, key) {
  const saved = session.draft_answers ?? {};
  const answers = { ...saved };
  let conflict = false;
  let local;
  try { local = JSON.parse(sessionStorage.getItem(key)); } catch { /* use server copy */ }
  if (local?.start === session.started_at && local?.answers && local.base) {
    const acknowledged = local.pending && session.draft_revision === local.revision + 1
      && !differs(local.pending, saved) && !differs(saved, local.pending);
    const base = acknowledged ? local.pending : local.base;
    for (const q of session.questions) {
      const value = local.answers[q.id];
      if (value === undefined || value === base[q.id] || value === saved[q.id]) continue;
      if (saved[q.id] !== base[q.id]) {
        conflict = true;
        continue;
      }
      if ((q.type === "essay" && typeof value === "string") ||
          (q.type === "true-false" && typeof value === "boolean") ||
          (q.type === "multiple-choice" && Number.isInteger(value) && value >= 0 && value < q.options?.length)) {
        answers[q.id] = value;
      }
    }
  }
  return { answers, conflict };
}

function differs(answers, saved) {
  return Object.keys(answers).some(id => saved[id] !== answers[id]);
}

// Single writer per mounted attempt. A slow or lost response cannot cause an
// older snapshot to replace edits typed while a save was in flight.
export function createDraftWriter({ key, session, answers, deadline, save, report, now = () => performance.now() }) {
  let revision = session.draft_revision;
  let base = session.draft_answers ?? {};
  let current = answers;
  let stopped = false;
  let saving = false;
  let timer;
  let failures = 0;
  let localAvailable = true;
  let pending;

  function remember() {
    try {
      sessionStorage.setItem(key, JSON.stringify({ start: session.started_at, base, answers: current, revision, pending }));
      localAvailable = true;
    } catch { localAvailable = false; }
  }

  function schedule() {
    if (stopped || saving || timer || (!pending && !differs(current, base))) return;
    const left = deadline() - now();
    if (left <= 0) return;
    const delay = failures ? Math.min(30_000, 2000 * 2 ** failures) : 4000;
    // Leave transport time for the final checkpoint. The server rejects late edits.
    const finalInterval = failures ? Math.min(delay, Math.max(1000, left - 500)) : Math.min(250, left / 3);
    timer = setTimeout(flush, left < 6000 ? finalInterval : Math.min(delay, left - 3000));
  }

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || saving || (!pending && !differs(current, base)) || now() >= deadline()) return;
    pending ??= current;
    remember();
    const snapshot = pending;
    saving = true;
    try {
      const next = await save(snapshot, revision);
      if (stopped) return;
      if (next === -1 || next === -2) {
        stopped = true;
        report(next === -1 ? "conflict" : "closed");
        return;
      }
      if (next !== revision + 1) throw new Error("invalid draft acknowledgement");
      revision = next;
      base = snapshot;
      pending = undefined;
      failures = 0;
      if (differs(current, base)) remember();
      else removeDraft(key);
      report(differs(current, base) ? "pending" : "saved");
    } catch {
      if (stopped) return;
      failures++;
      report(localAvailable ? "offline" : "memory");
    } finally {
      saving = false;
      schedule();
    }
  }

  function edit(next) {
    if (stopped) return;
    current = next;
    remember();
    report(!localAvailable ? "memory" : failures ? "offline" : "pending");
    schedule();
  }

  if (differs(current, base)) edit(current);
  return {
    edit, flush,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

// A timed-out RPC may already have committed. Reconciliation only reads. The
// next submission (if needed) still uses the same student/exam uniqueness key.
export async function confirmExamSubmission(send, check) {
  try {
    const result = await send();
    if (result?.id) return true;
  } catch { /* verify before reporting */ }
  try { return (await check()) === true; } catch { return false; }
}
