import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import { adminOptions } from "./adminOptionsService";
import { adminRpcPageResult, getAdminCachedRead } from "../lib/adminRpc";
import {
  deleteAllResults,
  deleteResult,
  getResultById,
  getResults,
  updateResult,
} from "./resultService";
import { getStudentById, getStudents } from "./studentService";
import { getAllCourses } from "./courseService";
import { getAnyExamById, getExams } from "./examService";
import { getQuestionsByExamId } from "./questionService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { formatDateTime } from "../utils/formatters";
import { csvSafeCell } from "../utils/csvSafe";
import { matchesSearch, paginate } from "../utils/paginate";
import {
  QUESTION_TYPE_LABELS,
  RESULT_STATUS_LABELS,
  UNKNOWN_LABEL as UNKNOWN,
  getLabel,
} from "../constants/statusLabels";

function percentOf(score, total) {
  if (!Number(total)) return 0;

  return Math.round((Number(score) / Number(total)) * 100);
}

function isSameLocalDay(value, now = new Date()) {
  const date = new Date(value);

  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

async function loadLookups() {
  const [students, exams, courses] = await Promise.all([
    getStudents(),
    getExams(),
    getAllCourses(),
  ]);

  return {
    studentsById: new Map(students.map((item) => [String(item.id), item])),
    examsById: new Map(exams.map((item) => [String(item.id), item])),
    coursesById: new Map(courses.map((item) => [String(item.id), item])),
  };
}

function buildRow(result, { studentsById, examsById, coursesById }) {
  const student = studentsById.get(String(result.studentId));
  const exam = examsById.get(String(result.examId));
  const course = coursesById.get(String(exam?.courseId));
  const status = result.status ?? "graded";

  return {
    id: result.id,
    studentId: result.studentId,
    studentName: student?.name ?? UNKNOWN,
    gradeId: student?.grade ?? "",
    gradeLabel: getGradeLabel(student?.grade),
    examId: result.examId,
    examTitle: exam?.title ?? result.title ?? UNKNOWN,
    courseId: exam?.courseId ?? "",
    courseTitle: course?.title ?? UNKNOWN,
    score: result.score,
    total: result.total,
    percentage: percentOf(result.score, result.total),
    submittedAt: result.submittedAt,
    status,
    statusLabel: getLabel(RESULT_STATUS_LABELS, status),
  };
}

function applyFilters(rows, { search, studentId, courseId, examId, grade, status }) {
  return rows
    .filter((row) => matchesSearch([row.studentName, row.examTitle], search))
    .filter(
      (row) => !studentId || studentId === "all" || String(row.studentId) === String(studentId),
    )
    .filter((row) => !courseId || courseId === "all" || String(row.courseId) === String(courseId))
    .filter((row) => !examId || examId === "all" || String(row.examId) === String(examId))
    .filter((row) => !grade || grade === "all" || String(row.gradeId) === String(grade))
    .filter((row) => !status || status === "all" || row.status === status)
    .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
}

// ---------------------------------------------------------------------------
// القائمة والإحصائيات
// ---------------------------------------------------------------------------

export async function getMasterResultsSummary() {
  if(isBackendConfigured){
    const db=requireSupabase();
    const count=async filter=>{const {count,error}=await filter(db.from('exam_attempts').select('id',{count:'exact',head:true}));if(error)throw error;return count||0;};
    const since=new Date();since.setHours(0,0,0,0);
    const [total,needsGrading,graded,today]=await Promise.all([
      count(q=>q),count(q=>q.eq('status','needs_review')),
      count(q=>q.eq('status','graded')),count(q=>q.gte('submitted_at',since.toISOString()))
    ]);
    return {total,needsGrading,graded,today};
  }
  const results = await getResults();

  return {
    total: results.length,
    needsGrading: results.filter((item) => item.status === "needs_review").length,
    graded: results.filter((item) => (item.status ?? "graded") === "graded").length,
    today: results.filter((item) => isSameLocalDay(item.submittedAt)).length,
  };
}

export async function getMasterResultsPage(filters = {}) {
  const { page = 1, pageSize = 15 } = filters;
  if(isBackendConfigured){
    const db=requireSupabase();
    const data = await unwrap(db.rpc('admin_results_page',{
        p_search:filters.search||'',p_student:String(filters.studentId||'all'),
        p_course:String(filters.courseId||'all'),p_exam:String(filters.examId||'all'),
        p_grade:String(filters.grade||'all'),p_status:String(filters.status||'all'),
        p_page:Number(page),p_size:Number(pageSize)
    }));
    return adminRpcPageResult(data, data.rows.map(row => ({
      ...row, gradeLabel: getGradeLabel(row.gradeId),
      percentage: percentOf(row.score, row.total), statusLabel: getLabel(RESULT_STATUS_LABELS, row.status),
    })));
  }
  const [results, lookups, grades] = await Promise.all([getResults(), loadLookups(), getGrades()]);

  const allRows = results.map((result) => buildRow(result, lookups));
  const rows = applyFilters(allRows, filters);

  const studentIds = [...new Set(allRows.map((row) => String(row.studentId)))];

  return {
    ...paginate(rows, page, pageSize),
    filterOptions: {
      students: studentIds.map((id) => ({
        id,
        label: lookups.studentsById.get(id)?.name ?? UNKNOWN,
      })),
      courses: [...lookups.coursesById.values()].map((course) => ({
        id: course.id,
        label: course.title,
      })),
      exams: [...lookups.examsById.values()].map((exam) => ({ id: exam.id, label: exam.title })),
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
    },
  };
}

// ---------------------------------------------------------------------------
// تصدير CSV
// ---------------------------------------------------------------------------

// Export must fetch every matching row (Supabase default row limit is not an
// export limit). Use the existing admin-only paged RPC; detect concurrent
// changes instead of silently returning a partial or duplicated report.
async function loadAllExportRows(filters) {
  if (!isBackendConfigured) {
    const [results, lookups] = await Promise.all([getResults(), loadLookups()]);
    return applyFilters(results.map((result) => buildRow(result, lookups)), filters);
  }
  const db = requireSupabase();
  const pageSize = 100;
  let expectedTotal = null;
  const ids = new Set();
  const output = [];
  let currentPage = 1;
  while (true) {
    const page = await unwrap(db.rpc("admin_results_page", {
      p_search: filters.search || "", p_student: String(filters.studentId || "all"),
      p_course: String(filters.courseId || "all"), p_exam: String(filters.examId || "all"),
      p_grade: String(filters.grade || "all"), p_status: String(filters.status || "all"),
      p_page: currentPage, p_size: pageSize,
    }));
    if (!page || !Array.isArray(page.rows)) throw new Error("تعذر إكمال تصدير النتائج.");
    if (expectedTotal === null) expectedTotal = Number(page.total) || 0;
    if (Number(page.total) !== expectedTotal || Number(page.page) !== currentPage) {
      throw new Error("تغيرت النتائج أثناء التصدير. أعد التصدير للحصول على ملف كامل.");
    }
    for (const row of page.rows) {
      if (ids.has(String(row.id))) {
        throw new Error("تغير ترتيب النتائج أثناء التصدير. أعد المحاولة.");
      }
      ids.add(String(row.id));
      output.push({
        ...row,
        gradeLabel: getGradeLabel(row.gradeId),
        percentage: percentOf(row.score, row.total),
        statusLabel: getLabel(RESULT_STATUS_LABELS, row.status),
      });
    }
    if (currentPage >= Number(page.pageCount)) break;
    currentPage += 1;
    if (currentPage > 1_000_000) throw new Error("عدد صفحات النتائج غير متوقع.");
  }
  if (output.length !== expectedTotal) {
    throw new Error("لم تكتمل جميع صفحات النتائج. أعد التصدير.");
  }
  return output;
}

export async function exportMasterResultsCsv(filters = {}) {
  const rows = await loadAllExportRows(filters);
  const header = [
    "الطالب", "الصف", "الامتحان", "الكورس", "الدرجة", "الإجمالي",
    "النسبة", "حالة التصحيح", "التاريخ",
  ];
  const lines = rows.map((row) => [
    row.studentName, row.gradeLabel, row.examTitle, row.courseTitle,
    row.score, row.total, `${row.percentage}%`, row.statusLabel,
    formatDateTime(row.submittedAt),
  ].map((value, index) => csvSafeCell(value, { numeric: index === 4 || index === 5 })).join(","));
  return {
    filename: `results-${new Date().toISOString().slice(0, 10)}.csv`,
    content: [header.map((value) => csvSafeCell(value)).join(","), ...lines].join("\r\n"),
    count: rows.length,
  };
}

// ---------------------------------------------------------------------------
// تفاصيل النتيجة والتصحيح اليدوي
// ---------------------------------------------------------------------------

function answerLabel(question, answer) {
  if (answer === undefined || answer === null || answer === "") return "";

  if (question.type === "multiple-choice") {
    return question.options?.[Number(answer)] ?? String(answer);
  }

  if (question.type === "true-false") {
    return String(answer) === "true" ? "صح" : "خطأ";
  }

  return String(answer);
}

function correctLabel(question) {
  if (question.type === "multiple-choice") return question.options?.[question.correctAnswer] ?? "";
  if (question.type === "true-false") return question.correctAnswer === true ? "صح" : "خطأ";

  return "";
}

export async function getMasterResultDetails(resultId, { page = 1, pageSize = 5 } = {}) {
  const { result, lookups, questions } = await getAdminCachedRead(`result-details:${resultId}`, async () => {
    const result = await getResultById(resultId);
    if (!result) throw new Error("النتيجة غير موجودة.");
    const [lookups, questions] = await Promise.all([
      isBackendConfigured ? loadResultReferences(result) : loadLookups(),
      getQuestionsByExamId(result.examId),
    ]);
    return { result, lookups, questions };
  }, 20_000);
  const row = buildRow(result, lookups);
  const answers = result.answers ?? {};
  const essayScores = result.essayScores ?? {};
  const hasAnswers = result.answers !== undefined;

  const questionRows = questions.map((question, index) => {
    const isEssay = question.type === "essay";
    const answer = answers[question.id];
    const isAnswered = answer !== undefined && answer !== null && answer !== "";
    const isCorrect = !isEssay && isAnswered && String(answer) === String(question.correctAnswer);

    return {
      id: question.id,
      number: index + 1,
      type: question.type,
      typeLabel: getLabel(QUESTION_TYPE_LABELS, question.type),
      text: question.question,
      isEssay,
      maxScore: Number(question.score) || 0,
      isAnswered,
      studentAnswer: answerLabel(question, answer),
      correctAnswer: correctLabel(question),
      isCorrect,
      earnedScore: isEssay
        ? (essayScores[question.id] ?? null)
        : isCorrect
          ? Number(question.score) || 0
          : 0,
    };
  });

  // Sort only the admin review UI: keep original exam numbers and order for students.
  questionRows.sort((left, right) => Number(right.isEssay) - Number(left.isEssay));
  const essayQuestions = questionRows.filter((item) => item.isEssay);
  const essayEarned = essayQuestions.reduce(
    (total, item) => total + (Number(item.earnedScore) || 0),
    0,
  );

  return {
    header: {
      ...row,
      hasAnswers,
      autoScore: result.autoScore ?? result.score,
      autoTotal: result.autoTotal ?? result.total,
      essayEarned,
      essayTotal: essayQuestions.reduce((total, item) => total + item.maxScore, 0),
      essayCount: essayQuestions.length,
      gradedEssays: essayQuestions.filter((item) => item.earnedScore !== null).length,
    },
    ...paginate(hasAnswers ? questionRows : [], page, pageSize),
  };
}

export async function getMasterResultOptions() {
  const [courses, exams, grades] = await Promise.all([
    isBackendConfigured ? adminOptions("courses", "title") : getAllCourses().then(rows => rows.map(r => ({ id: r.id, label: r.title }))),
    isBackendConfigured ? adminOptions("exams", "title") : getExams().then(rows => rows.map(r => ({ id: r.id, label: r.title }))),
    getGrades(),
  ]);
  return { courses, exams, grades };
}

async function loadResultReferences(result) {
  const [student, exam] = await Promise.all([
    getStudentById(result.studentId),
    getAnyExamById(result.examId),
  ]);
  const course = exam?.courseId ? await unwrap(requireSupabase().from("courses")
    .select("id,title").eq("id", exam.courseId).maybeSingle()) : null;
  return {
    studentsById: new Map(student ? [[student.id, student]] : []),
    examsById: new Map(exam ? [[exam.id, exam]] : []),
    coursesById: new Map(course ? [[course.id, course]] : []),
  };
}

// scores: { [questionId]: number } للأسئلة المقالية فقط
export async function saveMasterResultGrades(resultId, scores) {
  const result = await getResultById(resultId);

  if (!result) throw new Error("النتيجة غير موجودة.");

  const questions = await getQuestionsByExamId(result.examId);
  const essayQuestions = questions.filter((question) => question.type === "essay");
  const essayIds = new Set(essayQuestions.map((item) => String(item.id)));
  // Supabase attempt_answers contains awarded_score for auto-graded questions too.
  // Passing those marks to save_essay_marks fails the whole transaction.
  const essayScores = Object.fromEntries(
    Object.entries(result.essayScores ?? {}).filter(([id]) => essayIds.has(String(id))),
  );

  for (const [questionId, rawValue] of Object.entries(scores)) {
    const question = essayQuestions.find((item) => String(item.id) === String(questionId));

    if (!question) throw new Error("سؤال غير مقالي أو غير موجود.");

    if (rawValue === "" || rawValue === null || rawValue === undefined) continue;

    const value = Number(rawValue);

    if (Number.isNaN(value) || value < 0 || value > Number(question.score)) {
      throw new Error(`درجة السؤال لازم تكون بين 0 و ${question.score}.`);
    }

    essayScores[questionId] = value;
  }

  const autoScore = result.autoScore ?? result.score;
  const autoTotal = result.autoTotal ?? result.total;
  const essayTotal = essayQuestions.reduce(
    (total, question) => total + (Number(question.score) || 0),
    0,
  );
  const essayEarned = essayQuestions.reduce(
    (total, question) => total + (Number(essayScores[question.id]) || 0),
    0,
  );
  const allGraded =
    essayQuestions.length > 0 &&
    essayQuestions.every((question) => essayScores[question.id] !== undefined);

  await updateResult(resultId, {
    autoScore,
    autoTotal,
    essayScores,
    essayTotal,
    score: autoScore + essayEarned,
    total: autoTotal + essayTotal,
    status: allGraded ? "graded" : "needs_review",
  });

  return { status: allGraded ? "graded" : "needs_review" };
}

// ---------------------------------------------------------------------------
// الحذف: بيحذف النتائج فقط (الطالب والامتحان والأسئلة بتفضل)
// ---------------------------------------------------------------------------

export async function deleteMasterResult(resultId) {
  if (!(await deleteResult(resultId))) throw new Error("النتيجة غير موجودة.");

  return { ok: true };
}

export async function deleteAllMasterResults() {
  return { deletedResults: await deleteAllResults() };
}
