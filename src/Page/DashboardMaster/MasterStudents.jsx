import { toArabicError } from "../../utils/arabicErrors";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import useDebouncedValue from "../../hooks/useDebouncedValue";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGraduationCap, faTrashCan, faUserGraduate, faUsers } from "@fortawesome/free-solid-svg-icons";

import MasterConfirmModal from "../../Components/DashboardMaster/Shared/MasterConfirmModal";
import MasterEmptyState from "../../Components/DashboardMaster/Shared/MasterEmptyState";
import MasterPagination from "../../Components/DashboardMaster/Shared/MasterPagination";
import MasterPageHeader from "../../Components/DashboardMaster/Shared/MasterPageHeader";
import MasterSearchFilters from "../../Components/DashboardMaster/Shared/MasterSearchFilters";
import MasterStatCard from "../../Components/DashboardMaster/Shared/MasterStatCard";
import MasterStatusBadge from "../../Components/DashboardMaster/Shared/MasterStatusBadge";
import { deleteAllMasterStudents, deleteMasterStudent, getMasterStudentsPage, getMasterStudentsSummary } from "../../services/masterStudentsService";
import { loadActiveStudentCleanup, runStudentCleanupBatch, studentCleanupRequest } from "../../services/studentCleanupService";

const PAGE_SIZE = 20;

function StudentAvatar({ name }) {
  const initial = String(name ?? "ط").trim().charAt(0) || "ط";
  return <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gold/15 bg-gold/10 text-base font-black text-gold">{initial}</span>;
}

