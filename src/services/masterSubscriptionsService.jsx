import { invalidateQueryPrefixes } from "../lib/queryCache";
import { isBackendConfigured, requireSupabase, unwrap } from "../lib/supabaseClient";
import { runAdminBulkCleanup } from "./adminBulkCleanup";
import { callOptionalAdminRpc, adminRpcPageResult, getAdminCachedRead } from "../lib/adminRpc";
import { adminOptions } from "./adminOptionsService";
import {
  approveSubscriptionRequest,
  deleteAllSubscriptionRequests,
  deleteSubscriptionRequest,
  getSubscriptionRequestById,
  getSubscriptionRequests,
  rejectSubscriptionRequest,
} from "./subscriptionService";
import {
  getEnrollmentById,
  getEnrollmentState,
  getEnrollments,
  updateEnrollment,
} from "./enrollmentService";
import { getStudents, getStudentById } from "./studentService";
import { getAllCourses, getAnyCourseById } from "./courseService";
import { getAllPaymentMethods, getAnyPaymentMethodById } from "./paymentMethodService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { matchesSearch, paginate } from "../utils/paginate";
import {
  ENROLLMENT_STATUS_LABELS,
  PLAN_LABELS,
  REQUEST_STATUS_LABELS,
  UNKNOWN_LABEL as UNKNOWN,
  getLabel,
} from "../constants/statusLabels";

const DAY_MS = 24 * 60 * 60 * 1000;

async function loadLookups() {
  const [students, courses, methods] = await Promise.all([
    getStudents({ complete: true }),
    getAllCourses({ complete: true }),
    getAllPaymentMethods(),
  ]);

  return {
    studentsById: new Map(students.map((item) => [String(item.id), item])),
    coursesById: new Map(courses.map((item) => [String(item.id), item])),
    methodsById: new Map(methods.map((item) => [String(item.id), item])),
  };
}

async function loadFilterOptions(coursesById) {
  const grades = await getGrades();

  return {
    grades: grades.map((item) => ({ id: item.id, label: item.label })),
    courses: [...coursesById.values()].map((course) => ({ id: course.id, label: course.title })),
  };
}

function matchesGradeAndCourse(row, grade, courseId) {
  return (
    (!grade || grade === "all" || String(row.gradeId) === String(grade)) &&
    (!courseId || courseId === "all" || String(row.courseId) === String(courseId))
  );
}

// ---------------------------------------------------------------------------
// الإحصائيات
// ---------------------------------------------------------------------------

async function __getMasterSubscriptionsSummary() {
  const serverSummary = await callOptionalAdminRpc("admin_subscriptions_summary");
  if (serverSummary) return serverSummary;
  const [enrollments, requests] = await Promise.all([getEnrollments(), getSubscriptionRequests()]);
  const states = enrollments.map((item) => getEnrollmentState(item));

  return {
    active: states.filter((state) => state === "active").length,
    finished: states.filter((state) => state !== "active").length,
    pendingRequests: requests.filter((request) => request.status === "pending").length,
    activeEnrollments: states.filter((state) => state === "active").length,
    totalRequests: requests.length,
    totalEnrollments: enrollments.length,
  };
}

// ---------------------------------------------------------------------------
// تبويب الاشتراكات
// ---------------------------------------------------------------------------

