import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { v4 as uuidv4 } from "uuid";
import { ADMIN_RESULTS_CHANGED } from "./masterUnreadService";
import { readComplete } from "../lib/completeRead";

import results from "../data/results";

function toTime(value) {
  return new Date(value).getTime();
}

export async function getResults() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exam_attempts").select("*").order("submitted_at",{ascending:false}))).map(resultMap);}

  return results.map((result) => ({ ...result }));
}

export async function getResultsByStudentId(studentId, { signal } = {}) {
  if (!studentId) return [];
  async function load() {
    if (isBackendConfigured) {
      const timeout = AbortSignal.timeout(12_000);
      const request = signal ? AbortSignal.any([signal,timeout]) : timeout;
      const rows = await readComplete(count => requireSupabase().from("exam_attempts")
        .select("*",count ? {count:"exact"} : {}).eq("student_id",studentId)
        .order("submitted_at",{ascending:false}).order("id").abortSignal(request),1000);
      return rows.map(resultMap);
    }
    return results.filter((result) => String(result.studentId) === String(studentId));
  }
  return signal ? load() : getCachedQuery(`student:results:${studentId}`, load, 8_000);
}

export async function getStudentExamStates(studentId, examIds) {
  if (!isBackendConfigured) return getResultsByStudentId(studentId);
  const ids = [...new Set(examIds.filter(Boolean))].sort();
  if (!ids.length) return [];
  return getCachedQuery(`student:results:${studentId}:exam-states:${JSON.stringify(ids)}`, async () => {
    const db = requireSupabase();
    const states = [];
    for (let index=0;index<ids.length;index+=50) {
      const rows = await unwrap(db.from("exam_attempts").select("historical_exam_id,status")
        .eq("student_id",studentId).in("historical_exam_id",ids.slice(index,index+50)));
      states.push(...rows.map(row=>({ examId:row.historical_exam_id,status:row.status })));
    }
    return states;
  }, 8000);
}

// الامتحان مسموح مرة واحدة فقط، فعمليًا فيه نتيجة واحدة لكل طالب/امتحان
export async function getResultByExamId(examId, studentId, { signal } = {}) {
  if (isBackendConfigured) {
    let query = requireSupabase().from("exam_attempts").select("*").eq("historical_exam_id", examId);
    if (studentId) query = query.eq("student_id", studentId);
    const timeout = AbortSignal.timeout(12_000);
    const rows = await unwrap(query.order("submitted_at", { ascending: false }).limit(1)
      .abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout));
    return rows[0] ? resultMap(rows[0]) : null;
  }

  const matches = results.filter(
    (result) =>
      String(result.examId) === String(examId) &&
      (studentId === undefined || String(result.studentId) === String(studentId)),
  );

  if (matches.length === 0) return null;

  return [...matches].sort((a, b) => toTime(b.submittedAt) - toTime(a.submittedAt))[0];
}

export async function getResultById(resultId) {
  if(isBackendConfigured){
    const rows=await unwrap(requireSupabase().from("exam_attempts").select("*").eq("id",resultId));
    if(!rows[0])return null;
    const row=resultMap(rows[0]);
    const details=await readComplete(count=>requireSupabase().from("attempt_answers")
      .select("id:historical_question_id,answer,awarded_score", count ? { count: "exact" } : {})
      .eq("attempt_id",resultId).order("historical_question_id"));
    row.answers=Object.fromEntries(details.map(d=>[d.id,d.answer]));
    row.essayScores=Object.fromEntries(details.filter(d=>d.awarded_score!==null).map(d=>[d.id,d.awarded_score]));
    return row;
  }

  return results.find((result) => String(result.id) === String(resultId)) ?? null;
}

export async function hasSubmittedExam(studentId, examId) {
  if (isBackendConfigured) {
    const rows = await unwrap(requireSupabase().from("exam_attempts").select("id")
      .eq("student_id", studentId).eq("historical_exam_id", examId).limit(1)
      .abortSignal(AbortSignal.timeout(10_000)));
    return rows.length > 0;
  }

  return results.some(
    (result) =>
      String(result.studentId) === String(studentId) && String(result.examId) === String(examId),
  );
}

/*
 * تسجيل تسليم امتحان (مرة واحدة فقط لكل طالب).
 * - autoScore / autoTotal: درجة الأسئلة التلقائية (اختيار وصح/غلط).
 * - score / total: الدرجة المعروضة، وبتتحدث بعد تصحيح المقالي لتشمل الاتنين.
 * - essayCount / essayTotal / essayScores: بيانات الأسئلة المقالية ودرجات كل سؤال.
 * - status: needs_review لو فيه مقالي، غير كده graded.
 */
