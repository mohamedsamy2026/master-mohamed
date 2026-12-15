import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { v4 as uuidv4 } from "uuid";

import exams from "../data/exams";

function isPublished(exam) {
  return exam.published !== false;
}

// خدمات الطالب: المنشور فقط
export async function getExamsByCourseId(courseId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").select("*").eq("course_id",courseId).eq("published",true))).map(mapExam);}

  return exams.filter((exam) => String(exam.courseId) === String(courseId) && isPublished(exam));
}

// Load the published exams for all enrolled courses with one request (or a
// small number of bounded batches), instead of one API request per course.
export async function getExamsByCourseIds(courseIds) {
  const ids = [...new Set((courseIds || []).filter(Boolean).map(String))].sort();
  if (ids.length === 0) return [];
  return getCachedQuery(`exams:published:courses:${JSON.stringify(ids)}`, async () => {
    if (!isBackendConfigured) {
      const selected = new Set(ids);
      return exams.filter((exam) => selected.has(String(exam.courseId)) && isPublished(exam));
    }
    const client = requireSupabase();
    const all = [];
    for (let start = 0; start < ids.length; start += 50) {
      const rows = await unwrap(client.from("exams").select("*")
        .in("course_id", ids.slice(start, start + 50)).eq("published", true));
      all.push(...rows.map(mapExam));
    }
    return all;
  }, 20_000);
}

// Batch the student's result-history exam details (instead of N requests).
// Deleted or unpublished exams are intentionally omitted: history fallback remains.
export async function getExamsByIds(examIds) {
  const ids = [...new Set((examIds || []).filter(Boolean).map(String))].sort();
  if (!ids.length) return [];
  return getCachedQuery(`exams:published:ids:${JSON.stringify(ids)}`, async () => {
    if (!isBackendConfigured) {
      const selected = new Set(ids);
      return exams.filter((exam) => selected.has(String(exam.id)) && isPublished(exam));
    }
    const client = requireSupabase();
    const all = [];
    for (let start = 0; start < ids.length; start += 50) {
      const rows = await unwrap(client.from("exams").select("*")
        .in("id", ids.slice(start, start + 50)).eq("published", true));
      all.push(...rows.map(mapExam));
    }
    return all;
  }, 20_000);
}

export async function getExamById(examId) {
  if(isBackendConfigured){const row=await unwrap(requireSupabase().from("exams").select("*").eq("id",examId).eq("published",true).maybeSingle());return row?mapExam(row):null;}

  return exams.find((exam) => String(exam.id) === String(examId) && isPublished(exam)) ?? null;
}

// خدمات لوحة المستر: كل الامتحانات سواء منشورة أو لا
export async function getExams() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").select("*").order("created_at",{ascending:false}))).map(mapExam);}

  return exams.map((exam) => ({ ...exam }));
}

export async function getAnyExamById(examId) {
  if(isBackendConfigured){const row=await unwrap(requireSupabase().from("exams").select("*").eq("id",examId).maybeSingle());return row?mapExam(row):null;}

  const exam = exams.find((item) => String(item.id) === String(examId));

  return exam ? { ...exam } : null;
}

async function __createExam(data) {
  if(isBackendConfigured){const row={course_id:data.courseId,unit_id:data.unitId||null,title:data.title,duration_minutes:Number(data.durationMinutes||60),starts_at:data.startsAt||null,ends_at:data.endsAt||null,published:Boolean(data.published)};return mapExam(await unwrap(requireSupabase().from("exams").insert(row).select().single()));}

  const newExam = {
    id: `exam-${uuidv4().slice(0, 8)}`,
    published: false,
    totalQuestions: 0,
    ...data,
  };

  exams.push(newExam);

  return { ...newExam };
}

async function __updateExam(examId, patch) {
  if(isBackendConfigured){const m={courseId:"course_id",unitId:"unit_id",title:"title",durationMinutes:"duration_minutes",startsAt:"starts_at",endsAt:"ends_at",published:"published"};const row=Object.fromEntries(Object.entries(patch).filter(([k])=>m[k]).map(([k,v])=>[m[k],v]));return mapExam(await unwrap(requireSupabase().from("exams").update(row).eq("id",examId).select().single()));}

  const exam = exams.find((item) => String(item.id) === String(examId));

  if (!exam) throw new Error("الامتحان غير موجود.");

  Object.assign(exam, patch);

  return { ...exam };
}

async function __deleteExam(examId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").delete().eq("id",examId).select("id"))).length>0;}

  const index = exams.findIndex((item) => String(item.id) === String(examId));

  if (index === -1) return false;

  exams.splice(index, 1);

  return true;
}

async function __deleteExamsByCourseId(courseId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").delete().eq("course_id",courseId).select("id"))).map(r=>r.id);}

  const removedIds = [];

  for (let index = exams.length - 1; index >= 0; index -= 1) {
    if (String(exams[index].courseId) === String(courseId)) {
      removedIds.push(exams[index].id);
      exams.splice(index, 1);
    }
  }

  return removedIds;
}

async function __deleteAllExams() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").delete().not("id","is",null).select("id"))).map(r=>r.id);}

  const ids = exams.map((exam) => exam.id);

  exams.splice(0, exams.length);

  return ids;
}

// لما وحدة تتحذف، الامتحانات المرتبطة بيها تتحول لمراجعة عامة
async function __detachExamsFromUnit(unitId, fallbackSectionTitle) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("exams").update({unit_id:null}).eq("unit_id",unitId).select("id"))).length;}

  let count = 0;

  exams.forEach((exam) => {
    if (String(exam.unitId) === String(unitId)) {
      exam.unitId = null;
      exam.sectionTitle = fallbackSectionTitle;
      count += 1;
    }
  });

  return count;
}


// Content changes must not leave stale published exam lists.
export async function createExam(...args) {
  const result = await __createExam(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}
export async function updateExam(...args) {
  const result = await __updateExam(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}
export async function deleteExam(...args) {
  const result = await __deleteExam(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}
export async function deleteExamsByCourseId(...args) {
  const result = await __deleteExamsByCourseId(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}
export async function deleteAllExams(...args) {
  const result = await __deleteAllExams(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}
export async function detachExamsFromUnit(...args) {
  const result = await __detachExamsFromUnit(...args);
  invalidateQueryPrefixes(["exams:published:", "master:dashboard:"]);
  return result;
}

function mapExam(r){return {...camelize(r),totalQuestions:r.total_questions||0};}
