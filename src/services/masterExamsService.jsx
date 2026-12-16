import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {
  createExam,
  deleteAllExams,
  deleteExam,
  getAnyExamById,
  getExams,
  updateExam,
} from "./examService";
import {
  createQuestion,
  createQuestions,
  deleteQuestion,
  deleteQuestionsByExamId,
  getAllQuestions,
  getQuestionById,
  getQuestionsByExamId,
  moveQuestion,
  updateQuestion,
} from "./questionService";
import { getResults } from "./resultService";
import { getAllCourses, getAnyCourseById } from "./courseService";
import { getUnitLabels } from "./lessonService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { toDateTimeLocal } from "../utils/formatters";
import { buildExamDateTime, parseExamDateTime } from "../utils/examDateTime";
import { matchesSearch, paginate } from "../utils/paginate";
import {
  EXAM_TIME_STATUS_LABELS,
  PUBLISH_STATUS_LABELS,
  QUESTION_TYPE_LABELS,
  getLabel,
} from "../constants/statusLabels";

const GENERAL_REVIEW_TITLE = "مراجعة عامة";
const QUESTION_TYPES = Object.keys(QUESTION_TYPE_LABELS);

function requireText(value, message) {
  const text = String(value ?? "").trim();

  if (!text) throw new Error(message);

  return text;
}

// حالة الوقت بتتحسب تلقائيًا من البداية والنهاية (مش بتتختار يدويًا)
export function getExamTimeStatus(exam, now = Date.now()) {
  if (exam.startsAt && now < new Date(exam.startsAt).getTime()) return "upcoming";
  if (exam.endsAt && now > new Date(exam.endsAt).getTime()) return "ended";

  return "open";
}

async function syncTotalQuestions(examId) {
  if(isBackendConfigured)return; // Count is derived from questions; no denormalized count in DB.
  const questions = await getQuestionsByExamId(examId);

  await updateExam(examId, { totalQuestions: questions.length });
}

function sumScores(questions) {
  return questions.reduce((total, question) => total + (Number(question.score) || 0), 0);
}

// ---------------------------------------------------------------------------
// قائمة الامتحانات
// ---------------------------------------------------------------------------

export async function getMasterExamsSummary() {
  if (isBackendConfigured) return unwrap(requireSupabase().rpc('admin_exams_summary'));
  const [exams, results] = await Promise.all([getExams(), getResults()]);

  return {
    total: exams.length,
    published: exams.filter((exam) => exam.published !== false).length,
    ended: exams.filter((exam) => getExamTimeStatus(exam) === "ended").length,
    needsGrading: results.filter((result) => result.status === "needs_review").length,
  };
}

export async function getMasterExamsPage({
  search = "",
  courseId = "all",
  grade = "all",
  publishStatus = "all",
  page = 1,
  pageSize = 8,
} = {}) {
  if (isBackendConfigured) {
    const [data,courses,grades] = await Promise.all([
      unwrap(requireSupabase().rpc('admin_exams_page',{
        p_search:search,p_course_id:String(courseId),p_grade_id:String(grade),
        p_publish_status:publishStatus,p_page:Number(page),p_page_size:Number(pageSize)
      })),getAllCourses(),getGrades()
    ]);
    const rows=(data.rows||[]).map((originalRow)=>{
      const row = { ...originalRow };
      delete row.created_at;
      const state=row.published?'published':'draft';
      const timeStatus=getExamTimeStatus(row);
      return {...row,gradeLabel:getGradeLabel(row.gradeId),publishStatus:state,
        publishLabel:getLabel(PUBLISH_STATUS_LABELS,state),timeStatus,
        timeLabel:getLabel(EXAM_TIME_STATUS_LABELS,timeStatus)};
    });
    return {rows,pagination:{page:data.page,pageSize:data.pageSize,pageCount:data.pageCount,total:data.total},
      courseOptions:courses.map(c=>({id:c.id,label:c.title})),
      gradeOptions:grades.map(g=>({id:g.id,label:g.label}))};
  }
  const [exams, courses, questions, results, grades] = await Promise.all([
    getExams(),
    getAllCourses(),
    getAllQuestions(),
    getResults(),
    getGrades(),
  ]);

  const coursesById = new Map(courses.map((course) => [String(course.id), course]));

  const rows = exams
    .map((exam) => {
      const course = coursesById.get(String(exam.courseId));
      const examQuestions = questions.filter(
        (question) => String(question.examId) === String(exam.id),
      );
      const timeStatus = getExamTimeStatus(exam);
      const publishState = exam.published !== false ? "published" : "draft";

      return {
        id: exam.id,
        title: exam.title,
        courseId: exam.courseId,
        courseTitle: course?.title ?? "كورس محذوف",
        gradeId: course?.grade ?? "",
        gradeLabel: course ? getGradeLabel(course.grade) : "غير محدد",
        sectionTitle: exam.sectionTitle || GENERAL_REVIEW_TITLE,
        questionsCount: examQuestions.length,
        totalScore: sumScores(examQuestions),
        durationMinutes: exam.durationMinutes,
        startsAt: exam.startsAt,
        endsAt: exam.endsAt,
        publishStatus: publishState,
        publishLabel: getLabel(PUBLISH_STATUS_LABELS, publishState),
        timeStatus,
        timeLabel: getLabel(EXAM_TIME_STATUS_LABELS, timeStatus),
        needsGradingCount: results.filter(
          (result) => String(result.examId) === String(exam.id) && result.status === "needs_review",
        ).length,
      };
    })
    .filter((row) => courseId === "all" || String(row.courseId) === String(courseId))
    .filter((row) => grade === "all" || String(row.gradeId) === String(grade))
    .filter((row) => publishStatus === "all" || row.publishStatus === publishStatus)
    .filter((row) => matchesSearch([row.title], search));

  return {
    ...paginate(rows, page, pageSize),
    courseOptions: courses.map((course) => ({ id: course.id, label: course.title })),
    gradeOptions: grades.map((item) => ({ id: item.id, label: item.label })),
  };
}

