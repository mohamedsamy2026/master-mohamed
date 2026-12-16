import {isBackendConfigured} from "../../lib/supabaseClient";
import { useEffect, useMemo, useState } from "react";
import PageLoadState from "../../Components/Shared/PageLoadState";
import { toArabicError } from "../../utils/arabicErrors";
import { useAuth } from "../../context/authContextValue";

import { Link, useNavigate, useParams } from "react-router-dom";

import LessonVideo from "../../Components/Lesson/LessonVideo";

import LessonMaterials from "../../Components/Lesson/LessonMaterials";

import LessonContentList from "../../Components/Lesson/LessonContentList";

// SERVICES

import { getCurrentStudent } from "../../services/studentService";

import { getCourseById } from "../../services/courseService";

import { getUnitsByCourseId, getStudentLessonContext } from "../../services/lessonService";

import { getExamsByCourseIds } from "../../services/examService";
import { getStudentExamStates } from "../../services/resultService";
import { getStudentExamAction } from "../../utils/studentExamPresentation";

import { isStudentEnrolled } from "../../services/enrollmentService";

import { hasLessonAccess } from "../../services/lessonAccessService";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import {
  faArrowRight,
  faBookOpen,
  faClipboardCheck,
  faPlay,
} from "@fortawesome/free-solid-svg-icons";

