import { lazy, Suspense, useEffect } from "react";
import { metadataForRoute, setRouteMetadata } from "./utils/routeMetadata";
// COMPONENTS
import Home from "./Page/Home";
import NotFound from "./Components/NotFound";

// صفحات عامه
const Signup = lazy(() => import("./Components/Signup"));
const Login = lazy(() => import("./Components/Login"));
const CourseDetails = lazy(() => import("./Components/CourseDetails"));
const ExamResult = lazy(() => import("./Components/ExamResult"));
const Books = lazy(() => import("./Page/Books"));
const BookPurchase = lazy(() => import("./Page/BookPurchase"));
import ScrollToTop from "./Components/ScrollToTop";
const DashboardLayout = lazy(() => import("./Components/DashboardStudent/DashboardLayout"));

// Student Dashboard
const DashboardHome = lazy(() => import("./Page/DashboardStudent/DashboardHome"));
const DashboardCourses = lazy(() => import("./Page/DashboardStudent/DashboardCourses"));
const DashboardBooks = lazy(() => import("./Page/DashboardStudent/DashboardBooks"));
const DashboardExams = lazy(() => import("./Page/DashboardStudent/DashboardExams"));
const DashboardResults = lazy(() => import("./Page/DashboardStudent/DashboardResults"));
const DashboardProfile = lazy(() => import("./Page/DashboardStudent/DashboardProfile"));
const DashboardSupport = lazy(() => import("./Page/DashboardStudent/DashboardSupport"));
const ExamInterface = lazy(() => import("./Page/DashboardStudent/ExamInterface"));
const LessonPage = lazy(() => import("./Page/DashboardStudent/LessonPage"));
const PasswordRecovery = lazy(() => import("./Page/PasswordRecovery"));
const Subscription = lazy(() => import("./Page/Subscription"));

// Master Dashboard
const MasterLayout = lazy(() => import("./Components/DashboardMaster/MasterLayout"));
const MasterHome = lazy(() => import("./Page/DashboardMaster/MasterHome"));
const MasterPlaceholder = lazy(() => import("./Page/DashboardMaster/MasterPlaceholder"));
const MasterStudents = lazy(() => import("./Page/DashboardMaster/MasterStudents"));
const MasterStudentDetails = lazy(() => import("./Page/DashboardMaster/MasterStudentDetails"));
const MasterCourses = lazy(() => import("./Page/DashboardMaster/MasterCourses"));
const MasterCourseForm = lazy(() => import("./Page/DashboardMaster/MasterCourseForm"));
const MasterCourseContent = lazy(() => import("./Page/DashboardMaster/MasterCourseContent"));
const MasterExams = lazy(() => import("./Page/DashboardMaster/MasterExams"));
const MasterExamForm = lazy(() => import("./Page/DashboardMaster/MasterExamForm"));
const MasterExamManage = lazy(() => import("./Page/DashboardMaster/MasterExamManage"));
const MasterResults = lazy(() => import("./Page/DashboardMaster/MasterResults"));
const MasterResultDetails = lazy(() => import("./Page/DashboardMaster/MasterResultDetails"));
const MasterSubscriptions = lazy(() => import("./Page/DashboardMaster/MasterSubscriptions"));
const MasterBookRequests = lazy(() => import("./Page/DashboardMaster/MasterBookRequests"));
const MasterBooks = lazy(() => import("./Page/DashboardMaster/MasterBooks"));
const MasterBookForm = lazy(() => import("./Page/DashboardMaster/MasterBookForm"));
const MasterLessonAccess = lazy(() => import("./Page/DashboardMaster/MasterLessonAccess"));
const MasterSettings = lazy(() => import("./Page/DashboardMaster/MasterSettings"));

import "./App.css";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./Components/Auth/ProtectedRoute";

import { Routes, Route, useLocation } from "react-router-dom";
import AppErrorBoundary from "./Components/Shared/AppErrorBoundary";
import PageLoadState from "./Components/Shared/PageLoadState";
import NotificationToasts from "./Components/Shared/NotificationToasts";

export default function App() {
  const { pathname } = useLocation();
  useEffect(() => { setRouteMetadata(metadataForRoute(pathname)); }, [pathname]);
  return (
    <>
      <ScrollToTop />
      <NotificationToasts />

      <AuthProvider>
      <AppErrorBoundary resetKey={pathname}>
      <Suspense fallback={<div dir="rtl" className="min-h-screen bg-midnight py-8 text-white"><PageLoadState loading label="جاري فتح الصفحة..." /></div>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<PasswordRecovery />} />
        <Route path="/courses/:courseId" element={<CourseDetails />} />
        <Route path="/books" element={<Books />} />
        <Route path="/books/:bookId/purchase" element={<BookPurchase />} />
        <Route path="/exam-result/:examId" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />

        <Route path="/dashboard-student/exams/:examId" element={<ProtectedRoute><ExamInterface /></ProtectedRoute>} />
        <Route path="/courses/:courseId/lessons/:lessonId" element={<ProtectedRoute><LessonPage /></ProtectedRoute>} />
        <Route path="/subscription/:courseId/:planId" element={<ProtectedRoute><Subscription /></ProtectedRoute>} />

        {/* Master Dashboard */}
        <Route path="/dashboard-master" element={<ProtectedRoute admin><MasterLayout /></ProtectedRoute>}>
          <Route index element={<MasterHome />} />
          <Route path="students" element={<MasterStudents />} />
          <Route path="students/:studentId" element={<MasterStudentDetails />} />
          <Route path="courses" element={<MasterCourses />} />
          <Route path="courses/new" element={<MasterCourseForm />} />
          <Route path="courses/:courseId" element={<MasterCourseContent />} />
          <Route path="courses/:courseId/edit" element={<MasterCourseForm />} />
          <Route path="exams" element={<MasterExams />} />
          <Route path="exams/new" element={<MasterExamForm />} />
          <Route path="exams/:examId" element={<MasterExamManage />} />
          <Route path="exams/:examId/edit" element={<MasterExamForm />} />
          <Route path="results" element={<MasterResults />} />
          <Route path="results/:resultId" element={<MasterResultDetails />} />
          <Route path="subscriptions" element={<MasterSubscriptions />} />
          <Route path="book-requests" element={<MasterBookRequests />} />
          <Route path="books" element={<MasterBooks />} />
          <Route path="books/new" element={<MasterBookForm />} />
          <Route path="books/:bookId/edit" element={<MasterBookForm />} />
          <Route path="lesson-access" element={<MasterLessonAccess />} />
          <Route path="settings" element={<MasterSettings />} />
          {/* Keep the fallback after all implemented Master routes. */}
          <Route path="*" element={<MasterPlaceholder />} />
        </Route>

        {/* Student Dashboard */}
        <Route path="/dashboard-student" element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
          <Route index element={<DashboardHome />} />
          <Route path="courses" element={<DashboardCourses />} />
          <Route path="books" element={<DashboardBooks />} />
          <Route path="exams" element={<DashboardExams />} />
          <Route path="results" element={<DashboardResults />} />
          <Route path="profile" element={<DashboardProfile />} />
          <Route path="support" element={<DashboardSupport />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      </AppErrorBoundary>
      </AuthProvider>
    </>
  );
}
