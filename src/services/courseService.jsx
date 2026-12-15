import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import { requireSupabase, unwrap, isBackendConfigured } from "../lib/supabaseClient";
import { camelize } from "../mappers/case";
import { v4 as uuidv4 } from "uuid";
import {deleteImage} from "./mediaService";

import courses from "../data/courses";

function isPublished(course) {
  return course.published !== false;
}

// خدمات الطالب: المنشور فقط
export async function getCourses() {
  return getCachedQuery("courses:published", async () => {
    if (isBackendConfigured) return (await unwrap(requireSupabase().from("courses").select("*,course_plans(*)").eq("published",true).order("created_at",{ascending:false}))).map(toCourse);
    return courses.filter(isPublished).map((course) => ({ ...course }));
  }, 45_000);
}

export async function getCourseById(courseId) {
  if (!courseId) return null;
  return getCachedQuery(`course:published:${courseId}`, async () => {
    if (isBackendConfigured) {const rows=await unwrap(requireSupabase().from("courses").select("*,course_plans(*)").eq("id",courseId).eq("published",true));return rows.length?toCourse(rows[0]):null;}
    const course = courses.find((item) => String(item.id) === String(courseId) && isPublished(item));
    return course ? { ...course } : null;
  }, 15_000);
}

// خدمات لوحة المستر: كل الكورسات سواء منشورة أو لا
export async function getAllCourses({ complete = false } = {}) {
  if (isBackendConfigured) {
    const query = count => requireSupabase().from("courses")
      .select("*,course_plans(*)", count ? { count: "exact" } : {})
      .order("created_at", { ascending: false }).order("id");
    return (complete ? await readComplete(query) : await unwrap(query(false))).map(toCourse);
  }
  return courses.map((course) => ({ ...course }));
}

export async function getAnyCourseById(courseId) {
  if (isBackendConfigured) {const rows=await unwrap(requireSupabase().from("courses").select("*,course_plans(*)").eq("id",courseId));return rows.length?toCourse(rows[0]):null;}
  const course = courses.find((item) => String(item.id) === String(courseId));

  return course ? { ...course } : null;
}

async function __createCourse(data) {
  if(isBackendConfigured){
    const id=await unwrap(requireSupabase().rpc('save_course',{p_course_id:null,p_payload:{...data,image:data.imageUrl||data.image}}));
    return getAnyCourseById(id);
  }

  const newCourse = {
    id: `course-${uuidv4().slice(0, 8)}`,
    published: false,
    ...data,
  };

  courses.push(newCourse);

  return { ...newCourse };
}

async function __updateCourse(courseId, patch) {
  if(isBackendConfigured){
    const previous=await getAnyCourseById(courseId);
    if(!previous)throw Error('الكورس غير موجود');
    // This RPC saves both the course and its two prices atomically.
    const payload={...previous,...patch,image:patch.imageUrl??patch.image??previous.image,
      subscriptionPlans:patch.subscriptionPlans??previous.subscriptionPlans};
    await unwrap(requireSupabase().rpc('save_course',{p_course_id:courseId,p_payload:payload}));
    const saved=await getAnyCourseById(courseId);
    if(previous.imagePublicId&&previous.imagePublicId!==saved.imagePublicId){try{await deleteImage(previous.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة الكورس القديمة بعد حفظ التعديل.',error?.message);}}
    return saved;
  }

  const course = courses.find((item) => String(item.id) === String(courseId));

  if (!course) {
    throw new Error("الكورس غير موجود.");
  }

  Object.assign(course, patch);

  return { ...course };
}

async function __deleteCourse(courseId) {
  if(isBackendConfigured){const old=await getAnyCourseById(courseId);const done=(await unwrap(requireSupabase().from("courses").delete().eq("id",courseId).select("id"))).length>0;if(done&&old?.imagePublicId){try{await deleteImage(old.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة الكورس المحذوف.',error?.message);}}return done;}

  const index = courses.findIndex((item) => String(item.id) === String(courseId));

  if (index === -1) return false;

  courses.splice(index, 1);

  return true;
}

async function __deleteAllCourses() {
  if(isBackendConfigured){const old=await getAllCourses();const rows=await unwrap(requireSupabase().from("courses").delete().not("id","is",null).select("id"));for(const c of old)if(c.imagePublicId){try{await deleteImage(c.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة كورس محذوف.',error?.message);}}return rows.length;}

  const count = courses.length;

  courses.splice(0, courses.length);

  return count;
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