async function __getMasterEnrollmentsPage({
  search = "",
  grade = "all",
  courseId = "all",
  status = "all",
  page = 1,
  pageSize = 15,
} = {}) {
  const server = await callOptionalAdminRpc("admin_enrollments_page", {
      p_search: search, p_grade: String(grade), p_course_id: String(courseId),
      p_status: status, p_page: Number(page), p_size: Number(pageSize),
    });
  if (server) {
    const [grades, courses] = await Promise.all([getGrades(), adminOptions("courses", "title")]);
    const now = Date.now();
    const rows = (server.rows || []).map((row) => ({
      ...row,
      gradeLabel: getGradeLabel(row.gradeId),
      planLabel: `${getLabel(PLAN_LABELS, row.planId)}${row.grantSource === 'manual' ? ' · منح يدوي' : ''}`,
      daysLeft: row.status === "active" && row.endsAt
        ? Math.ceil((new Date(row.endsAt).getTime() - now) / DAY_MS) : null,
      statusLabel: getLabel(ENROLLMENT_STATUS_LABELS, row.status),
    }));
    return adminRpcPageResult(server, rows, {
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
      courses,
    });
  }
  const [enrollments, lookups] = await Promise.all([getEnrollments(), loadLookups()]);
  const now = Date.now();

  const rows = enrollments
    .map((enrollment) => {
      const student = lookups.studentsById.get(String(enrollment.studentId));
      const course = lookups.coursesById.get(String(enrollment.courseId));
      const state = getEnrollmentState(enrollment, now);
      const daysLeft = enrollment.endsAt
        ? Math.ceil((new Date(enrollment.endsAt).getTime() - now) / DAY_MS)
        : null;

      return {
        id: enrollment.id,
        studentId: enrollment.studentId,
        studentName: student?.name ?? UNKNOWN,
        gradeId: student?.grade ?? "",
        gradeLabel: getGradeLabel(student?.grade),
        courseId: enrollment.courseId,
        courseTitle: course?.title ?? enrollment.courseTitle ?? UNKNOWN,
        planLabel: `${getLabel(PLAN_LABELS, enrollment.planId)}${enrollment.grantSource === 'manual' ? ' · منح يدوي' : ''}`,
        startsAt: enrollment.startsAt,
        endsAt: enrollment.endsAt,
        daysLeft: state === "active" ? daysLeft : null,
        status: state,
        statusLabel: getLabel(ENROLLMENT_STATUS_LABELS, state),
      };
    })
    .filter((row) => matchesSearch([row.studentName, row.courseTitle], search))
    .filter((row) => matchesGradeAndCourse(row, grade, courseId))
    .filter((row) => status === "all" || row.status === status)
    .sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());

  return {
    ...paginate(rows, page, pageSize),
    filterOptions: await loadFilterOptions(lookups.coursesById),
  };
}

// تمديد مباشر/استثنائي: بيبدأ من آخر تاريخ نهاية (أو النهارده لو الاشتراك منتهي)
async function __extendMasterEnrollment(enrollmentId, days, { expectedEnd, operation } = {}) {
  const count = Number(days);

  if (!Number.isInteger(count) || count < 1 || count > 365) {
    throw new Error("عدد أيام التمديد لازم يكون من 1 إلى 365.");
  }
  if (isBackendConfigured) {
    if (!operation || !expectedEnd) throw Error("حدّث بيانات الاشتراك قبل التمديد.");
    await unwrap(requireSupabase().rpc("extend_enrollment_once", {
      p_enrollment_id:enrollmentId,p_days:count,p_expected_end:expectedEnd,p_operation_id:operation,
    }));
    return { ok: true };
  }

  const enrollment = await getEnrollmentById(enrollmentId);

  if (!enrollment) throw new Error("الاشتراك غير موجود.");

  if (enrollment.status === "ended") {
    throw new Error("هذا الاشتراك تم إنهاؤه ولا يمكن تمديده. الطالب يحتاج طلب اشتراك جديد.");
  }

  const currentEnd = enrollment.endsAt ? new Date(enrollment.endsAt).getTime() : 0;
  const base = Math.max(currentEnd, Date.now());

  await updateEnrollment(enrollmentId, {
    endsAt: new Date(base + count * DAY_MS).toISOString(),
    status: "active",
  });

  return { ok: true };
}

// الاشتراك بيتنهي ومش بيتحذف
async function __endMasterEnrollment(enrollmentId) {
  const enrollment = await getEnrollmentById(enrollmentId);

  if (!enrollment) throw new Error("الاشتراك غير موجود.");

  await updateEnrollment(enrollmentId, {
    status: "ended",
    endedAt: new Date().toISOString(),
  });

  return { ok: true };
}

// ---------------------------------------------------------------------------
// تبويب طلبات الاشتراك
// ---------------------------------------------------------------------------

function buildRequestRow(request, { studentsById, coursesById, methodsById }) {
  const student = studentsById.get(String(request.studentId));
  const course = coursesById.get(String(request.courseId));

  return {
    id: request.id,
    referenceNumber: request.referenceNumber,
    studentId: request.studentId,
    studentName: student?.name ?? UNKNOWN,
    studentPhone: student?.phone ?? "",
    gradeId: student?.grade ?? "",
    gradeLabel: getGradeLabel(student?.grade),
    courseId: request.courseId,
    courseTitle: course?.title ?? request.courseTitle ?? UNKNOWN,
    planLabel: getLabel(PLAN_LABELS, request.planId),
    amount: request.amount,
    transactionId: request.transactionId,
    senderPhone: request.senderPhone ?? null,
    paymentMethodName: methodsById.get(String(request.paymentMethodId))?.name ?? UNKNOWN,
    createdAt: request.createdAt,
    reviewedAt: request.reviewedAt ?? null,
    status: request.status,
    statusLabel: getLabel(REQUEST_STATUS_LABELS, request.status),
  };
}

