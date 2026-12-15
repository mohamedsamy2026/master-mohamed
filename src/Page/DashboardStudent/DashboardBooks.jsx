import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../context/authContextValue";
import { studentFromProfile } from "../../utils/studentProfile";
import { toArabicError } from "../../utils/arabicErrors";
import PageLoadState from "../../Components/Shared/PageLoadState";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import { faBookOpen, faGraduationCap } from "@fortawesome/free-solid-svg-icons";



import { getBooksByStudentGrade } from "../../services/bookService";

import { getBookPurchaseRequestsByStudentId } from "../../services/bookPurchaseService";
import { getBookPurchaseHistoryByStudentId } from "../../services/bookPurchasesService";

import DashboardBookCard from "../../Components/DashboardStudent/DashboardBookCard";
import BookDownload from '../../Components/Books/BookDownload';
import { getGradeLabel } from "../../utils/gradeUtils";
import { invalidateQueryPrefixes } from '../../lib/queryCache';

export default function DashboardBooks() {
  const { profile } = useAuth();
  const student = useMemo(() => studentFromProfile(profile), [profile]);
  const studentId = student?.id;
  const studentGrade = student?.grade;
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [downloadNotice, setDownloadNotice] = useState('');

  const [books, setBooks] = useState([]);

  const [purchaseRequests, setPurchaseRequests] = useState([]);
  const [purchaseHistory,setPurchaseHistory]=useState([]);
  const ownership = useMemo(() => new Map(purchaseHistory.map(item => [String(item.bookId), item])), [purchaseHistory]);

  const [isLoading, setIsLoading] = useState(true);

  function refreshAfterDenied() {
    invalidateQueryPrefixes([`student:book-history:${studentId}`, `student:owned-books:${studentId}`]);
    setDownloadNotice('التحميل غير متاح لهذا الحساب حاليًا. تم التحقق من صلاحية الوصول.');
    void getBookPurchaseHistoryByStudentId(studentId).then(setPurchaseHistory).catch(() => {});
  }

  useEffect(() => {
    let cancelled = false;
    let lastOwnershipLoad = Date.now();
    let refreshingOwnership = true;

    async function loadStudentBooks() {
      try {
        setIsLoading(true);
        setLoadError("");
        if (!studentId) throw new Error("تعذر قراءة بيانات الحساب.");

        const [studentBooks, requests, history] = await Promise.all([
          getBooksByStudentGrade(studentGrade),
          getBookPurchaseRequestsByStudentId(studentId),
          getBookPurchaseHistoryByStudentId(studentId),
        ]);

        if (cancelled) return;

        setBooks(studentBooks);
        setPurchaseRequests(requests);
        setPurchaseHistory(history);
      } catch (error) {
        if (cancelled) return;
        setLoadError(toArabicError(error, "تعذر تحميل الكتب. حاول مرة أخرى."));
      } finally {
        refreshingOwnership = false;
        lastOwnershipLoad = Date.now();
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    loadStudentBooks();
    async function refreshOwnership() {
      if (!studentId || refreshingOwnership || document.visibilityState !== 'visible' || Date.now() - lastOwnershipLoad < 8000) return;
      refreshingOwnership = true;
      try {
        const history = await getBookPurchaseHistoryByStudentId(studentId);
        if (!cancelled) setPurchaseHistory(history);
      } catch { /* Keep the visible list; each download still checks the server. */ }
      finally { refreshingOwnership = false; lastOwnershipLoad = Date.now(); }
    }
    window.addEventListener('focus', refreshOwnership);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshOwnership);
    };
  }, [studentId, studentGrade, retryKey]);

  // A deleted book is no longer in the active catalogue, but its ownership
  // snapshot remains a permanent entry in the student's purchase history.
  const catalogIds = new Set(books.map(book => String(book.id)));
  const deletedBookHistory = purchaseHistory.filter(item => !catalogIds.has(String(item.bookId)));
  const purchaseStatusByBookId = new Map();

  purchaseRequests.forEach((request) => {
    const bookId = String(request.bookId);

    if (request.status !== 'approved' && !purchaseStatusByBookId.has(bookId)) {
      purchaseStatusByBookId.set(bookId, request.status);
    }
  });

  if (isLoading) return <PageLoadState loading label="جاري تحميل الكتب الخاصة بك..." className="pt-32" />;
  if (loadError) return <PageLoadState error={loadError} onRetry={() => setRetryKey((value) => value + 1)} className="pt-32" />;

  return (
    <section className="relative overflow-hidden border-b border-white/10 bg-[#091726] pt-20 lg:pt-24">
      <div className="absolute -right-20 -top-20 h-72 w-72 rounded-full bg-gold/10 blur-[100px] will-change-transform" />
      <div className="absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#10243a]/55 blur-[110px] will-change-transform" />
      <div className="mx-auto max-w-7xl px-5 py-12 sm:px-8 lg:px-10 lg:py-7">
        <div className="mb-5 ">
          <div className="mb-4 gap-3">
            <span className="mt-12 inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-xs font-bold text-gold mb-5">
              <FontAwesomeIcon icon={faBookOpen} />
             الكتب الخاصه بك
            </span>
            <div className="flex gap-2">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gold/10 text-gold">
                <FontAwesomeIcon icon={faBookOpen} />
              </span>
              <h1 className="mt-1 text-3xl font-black text-warm-white sm:text-4xl">
                كتبي
              </h1>
            </div>
          </div>

          {student ? (
            <div className="flex items-center gap-3 text-sm text-white/50 mt-5">
              <span>{getGradeLabel(student.grade)}</span>

              <span className="text-white/20">•</span>

              <span>الكتب الخاصة بصفك</span>
            </div>
          ) : null}
        </div>

        {downloadNotice && <p role="status" className="mb-4 rounded-xl bg-white/5 p-3 text-sm text-white">{downloadNotice}</p>}
        {books.length > 0 ? (
          <>
            <div className="mb-8 rounded-2xl border border-gold/10 bg-[#0c1a2b] p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gold/10 text-gold">
                  <FontAwesomeIcon icon={faGraduationCap} />
                </span>

                <div>
                  <h2 className="text-sm font-extrabold text-white">
                    الكتب الخاصة بصفك
                  </h2>

                  <p className="mt-1 text-sm leading-6 text-white/55">
                    تظهر هنا الكتب المطابقة للصف المسجل في حسابك.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
              {books.map((book) => (
                <DashboardBookCard
                  key={book.id}
                  book={book}
                  ownership={ownership.get(String(book.id))}
                  onAccessDenied={refreshAfterDenied}
                  purchaseStatus={
                    ownership.has(String(book.id))
                      ? "approved"
                      : (purchaseStatusByBookId.get(String(book.id)) ?? null)
                  }
                  isUnavailable={book.availability === "unavailable"}
                />
              ))}
            </div>
          </>
        ) : (
          <div className="mx-auto max-w-2xl rounded-2xl border border-white/10 bg-[#0c1a2b] p-10 text-center shadow-[0_20px_60px_rgba(0,0,0,0.18)]">
            <FontAwesomeIcon
              icon={faBookOpen}
              className="mb-5 text-3xl text-gold"
            />

            <h2 className="mb-3 text-xl font-extrabold text-warm-white">
              لا توجد كتب متاحة لصفك حاليًا
            </h2>

            <p className="text-sm leading-7 text-white/50">
              سيتم عرض الكتب الخاصة بصفك هنا عند إضافتها.
            </p>
          </div>
        )}
        {deletedBookHistory.length>0 && (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#0c1a2b] p-5" aria-label="سجل الكتب المحذوفة">
            <h2 className="mb-3 text-lg font-bold text-warm-white">سجل الكتب التي اشتريتها سابقًا</h2>
            <p className="mb-4 text-sm text-white/60">كتب تملكها خارج قائمة كتب الصف الحالية.</p>
            <ul className="space-y-3">
              {deletedBookHistory.map(entry=>(
                <li key={entry.id} className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                  <span className="font-semibold text-warm-white">{entry.title}</span>
                  <span className="ms-2 text-xs text-white/60">{entry.grantSource === 'manual' ? 'ممنوح من المستر' : 'تم الشراء'}</span>
                  {entry.currentBookId && ['digital','both'].includes(entry.deliveryType) && (
                    <BookDownload bookId={entry.currentBookId} onAccessDenied={refreshAfterDenied} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}