async function __submitExamAttempt({

  studentId,
  examId,
  answers = {},
  score = 0,
  totalAutoScore = 0,
  essayCount = 0,
  essayTotal = 0,
  correctAnswers = 0,
  incorrectAnswers = 0,
  submittedAt = new Date().toISOString(),
}) {
  if (isBackendConfigured) {
    const id = await unwrap(requireSupabase().rpc("submit_exam", {
      p_exam_id: examId, p_answers: answers,
    }).abortSignal(AbortSignal.timeout(20_000)));
    // A committed attempt is independent of loading its summary. Detailed answers
    // are for the teacher and must not be requested by the student on submission.
    if (!id) throw new Error("تعذّر تأكيد التسليم.");
    return { id };
  }
  if (await hasSubmittedExam(studentId, examId)) {
    throw new Error("تم تسليم هذا الامتحان من قبل، ولا يمكن إعادته.");
  }

  const newResult = {
    id: `result-${uuidv4()}`,
    studentId,
    examId,
    autoScore: score,
    autoTotal: totalAutoScore,
    score,
    total: totalAutoScore,
    correctAnswers,
    incorrectAnswers,
    essayCount,
    essayTotal,
    essayScores: {},
    answers,
    status: essayCount > 0 ? "needs_review" : "graded",
    submittedAt,
  };

  results.push(newResult);

  return newResult;
}

// خدمات لوحة المستر
async function __updateResult(resultId, patch) {
  if(isBackendConfigured){
    if (patch.essayScores) {
      const supplied = Object.fromEntries(Object.entries(patch.essayScores).filter(([,value]) => value != null));
      await unwrap(requireSupabase().rpc("save_essay_marks", { p_attempt_id: resultId, p_marks: supplied }));
      window.dispatchEvent(new Event(ADMIN_RESULTS_CHANGED));
      return getResultById(resultId);
    }
    throw Error("النتيجة لا يمكن تعديلها مباشرة. استخدم التصحيح المقالي المحمي على السيرفر");
  }
  const result = results.find((item) => String(item.id) === String(resultId));

  if (!result) throw new Error("النتيجة غير موجودة.");

  Object.assign(result, patch);

  return { ...result };
}

async function __deleteResult(resultId) {
  if(isBackendConfigured)return (await unwrap(requireSupabase().from("exam_attempts").delete().eq("id",resultId).select("id"))).length>0;
  const index = results.findIndex((item) => String(item.id) === String(resultId));

  if (index === -1) return false;

  results.splice(index, 1);

  return true;
}

async function __deleteAllResults() {
  if(isBackendConfigured)return (await unwrap(requireSupabase().from("exam_attempts").delete().not("id","is",null).select("id"))).length;
  const count = results.length;

  results.splice(0, results.length);

  return count;
}

async function __deleteResultsByExamIds(examIds) {
  if(isBackendConfigured)throw Error("حذف الامتحان لا يجوز أن يحذف درجات الطلاب");
  const ids = new Set(examIds.map(String));
  let count = 0;

  for (let index = results.length - 1; index >= 0; index -= 1) {
    if (ids.has(String(results[index].examId))) {
      results.splice(index, 1);
      count += 1;
    }
  }

  return count;
}

async function __deleteResultsByStudentId(studentId) {
  if(isBackendConfigured)return (await unwrap(requireSupabase().from("exam_attempts").delete().eq("student_id",studentId).select("id"))).length;
  let count = 0;

  for (let index = results.length - 1; index >= 0; index -= 1) {
    if (String(results[index].studentId) === String(studentId)) {
      results.splice(index, 1);
      count += 1;
    }
  }

  return count;
}


// Clear grade history after a successful submission, marking, or deletion.
export async function submitExamAttempt(...args) {
  const result = await __submitExamAttempt(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}
export async function updateResult(...args) {
  const result = await __updateResult(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}
export async function deleteResult(...args) {
  const result = await __deleteResult(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}
export async function deleteAllResults(...args) {
  const result = await __deleteAllResults(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}
export async function deleteResultsByExamIds(...args) {
  const result = await __deleteResultsByExamIds(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}
export async function deleteResultsByStudentId(...args) {
  const result = await __deleteResultsByStudentId(...args);
  invalidateQueryPrefixes(["student:results:", "master:dashboard:"]);
  return result;
}

function resultMap(r){return {...camelize(r),examId:r.historical_exam_id,title:r.exam_title,correctAnswers:r.correct_count,incorrectAnswers:r.incorrect_count,essayCount:null,answers:{},essayScores:{}};}
