import { useEffect, useState } from "react";
import { metadataForCourse, setRouteMetadata } from "../utils/routeMetadata";
import PageLoadState from "./Shared/PageLoadState";
import { toArabicError } from "../utils/arabicErrors";

import { useParams, Link } from "react-router-dom";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import {
  faArrowRight,
  faPlay,
  faBookOpen,
  faGraduationCap,
  faChalkboardTeacher,
  faChevronDown,
  faVideo,
  faLock,
  faCalendarDays,
  faLayerGroup,
  faArrowLeft,
} from "@fortawesome/free-solid-svg-icons";

import Navbar from "./Navbar";

import Footer from "./Footer";

import { getGradeLabel } from "../utils/gradeUtils";

// SERVICES
import { getCurrentStudent } from "../services/studentService";

import { getCourseById } from "../services/courseService";

import { isStudentEnrolled } from "../services/enrollmentService";

import { getUnitsByCourseId } from "../services/lessonService";

import { getLessonAccessByStudentAndCourseId } from "../services/lessonAccessService";

function formatPrice(price) {
  if (price === null || price === undefined) {
    return "غير محدد";
  }

  return `${new Intl.NumberFormat("ar-EG").format(price)} جنيه`;
}

function InfoItem({ icon, title, value }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <FontAwesomeIcon icon={icon} className="mb-3 text-gold" />

      <p className="mb-1 text-xs text-white/40">{title}</p>

      <p className="truncate text-sm font-bold text-white">{value}</p>
    </div>
  );
}

