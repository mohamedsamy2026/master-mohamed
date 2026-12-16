import { isBackendConfigured, requireSupabase, unwrap } from "../lib/supabaseClient";
import { examDeadline } from "../utils/examAttempt";
import { ADMIN_RESULTS_CHANGED } from "./masterUnreadService";

function rpc(name, args = {}) {
  return unwrap(requireSupabase().rpc(name, args).abortSignal(AbortSignal.timeout(12_000)));
}

export async function openExamSession(examId) {
  const session = await rpc("start_or_resume_exam", { p_exam_id: examId });
  if (session?.status === "submitted" && session.attempt_id) return session;
  if (session?.status === "closed_empty") return session;
  if (!["active", "expired"].includes(session?.status) || !Number.isInteger(session.draft_revision)) {
    throw new Error("تعذّر التحقق من حالة المحاولة.");
  }
  const deadline = examDeadline(session, performance.now());
  const questions = (session.questions ?? []).map(({ id, position, type, body, options, score }) =>
    ({ id, order: position, type, question: body, options, score }));
  return { ...session, deadline, questions };
}

export async function getOpenExamSessions() {
  if (!isBackendConfigured) return [];
  return rpc("my_open_exam_sessions");
}

export function saveExamDraft(examId, answers, revision) {
  return rpc("save_exam_draft", { p_exam_id: examId, p_answers: answers, p_revision: revision });
}

export function getExpiredExamSessionCounts(examId) {
  return isBackendConfigured ? rpc("expired_exam_session_counts", { p_exam_id: examId }) : null;
}

export async function finalizeExpiredExamSessions(examId) {
  const count = await rpc("finalize_expired_exam_sessions", { p_exam_id: examId, p_limit: 20 });
  if (count && typeof window !== "undefined") window.dispatchEvent(new Event(ADMIN_RESULTS_CHANGED));
  return count;
}
