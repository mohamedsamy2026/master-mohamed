import {
  getAllLessonAccess,
  getLessonAccessById,
  grantLessonAccess,
  hasLessonAccess,
  revokeLessonAccess,
} from "./lessonAccessService";
import { getAllLessons } from "./lessonService";
import { getAllCourses } from "./courseService";
import { getStudents } from "./studentService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { matchesSearch, paginate } from "../utils/paginate";
import { UNKNOWN_LABEL as UNKNOWN } from "../constants/statusLabels";
import { isBackendConfigured, requireSupabase, unwrap } from "../lib/supabaseClient";
import { readComplete } from "../lib/completeRead";
import { adminRpcPageResult, getAdminCachedRead } from "../lib/adminRpc";
import { adminOptions } from "./adminOptionsService";

export async function getMasterLessonAccessSummary() {
  if (isBackendConfigured) return unwrap(requireSupabase().rpc("admin_lesson_access_summary"));
  const access = await getAllLessonAccess();

  return {
    total: access.length,
    studentsCount: new Set(access.map((item) => String(item.studentId))).size,
    lessonsCount: new Set(access.map((item) => String(item.lessonId))).size,
  };
}

export async function getMasterLessonAccessPage({
  search = "",
  courseId = "all",
  grade = "all",
  page = 1,
  pageSize = 15,
} = {}) {
  if (isBackendConfigured) {
    const result = await unwrap(requireSupabase().rpc("admin_lesson_access_page", {
      p_search: search, p_course_id: courseId === "all" ? null : courseId,
      p_grade: grade === "all" ? null : grade, p_page: page, p_size: pageSize,
    }));
    return adminRpcPageResult(result, result.rows.map(row => ({ ...row, gradeLabel: getGradeLabel(row.gradeId) })));
  }
  const [access, students, courses, lessons, grades] = await Promise.all([
    getAllLessonAccess(),
    getStudents(),
    getAllCourses(),
    getAllLessons(),
    getGrades(),
  ]);

  const studentsById = new Map(students.map((item) => [String(item.id), item]));
  const coursesById = new Map(courses.map((item) => [String(item.id), item]));
  const lessonsById = new Map(lessons.map((item) => [String(item.id), item]));

  const rows = access
    .map((item) => {
      const student = studentsById.get(String(item.studentId));
      const lesson = lessonsById.get(String(item.lessonId));

      return {
        id: item.id,
        studentId: item.studentId,
        studentName: student?.name ?? UNKNOWN,
        gradeId: student?.grade ?? "",
        gradeLabel: getGradeLabel(student?.grade),
        courseId: item.courseId,
        courseTitle: coursesById.get(String(item.courseId))?.title ?? UNKNOWN,
        lessonTitle: lesson?.title ?? "درس محذوف",
        unitTitle: lesson?.unitTitle ?? "",
        createdAt: item.createdAt,
      };
    })
    .filter((row) => matchesSearch([row.studentName, row.lessonTitle], search))
    .filter((row) => courseId === "all" || String(row.courseId) === String(courseId))
    .filter((row) => grade === "all" || String(row.gradeId) === String(grade))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    ...paginate(rows, page, pageSize),
    filterOptions: {
      courses: courses.map((course) => ({ id: course.id, label: course.title })),
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
    },
  };
}

// خيارات نموذج منح الصلاحية: الطلاب + الكورسات ودروس كل كورس
export async function getMasterLessonAccessOptions() {
  const [courses, grades] = await Promise.all([
    isBackendConfigured ? adminOptions("courses", "title") : getAllCourses().then(rows => rows.map(row => ({ id: row.id, label: row.title }))),
    getGrades(),
  ]);
  return { courses, grades };
}

export async function getGrantableLessons(courseId) {
  if (!courseId) return [];
  if (!isBackendConfigured) {
    return (await getAllLessons()).filter(row => row.courseId === courseId)
      .map(row => ({ id: row.id, label: row.title, unitTitle: row.unitTitle }));
  }
  return getAdminCachedRead(`grantable-lessons:${courseId}`, async () => {
    const db = requireSupabase();
    const rows = await readComplete(count => db.from("lessons")
      .select("id,title,units!inner(title,course_id)", count ? { count: "exact" } : {})
      .eq("units.course_id", courseId).order("unit_id").order("position").order("id"));
    return rows.map(row => ({ id: row.id, label: row.title, unitTitle: row.units.title }));
  });
}

// منح درس أو أكتر: بيمنع التكرار ويرجّع كام اتمنح وكام كان موجود أصلًا
export async function grantMasterLessonAccess({ studentId, courseId, lessonIds }) {
  if (!studentId) throw new Error("اختر الطالب.");
  if (!courseId) throw new Error("اختر الكورس.");
  if (!Array.isArray(lessonIds) || lessonIds.length === 0)
    throw new Error("اختر درسًا واحدًا على الأقل.");

  const uniqueIds = [...new Set(lessonIds)];
  if (isBackendConfigured) {
    const granted = await unwrap(requireSupabase().rpc("grant_lesson_access", {
      p_student_id: studentId, p_lesson_ids: uniqueIds,
    }));
    return { granted, skipped: uniqueIds.length - granted };
  }
  let granted = 0;
  let skipped = 0;

  for (const lessonId of uniqueIds) {
    if (await hasLessonAccess(studentId, courseId, lessonId)) {
      skipped += 1;
    } else {
      await grantLessonAccess({ studentId, courseId, lessonId });
      granted += 1;
    }
  }

  return { granted, skipped };
}

export async function revokeMasterLessonAccess(accessId) {
  if (!(await getLessonAccessById(accessId))) throw new Error("الصلاحية غير موجودة.");

  await revokeLessonAccess(accessId);

  return { ok: true };
}
