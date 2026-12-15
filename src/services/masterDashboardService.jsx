import { getCachedQuery, getCachedQuerySnapshot, invalidateQueryPrefixes } from "../lib/queryCache";
import {isBackendConfigured,requireSupabase,unwrap} from '../lib/supabaseClient';
import { getStudents } from "./studentService";
import { getAllCourses } from "./courseService";
import { getExams } from "./examService";
import { getResults } from "./resultService";
import { getEnrollments, isEnrollmentActive } from "./enrollmentService";
import { getSubscriptionRequests } from "./subscriptionService";
import { getBookPurchaseRequests } from "./bookPurchaseService";

import { getGradeLabel } from "../utils/gradeUtils";
import { UNKNOWN_LABEL as UNKNOWN } from "../constants/statusLabels";

function toTime(value) {
  return new Date(value).getTime();
}

function getResultPercentage(result) {
  if (!result || Number(result.total) <= 0) {
    return 0;
  }

  return Math.round((Number(result.score) / Number(result.total)) * 100);
}

// يحوّل المصفوفة لـ Map عشان نتجنب find جوه map
function indexById(items) {
  return new Map(items.map((item) => [String(item.id), item]));
}

async function loadMasterDashboardSummary() {
  if(isBackendConfigured){
    const {
      studentsCount, coursesCount, activeEnrollmentsCount, pendingSubscriptionsCount,
      pendingBooksCount, manualReviewCount, latest, subscriptions, books,
    } = await unwrap(requireSupabase().rpc("admin_dashboard_refresh"));
    const name = row => row.student_name ?? UNKNOWN;
    const latestResults = latest.slice(0, 3).map(r => ({ id: r.id, studentName: name(r),
      gradeLabel: getGradeLabel(r.student_grade),
      examTitle: r.exam_title || UNKNOWN, sectionTitle: '', courseTitle: r.course_title || UNKNOWN,
      score: r.score, total: r.total, percentage: getResultPercentage(r), submittedAt: r.submitted_at,
    }));
    const activities = [
      ...latest.map(r => ({ id: `result-${r.id}`, date: r.submitted_at, text: `تم تسجيل نتيجة جديدة للطالب ${name(r)}`, meta: r.exam_title })),
      ...subscriptions.map(r => ({ id: `subscription-${r.id}`, date: r.created_at, text: `تم إنشاء طلب اشتراك للطالب ${name(r)}`, meta: r.course_title })),
      ...books.map(r => ({ id: `book-${r.id}`, date: r.created_at, text: `تم إنشاء طلب شراء كتاب للطالب ${name(r)}`, meta: r.reference_number || r.transaction_id })),
    ].sort((a, b) => toTime(b.date) - toTime(a.date)).slice(0, 5);
    return {stats:{studentsCount,coursesCount,activeEnrollmentsCount},
      needsAction:{pendingSubscriptionsCount,pendingBooksCount,manualReviewCount,
        totalCount:pendingSubscriptionsCount+pendingBooksCount+manualReviewCount},latestResults,activities};
  }
  const [
    students,
    courses,
    exams,
    results,
    enrollments,
    subscriptionRequests,
    bookPurchaseRequests,
  ] = await Promise.all([
    getStudents(),
    getAllCourses(),
    getExams(),
    getResults(),
    getEnrollments(),
    getSubscriptionRequests(),
    getBookPurchaseRequests(),
  ]);

  const studentsById = indexById(students);
  const coursesById = indexById(courses);
  const examsById = indexById(exams);

  const studentName = (id) => studentsById.get(String(id))?.name ?? UNKNOWN;
  const courseTitle = (id) => coursesById.get(String(id))?.title ?? UNKNOWN;
  const examTitle = (id) => examsById.get(String(id))?.title ?? UNKNOWN;

  // ---------- Stats ----------
  const activeEnrollmentsCount = enrollments.filter((enrollment) =>
    isEnrollmentActive(enrollment),
  ).length;

  const pendingSubscriptionsCount = subscriptionRequests.filter(
    (request) => request.status === "pending",
  ).length;

  const pendingBooksCount = bookPurchaseRequests.filter(
    (request) => request.status === "pending",
  ).length;

  // هتشتغل تلقائيًا لما نضيف status خاص بالتصحيح في الداتا لاحقًا.
  const manualReviewCount = results.filter(
    (result) => result.needsManualGrading === true || result.status === "needs_review",
  ).length;

  // ---------- Latest Results ----------
  const latestResults = [...results]
    .sort((a, b) => toTime(b.submittedAt) - toTime(a.submittedAt))
    .slice(0, 3)
    .map((result) => {
      const student = studentsById.get(String(result.studentId));
      const exam = examsById.get(String(result.examId));

      return {
        id: result.id,
        studentName: student?.name ?? UNKNOWN,
        gradeLabel: getGradeLabel(student?.grade),
        examTitle: exam?.title ?? result.title ?? UNKNOWN,
        sectionTitle: exam?.sectionTitle ?? "",
        courseTitle: courseTitle(exam?.courseId),
        score: result.score,
        total: result.total,
        percentage: getResultPercentage(result),
        submittedAt: result.submittedAt,
      };
    });

  // ---------- Latest Activities ----------
  const activities = [
    ...results.map((result) => ({
      id: `result-${result.id}`,
      date: result.submittedAt,
      text: `تم تسجيل نتيجة جديدة للطالب ${studentName(result.studentId)}`,
      meta: examTitle(result.examId),
    })),

    ...subscriptionRequests.map((request) => ({
      id: `subscription-${request.id}`,
      date: request.createdAt,
      text: `تم إنشاء طلب اشتراك للطالب ${studentName(request.studentId)}`,
      meta: courseTitle(request.courseId),
    })),

    ...bookPurchaseRequests.map((request) => ({
      id: `book-${request.id}`,
      date: request.createdAt,
      text: `تم إنشاء طلب شراء كتاب للطالب ${studentName(request.studentId)}`,
      meta: request.referenceNumber ?? request.transactionId ?? "طلب شراء كتاب",
    })),
  ]
    .filter((item) => item.date)
    .sort((a, b) => toTime(b.date) - toTime(a.date))
    .slice(0, 5);

  return {
    stats: {
      studentsCount: students.length,
      coursesCount: courses.length,
      activeEnrollmentsCount,
    },
    needsAction: {
      pendingSubscriptionsCount,
      pendingBooksCount,
      manualReviewCount,
      totalCount: pendingSubscriptionsCount + pendingBooksCount + manualReviewCount,
    },
    latestResults,
    activities,
  };
}

// Reuse the latest home summary when navigating between admin sections.
// Each admin's cache key is separate; AuthProvider clears the cache on sign-out.
const DASHBOARD_PREFIX = "master:dashboard:";
const DASHBOARD_TTL_MS = 45_000;

export function getCachedMasterDashboardSummary(adminId) {
  if (!adminId) return null;
  return getCachedQuerySnapshot(`${DASHBOARD_PREFIX}${adminId}`) ?? null;
}

export function invalidateMasterDashboardSummary() {
  invalidateQueryPrefixes(DASHBOARD_PREFIX);
}

export async function getMasterDashboardSummary(adminId) {
  // Without a verified account key, never cache an admin-only result.
  if (!adminId) return loadMasterDashboardSummary();
  return getCachedQuery(
    `${DASHBOARD_PREFIX}${adminId}`,
    loadMasterDashboardSummary,
    DASHBOARD_TTL_MS,
  );
}