// ---------------------------------------------------------------------------
// نموذج الامتحان
// ---------------------------------------------------------------------------

export async function getMasterExamForm(examId = null, presetCourseId = "") {
  const [courses, units] = await Promise.all([getAllCourses(), getUnitLabels()]);
  const grouped = new Map();
  for (const unit of units) {
    const id = String(unit.courseId);
    if (!grouped.has(id)) grouped.set(id,[]);
    grouped.get(id).push({id:unit.id,label:unit.title});
  }
  const courseOptions = courses.map(course=>({
    id:course.id,label:course.title,units:grouped.get(String(course.id)) ?? [],
  }));

  if (!examId) {
    return {
      courseOptions,
      form: {
        title: "",
        courseId: presetCourseId || courses[0]?.id || "",
        unitId: "",
        durationMinutes: "30",
        startsAt: "",
        endsAt: "",
        published: true,
      },
    };
  }

  const exam = await getAnyExamById(examId);

  if (!exam) throw new Error("الامتحان غير موجود.");

  return {
    courseOptions,
    form: {
      title: exam.title,
      courseId: exam.courseId,
      unitId: exam.unitId ?? "",
      durationMinutes: String(exam.durationMinutes ?? ""),
      startsAt: toDateTimeLocal(exam.startsAt),
      endsAt: toDateTimeLocal(exam.endsAt),
      published: exam.published !== false,
    },
  };
}

export async function saveMasterExam(examId, form) {
  const title = requireText(form.title, "اسم الامتحان مطلوب.");
  const course = await getAnyCourseById(form.courseId);

  if (!course) throw new Error("اختر الكورس الخاص بالامتحان.");

  const duration = Number(form.durationMinutes);

  if (!Number.isInteger(duration) || duration < 1) {
    throw new Error("مدة الامتحان لازم تكون عدد دقائق صحيح.");
  }

  const validStart = buildExamDateTime(parseExamDateTime(form.startsAt)) === form.startsAt;
  const validEnd = buildExamDateTime(parseExamDateTime(form.endsAt)) === form.endsAt;
  if (!validStart || !validEnd) {
    throw new Error("حدد يوم وشهر وسنة صحيحة (٤ أرقام) وساعة البداية والنهاية.");
  }
  const start = new Date(form.startsAt);
  const end = new Date(form.endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("حدد وقت بداية ونهاية الامتحان بشكل صحيح.");
  }

  if (end <= start) throw new Error("وقت النهاية لازم يكون بعد وقت البداية.");

  let unitId = null;
  let sectionTitle = GENERAL_REVIEW_TITLE;

  if (form.unitId) {
    const unit = (await getUnitLabels(course.id)).find(
      (item) => String(item.id) === String(form.unitId),
    );

    if (!unit) throw new Error("الوحدة المختارة لا تتبع هذا الكورس.");

    unitId = unit.id;
    sectionTitle = unit.title;
  }

  const data = {
    title,
    courseId: course.id,
    unitId,
    sectionTitle,
    durationMinutes: duration,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    published: Boolean(form.published),
  };

  if (examId) {
    const exam = await updateExam(examId, data);

    return { id: exam.id };
  }

  const exam = await createExam(data);

  return { id: exam.id };
}