async function __getMasterSubscriptionRequestsPage({
  search = "",
  grade = "all",
  courseId = "all",
  status = "all",
  page = 1,
  pageSize = 15,
} = {}) {
  const server = await callOptionalAdminRpc("admin_subscription_requests_page", {
      p_search: search, p_grade: String(grade), p_course_id: String(courseId),
      p_status: status, p_page: Number(page), p_size: Number(pageSize),
    });
  if (server) {
    const [grades, courses] = await Promise.all([getGrades(), adminOptions("courses", "title")]);
    const rows = (server.rows || []).map((row) => ({
      ...row,
      gradeLabel: getGradeLabel(row.gradeId),
      planLabel: getLabel(PLAN_LABELS, row.planId),
      statusLabel: getLabel(REQUEST_STATUS_LABELS, row.status),
    }));
    return adminRpcPageResult(server, rows, {
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
      courses,
    });
  }
  const [requests, lookups] = await Promise.all([getSubscriptionRequests(), loadLookups()]);

  const rows = requests
    .map((request) => buildRequestRow(request, lookups))
    .filter((row) =>
      matchesSearch([row.studentName, row.referenceNumber, row.transactionId], search),
    )
    .filter((row) => matchesGradeAndCourse(row, grade, courseId))
    .filter((row) => status === "all" || row.status === status)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    ...paginate(rows, page, pageSize),
    filterOptions: await loadFilterOptions(lookups.coursesById),
  };
}

export async function getMasterSubscriptionRequestDetails(requestId) {
  const request = await getSubscriptionRequestById(requestId);
  if (!request) throw new Error("الطلب غير موجود.");
  const [student, course, method] = await Promise.all([
    getStudentById(request.studentId),
    request.courseId ? getAnyCourseById(request.courseId) : null,
    request.paymentMethodId ? getAnyPaymentMethodById(request.paymentMethodId) : null,
  ]);
  const lookups = {
    studentsById: new Map([[String(request.studentId), student]]),
    coursesById: new Map([[String(request.courseId), course]]),
    methodsById: new Map([[String(request.paymentMethodId), method]]),
  };

  return {
    ...buildRequestRow(request, lookups),
    studentEmail: student?.email ?? "",
  };
}

// القبول بيفعّل الاشتراك تلقائيًا (جوه approveSubscriptionRequest)
async function __approveMasterSubscriptionRequest(requestId) {
  await approveSubscriptionRequest(requestId);

  return { ok: true };
}

async function __rejectMasterSubscriptionRequest(requestId) {
  await rejectSubscriptionRequest(requestId);

  return { ok: true };
}

async function __deleteMasterSubscriptionRequest(requestId) {
  if (!(await deleteSubscriptionRequest(requestId))) throw new Error("الطلب غير موجود.");

  return { ok: true };
}

// بيحذف الطلبات فقط: الاشتراكات الفعلية بتفضل زي ما هي
async function __deleteAllMasterSubscriptionRequests(onProgress) {
  if (isBackendConfigured) return { deletedRequests: (await runAdminBulkCleanup("subscriptions", onProgress)).removed };
  return { deletedRequests: await deleteAllSubscriptionRequests() };
}


// Refresh student-facing cached projections after admin RPCs.
export async function approveMasterSubscriptionRequest(...args) {
  const result = await __approveMasterSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}
export async function rejectMasterSubscriptionRequest(...args) {
  const result = await __rejectMasterSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}
export async function endMasterEnrollment(...args) {
  const result = await __endMasterEnrollment(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}
export async function extendMasterEnrollment(...args) {
  const result = await __extendMasterEnrollment(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}
export async function deleteMasterSubscriptionRequest(...args) {
  const result = await __deleteMasterSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}
export async function deleteAllMasterSubscriptionRequests(...args) {
  const result = await __deleteAllMasterSubscriptionRequests(...args);
  invalidateQueryPrefixes(["student:enrollments:", "student:subscription-requests:"]);
  return result;
}


// Cache by authenticated admin and exact filter set; invalidated on writes.
export function getMasterSubscriptionsSummary() {
  return getAdminCachedRead("getMasterSubscriptionsSummary", () => __getMasterSubscriptionsSummary());
}
export function getMasterEnrollmentsPage(filters = {}) {
  return getAdminCachedRead(`getMasterEnrollmentsPage:${JSON.stringify(filters)}`, () => __getMasterEnrollmentsPage(filters));
}
export function getMasterSubscriptionRequestsPage(filters = {}) {
  return getAdminCachedRead(`getMasterSubscriptionRequestsPage:${JSON.stringify(filters)}`, () => __getMasterSubscriptionRequestsPage(filters));
}
