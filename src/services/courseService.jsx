import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import { requireSupabase, unwrap } from "../lib/supabaseClient";
import { camelize } from "../mappers/case";
import { deleteImage } from "./mediaService";

// خدمات الطالب: المنشور فقط
export async function getCourses() {
  return getCachedQuery("courses:published", async () => {
    const rows = await unwrap(requireSupabase().from("courses").select("*,course_plans(*)")
      .eq("published", true).order("created_at", { ascending: false }));
    return rows.map(toCourse);
  }, 45_000);
}

export async function getCourseById(courseId) {
  if (!courseId) return null;
  return getCachedQuery(`course:published:${courseId}`, async () => {
    const rows = await unwrap(requireSupabase().from("courses").select("*,course_plans(*)")
      .eq("id", courseId).eq("published", true));
    return rows.length ? toCourse(rows[0]) : null;
  }, 15_000);
}

// خدمات لوحة المستر: كل الكورسات سواء منشورة أو لا
export async function getAllCourses({ complete = false } = {}) {
  const query = count => requireSupabase().from("courses")
    .select("*,course_plans(*)", count ? { count: "exact" } : {})
    .order("created_at", { ascending: false }).order("id");
  return (complete ? await readComplete(query) : await unwrap(query(false))).map(toCourse);
}

export async function getAnyCourseById(courseId) {
  const rows = await unwrap(requireSupabase().from("courses").select("*,course_plans(*)").eq("id", courseId));
  return rows.length ? toCourse(rows[0]) : null;
}

async function __createCourse(data) {
  const id = await unwrap(requireSupabase().rpc('save_course', {
    p_course_id: null, p_payload: { ...data, image: data.imageUrl || data.image },
  }));
  return getAnyCourseById(id);
}

async function __updateCourse(courseId, patch) {
  const previous = await getAnyCourseById(courseId);
  if (!previous) throw Error('الكورس غير موجود');
  // This RPC saves both the course and its two prices atomically.
  const payload = { ...previous, ...patch, image: patch.imageUrl ?? patch.image ?? previous.image,
    subscriptionPlans: patch.subscriptionPlans ?? previous.subscriptionPlans };
  await unwrap(requireSupabase().rpc('save_course', { p_course_id: courseId, p_payload: payload }));
  const saved = await getAnyCourseById(courseId);
  if (previous.imagePublicId && previous.imagePublicId !== saved.imagePublicId) {
    try { await deleteImage(previous.imagePublicId); }
    catch (error) { console.warn('تعذّر تنظيف صورة الكورس القديمة بعد حفظ التعديل.', error?.message); }
  }
  return saved;
}

async function __deleteCourse(courseId) {
  const old = await getAnyCourseById(courseId);
  const rows = await unwrap(requireSupabase().from("courses").delete().eq("id", courseId).select("id"));
  if (rows.length && old?.imagePublicId) {
    try { await deleteImage(old.imagePublicId); }
    catch (error) { console.warn('تعذّر تنظيف صورة الكورس المحذوف.', error?.message); }
  }
  return rows.length > 0;
}

async function __deleteAllCourses() {
  const old = await getAllCourses();
  const rows = await unwrap(requireSupabase().from("courses").delete().not("id", "is", null).select("id"));
  for (const course of old) {
    if (!course.imagePublicId) continue;
    try { await deleteImage(course.imagePublicId); }
    catch (error) { console.warn('تعذّر تنظيف صورة كورس محذوف.', error?.message); }
  }
  return rows.length;
}

// Invalidate catalogue after successful admin mutations; pending old reads cannot repopulate it.
export async function createCourse(...args) {
  const result = await __createCourse(...args);
  invalidateQueryPrefixes(["courses:", "course:", "exams:published:", "master:dashboard:"]);
  return result;
}
export async function updateCourse(...args) {
  const result = await __updateCourse(...args);
  invalidateQueryPrefixes(["courses:", "course:", "exams:published:", "master:dashboard:"]);
  return result;
}
export async function deleteCourse(...args) {
  const result = await __deleteCourse(...args);
  invalidateQueryPrefixes(["courses:", "course:", "exams:published:", "master:dashboard:"]);
  return result;
}
export async function deleteAllCourses(...args) {
  const result = await __deleteAllCourses(...args);
  invalidateQueryPrefixes(["courses:", "course:", "exams:published:", "master:dashboard:"]);
  return result;
}

function toCourse(row){const course=camelize(row);return {...course,grade:row.grade_id,duration:row.duration_label,image:row.image_url,subscriptionPlans:(row.course_plans||[]).map(p=>({id:p.plan_key,name:p.name,price:p.price,currency:p.currency}))};}