export async function setMasterExamPublished(examId, published) {
  await updateExam(examId, { published: Boolean(published) });

  return { id: examId, published: Boolean(published) };
}

// ---------------------------------------------------------------------------
// إدارة الامتحان والأسئلة
// ---------------------------------------------------------------------------

export async function getMasterExamDetails(examId) {
  if (isBackendConfigured) {
    const [exam,stats]=await Promise.all([
      getAnyExamById(examId),unwrap(requireSupabase().rpc('admin_exam_detail_counts',{p_exam_id:examId}))
    ]);
    if(!exam)throw new Error('الامتحان غير موجود.');
    const course=await getAnyCourseById(exam.courseId);
    const timeStatus=getExamTimeStatus(exam);
    const state=exam.published!==false?'published':'draft';
    return {id:exam.id,title:exam.title,courseId:exam.courseId,
      courseTitle:course?.title??'كورس محذوف',
      gradeLabel:course?getGradeLabel(course.grade):'غير محدد',
      sectionTitle:exam.sectionTitle||GENERAL_REVIEW_TITLE,
      durationMinutes:exam.durationMinutes,startsAt:exam.startsAt,endsAt:exam.endsAt,
      publishStatus:state,publishLabel:getLabel(PUBLISH_STATUS_LABELS,state),timeStatus,
      timeLabel:getLabel(EXAM_TIME_STATUS_LABELS,timeStatus),...stats};
  }
  const [exam, questions, results] = await Promise.all([
    getAnyExamById(examId),
    getQuestionsByExamId(examId),
    getResults(),
  ]);

  if (!exam) throw new Error("الامتحان غير موجود.");

  const course = await getAnyCourseById(exam.courseId);
  const timeStatus = getExamTimeStatus(exam);
  const publishState = exam.published !== false ? "published" : "draft";
  const examResults = results.filter((result) => String(result.examId) === String(examId));

  return {
    id: exam.id,
    title: exam.title,
    courseId: exam.courseId,
    courseTitle: course?.title ?? "كورس محذوف",
    gradeLabel: course ? getGradeLabel(course.grade) : "غير محدد",
    sectionTitle: exam.sectionTitle || GENERAL_REVIEW_TITLE,
    durationMinutes: exam.durationMinutes,
    startsAt: exam.startsAt,
    endsAt: exam.endsAt,
    publishStatus: publishState,
    publishLabel: getLabel(PUBLISH_STATUS_LABELS, publishState),
    timeStatus,
    timeLabel: getLabel(EXAM_TIME_STATUS_LABELS, timeStatus),
    questionsCount: questions.length,
    totalScore: sumScores(questions),
    submissionsCount: examResults.length,
    needsGradingCount: examResults.filter((result) => result.status === "needs_review").length,
  };
}

function describeCorrectAnswer(question) {
  if (question.type === "multiple-choice") {
    return question.options?.[question.correctAnswer] ?? "غير محدد";
  }

  if (question.type === "true-false") {
    return question.correctAnswer === true ? "صح" : "خطأ";
  }

  return "يصحح يدويًا";
}

export async function getMasterExamQuestionsPage(examId, { page = 1, pageSize = 10 } = {}) {
  if(isBackendConfigured){
    const data=await unwrap(requireSupabase().rpc('admin_questions_page',{
      p_exam_id:examId,p_page:Number(page),p_page_size:Number(pageSize)
    }));
    return {rows:(data.rows||[]).map((question,i)=>({
      id:question.id,number:(data.page-1)*data.pageSize+i+1,type:question.type,
      typeLabel:getLabel(QUESTION_TYPE_LABELS,question.type),text:question.question,
      score:question.score,correctAnswerLabel:describeCorrectAnswer({...question,correctAnswer:question.correctAnswer}),
      isFirst:(data.page-1)*data.pageSize+i===0,
      isLast:(data.page-1)*data.pageSize+i===data.total-1
    })),pagination:{page:data.page,pageSize:data.pageSize,pageCount:data.pageCount,total:data.total}};
  }
  const questions = await getQuestionsByExamId(examId);

  const rows = questions.map((question, index) => ({
    id: question.id,
    number: index + 1,
    type: question.type,
    typeLabel: getLabel(QUESTION_TYPE_LABELS, question.type),
    text: question.question,
    score: question.score,
    correctAnswerLabel: describeCorrectAnswer(question),
    isFirst: index === 0,
    isLast: index === questions.length - 1,
  }));

  return paginate(rows, page, pageSize);
}