export default function MasterStudents() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [grade, setGrade] = useState("all");
  const [subscriptionStatus, setSubscriptionStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [pageData, setPageData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [batch, setBatch] = useState(null);
  const [itemPage, setItemPage] = useState(null);
  const deletionRun = useRef(null);
  const openBatch = batch && batch.done < batch.total ? batch : null;

  useEffect(() => {
    let active = true;
    void loadActiveStudentCleanup().then(value => { if (active && value) setBatch(current => current ?? value); })
      .catch(() => { if (active && !deletionRun.current) setDeletionError("تعذّر قراءة حالة عمليات الحذف السابقة."); });
    return () => {
      active = false;
      deletionRun.current?.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadSummary() {
      try {
        const nextSummary = await getMasterStudentsSummary();
        if (!cancelled) setSummary(nextSummary);
      } catch {
        if (!cancelled) setError("تعذر تحميل ملخص الطلاب.");
      }
    }
    loadSummary();
    return () => { cancelled = true; };
  }, [refreshKey]);

  useEffect(() => {
    let cancelled = false;
    async function loadStudents() {
      setIsLoading(true);
      setError("");
      try {
        const result = await getMasterStudentsPage({ search: debouncedSearch, grade, subscriptionStatus, page, pageSize: PAGE_SIZE });
        if (!cancelled) {
          setPageData(result);
          setPage(result.pagination.page);
        }
      } catch {
        if (!cancelled) setError("تعذر تحميل قائمة الطلاب.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    loadStudents();
    return () => { cancelled = true; };
  }, [debouncedSearch, grade, subscriptionStatus, page, refreshKey]);

  const handleSearchChange = (value) => { setSearch(value); setPage(1); };
  const handleGradeChange = (value) => { setGrade(value); setPage(1); };
  const handleSubscriptionChange = (value) => { setSubscriptionStatus(value); setPage(1); };

  const cancelDelete = useCallback(() => {
    if (!isDeleting) setDeleteTarget(null);
  }, [isDeleting]);

  const runDeletion = async (task) => {
    if (isDeleting || deletionRun.current) return;
    const controller = new AbortController();
    deletionRun.current = controller;
    setIsDeleting(true);
    setDeletionError("");
    setDeleteTarget(null);
    try {
      await task(controller.signal);
    } catch (deleteError) {
      if (!controller.signal.aborted) {
        setNotice("");
        setDeletionError(toArabicError(deleteError, "تعذّر متابعة الحذف. يمكن استكماله من آخر خطوة محفوظة."));
      }
    } finally {
      deletionRun.current = null;
      if (!controller.signal.aborted) {
        setPage(1);
        setRefreshKey((value) => value + 1);
        setIsDeleting(false);
      }
    }
  };

  const completeBatch = (existing, retry) => runDeletion(async (signal) => {
    setItemPage(null);
    setNotice("جارٍ حذف الطلاب...");
    const result = existing ? { batch: existing } : await deleteAllMasterStudents({ signal });
    if (!result.batch) {
      setNotice(`تم حذف ${result.deletedStudents} طالبًا.`);
      return;
    }
    setBatch(result.batch);
    const current = await runStudentCleanupBatch(result.batch, { retry, onStatus: setBatch, signal });
    if (current.failed > 0) {
      throw new Error("تعذّر حذف بعض الحسابات. يمكنك متابعة العناصر المتبقية من لوحة التقدّم.");
    }
    setNotice(`تم حذف ${current.done} طالبًا.`);
  });

  const confirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.type === "all") return completeBatch(openBatch, true);
    const studentId = deleteTarget.student.id;
    return runDeletion(async (signal) => {
      setNotice("جارٍ حذف حساب الطالب...");
      const result = await deleteMasterStudent(studentId, { signal });
      setNotice(result.telegramWarnings ? "حُذف الحساب. تعذّر حذف بعض نسخ رسائل Telegram." : "حُذف حساب الطالب.");
    });
  };

  const showItems = async (state, page = 1) => {
    if (!batch || isDeleting) return;
    setIsDeleting(true);
    setDeletionError("");
    try {
      const result = await studentCleanupRequest({ operation:"items", batchId:batch.id, state, page });
      setItemPage({ ...result, state });
    } catch (failure) { setDeletionError(toArabicError(failure, "تعذّر قراءة عناصر العملية.")); }
    finally { setIsDeleting(false); }
  };

  const gradeOptions = [{ value: "all", label: "كل الصفوف" }, ...(pageData?.gradeOptions ?? []).map((item) => ({ value: item.id, label: item.label }))];
  const rows = pageData?.rows ?? [];
  const pagination = pageData?.pagination ?? { page: 1, pageCount: 0, pageSize: PAGE_SIZE, total: 0 };
  const deletingAll = deleteTarget?.type === "all";
  const resumingBatch = deletingAll && openBatch;
  const batchConfirmation = resumingBatch
    ? "سيتم استكمال الدفعة الحالية، بما فيها العناصر المتعثرة. لا يمكن التراجع عن حذف الحسابات."
    : `سيتم حذف ${summary?.totalStudents ?? 0} طالب وكل بياناتهم المرتبطة، بما فيها الاشتراكات والنتائج والطلبات وصلاحيات الدروس. لا يمكن التراجع عن هذا الإجراء.`;

  return (
    <div dir="rtl" className="min-h-screen bg-midnight px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
      <div className="mx-auto max-w-[1600px]">
        <div className="mb-5 flex flex-col gap-5 sm:mb-3 sm:flex-row sm:items-start sm:justify-between">
          <MasterPageHeader title="الطلاب" description="إدارة الطلاب وبياناتهم واشتراكاتهم" />
          {summary?.totalStudents > 0 && <button type="button" disabled={isDeleting} onClick={() => setDeleteTarget({ type: "all" })} className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-xl border border-danger/20 bg-danger/10 px-4 text-sm font-extrabold text-danger transition hover:bg-danger/15"><FontAwesomeIcon icon={faTrashCan} />حذف كل الطلاب</button>}
        </div>

        {error && <div role="alert" className="mb-5 rounded-xl border border-danger/20 bg-danger/10 px-4 py-3 text-sm font-bold text-danger">{error}</div>}
        {deletionError && <div role="alert" className="mb-5 rounded-xl border border-danger/20 bg-danger/10 px-4 py-3 text-sm font-bold text-danger">{deletionError}</div>}
        {batch && <section className="mb-5 space-y-3 rounded-xl border border-white/10 p-4 text-sm text-white">
          <p role="status">تم حذف {batch.done} من {batch.total}، المتبقي {batch.pending}، تعذّر {batch.failed}.</p>
          {batch.telegramWarnings > 0 && <p className="text-gold">نسخ Telegram التي تعذّر حذفها: {batch.telegramWarnings}.</p>}
          <div className="flex flex-wrap gap-4">
            {batch.pending > 0 && !isDeleting && <button type="button" onClick={() => void completeBatch(batch, false)} className="text-gold">استكمال الحذف</button>}
            {batch.failed > 0 && !isDeleting && <button type="button" onClick={() => void completeBatch(batch, true)} className="text-gold">إعادة محاولة العناصر المتعثرة</button>}
            {batch.done > 0 && <button type="button" disabled={isDeleting} onClick={() => void showItems("done")} className="text-gold">عرض المكتملة</button>}
            {batch.failed > 0 && <button type="button" disabled={isDeleting} onClick={() => void showItems("failed")} className="text-gold">عرض المتعثرة</button>}
          </div>
          {itemPage && <div className="space-y-2">
            <p>{itemPage.state === "done" ? "معرّفات الحسابات المحذوفة" : "معرّفات الحسابات التي تعذّر إكمال حذفها"}</p>
            <ul className="space-y-1">{itemPage.items.map(item => <li key={item.student_id}>
              <span dir="ltr">{item.student_id}</span>
              {item.telegram_warnings > 0 && <span className="text-gold"> · تعذّر حذف {item.telegram_warnings} نسخة من Telegram</span>}
            </li>)}</ul>
            {itemPage.page > 1 && <button type="button" disabled={isDeleting} className="me-4 text-gold" onClick={() => void showItems(itemPage.state,itemPage.page-1)}>السابق</button>}
            {itemPage.page < itemPage.pageCount && <button type="button" disabled={isDeleting} className="text-gold" onClick={() => void showItems(itemPage.state,itemPage.page+1)}>التالي</button>}
          </div>}
        </section>}
        {notice && <div role="status" className="mb-5 rounded-xl border border-success/20 bg-success/10 px-4 py-3 text-sm font-bold text-success">{notice}<button type="button" onClick={() => setNotice("")} className="mr-3 underline">إغلاق</button></div>}

        <section className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <MasterStatCard label="إجمالي الطلاب" value={summary?.totalStudents ?? "—"} icon={faUsers} />
          <MasterStatCard label="الطلاب المشتركين" value={summary?.subscribedStudents ?? "—"} icon={faGraduationCap} />
          <MasterStatCard label="طلبات جديدة" value={summary?.pendingRequestsCount ?? "—"} icon={faUserGraduate} note={"اشتراكات: " + (summary?.pendingSubscriptionsCount ?? "—") + " · طلبات كتب: " + (summary?.pendingBookRequestsCount ?? "—")} />
        </section>

        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1a2b] shadow-[0_15px_45px_rgba(0,0,0,0.12)]">
          <div className="border-b border-white/10 p-4 sm:p-5">
            <MasterSearchFilters
              search={search}
              onSearchChange={handleSearchChange}
              searchPlaceholder="ابحث باسم الطالب أو البريد أو الهاتف..."
              filters={[
                { id: "grade", label: "الصف", value: grade, onChange: handleGradeChange, options: gradeOptions },
                { id: "subscription", label: "الاشتراك", value: subscriptionStatus, onChange: handleSubscriptionChange, options: [{ value: "all", label: "كل الحالات" }, { value: "active", label: "مشترك" }, { value: "inactive", label: "غير مشترك" }] },
              ]}
            />
          </div>

          {isLoading ? <div className="p-5"><MasterEmptyState title="جاري تحميل الطلاب..." /></div> : error && !pageData ? (
            <div className="p-5"><MasterEmptyState title="تعذر تحميل الطلاب" description={error} /></div>
          ) : rows.length === 0 ? (
            <div className="p-5"><MasterEmptyState title={search || grade !== "all" || subscriptionStatus !== "all" ? "لا توجد نتائج مطابقة" : "لا يوجد طلاب حتى الآن"} description="جرّب تعديل البحث أو الفلاتر." /></div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[850px] text-right">
                  <thead className="border-b border-white/10 bg-white/[0.02] text-xs font-extrabold text-white/45"><tr><th className="px-5 py-4">الطالب</th><th className="px-4 py-4">الصف</th><th className="px-4 py-4">رقم الهاتف</th><th className="px-4 py-4">الكورسات</th><th className="px-4 py-4">حالة الاشتراك</th><th className="px-5 py-4">إجراءات</th></tr></thead>
                  <tbody className="divide-y divide-white/10">
                    {rows.map((student) => <tr key={student.id} className="transition hover:bg-white/[0.02]">
                      <td className="px-5 py-4"><Link to={"/dashboard-master/students/" + student.id} className="flex items-center gap-3 group"><StudentAvatar name={student.name}/><span className="min-w-0"><span className="block truncate text-sm font-black text-white transition group-hover:text-gold">{student.name}</span><span className="mt-1 block max-w-56 truncate text-xs text-white/40">{student.email}</span></span></Link></td>
                      <td className="px-4 py-4 text-sm font-bold text-white/65">{student.gradeLabel}</td>
                      <td dir="ltr" className="px-4 py-4 text-right text-sm font-bold text-white/65">{student.phone || "—"}</td>
                      <td className="px-4 py-4 text-sm font-bold text-white/65">{student.courseTitles.length ? <span title={student.courseTitles.join("، ")}>{student.courseTitles.length} كورس{student.courseTitles.length > 1 ? "ات" : ""}</span> : "—"}</td>
                      <td className="px-4 py-4"><MasterStatusBadge status={student.subscriptionStatus} label={student.subscriptionLabel}/></td>
                      <td className="px-5 py-4"><div className="flex items-center gap-3"><Link to={"/dashboard-master/students/" + student.id} className="text-xs font-extrabold text-gold transition hover:text-gold-light">عرض التفاصيل</Link><button type="button" onClick={() => setDeleteTarget({ type: "single", student })} aria-label={"حذف الطالب " + student.name} className="flex h-9 w-9 items-center justify-center rounded-lg text-danger/75 transition hover:bg-danger/10 hover:text-danger"><FontAwesomeIcon icon={faTrashCan}/></button></div></td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-3 p-3 md:hidden">
                {rows.map((student) => <article key={student.id} className="rounded-xl border border-white/10 bg-[#091625] p-4">
                  <div className="flex items-start justify-between gap-3"><Link to={"/dashboard-master/students/" + student.id} className="flex min-w-0 items-center gap-3"><StudentAvatar name={student.name}/><span className="min-w-0"><span className="block truncate text-sm font-black text-white">{student.name}</span><span className="mt-1 block truncate text-xs text-white/40">{student.email}</span></span></Link><button type="button" onClick={() => setDeleteTarget({ type: "single", student })} aria-label={"حذف الطالب " + student.name} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-danger/75 hover:bg-danger/10"><FontAwesomeIcon icon={faTrashCan}/></button></div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs"><div><span className="text-white/35">الصف</span><p className="mt-1 font-bold text-white/75">{student.gradeLabel}</p></div><div><span className="text-white/35">الهاتف</span><p dir="ltr" className="mt-1 text-right font-bold text-white/75">{student.phone || "—"}</p></div><div><span className="text-white/35">الكورسات</span><p className="mt-1 font-bold text-white/75">{student.courseTitles.length || "—"}</p></div><div><span className="text-white/35">الاشتراك</span><div className="mt-1"><MasterStatusBadge status={student.subscriptionStatus} label={student.subscriptionLabel}/></div></div></div>
                  <Link to={"/dashboard-master/students/" + student.id} className="mt-4 block border-t border-white/10 pt-3 text-xs font-extrabold text-gold">عرض التفاصيل</Link>
                </article>)}
              </div>
              <MasterPagination {...pagination} onPageChange={setPage} />
            </>
          )}
        </section>
      </div>

      <MasterConfirmModal
        isOpen={Boolean(deleteTarget)}
        title={resumingBatch ? "استكمال حذف الطلاب؟" : deletingAll ? "حذف كل الطلاب نهائيًا؟" : "حذف الطالب نهائيًا؟"}
        message={deletingAll ? batchConfirmation : "سيتم حذف " + (deleteTarget?.student?.name ?? "الطالب") + " وكل بياناته المرتبطة، بما فيها الاشتراكات والنتائج والطلبات وصلاحيات الدروس. لا يمكن التراجع عن هذا الإجراء."}
        confirmLabel={resumingBatch ? "استكمال الحذف" : "حذف نهائي"}
        isDanger
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
    </div>
  );
}
