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

export async function getMasterDashboardSummary() {
  if(isBackendConfigured){
    const db=requireSupabase(),count=async(table,modify=q=>q)=>{
      const {count,error}=await modify(db.from(table).select('id',{head:true,count:'exact'}));
      if(error)throw error;return count||0;
    };
    const [studentsCount,coursesCount,activeEnrollmentsCount,pendingSubscriptionsCount,
      pendingBooksCount,manualReviewCount,latest,subscriptions,books]=await Promise.all([
      count('profiles',q=>q.eq('role','student')),count('courses'),
      count('enrollments',q=>q.eq('status','active').gt('ends_at',new Date().toISOString())),
      count('subscription_requests',q=>q.eq('status','pending')),
      count('book_purchase_requests',q=>q.eq('status','pending')),
      count('exam_attempts',q=>q.eq('status','needs_review')),
      unwrap(db.from('exam_attempts').select('id,student_id,exam_id,exam_title,course_title,score,total,submitted_at').order('submitted_at',{ascending:false}).limit(5)),
      unwrap(db.from('subscription_requests').select('id,student_id,course_id,course_title,created_at').order('created_at',{ascending:false}).limit(5)),
      unwrap(db.from('book_purchase_requests').select('id,student_id,reference_number,transaction_id,created_at').order('created_at',{ascending:false}).limit(5)),
    ]);
    const studentIds=[...new Set([...latest,...subscriptions,...books].map(x=>x.student_id).filter(Boolean))];
    const students=studentIds.length?await unwrap(db.from('profiles').select('id,name,grade_id').in('id',studentIds)):[];
    const studentById=new Map(students.map(s=>[s.id,s]));
    const name=id=>studentById.get(id)?.name??UNKNOWN;
    const latestResults=latest.slice(0,3).map(r=>({id:r.id,studentName:name(r.student_id),
      gradeLabel:getGradeLabel(studentById.get(r.student_id)?.grade_id),
      examTitle:r.exam_title||UNKNOWN,sectionTitle:'',courseTitle:r.course_title||UNKNOWN,
      score:r.score,total:r.total,percentage:getResultPercentage(r),submittedAt:r.submitted_at}));
    const activities=[
      ...latest.map(r=>({id:`result-${r.id}`,date:r.submitted_at,text:`تم تسجيل نتيجة جديدة للطالب ${name(r.student_id)}`,meta:r.exam_title})),
      ...subscriptions.map(r=>({id:`subscription-${r.id}`,date:r.created_at,text:`تم إنشاء طلب اشتراك للطالب ${name(r.student_id)}`,meta:r.course_title})),
      ...books.map(r=>({id:`book-${r.id}`,date:r.created_at,text:`تم إنشاء طلب شراء كتاب للطالب ${name(r.student_id)}`,meta:r.reference_number||r.transaction_id}))
    ].sort((a,b)=>toTime(b.date)-toTime(a.date)).slice(0,5);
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
