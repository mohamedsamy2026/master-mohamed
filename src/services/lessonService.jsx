import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { v4 as uuidv4 } from "uuid";
import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";

import lessons from "../data/lessons";

// data/lessons.jsx عبارة عن مصفوفة وحدات، وكل وحدة فيها مصفوفة دروس.

// خدمات الطالب: الوحدات اللي فيها دروس فقط
export async function getUnitsByCourseId(courseId) {
  if (isBackendConfigured) {
    return getCachedQuery(`course:outline:${courseId}`, async () => {
      const rows = await unwrap(requireSupabase().from("units")
        .select("id,course_id,title,position,lessons(id,unit_id,title,duration_label,description,position)")
        .eq("course_id", courseId).order("position").order("id"));
      return rows.map(mapUnit).filter(unit => unit.lessons.length);
    }, 30_000);
  }

  return lessons
    .filter((unit) => String(unit.courseId) === String(courseId))
    .map((unit) => ({
      ...unit,
      lessons: Array.isArray(unit.lessons) ? unit.lessons : [],
    }))
    .filter((unit) => unit.lessons.length > 0);
}

export function getStudentLessonContext(courseId, lessonId) {
  return unwrap(requireSupabase().rpc("student_lesson_context", {
    p_course_id: courseId, p_lesson_id: lessonId,
  }));
}

export function invalidateLessonIndex() {
  invalidateQueryPrefixes(["course:outline:", "master:list:", "master:unit-labels:"]);
}

export async function getUnitLabels(courseId) {
  if (!isBackendConfigured) return lessons.filter(unit => !courseId || String(unit.courseId) === String(courseId));
  return getCachedQuery(`master:unit-labels:${courseId || "all"}`, async () => {
    const rows = await readComplete(count => {
      let query = requireSupabase().from("units").select("id,course_id,title", count ? { count:"exact" } : {});
      if (courseId) query = query.eq("course_id",courseId);
      return query.order("course_id").order("position").order("id");
    });
    return rows.map(row=>({id:row.id,courseId:row.course_id,title:row.title}));
  },30_000);
}

export async function getLessonLabels(ids) {
  const keys = [...new Set(ids.map(String))];
  if (!isBackendConfigured) return (await getAllLessons()).filter(lesson=>keys.includes(String(lesson.id)));
  const rows = [];
  for (let offset=0; offset<keys.length; offset+=50) {
    const chunk=keys.slice(offset,offset+50);
    rows.push(...await readComplete(count=>requireSupabase().from("lessons")
      .select("id,title",count ? {count:"exact"} : {}).in("id",chunk).order("id")));
  }
  return rows;
}

// خدمات لوحة المستر
function findUnit(unitId) {
  return lessons.find((unit) => String(unit.id) === String(unitId)) ?? null;
}

function cloneUnit(unit) {
  return { ...unit, lessons: (unit.lessons ?? []).map((lesson) => ({ ...lesson })) };
}

export async function getAllUnitsByCourseId(courseId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("units").select("*,lessons(*,lesson_media(*))").eq("course_id",courseId).order("position"));return rows.map(mapUnit);}

  return lessons.filter((unit) => String(unit.courseId) === String(courseId)).map(cloneUnit);
}

export async function getAllUnits() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("units").select("*,lessons(*,lesson_media(*))").order("position"))).map(mapUnit);}

  return lessons.map(cloneUnit);
}

export async function getUnitById(unitId) {
  if(isBackendConfigured){const row=await unwrap(requireSupabase().from("units").select("*,lessons(*,lesson_media(*))").eq("id",unitId).maybeSingle());return row?mapUnit(row):null;}

  const unit = findUnit(unitId);

  return unit ? cloneUnit(unit) : null;
}

export async function createUnit({ courseId, title }) {
  if(isBackendConfigured){return mapUnit(await unwrap(requireSupabase().from("units").insert({course_id:courseId,title}).select().single()));}

  const unit = {
    id: `unit-${uuidv4().slice(0, 8)}`,
    courseId,
    title,
    lessons: [],
  };

  lessons.push(unit);

  return cloneUnit(unit);
}

export async function updateUnit(unitId, patch) {
  if(isBackendConfigured){const m={title:"title",courseId:"course_id",order:"position",position:"position"};const row=Object.fromEntries(Object.entries(patch).filter(([k])=>m[k]).map(([k,v])=>[m[k],v]));await unwrap(requireSupabase().from("units").update(row).eq("id",unitId));return getUnitById(unitId);}

  const unit = findUnit(unitId);

  if (!unit) throw new Error("الوحدة غير موجودة.");

  Object.assign(unit, patch);

  return cloneUnit(unit);
}

export async function deleteUnit(unitId) {
  if(isBackendConfigured){const prev=await getUnitById(unitId);await unwrap(requireSupabase().from("units").delete().eq("id",unitId));return prev;}

  const index = lessons.findIndex((unit) => String(unit.id) === String(unitId));

  if (index === -1) return null;

  const [removed] = lessons.splice(index, 1);

  return cloneUnit(removed);
}

export async function deleteUnitsByCourseId(courseId) {
  if(isBackendConfigured){const prev=await getAllUnitsByCourseId(courseId);await unwrap(requireSupabase().from("units").delete().eq("course_id",courseId));return prev;}

  const removed = [];

  for (let index = lessons.length - 1; index >= 0; index -= 1) {
    if (String(lessons[index].courseId) === String(courseId)) {
      removed.push(...lessons.splice(index, 1));
    }
  }

  return removed.map(cloneUnit);
}

