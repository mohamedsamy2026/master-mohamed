/** Student-facing wording always reflects the student's recorded attempt. */
export function getStudentExamAction(examId, studentResults) {
  if (!examId) return null;

  // A failed lookup must never invite the student to retake an already-submitted exam.
  if (!Array.isArray(studentResults)) {
    return {
      to: "/dashboard-student/exams",
      label: "الذهاب للاختبارات",
      status: "يتعذر التحقق من حالة الاختبار حاليًا",
    };
  }

  const submitted = studentResults.find((attempt) => String(attempt.examId) === String(examId));
  if (submitted) {
    return {
      to: `/exam-result/${examId}`,
      label: "عرض النتيجة",
      status: submitted.status === "needs_review" ? "قيد التصحيح" : "تم أداء الاختبار",
    };
  }

  return {
    to: `/dashboard-student/exams/${examId}`,
    label: "بدء الاختبار",
    status: "",
  };
}