export default function CourseDetails() {
  const { courseId } = useParams();

  const [openSection, setOpenSection] = useState(null);
  const [course, setCourse] = useState(undefined);
  useEffect(() => {
    const metadata = metadataForCourse(courseId, course);
    if (metadata) setRouteMetadata(metadata);
  }, [course, courseId]);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [isEnrolled, setIsEnrolled] = useState(false);
  const [accessReady, setAccessReady] = useState(false);
  const [courseSections, setCourseSections] = useState([]);
  const [lessonAccess, setLessonAccess] = useState([]);

  useEffect(() => {
    let cancelled = false;

    async function loadCourseDetails() {
      setCourse(undefined);
      setAccessReady(false);
      setLoadError("");
      try {
        const [currentCourse, student] = await Promise.all([
          getCourseById(courseId),
          getCurrentStudent(),
        ]);

        if (cancelled) return;

        setCourse(currentCourse);

        if (!currentCourse || !student) {
          setIsEnrolled(false);
          setCourseSections([]);
          setLessonAccess([]);
          setAccessReady(true);
          return;
        }

        const [enrolled, sections, accessList] = await Promise.all([
          isStudentEnrolled(student.id, courseId),
          getUnitsByCourseId(courseId),
          getLessonAccessByStudentAndCourseId(student.id, courseId),
        ]);

        if (cancelled) return;

        setIsEnrolled(enrolled);
        setCourseSections(sections);
        setLessonAccess(accessList);
        setAccessReady(true);
      } catch (error) {
        if (cancelled) return;
        setLoadError(toArabicError(error, "تعذر تحميل تفاصيل الكورس."));
        setCourse(null);
        setIsEnrolled(false);
        setCourseSections([]);
        setLessonAccess([]);
        setAccessReady(true);
      }
    }

    loadCourseDetails();

    return () => {
      cancelled = true;
    };
  }, [courseId, retryKey]);

  const totalLessons = courseSections.reduce(
    (total, section) => total + section.lessons.length,
    0,
  );

  const subscriptionPlans = Array.isArray(course?.subscriptionPlans)
    ? course.subscriptionPlans
    : [];

  const accessibleLessonIds = new Set(
    lessonAccess.map((access) => String(access.lessonId)),
  );

  const hasLessonAccess = lessonAccess.length > 0;

  const canViewCourseContent = isEnrolled || hasLessonAccess;

  if (course === undefined || !accessReady || loadError) {
    return (
      <main className="min-h-screen bg-midnight pt-16 text-white" dir="rtl">
        <Navbar />
        <PageLoadState loading={!loadError} error={loadError} label="جاري تحميل تفاصيل الكورس..." onRetry={() => setRetryKey((n) => n + 1)} />
        <Footer />
      </main>
    );
  }

  if (!course) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-midnight px-4 py-32 text-white"
      >
        <Navbar />

        <div className="mx-auto my-5 mb-15 max-w-4xl text-center">
          <h1 className="mb-4 text-3xl font-black text-white">
            الكورس غير موجود
          </h1>

          <p className="mb-8 text-white/60">لم يتم العثور على بيانات الكورس.</p>

          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xl border border-gold/30 bg-gold/10 px-6 py-3 font-bold text-gold transition-all duration-300 hover:bg-gold hover:text-midnight"
          >
            <FontAwesomeIcon icon={faArrowRight} />
            العودة للصفحة الرئيسية
          </Link>
        </div>

        <Footer />
      </main>
    );
  }

  return (
    <main dir="rtl" className="min-h-screen bg-midnight text-white">
      <Navbar />

      {/* Hero */}
      <section className="relative overflow-hidden border-b border-white/5">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_10%,rgba(212,175,55,0.12),transparent_30%),radial-gradient(circle_at_15%_80%,rgba(18,52,78,0.35),transparent_35%)]" />

        <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-16">
          <div className="mt-20 grid items-center gap-10 md:mt-15 lg:grid-cols-2 lg:gap-16">
            {/* Course Info */}
            <div>
              <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-sm font-bold text-gold">
                <FontAwesomeIcon icon={faBookOpen} />
                تفاصيل الكورس
              </span>

              <h1 className="mb-6 text-3xl font-black leading-tight sm:text-4xl lg:text-5xl">
                {course.title}
              </h1>

              <p className="mb-8 max-w-2xl text-base leading-8 text-white/60 sm:text-lg">
                {course.description}
              </p>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <InfoItem
                  icon={faGraduationCap}
                  title="المرحلة"
                  value={getGradeLabel(course.grade)}
                />

                <InfoItem
                  icon={faChalkboardTeacher}
                  title="المدرس"
                  value="مستر محمد خالد"
                />

                <InfoItem
                  icon={faBookOpen}
                  title="الدروس"
                  value={`${totalLessons} حصة`}
                />

                <InfoItem
                  icon={faVideo}
                  title="حالة الفيديوهات"
                  value="مسجلة"
                />
              </div>

              {!isEnrolled ? (
                <a
                  href="#subscription-plans"
                  className="mt-8 inline-flex w-full items-center justify-center gap-3 rounded-xl bg-gold px-7 py-4 font-black text-midnight shadow-[0_10px_35px_rgba(212,175,55,0.2)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_15px_45px_rgba(212,175,55,0.3)] sm:w-fit"
                >
                  <FontAwesomeIcon icon={faBookOpen} />
                  اختر اشتراكك
                </a>
              ) : (
                <a
                  href="#Lessons"
                  className="mt-8 inline-flex w-full items-center justify-center gap-3 rounded-xl bg-gold px-7 py-4 font-black text-midnight shadow-[0_10px_35px_rgba(212,175,55,0.2)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_15px_45px_rgba(212,175,55,0.3)] sm:w-fit"
                >
                  <FontAwesomeIcon icon={faPlay} />
                  متابعة الكورس
                </a>
              )}
            </div>

            {/* Course Image */}
            <div className="relative">
              <div className="overflow-hidden rounded-3xl border border-gold/20 bg-white/5 shadow-[0_25px_80px_rgba(0,0,0,0.45)]">
                <div className="aspect-video">
                  <img
                    src={course.image}
                    alt={course.title}
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>

              <div className="pointer-events-none absolute inset-0 rounded-3xl shadow-[inset_0_0_50px_rgba(212,175,55,0.08)]" />
            </div>
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-midnight to-transparent" />
      </section>

      {/* Subscription Plans */}
      {!isEnrolled && (
        <section
          id="subscription-plans"
          className="relative mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20"
        >
          <div className="mb-10 text-center">
            <span className="mb-3 inline-block text-sm font-bold text-gold">
              اشتراكات الكورس
            </span>

            <h2 className="text-3xl font-black sm:text-4xl">
              اختر الاشتراك المناسب لك
            </h2>

            <p className="mx-auto mt-4 max-w-2xl text-sm leading-7 text-white/50">
              اختر نوع الاشتراك ثم انتقل مباشرة إلى صفحة إتمام الدفع.
            </p>
          </div>

          {subscriptionPlans.length > 0 ? (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {subscriptionPlans.map((plan) => {
                const isMonthly = plan.id === "monthly";

                return (
                  <div
                    key={plan.id}
                    className="group relative overflow-hidden rounded-3xl border border-white/10 bg-[linear-gradient(180deg,rgba(10,23,41,0.9)_0%,rgba(6,14,26,0.96)_100%)] p-6 shadow-[0_20px_60px_rgba(0,0,0,0.25)] transition-all duration-300 hover:-translate-y-1 hover:border-gold/30 hover:shadow-[0_25px_70px_rgba(0,0,0,0.35)] sm:p-7"
                  >
                    <div className="pointer-events-none absolute -right-20 -top-20 h-40 w-40 rounded-full bg-gold/10 blur-[60px] will-change-transform" />

                    <div className="relative">
                      <div className="mb-6 flex items-start justify-between gap-4">
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
                          <FontAwesomeIcon
                            icon={isMonthly ? faCalendarDays : faLayerGroup}
                          />
                        </div>

                        <div className="rounded-full border border-gold/20 bg-gold/10 px-3 py-1 text-[11px] font-bold text-gold">
                          {isMonthly ? "شهري" : "ترم"}
                        </div>
                      </div>

                      <h3 className="text-xl font-black text-white sm:text-2xl">
                        {plan.name}
                      </h3>

                      <p className="mt-2 text-sm leading-7 text-white/45">
                        {isMonthly
                          ? "وصول إلى محتوى الكورس لمدة شهر."
                          : "وصول إلى محتوى الكورس ضمن اشتراك الترم."}
                      </p>

                      <div className="my-7 h-px bg-white/5" />

                      <div>
                        <p className="text-xs font-semibold text-white/40">
                          سعر الاشتراك
                        </p>

                        <div className="mt-2 flex items-end gap-2">
                          <span className="text-3xl font-black text-gold">
                            {formatPrice(plan.price)}
                          </span>
                        </div>
                      </div>

                      <Link
                        to={`/subscription/${course.id}/${plan.id}`}
                        className="mt-7 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gold px-5 font-black text-midnight shadow-[0_10px_30px_rgba(212,175,55,0.15)] transition-all duration-300 hover:-translate-y-0.5 hover:bg-gold-light hover:shadow-[0_14px_35px_rgba(212,175,55,0.24)]"
                      >
                        اشترك الآن
                        <FontAwesomeIcon icon={faArrowLeft} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-12 text-center">
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
                <FontAwesomeIcon icon={faBookOpen} />
              </div>

              <h3 className="text-lg font-black text-white">
                لم يتم إعداد خيارات الاشتراك بعد
              </h3>

              <p className="mt-2 text-sm leading-7 text-white/45">
                سيتم إضافة خيارات الاشتراك لهذا الكورس قريبًا.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Course Content */}
      <section
        id="Lessons"
        className="relative mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20"
      >
        {canViewCourseContent ? (
          courseSections.length > 0 ? (
            <div className="space-y-6">
              <div className="mb-10 text-center">
                <span className="mb-3 inline-block text-sm font-bold text-gold">
                  محتوى الكورس
                </span>

                <h2 className="text-3xl font-black sm:text-4xl">
                  ابدأ رحلتك التعليمية
                </h2>

                <p className="mt-4 text-white/50">{totalLessons} حصة</p>
              </div>

              {courseSections.map((section, index) => {
                const isOpen = openSection === index;

                return (
                  <div
                    key={section.id}
                    className="cursor-pointer overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] transition-all duration-300 hover:border-gold/20"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenSection(isOpen ? null : index)}
                      className="flex w-full cursor-pointer items-center justify-between gap-4 p-5 text-right sm:p-6"
                    >
                      <div className="flex items-center gap-4">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold/10 font-black text-gold">
                          {index + 1}
                        </span>

                        <div>
                          <h3 className="font-black text-white">
                            {section.title}
                          </h3>

                          <p className="mt-1 text-sm text-white/40">
                            {section.lessons.length} دروس
                          </p>
                        </div>
                      </div>

                      <FontAwesomeIcon
                        icon={faChevronDown}
                        className={`text-gold transition-transform duration-300 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {/* الدروس */}
                    <div
                      className={`grid transition-all duration-300 ease-in-out ${
                        isOpen
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="border-t border-white/5 px-5 pb-5 sm:px-6 sm:pb-6">
                          <div className="space-y-6 pt-4">
                            {section.lessons.map((lesson) => {
                              const lessonIsAccessible =
                                isEnrolled ||
                                accessibleLessonIds.has(String(lesson.id));

                              return lessonIsAccessible ? (
                                <Link
                                  to={`/courses/${course.id}/lessons/${lesson.id}`}
                                  key={lesson.id}
                                  className="flex items-center gap-3 rounded-xl bg-white/[0.03] p-5 text-sm text-white duration-300 hover:bg-white/[0.06]"
                                >
                                  <FontAwesomeIcon
                                    icon={faPlay}
                                    className="text-xs text-gold"
                                  />

                                  <span className="min-w-0 flex-1">
                                    {lesson.title}
                                  </span>

                                  {!isEnrolled && (
                                    <span className="rounded-full border border-gold/20 bg-gold/10 px-2.5 py-1 text-[10px] font-bold text-gold">
                                      متاحه لك
                                    </span>
                                  )}
                                </Link>
                              ) : (
                                <div
                                  key={lesson.id}
                                  className="flex cursor-not-allowed items-center gap-3 rounded-xl border border-white/5 bg-white/[0.015] p-5 text-sm text-white/40"
                                >
                                  <FontAwesomeIcon
                                    icon={faLock}
                                    className="text-xs text-white/30"
                                  />

                                  <span className="min-w-0 flex-1">
                                    {lesson.title}
                                  </span>

                                  <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] font-bold text-white/30">
                                    مغلقة
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-12 text-center">
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
                <FontAwesomeIcon icon={faBookOpen} />
              </div>

              <h3 className="text-lg font-black text-white">
                لم يتم إضافة محتوى الكورس بعد
              </h3>

              <p className="mt-2 text-sm leading-7 text-white/45">
                سيتم إضافة الدروس التعليمية إلى هذا الكورس قريبًا.
              </p>
            </div>
          )
        ) : subscriptionPlans.length > 0 ? (
          <div className="rounded-3xl border border-gold/20 bg-[radial-gradient(circle_at_80%_20%,rgba(212,175,55,0.10),transparent_40%),#0c1a2b] px-6 py-12 text-center shadow-[0_20px_60px_rgba(0,0,0,0.20)] sm:px-10 sm:py-14">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-xl text-gold">
              <FontAwesomeIcon icon={faLock} />
            </div>

            <h3 className="text-xl font-black text-white">
              محتوى الكورس متاح للمشتركين فقط
            </h3>

            <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-white/45">
              اشترك في الكورس للوصول إلى الأقسام والدروس التعليمية ومتابعة
              المحتوى كاملًا.
            </p>

            <a
              href="#subscription-plans"
              className="mt-6 inline-flex items-center gap-3 rounded-xl bg-gold px-7 py-3.5 font-black text-midnight transition-all duration-300 hover:-translate-y-1 hover:bg-gold-light"
            >
              <FontAwesomeIcon icon={faBookOpen} />
              اشترك في الكورس
            </a>
          </div>
        ) : null}
      </section>

      <Footer />
    </main>
  );
}