// تحريك وحدة لأعلى/أسفل بين وحدات نفس الكورس
export async function moveUnit(unitId, direction) {
  if(isBackendConfigured){return movePosition("units",unitId,"course_id",direction);}

  const unit = findUnit(unitId);

  if (!unit) throw new Error("الوحدة غير موجودة.");

  const siblings = lessons.filter((item) => String(item.courseId) === String(unit.courseId));
  const position = siblings.indexOf(unit);
  const target = siblings[direction === "up" ? position - 1 : position + 1];

  if (!target) return false;

  const firstIndex = lessons.indexOf(unit);
  const secondIndex = lessons.indexOf(target);

  [lessons[firstIndex], lessons[secondIndex]] = [lessons[secondIndex], lessons[firstIndex]];

  return true;
}

export async function createLesson(unitId, data) {
  if(isBackendConfigured){
    const id=await unwrap(requireSupabase().rpc('save_lesson',{
      p_lesson_id:null,p_unit_id:unitId,p_payload:data
    }));
    const row=await unwrap(requireSupabase().from('lessons').select('*,lesson_media(*)').eq('id',id).single());
    return mapLesson(row);
  }

  const unit = findUnit(unitId);

  if (!unit) throw new Error("الوحدة غير موجودة.");

  const lesson = { id: `lesson-${uuidv4().slice(0, 8)}`, ...data };

  unit.lessons.push(lesson);

  return { ...lesson };
}

export async function updateLesson(lessonId, patch) {
  if(isBackendConfigured){
    const old=await unwrap(requireSupabase().from('lessons').select('*,lesson_media(*)').eq('id',lessonId).single());
    const payload={...mapLesson(old),...patch};
    const id=await unwrap(requireSupabase().rpc('save_lesson',{
      p_lesson_id:lessonId,p_unit_id:old.unit_id,p_payload:payload
    }));
    const row=await unwrap(requireSupabase().from('lessons').select('*,lesson_media(*)').eq('id',id).single());
    return mapLesson(row);
  }

  for (const unit of lessons) {
    const lesson = unit.lessons.find((item) => String(item.id) === String(lessonId));

    if (lesson) {
      Object.assign(lesson, patch);

      return { ...lesson };
    }
  }

  throw new Error("الدرس غير موجود.");
}

export async function deleteLesson(lessonId) {
  if(isBackendConfigured){const row=await unwrap(requireSupabase().from("lessons").delete().eq("id",lessonId).select().maybeSingle());return row?mapLesson(row):null;}

  for (const unit of lessons) {
    const index = unit.lessons.findIndex((item) => String(item.id) === String(lessonId));

    if (index !== -1) {
      const [removed] = unit.lessons.splice(index, 1);

      return { ...removed };
    }
  }

  return null;
}

export async function moveLesson(lessonId, direction) {
  if(isBackendConfigured){return movePosition("lessons",lessonId,"unit_id",direction);}

  for (const unit of lessons) {
    const index = unit.lessons.findIndex((item) => String(item.id) === String(lessonId));

    if (index !== -1) {
      const target = direction === "up" ? index - 1 : index + 1;

      if (target < 0 || target >= unit.lessons.length) return false;

      [unit.lessons[index], unit.lessons[target]] = [unit.lessons[target], unit.lessons[index]];

      return true;
    }
  }

  throw new Error("الدرس غير موجود.");
}

// كل الدروس مع بيانات الكورس والوحدة (للبحث وصلاحيات الدروس)
export async function getAllLessons() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("lessons").select("*,units!inner(course_id,title)").order("position"))).map(r=>({...mapLesson(r),unitTitle:r.units?.title,courseId:r.units?.course_id}));}

  return lessons.flatMap((unit) =>
    unit.lessons.map((lesson) => ({
      ...lesson,
      courseId: unit.courseId,
      unitId: unit.id,
      unitTitle: unit.title,
    })),
  );
}

function mapLesson(r){const media=Array.isArray(r.lesson_media)?r.lesson_media[0]:r.lesson_media;return {...camelize(r),duration:r.duration_label,order:r.position,videoUrl:media?.video_url||null,materialUrl:media?.material_url||null,materialTitle:media?.material_title||null};}
function mapUnit(r){return {...camelize(r),courseId:r.course_id,lessons:(r.lessons||[]).map(mapLesson).sort((a,b)=>a.order-b.order)};}
async function movePosition(table,id,parent,direction){const db=requireSupabase();const current=await unwrap(db.from(table).select("*").eq("id",id).single());const rows=await unwrap(db.from(table).select("id,position").eq(parent,current[parent]).order("position"));const index=rows.findIndex(r=>r.id===id),other=rows[index+(direction==="up"?-1:1)];if(!other)return false;await unwrap(db.from(table).update({position:other.position}).eq("id",id));await unwrap(db.from(table).update({position:current.position}).eq("id",other.id));return true;}
export async function getLessonMedia(lessonId){if(isBackendConfigured){const rows=await unwrap(requireSupabase().rpc("get_lesson_media",{p_lesson_id:lessonId}));return rows[0]?{videoUrl:rows[0].video_url,materialUrl:rows[0].material_url,materialTitle:rows[0].material_title}:null;}const all=await getAllLessons();return all.find(l=>String(l.id)===String(lessonId))||null;}
