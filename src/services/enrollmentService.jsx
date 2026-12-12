import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { v4 as uuidv4 } from "uuid";

import enrollments from "../data/enrollments";

export async function getEnrollments() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("enrollments").select("*"))).map(mapEnrollment);}

  return [...enrollments];
}

export async function getEnrollmentsByStudentId(studentId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("enrollments").select("*").eq("student_id",studentId))).map(mapEnrollment);}

  return enrollments.filter((enrollment) => String(enrollment.studentId) === String(studentId));
}

// المصدر الوحيد لتعريف "الاشتراك النشط": الحالة active ولم ينتهِ تاريخه.
// أي مكان يحتاج يعرف هل الاشتراك نشط يستخدم هذه الدالة بدل فحص status بنفسه.
export function isEnrollmentActive(enrollment, now = Date.now()) {
  if (!enrollment || enrollment.status !== "active") return false;
  if (!enrollment.endsAt) return true;

  const end = new Date(enrollment.endsAt).getTime();

  return Number.isFinite(end) && end > now;
}

export async function isStudentEnrolled(studentId, courseId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("enrollments").select("*").eq("student_id",studentId).eq("course_id",courseId).eq("status","active").gt("ends_at",new Date().toISOString()).limit(1));return rows.length>0;}

  return enrollments.some(
    (enrollment) =>
      String(enrollment.studentId) === String(studentId) &&
      String(enrollment.courseId) === String(courseId) &&
      isEnrollmentActive(enrollment),
  );
}

// يُستخدم عند قبول طلب اشتراك من لوحة المستر.
// التجديد يمدّ السجل القائم (status = active) حتى لو انتهى تاريخه، فلا يتكرر السجل.
export async function createEnrollment({

  studentId,
  courseId,
  planId = null,
  startsAt = new Date().toISOString(),
  endsAt = null,
  sourceRequestId = null,
}) {
  if(isBackendConfigured)throw Error("إنشاء الاشتراك يجب أن يتم بقبول الطلب عبر RPC، وليس من المتصفح");
  const existing = enrollments.find(
    (enrollment) =>
      String(enrollment.studentId) === String(studentId) &&
      String(enrollment.courseId) === String(courseId) &&
      enrollment.status === "active",
  );

  // تجديد اشتراك قائم: نمد تاريخ الانتهاء فقط
  if (existing) {
    const currentEnd = existing.endsAt ? new Date(existing.endsAt).getTime() : 0;
    const newEnd = endsAt ? new Date(endsAt).getTime() : 0;

    if (newEnd > currentEnd) {
      existing.endsAt = endsAt;
    }

    existing.planId = planId ?? existing.planId;

    return existing;
  }

  const newEnrollment = {
    id: `enrollment-${uuidv4()}`,
    studentId,
    courseId,
    planId,
    status: "active",
    startsAt,
    endsAt,
    sourceRequestId,
  };

  enrollments.push(newEnrollment);

  return newEnrollment;
}

export async function deleteEnrollmentsByStudentId(studentId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("enrollments").delete().eq("student_id",studentId).select("id"))).length;}

  let deletedCount = 0;
  for (let index = enrollments.length - 1; index >= 0; index -= 1) {
    if (String(enrollments[index].studentId) === String(studentId)) {
      enrollments.splice(index, 1);
      deletedCount += 1;
    }
  }
  return deletedCount;
}

// حالة الاشتراك الفعلية: active / expired (انتهى تاريخه) / ended (أنهاه المستر)
export function getEnrollmentState(enrollment, now = Date.now()) {
  if (enrollment.status === "ended") return "ended";

  return isEnrollmentActive(enrollment, now) ? "active" : "expired";
}

export async function getEnrollmentById(enrollmentId) {
  if(isBackendConfigured){const row=await unwrap(requireSupabase().from("enrollments").select("*").eq("id",enrollmentId).maybeSingle());return row?mapEnrollment(row):null;}

  const enrollment = enrollments.find((item) => String(item.id) === String(enrollmentId));

  return enrollment ? { ...enrollment } : null;
}

export async function updateEnrollment(enrollmentId, patch) {
  if(isBackendConfigured){if(patch.status==="ended"){await unwrap(requireSupabase().rpc("end_enrollment",{p_enrollment_id:enrollmentId}));return getEnrollmentById(enrollmentId);}if(patch.endsAt){const old=await getEnrollmentById(enrollmentId);if(!old)throw Error("الاشتراك غير موجود.");const base=Math.max(Date.now(),old.endsAt?new Date(old.endsAt).getTime():0);const target=new Date(patch.endsAt).getTime();const days=Math.ceil((target-base)/86400000);if(!Number.isFinite(days)||days<1||days>365)throw Error("عدد أيام التمديد لازم يكون من 1 إلى 365.");await unwrap(requireSupabase().rpc("extend_enrollment",{p_enrollment_id:enrollmentId,p_days:days}));return getEnrollmentById(enrollmentId);}throw Error("تعديل الاشتراك غير مدعوم إلا بالمد أو الإنهاء عبر السيرفر");}

  const enrollment = enrollments.find((item) => String(item.id) === String(enrollmentId));

  if (!enrollment) throw new Error("الاشتراك غير موجود.");

  Object.assign(enrollment, patch);

  return { ...enrollment };
}

export async function deleteEnrollmentsByCourseId(courseId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("enrollments").delete().eq("course_id",courseId).select("id"))).length;}

  let count = 0;

  for (let index = enrollments.length - 1; index >= 0; index -= 1) {
    if (String(enrollments[index].courseId) === String(courseId)) {
      enrollments.splice(index, 1);
      count += 1;
    }
  }

  return count;
}

function mapEnrollment(r){return {...camelize(r),planId:r.plan_key};}