// ---------------------------------------------------------------------------
// إضافة / تعديل سؤال
// ---------------------------------------------------------------------------

export function getEmptyQuestionForm() {
  return {
    type: "multiple-choice",
    question: "",
    options: ["", "", "", ""],
    correctAnswer: "0",
    score: "1",
  };
}

export async function getMasterQuestionForm(questionId) {
  const question = await getQuestionById(questionId);

  if (!question) throw new Error("السؤال غير موجود.");

  const options = [...(question.options ?? [])];

  while (options.length < 4) options.push("");

  return {
    type: question.type,
    question: question.question,
    options,
    correctAnswer:
      question.type === "true-false"
        ? String(question.correctAnswer)
        : String(question.correctAnswer ?? "0"),
    score: String(question.score ?? 1),
  };
}

// يتحقق من سؤال واحد ويرجّعه بالشكل المخزّن في questions.jsx (أو يرمي Error بالسبب)
function normalizeQuestion(raw) {
  if (!raw || typeof raw !== "object") throw new Error("السؤال ليس كائنًا صحيحًا.");

  const type = raw.type;

  if (!QUESTION_TYPES.includes(type)) {
    throw new Error("نوع السؤال لازم يكون multiple-choice أو true-false أو essay.");
  }

  const text = requireText(raw.question, "نص السؤال مطلوب.");
  const score = Number(raw.score ?? 1);

  if (!Number.isFinite(score) || score <= 0 || score > 1000)
    throw new Error("درجة السؤال لازم تكون أكبر من صفر ولا تتجاوز 1000.");
  if ([...text].length > 4000) throw new Error("نص السؤال يتجاوز 4000 حرف.");

  if (type === "essay") return { type, question: text, score };

  if (type === "true-false") {
    const value = String(raw.correctAnswer).toLowerCase();

    if (value !== "true" && value !== "false")
      throw new Error("الإجابة الصحيحة غير محددة (صح أو خطأ).");

    return { type, question: text, correctAnswer: value === "true", score };
  }

  const rawOptions = Array.isArray(raw.options)
    ? raw.options.map((option) => String(option ?? "").trim())
    : [];
  const correctIndex = Number(raw.correctAnswer);

  if (rawOptions.filter(Boolean).length < 2) throw new Error("لازم يكون فيه خيارين على الأقل.");
  if (rawOptions.filter(Boolean).length > 20 || rawOptions.some(option => [...option].length > 1000))
    throw new Error("الحد الأقصى 20 خيارًا و1000 حرف لكل خيار.");

  if (!Number.isInteger(correctIndex) || !rawOptions[correctIndex]) {
    throw new Error("الإجابة الصحيحة غير محددة أو تشير لخيار فاضي.");
  }

  const options = [];
  let newCorrect = 0;

  rawOptions.forEach((option, index) => {
    if (!option) return;
    if (index === correctIndex) newCorrect = options.length;
    options.push(option);
  });

  return { type, question: text, options, correctAnswer: newCorrect, score };
}

export async function saveMasterQuestion(examId, questionId, form) {
  const data = normalizeQuestion(form);

  if (questionId) {
    if (!(await getQuestionById(questionId))) throw new Error("السؤال غير موجود.");

    // لو النوع اتغير نشيل الحقول القديمة اللي مالهاش لازمة
    await updateQuestion(questionId, { options: undefined, correctAnswer: undefined, ...data });
  } else {
    await createQuestion(examId, data);
  }

  await syncTotalQuestions(examId);

  return { ok: true };
}

export async function moveMasterQuestion(questionId, direction) {
  return moveQuestion(questionId, direction);
}

export async function deleteMasterQuestion(examId, questionId) {
  await deleteQuestion(questionId, examId);
  await syncTotalQuestions(examId);

  return { ok: true };
}

export async function deleteAllMasterExamQuestions(examId) {
  const deletedQuestions = await deleteQuestionsByExamId(examId);

  await syncTotalQuestions(examId);

  return { deletedQuestions };
}

// ---------------------------------------------------------------------------
// استيراد الأسئلة من JSON (معاينة + فحص + استيراد الصحيح فقط)
// ---------------------------------------------------------------------------

