import { notifyError } from "../../lib/notifications";
import { toArabicError } from "../../utils/arabicErrors";
import PageLoadState from "../../Components/Shared/PageLoadState";
import { getExamAvailability } from "../../utils/examAvailability";
import {isBackendConfigured} from "../../lib/supabaseClient";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/authContextValue";
import { getOpenExamSessions, openExamSession, saveExamDraft } from "../../services/examSessionService";
import { confirmExamSubmission, createDraftWriter, draftKey, removeDraft, restoreAnswers } from "../../utils/examAttempt";
import { examAnswerLimitError } from "../../utils/examAnswerLimits";

import { Link, useNavigate, useParams } from "react-router-dom";

import ExamQuestionCard from "../../Components/DashboardStudent/ExamQuestionCard";

import ExamQuestionNavigator from "../../Components/DashboardStudent/ExamQuestionNavigator";

import ExamTimer from "../../Components/DashboardStudent/ExamTimer";

import { getExamById } from "../../services/examService";

import { getQuestionsByExamId } from "../../services/questionService";

import { getCurrentStudent } from "../../services/studentService";

import { isStudentEnrolled } from "../../services/enrollmentService";

import {
  hasSubmittedExam,
  submitExamAttempt,
} from "../../services/resultService";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import {
  faArrowLeft,
  faArrowRight,
  faCheck,
  faClipboardCheck,
  faExclamationTriangle,
} from "@fortawesome/free-solid-svg-icons";

export default function ExamInterface() {
  const { examId } = useParams();
  const { profile } = useAuth();
  const [retryKey, setRetryKey] = useState(0);
  const retry = useCallback(() => setRetryKey(n => n + 1), []);
  return <ExamPage key={`${profile?.id}:${examId}:${retryKey}`} examId={examId} studentId={profile?.id} retry={retry} />;
}

async function loadAttempt(examId, studentId) {
  const exam = await getExamById(examId);
  if (!exam) return studentId && await hasSubmittedExam(studentId, examId) ? { submitted: true } : null;
  if (isBackendConfigured) {
    if (!studentId) throw new Error("تعذّر التحقق من حساب الطالب.");
    const session = await openExamSession(examId);
    const key = draftKey(studentId, examId);
    if (session.status === "submitted") {
      removeDraft(key);
      return { submitted: true };
    }
    if (session.status === "closed_empty") {
      removeDraft(key);
      return { closedWithoutAnswers: true };
    }
    const restored = session.status === "active"
      ? restoreAnswers(session, key)
      : { answers: session.draft_answers ?? {} };
    return { exam, studentId, session, key, ...restored };
  }

  // The existing offline demo has no server. Never use this branch on RPC failure.
  const student = await getCurrentStudent();
  if (!student || !await isStudentEnrolled(student.id, exam.courseId)) return null;
  if (await hasSubmittedExam(student.id, examId)) return { submitted: true };
  if (getExamAvailability(exam) !== "available") return null;
  const questions = await getQuestionsByExamId(examId);
  const deadline = performance.now() + Number(exam.durationMinutes) * 60_000;
  return { exam, studentId: student.id, session: { questions, deadline }, answers: {} };
}

function ExamPage({ examId, studentId, retry }) {
  const [attempt, setAttempt] = useState();
  const [loadError, setLoadError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    loadAttempt(examId, studentId).then(data => {
      if (!active) return;
      if (data?.submitted) navigate(`/exam-result/${examId}`, { replace: true });
      else setAttempt(data);
    }).catch(error => {
      if (active) setLoadError(toArabicError(error, "تعذر تحميل الاختبار أو التحقق من صلاحيتك."));
    });
    return () => { active = false; };
  }, [examId, studentId, navigate]);

  if (loadError || attempt === undefined) {
    return <PageLoadState loading={!loadError} error={loadError} label="جاري تحميل الاختبار والتحقق من صلاحيتك..." onRetry={retry} className="pt-24" />;
  }
  if (attempt?.closedWithoutAnswers) {
    return <PageLoadState error="انتهى الوقت دون إجابات محفوظة، ولم تُسجّل نتيجة." className="pt-24" />;
  }
  if (attempt && (attempt.session.questions.length || attempt.session.status === "expired")) {
    return <ExamWorkspace attempt={attempt} retry={retry} />;
  }
  return <UnavailableExam />;
}