export default function LessonPage() {
  const { courseId, lessonId } = useParams();
  const { profile } = useAuth();
  const studentId = profile?.id;

  const navigate = useNavigate();

  const [course, setCourse] = useState(undefined);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);

  const [units, setUnits] = useState([]);

  const [exams, setExams] = useState([]);
  // undefined: checking, null: result lookup unavailable, array: authoritative attempts.
  const [studentExamResults, setStudentExamResults] = useState(undefined);

  const routeKey = JSON.stringify([courseId, lessonId, studentId, retryKey]);
  const [access, setAccess] = useState(null);
  const currentAccess = access?.key === routeKey ? access : null;
  const isEnrolled = currentAccess?.enrolled ?? null;
  const hasCurrentLessonAccess = currentAccess?.granted ?? null;
  const media = currentAccess?.media ?? null;

  useEffect(() => {
    let cancelled = false;

    async function loadLessonPage() {
      setCourse(undefined);
      setStudentExamResults(undefined);
      setLoadError("");
      try {
        const [currentCourse, currentStudentId] = await Promise.all([
          getCourseById(courseId),
          isBackendConfigured ? studentId : getCurrentStudent().then(student => student?.id),
        ]);

        if (cancelled) return;

        if (!currentCourse) {
          setCourse(null);
          setUnits([]);
          setExams([]);
          setStudentExamResults([]);
          setAccess({ key: routeKey, enrolled: false, granted: false });
          return;
        }

        if (!currentStudentId) {
          setCourse(currentCourse);
          setUnits([]);
          setExams([]);
          setStudentExamResults([]);
          setAccess({ key: routeKey, enrolled: false, granted: false });
          return;
        }

        const courseExamRequest = getExamsByCourseIds([courseId]);
        const [currentUnits, courseExams, lessonContext, studentResults] =
          await Promise.all([
            getUnitsByCourseId(courseId),
            courseExamRequest,
            isBackendConfigured ? getStudentLessonContext(courseId, lessonId) : Promise.all([
              isStudentEnrolled(currentStudentId, courseId),
              hasLessonAccess(currentStudentId, courseId, lessonId),
            ]).then(([enrolled, granted]) => ({ enrolled, granted })),
            // If results cannot load, never claim this exam is unattempted.
            courseExamRequest.then(rows => getStudentExamStates(currentStudentId, rows.map(exam => exam.id))).catch(() => null),
          ]);

        if (cancelled) return;

        setCourse(currentCourse);
        setUnits(currentUnits);
        setExams(courseExams);
        setStudentExamResults(studentResults);
        setAccess({ key: routeKey, ...lessonContext });
      } catch (error) {
        if (cancelled) return;
        setLoadError(toArabicError(error, "تعذر تحميل بيانات الدرس."));
        setCourse(null);
        setUnits([]);
        setExams([]);
        setStudentExamResults(null);
        setAccess(null);
      }
    }

    loadLessonPage();

    return () => {
      cancelled = true;
    };
  }, [courseId, lessonId, routeKey, studentId]);


  const currentLessonInfo = (() => {
    for (const unit of units) {
      const lesson = unit.lessons.find(
        (lesson) => String(lesson.id) === String(lessonId),
      );

      if (lesson) {
        return {
          lesson,
          unit,
        };
      }
    }

    return null;
  })();

  const currentLesson = currentLessonInfo?.lesson ?? null;

  const currentUnit = currentLessonInfo?.unit ?? null;

  const canAccessCurrentLesson =
    isEnrolled === true || hasCurrentLessonAccess === true;

  useEffect(() => {
    if (
      course &&
      currentLesson &&
      isEnrolled !== null &&
      hasCurrentLessonAccess !== null &&
      !canAccessCurrentLesson
    ) {
      navigate(`/courses/${course.id}`, {
        replace: true,
      });
    }
  }, [
    course,
    currentLesson,
    isEnrolled,
    hasCurrentLessonAccess,
    canAccessCurrentLesson,
    navigate,
  ]);

  const relatedExam = useMemo(() => {
    if (!currentUnit) return null;

    return (
      exams.find((exam) => String(exam.unitId) === String(currentUnit.id)) ??
      null
    );
  }, [currentUnit, exams]);

  const relatedExamAction = getStudentExamAction(relatedExam?.id, studentExamResults);

  // روابط الفيديو والملزمة بتيجي من بيانات الدرس نفسها (الداتا/الخدمة)
  const videoUrl = isBackendConfigured ? media?.videoUrl ?? null : currentLesson?.videoUrl ?? null;

  const materialUrl = isBackendConfigured ? media?.materialUrl ?? null : currentLesson?.materialUrl ?? null;

  // Loading errors are not evidence that the lesson was deleted.
  if (loadError) return <PageLoadState error={loadError} onRetry={() => setRetryKey((n) => n + 1)} className="pt-28" />;
  if (course === undefined || isEnrolled === null || hasCurrentLessonAccess === null) {
    return <PageLoadState loading label="جاري تحميل الدرس والتحقق من صلاحية الوصول..." className="pt-28" />;
  }

  // Lesson does not exist

  if (!course || !currentLesson) {
    return (
      <main
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-midnight px-5 py-16 text-white sm:px-8"
      >
        <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0c1a2b] p-8 text-center shadow-[0_20px_60px_rgba(0,0,0,0.18)]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
            <FontAwesomeIcon icon={faPlay} />
          </div>

          <h1 className="mt-5 text-2xl font-black text-white">
            الدرس غير موجود
          </h1>

          <p className="mt-3 text-sm leading-7 text-white/45">
            لم نتمكن من العثور على الكورس أو الدرس المطلوب.
          </p>

          <Link
            to={courseId ? `/courses/${courseId}` : "/courses"}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
          >
            العودة إلى تفاصيل الكورس
            <FontAwesomeIcon icon={faArrowRight} />
          </Link>
        </div>
      </main>
    );
  }

  // Student is not allowed to access this lesson

  if (!canAccessCurrentLesson) {
    return null;
  }

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-midnight px-4 py-8 text-white sm:px-6 lg:px-8 lg:py-10"
      onContextMenu={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      <div className="mx-auto max-w-7xl">
        {/* Breadcrumb */}

        <div className="mb-6 flex flex-wrap items-center gap-2 text-xs font-bold text-white/80">
          <Link
            to={`/courses/${course.id}`}
            className="transition-colors duration-300 hover:text-gold"
          >
            الكورسات
          </Link>

          <FontAwesomeIcon
            icon={faArrowRight}
            className="text-[9px] text-white/20"
          />

          <Link
            to={`/courses/${course.id}`}
            className="max-w-[220px] truncate transition-colors duration-300 hover:text-gold"
          >
            {course.title}
          </Link>

          <FontAwesomeIcon
            icon={faArrowRight}
            className="text-[9px] text-white/20"
          />

          <span className="text-gold">{currentUnit.title}</span>
        </div>

        {/* Lesson Heading */}

        <header className="mb-6">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-xs font-bold text-gold">
            <FontAwesomeIcon icon={faPlay} />
            مشاهدة الدرس
          </div>

          <h1 className="max-w-4xl text-2xl font-black leading-tight text-white sm:text-3xl lg:text-4xl">
            {currentLesson.title}
          </h1>

          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs font-semibold text-white/40">
            <span>{course.title}</span>

            <span className="h-1 w-1 rounded-full bg-white/20" />

            <span>{currentUnit.title}</span>

            {currentLesson.duration && (
              <>
                <span className="h-1 w-1 rounded-full bg-white/20" />

                <span>{currentLesson.duration}</span>
              </>
            )}
          </div>
        </header>

        {/* Video */}

        <LessonVideo videoUrl={videoUrl} />

        {/* Lesson Info */}

        <section className="mt-6 rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 shadow-[0_18px_50px_rgba(0,0,0,0.14)] sm:p-7">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 text-gold">
              <FontAwesomeIcon icon={faBookOpen} />
            </div>

            <div className="min-w-0">
              <p className="text-xs font-bold text-gold">تفاصيل الدرس</p>

              <h2 className="mt-1 text-xl font-black text-white">
                {currentLesson.title}
              </h2>

              {currentLesson.description ? (
                <p className="mt-3 max-w-4xl text-sm leading-8 text-white/55">
                  {currentLesson.description}
                </p>
              ) : (
                <p className="mt-3 max-w-4xl text-sm leading-8 text-white/35">
                  لا توجد تفاصيل إضافية لهذا الدرس حاليًا.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Materials + Exam */}

        {(materialUrl || relatedExam) && (
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {materialUrl && (
              <LessonMaterials
                materialUrl={materialUrl}
                materialTitle={currentLesson.materialTitle || "ملزمة الدرس"}
              />
            )}

            {relatedExam && (
              <section className="rounded-2xl border border-gold/15 bg-[radial-gradient(circle_at_80%_20%,rgba(212,175,55,0.08),transparent_45%),#0c1a2b] p-5 shadow-[0_18px_50px_rgba(0,0,0,0.14)] sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 text-lg text-gold">
                      <FontAwesomeIcon icon={faClipboardCheck} />
                    </div>

                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gold">
                        اختبار مرتبط بالوحدة
                      </p>

                      <h2 className="mt-1 truncate text-sm font-extrabold text-white sm:text-base">
                        {relatedExam.title}
                      </h2>
                      {relatedExamAction.status && (
                        <p className="mt-2 text-xs font-bold text-gold" role="status">{relatedExamAction.status}</p>
                      )}
                    </div>
                  </div>

                  <Link
                    to={relatedExamAction.to}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-gold px-5 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
                  >
                    {relatedExamAction.label}
                    <FontAwesomeIcon icon={faArrowRight} />
                  </Link>
                </div>
              </section>
            )}
          </div>
        )}

        {/* Course Content */}

        <div className="mt-6">
          <LessonContentList
            units={units}
            courseId={course.id}
            currentLessonId={currentLesson.id}
          />
        </div>
      </div>
    </main>
  );
}