export async function previewMasterQuestionsImport(jsonText) {
  if (new TextEncoder().encode(String(jsonText ?? "")).length > 4 * 1024 * 1024)
    throw Error("حجم ملف الأسئلة يتجاوز 4 ميبيبايت.");
  let parsed;

  try {
    parsed = JSON.parse(String(jsonText ?? ""));
  } catch {
    throw new Error("الـ JSON غير صالح. تأكد من الأقواس والفواصل وعلامات التنصيص.");
  }

  const list = Array.isArray(parsed) ? parsed : parsed?.questions;

  if (!Array.isArray(list) || list.length === 0) {
    throw new Error("لازم يكون الـ JSON مصفوفة أسئلة (أو كائن فيه questions).");
  }
  if (list.length > 5000) throw Error("الحد الأقصى للاستيراد 5000 سؤال.");

  const valid = [];
  const errors = [];

  list.forEach((raw, index) => {
    try {
      valid.push(normalizeQuestion(raw));
    } catch (error) {
      errors.push({
        number: index + 1,
        message: `يوجد خطأ في السؤال رقم ${index + 1}: ${error.message}`,
      });
    }
  });

  return {
    total: list.length,
    valid: valid.map((question) => ({
      ...question,
      typeLabel: getLabel(QUESTION_TYPE_LABELS, question.type),
      correctAnswerLabel: describeCorrectAnswer(question),
    })),
    errors,
  };
}

export async function importMasterQuestions(examId, jsonText) {
  const preview = await previewMasterQuestionsImport(jsonText);
  if (preview.errors.length) throw new Error("صحّح أخطاء الملف بالكامل قبل الاستيراد.");
  const questions = preview.valid.map(question => {
    const clean = { ...question };
    delete clean.typeLabel;
    delete clean.correctAnswerLabel;
    return clean;
  });
  if (isBackendConfigured) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(questions)));
    const key = `alghazi:question-import:${examId}:${Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,"0")).join("")}`;
    const operation = localStorage.getItem(key) || crypto.randomUUID();
    localStorage.setItem(key, operation);
    const imported = await unwrap(requireSupabase().rpc("import_exam_questions", {
      p_exam_id:examId,p_operation_id:operation,p_rows:questions,
    }));
    if (localStorage.getItem(key) === operation) localStorage.removeItem(key);
    return { imported, skipped:0 };
  }
  const exam = await getAnyExamById(examId);
  if (!exam) throw new Error("الامتحان غير موجود.");
  await createQuestions(examId, questions);
  await syncTotalQuestions(examId);

  return { imported: preview.valid.length, skipped: preview.errors.length };
}

// ---------------------------------------------------------------------------
// الحذف
// ---------------------------------------------------------------------------

export async function getMasterExamDeleteSummary(examId) {
  if (isBackendConfigured) {
    const summary = await unwrap(requireSupabase().rpc("admin_delete_summary", { p_kind: "exam", p_id: examId }));
    if (!summary?.title) throw new Error("العنصر غير موجود.");
    return summary;
  }
  const [exam, questions, results] = await Promise.all([
    getAnyExamById(examId),
    getQuestionsByExamId(examId),
    getResults(),
  ]);

  if (!exam) throw new Error("الامتحان غير موجود.");

  return {
    title: exam.title,
    questionsCount: questions.length,
    resultsCount: results.filter((result) => String(result.examId) === String(examId)).length,
  };
}

export async function getMasterExamsDeleteAllSummary() {
  if (isBackendConfigured) {
    const summary = await unwrap(requireSupabase().rpc("admin_delete_summary", { p_kind: "exam", p_id: null }));
    return summary;
  }
  const [exams, questions, results] = await Promise.all([
    getExams(),
    getAllQuestions(),
    getResults(),
  ]);

  return {
    examsCount: exams.length,
    questionsCount: questions.length,
    resultsCount: results.length,
  };
}

// ملاحظة Supabase: الحذف المتسلسل هيبقى CASCADE أو RPC واحدة، والصفحات متتغيرش.
export async function deleteMasterExam(examId) {
  const exam = await getAnyExamById(examId);

  if (!exam) throw new Error("الامتحان غير موجود.");

  if(!isBackendConfigured)await deleteQuestionsByExamId(examId);
  await deleteExam(examId);

  return { title: exam.title };
}

export async function deleteAllMasterExams() {
  const examIds = await deleteAllExams();

  // Supabase foreign keys remove questions; historical grade snapshots stay.
  if(!isBackendConfigured)for (const examId of examIds)await deleteQuestionsByExamId(examId);


  return { deletedExams: examIds.length };
}