function ExamWorkspace({ attempt, retry }) {
  const { exam, studentId, session, key } = attempt;
  const examId = exam.id;
  const examQuestions = session.questions;
  const navigate = useNavigate();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState(attempt.answers);
  const answersRef = useRef(attempt.answers);
  const [showSubmitConfirmation, setShowSubmitConfirmation] = useState(false);
  const [saveState, setSaveState] = useState("");
  const [sync, setSync] = useState("");
  const [answerError, setAnswerError] = useState(() => examAnswerLimitError(attempt.answers));
  const [deadline, setDeadline] = useState(session.deadline);
  const deadlineRef = useRef(session.deadline);
  const writer = useRef(null);
  const mounted = useRef(false);
  const isSubmittingRef = useRef(false);
  const expired = session.status === "expired";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!isBackendConfigured || expired) return;
    let active = true;
    let checking = false;
    const draft = createDraftWriter({
      session, key, answers: attempt.answers,
      deadline: () => deadlineRef.current,
      save: (snapshot, revision) => saveExamDraft(examId, snapshot, revision),
      report: setSync,
    });
    writer.current = draft;

    async function checkClock() {
      if (checking || isSubmittingRef.current) return;
      checking = true;
      try {
        const sessions = await getOpenExamSessions();
        if (!active || isSubmittingRef.current) return;
        const open = sessions.find(row => row.exam_id === examId);
        if (!open) { retry(); return; }
        const serverLeft = Date.parse(open.deadline_at) - Date.parse(open.server_now);
        if (!Number.isFinite(serverLeft)) return;
        // Reconcile suspension (mobile sleep, hidden tab) without extending time.
        deadlineRef.current = Math.min(deadlineRef.current, performance.now() + Math.max(0, serverLeft));
        setDeadline(deadlineRef.current);
      } catch { /* keep the last trusted deadline during a temporary outage */ }
      finally { checking = false; }
    }
    function resume() {
      void draft.flush();
      void checkClock();
    }
    function visibility() {
      if (document.hidden) void draft.flush();
      else resume();
    }
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      draft.stop();
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [attempt, session, expired, key, examId, retry]);

  const currentQuestion = examQuestions[currentIndex] || null;

  const calculateAutoScore = useCallback(
    (submittedAnswers) => {
      let score = 0;

      let totalAutoScore = 0;

      let essayCount = 0;

      let correctAnswers = 0;

      let incorrectAnswers = 0;

      examQuestions.forEach((question) => {
        if (question.type === "essay") {
          essayCount += 1;
          return;
        }

        totalAutoScore += Number(question.score) || 0;

        const answer = submittedAnswers[question.id];

        if (
          answer !== undefined &&
          String(answer) === String(question.correctAnswer)
        ) {
          score += Number(question.score) || 0;

          correctAnswers += 1;
        } else {
          incorrectAnswers += 1;
        }
      });

      return {
        score,
        totalAutoScore,
        essayCount,
        correctAnswers,
        incorrectAnswers,
      };
    },
    [examQuestions],
  );

  const handleSubmit = useCallback(async (automatic = false) => {
    if (isSubmittingRef.current) return;
    const snapshot = answersRef.current;
    if (!automatic) {
      const validation = examAnswerLimitError(snapshot);
      if (validation) {
        setShowSubmitConfirmation(false);
        setAnswerError(validation);
        return;
      }
    }
    isSubmittingRef.current = true;
    writer.current?.stop();
    setShowSubmitConfirmation(false);
    setSaveState("saving");
    let noSavedAnswers = false;
    const confirmed = await confirmExamSubmission(async () => {
      if (isBackendConfigured) {
        try {
          return await submitExamAttempt({ studentId, examId, answers: automatic ? null : snapshot });
        } catch (error) {
          noSavedAnswers = error?.message === "exam expired without saved answers";
          throw error;
        }
      }
      const autoScore = calculateAutoScore(snapshot);
      const essayTotal = examQuestions.filter(q => q.type === "essay")
        .reduce((sum, q) => sum + Number(q.score), 0);
      const submission = {
        examId, studentId, answers: snapshot, ...autoScore, essayTotal,
        submittedAt: new Date().toISOString(), automatic,
      };
      sessionStorage.setItem(`exam-attempt-${examId}`, JSON.stringify(submission));
      return submitExamAttempt(submission);
    }, () => hasSubmittedExam(studentId, examId));
    if (confirmed && key) removeDraft(key);
    if (!mounted.current) return;
    if (!confirmed) {
      if (noSavedAnswers) { setSaveState("empty"); return; }
      setSaveState("unknown");
      notifyError("تعذّر تأكيد التسليم. سنراجع حالة المحاولة عند عودة الاتصال.");
      return;
    }
    navigate(`/exam-result/${examId}`, {
      replace: true,
      state: { confirmedExamId: examId, studentId, automatic: automatic && isBackendConfigured },
    });
  }, [calculateAutoScore, examId, examQuestions, navigate, studentId, key]);

  const handleAutoSubmit = useCallback(() => {
    void handleSubmit(true);
  }, [handleSubmit]);

  useEffect(() => {
    if (expired) void handleSubmit(true);
  }, [expired, handleSubmit]);

  useEffect(() => {
    if (saveState !== "unknown") return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [saveState, retry]);

  const handleAnswerChange = (answer) => {
    if (!currentQuestion || isSubmittingRef.current || performance.now() >= deadlineRef.current) return;
    const next = { ...answersRef.current, [currentQuestion.id]: answer };
    answersRef.current = next;
    setAnswers(next);
    const validation = examAnswerLimitError(next);
    setAnswerError(validation);
    if (!validation) writer.current?.edit(next);
  };

  const handleNext = () => {
    if (currentIndex < examQuestions.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    }
  };

  const handlePrevious = () => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const handleSelectQuestion = (index) => {
    if (index >= 0 && index < examQuestions.length) {
      setCurrentIndex(index);
    }
  };

  if (saveState === "empty") return <PageLoadState error="انتهى الوقت دون إجابات محفوظة، ولم تُسجّل نتيجة." className="pt-24" />;
  if (saveState === "unknown" || sync === "conflict" || sync === "closed") {
    const message = saveState === "unknown"
      ? "لم نتأكد من وصول التسليم. تحقّق من حالة المحاولة قبل إعادة الإرسال. بعد انتهاء الوقت يعتمد الخادم آخر إجابات وصلته في الموعد."
      : sync === "closed"
        ? "انتهت المحاولة أو سُلّمت بالفعل. راجع الحالة لاعتماد آخر إجابات وصلت في الموعد."
        : "تغيّرت نسخة الإجابات المحفوظة. راجع المحاولة قبل المتابعة حتى لا تستبدل إجابات أحدث.";
    return (
      <div role="alert" className="mx-auto mt-20 max-w-xl rounded-xl bg-[#0c1a2b] p-6 text-center text-white">
        <p>{message}</p>
        <button type="button" onClick={retry} className="mt-4 rounded-xl bg-gold px-5 py-3 font-bold text-midnight">
          التحقق من حالة المحاولة
        </button>
      </div>
    );
  }
  if (expired || saveState === "saving") {
    return <PageLoadState loading label={expired ? "انتهى الوقت. جارٍ تسليم آخر إجابات وصلت للخادم في الموعد..." : "جارٍ تأكيد تسليم الاختبار..."} />;
  }

  const syncMessage = {
    pending: "جارٍ حفظ التعديلات…",
    saved: "تم حفظ الإجابات على الخادم",
    offline: "تعذّرت المزامنة. إجاباتك محفوظة في هذا التبويب. أعد الاتصال قبل انتهاء الوقت.",
    memory: "تعذّر حفظ نسخة في المتصفح. أبقِ الصفحة مفتوحة وتحقّق من الاتصال قبل انتهاء الوقت.",
  }[sync];

  return (
    <div className="min-h-screen bg-midnight text-white">
      {/* Exam Header */}

      <section className="relative overflow-hidden border-b border-white/10 bg-[#091726] pt-10 lg:pt-7">
        <div className="absolute -right-20 -top-20 h-72 w-72 rounded-full bg-gold/10 blur-[100px] will-change-transform" />

        <div className="absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#10243a]/55 blur-[110px] will-change-transform" />

        <div className="relative z-10 px-5 py-10 sm:px-8 lg:px-10 lg:py-12">
          <div className="mx-auto max-w-7xl">
            <div className="flex flex-col gap-6 xs:flex-row xs:items-end xs:justify-between">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-xs font-bold text-gold">
                  <FontAwesomeIcon icon={faClipboardCheck} />
                  الاختبار
                </span>

                <h1 className="mt-4 text-2xl font-black leading-tight text-white sm:text-3xl lg:text-4xl">
                  {exam.title}
                </h1>

                <div className="mt-4 flex flex-wrap items-center gap-3 text-xs font-bold text-white/90">
                  <span>{exam.sectionTitle}</span>

                  <span className="h-1 w-1 rounded-full bg-white/20" />

                  <span>{examQuestions.length} سؤال</span>

                  <span className="h-1 w-1 rounded-full bg-white/20" />

                  <span>{exam.durationMinutes} دقيقة</span>
                </div>
              </div>

              <ExamTimer
                deadline={deadline}
                onTimeUp={handleAutoSubmit}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Exam Header End */}

      {/* Exam Body Start */}

      <div className="mx-auto w-full max-w-7xl px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
        {attempt.conflict && (
          <p role="status" className="mb-4 text-sm text-gold">عند اختلاف الإجابات بين تبويبين، استعدنا النسخة الأحدث من الخادم. راجع إجاباتك قبل التسليم.</p>
        )}
        {syncMessage && <p role="status" className="mb-4 text-sm text-gold">{syncMessage}</p>}
        {answerError && <p role="alert" className="mb-4 text-sm text-danger">{answerError}</p>}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_280px]">
          <div className="min-w-0">
            {/* Progress */}

            <div className="mb-5 flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#0c1a2b] px-4 py-3">
              <span className="text-xs font-bold text-white/80">
                السؤال {currentIndex + 1} من {examQuestions.length}
              </span>

              <span className="text-xs font-bold text-gold">
                {Object.keys(answers).length} مجاب
              </span>
            </div>

            <ExamQuestionCard
              question={currentQuestion}
              selectedAnswer={answers[currentQuestion.id]}
              onAnswerChange={handleAnswerChange}
            />

            {/* Controls */}

            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={handlePrevious}
                disabled={currentIndex === 0}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-5 py-3 text-sm font-extrabold text-white/65 transition-all duration-300 hover:border-white/20 hover:bg-white/[0.05] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
              >
                <FontAwesomeIcon icon={faArrowRight} />
                السابق
              </button>

              {currentIndex < examQuestions.length - 1 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
                >
                  التالي
                  <FontAwesomeIcon icon={faArrowLeft} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSubmitConfirmation(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
                >
                  تسليم الاختبار
                  <FontAwesomeIcon icon={faCheck} />
                </button>
              )}
            </div>
          </div>

          {/* Navigator */}

          <div className="xl:sticky xl:top-28 xl:self-start">
            <ExamQuestionNavigator
              questions={examQuestions}
              currentIndex={currentIndex}
              answers={answers}
              onSelectQuestion={handleSelectQuestion}
            />
          </div>
        </div>
      </div>

      {/* Exam Body End */}

      {/* Submit Confirmation */}

      {showSubmitConfirmation && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 px-5 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 shadow-[0_25px_70px_rgba(0,0,0,0.35)] sm:p-7">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold/10 text-lg text-gold">
              <FontAwesomeIcon icon={faClipboardCheck} />
            </div>

            <h2 className="mt-5 text-xl font-black text-white">
              هل تريد تسليم الاختبار؟
            </h2>

            <p className="mt-2 text-sm leading-7 text-white/75">
              بعد التسليم لن تتمكن من تعديل إجاباتك في هذه المحاولة.
            </p>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
              <button
                type="button"
                onClick={() => { void handleSubmit(); }}
                className="cursor-pointer flex flex-1 items-center justify-center gap-2 rounded-xl bg-gold px-5 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
              >
                تأكيد التسليم
                <FontAwesomeIcon icon={faCheck} />
              </button>

              <button
                type="button"
                onClick={() => setShowSubmitConfirmation(false)}
                className="cursor-pointer flex flex-1 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] px-5 py-3 text-sm font-extrabold text-white/65 transition-all duration-300 hover:bg-white/[0.06] hover:text-white"
              >
                متابعة الاختبار
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UnavailableExam() {
    return (
      <div className="min-h-screen bg-midnight">
        <div className="flex min-h-[70vh] items-center justify-center px-5 py-16 sm:px-8">
          <div className="w-full max-w-4xl rounded-2xl border border-white/10 bg-[#0c1a2b] p-8 text-center shadow-[0_18px_50px_rgba(0,0,0,0.16)]">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
              <FontAwesomeIcon icon={faExclamationTriangle} />
            </div>

            <h1 className="mt-5 text-2xl font-black text-white">
              الاختبار غير متاح
            </h1>

            <p className="mt-3 text-sm leading-7 text-white/45">
              لم نتمكن من العثور على الاختبار أو أسئلته حاليًا.
            </p>

            <Link
              to="/dashboard-student/exams"
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-extrabold text-midnight transition-all duration-300 hover:bg-gold-light"
            >
              العودة إلى الاختبارات
              <FontAwesomeIcon icon={faArrowLeft} />
            </Link>
          </div>
        </div>
      </div>
    );
}
