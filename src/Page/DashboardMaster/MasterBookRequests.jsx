import { toArabicError } from "../../utils/arabicErrors";
import { useState, useEffect } from "react";
import {useSearchParams} from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBoxesStacked,
  faCircleCheck,
  faClockRotateLeft,
  faTrashCan,
} from "@fortawesome/free-solid-svg-icons";

import MasterConfirmModal from "../../Components/DashboardMaster/Shared/MasterConfirmModal";
import MasterEmptyState from "../../Components/DashboardMaster/Shared/MasterEmptyState";
import MasterModal from "../../Components/DashboardMaster/Shared/MasterModal";
import MasterNotice from "../../Components/DashboardMaster/Shared/MasterNotice";
import MasterPageHeader from "../../Components/DashboardMaster/Shared/MasterPageHeader";
import MasterPagination from "../../Components/DashboardMaster/Shared/MasterPagination";
import MasterSearchFilters from "../../Components/DashboardMaster/Shared/MasterSearchFilters";
import MasterStatCard from "../../Components/DashboardMaster/Shared/MasterStatCard";
import MasterStatusBadge from "../../Components/DashboardMaster/Shared/MasterStatusBadge";
import {
  dangerButtonClass,
  ghostButtonClass,
  iconDangerButtonClass,
  primaryButtonClass,
} from "../../Components/DashboardMaster/Shared/masterStyles";
import useAsyncData from "../../hooks/useAsyncData";
import useViewedAdminRequests from "../../hooks/useViewedAdminRequests";
import useDebouncedValue from "../../hooks/useDebouncedValue";
import { formatDate, formatDateTime, formatPrice } from "../../utils/formatters";
import { revokeStudentBook } from '../../services/studentAccessService';
import {
  approveMasterBookRequest,
  deleteAllMasterBookRequests,
  deleteMasterBookRequest,
  getMasterBookRequestDetails,
  getMasterBookRequestsPage,
  getMasterBookRequestsSummary,
  rejectMasterBookRequest,
} from "../../services/masterBookRequestsService";

const PAGE_SIZE = 15;

const CONFIRM_TEXTS = {
  approve: ["قبول الطلب", "سيتم تسجيل الكتاب كمشترى للطالب ويظهر له «تم شراء الكتاب»."],
  reject: ["رفض الطلب", "سيتم رفض الطلب. الطالب يقدر يعيد طلب الشراء من صفحة الكتب."],
  revoke: ['إلغاء ملكية الكتاب', 'يتوقف وصول الطالب إلى الكتاب من المنصة، ويظل طلب الشراء وسجل الدفع محفوظين.'],
  delete: ["حذف الطلب", "سيتم حذف الطلب نهائيًا. لو كان مقبولًا، حق الطالب في الكتاب يفضل كما هو."],
  "delete-all": [
    "حذف كل الطلبات",
    "سيتم حذف الطلبات الموجودة عند التأكيد أو متابعة العملية المحفوظة. تبقى الطلبات الجديدة وملكيات الكتب محفوظة.",
  ],
};

export default function MasterBookRequests() {
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [grade, setGrade] = useState("all");
  const [bookId, setBookId] = useState("all");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [bulkProgress, setBulkProgress] = useState(null);
  const [actionError, setActionError] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [details, setDetails] = useState(null);
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmError, setConfirmError] = useState('');

  useEffect(()=>{const id=searchParams.get('request');if(!id)return;getMasterBookRequestDetails(id).then(setDetails).catch(e=>setActionError(toArabicError(e)));},[searchParams]);

  const summaryState = useAsyncData(() => getMasterBookRequestsSummary(), [refreshKey]);
  const { data, loading, error, isFetching } = useAsyncData(
    () => getMasterBookRequestsPage({ search: debouncedSearch, grade, bookId, status, page, pageSize: PAGE_SIZE }),
    [debouncedSearch, grade, bookId, status, page, refreshKey],
  );

  useViewedAdminRequests("books", data?.rows, !loading && !isFetching);
  const summary = summaryState.data;
  const changeFilter = (setter) => (value) => {
    setter(value);
    setPage(1);
  };
  const toOptions = (label, items = []) => [
    { value: "all", label },
    ...items.map((item) => ({ value: item.id, label: item.label })),
  ];

  const openDetails = async (row) => {
    try {
      setDetails(await getMasterBookRequestDetails(row.id));
    } catch (detailsError) {
      setActionError(toArabicError(detailsError));
    }
  };

  const confirmAction = async () => {
    if (!confirmTarget || isBusy) return;
    const { kind, row } = confirmTarget;
    setBulkProgress(null);
    const tasks = {
      approve: [() => approveMasterBookRequest(row.id), "تم قبول الطلب وتسجيل الكتاب للطالب."],
      reject: [() => rejectMasterBookRequest(row.id), "تم رفض الطلب."],
      delete: [() => deleteMasterBookRequest(row.id), "تم حذف الطلب."],
      "delete-all": [() => deleteAllMasterBookRequests(setBulkProgress), ""],
      revoke: [async () => {
        if (!await revokeStudentBook(row.studentId, row.bookId, row.id)) throw Error('هذه الملكية لم تعد فعّالة.');
      }, 'تم إلغاء الملكية مع حفظ طلب الشراء.'],
    };
    const [task, message] = tasks[kind];

    setIsBusy(true);
    setConfirmError('');

    try {
      const result = await task();
      setNotice(kind === "delete-all" ? `تم حذف ${result.deletedRequests} طلبًا.` : message);
      setConfirmTarget(null);
      setDetails(null);
      if (kind !== 'revoke') setRefreshKey((value) => value + 1);
    } catch (taskError) {
      setConfirmError(kind === "delete-all" ? `${toArabicError(taskError)} أكّد مجددًا للاستكمال.` : toArabicError(taskError));
    } finally {
      setIsBusy(false);
    }
  };

  const [confirmTitle, confirmMessage] = confirmTarget
    ? CONFIRM_TEXTS[confirmTarget.kind]
    : ["", ""];

  const actionButtons = (row) => (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => openDetails(row)} className={ghostButtonClass}>
        تفاصيل
      </button>
      {row.status === "pending" && (
        <>
          <button
            type="button"
            onClick={() => setConfirmTarget({ kind: "approve", row })}
            className={primaryButtonClass}
          >
            قبول
          </button>
          <button
            type="button"
            onClick={() => setConfirmTarget({ kind: "reject", row })}
            className={dangerButtonClass}
          >
            رفض
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => setConfirmTarget({ kind: "delete", row })}
        className={iconDangerButtonClass}
        aria-label="حذف الطلب"
      >
        <FontAwesomeIcon icon={faTrashCan} />
      </button>
    </div>
  );

  return (
    <div className="bg-midnight">
      <div className="mx-auto max-w-[1600px] px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
        <MasterPageHeader
          title="طلبات شراء الكتب"
          description="راجع طلبات الطلاب واقبلها أو ارفضها. القبول بيسجل الكتاب للطالب."
        />

        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <MasterStatCard label="كل الطلبات" value={summary?.total ?? "—"} icon={faBoxesStacked} />
          <MasterStatCard
            label="قيد المراجعة"
            value={summary?.pending ?? "—"}
            icon={faClockRotateLeft}
          />
          <MasterStatCard label="مقبولة" value={summary?.approved ?? "—"} icon={faCircleCheck} />
        </section>

        <MasterNotice onClose={() => setNotice("")}>{notice}</MasterNotice>
        <MasterNotice type="error" onClose={() => setActionError("")}>
          {actionError || error}
        </MasterNotice>

        <div className="mb-4">
          <MasterSearchFilters
            search={search}
            onSearchChange={changeFilter(setSearch)}
            searchPlaceholder="ابحث باسم الطالب أو رقم الطلب أو رقم التحويل..."
            filters={[
              {
                id: "grade",
                label: "الصف",
                value: grade,
                onChange: changeFilter(setGrade),
                options: toOptions("الكل", data?.filterOptions.grades),
              },
              {
                id: "book",
                label: "الكتاب",
                value: bookId,
                onChange: changeFilter(setBookId),
                options: toOptions("الكل", data?.filterOptions.books),
              },
              {
                id: "status",
                label: "الحالة",
                value: status,
                onChange: changeFilter(setStatus),
                options: [
                  { value: "all", label: "الكل" },
                  { value: "pending", label: "قيد المراجعة" },
                  { value: "approved", label: "مقبول" },
                  { value: "rejected", label: "مرفوض" },
                ],
              },
            ]}
          />
        </div>

        <div className="mb-6">
          <button
            type="button"
            onClick={() => setConfirmTarget({ kind: "delete-all" })}
            className={dangerButtonClass}
          >
            <FontAwesomeIcon icon={faTrashCan} />
            حذف كل الطلبات
          </button>
        </div>

        {isFetching && !loading && (
          <p role="status" className="mb-3 text-sm text-gold/80">جاري تحديث القائمة...</p>
        )}
        {loading ? (
          <MasterEmptyState title="جاري تحميل الطلبات..." />
        ) : error && !data ? (
          <MasterEmptyState title="تعذر تحميل البيانات" description={error} />
        ) : data?.rows.length ? (
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1a2b]">
            <ul className="divide-y divide-white/10">
              {data.rows.map((row) => (
                <li
                  key={row.id}
                  data-request-receipt={row.status === "pending" ? row.id : undefined}
                  className="grid grid-cols-1 gap-3 px-5 py-4 xl:grid-cols-[1fr_1.2fr_1.4fr_0.8fr_1fr_0.9fr_auto] xl:items-center xl:gap-4"
                >
                  <div>
                    <p className="text-sm font-black text-gold">{row.referenceNumber}</p>
                    <p className="mt-1 text-xs font-bold text-white/35">
                      {formatDate(row.createdAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm font-black text-white">{row.studentName}</p>
                    <p className="mt-1 text-xs font-bold text-white/35">{row.gradeLabel}</p>
                  </div>
                  <p className="text-sm font-bold text-white/80">{row.bookTitle}</p>
                  <p className="text-sm font-black text-white">{formatPrice(row.amount)}</p>
                  <p className="text-xs font-bold text-white/50" dir="ltr">
                    {row.transactionId}
                  </p>
                  <div>
                    <MasterStatusBadge status={row.status} label={row.statusLabel} />
                  </div>
                  {actionButtons(row)}
                </li>
              ))}
            </ul>
            <MasterPagination {...data.pagination} itemLabel="طلب" onPageChange={setPage} />
          </div>
        ) : (
          <MasterEmptyState
            icon={faBoxesStacked}
            title="لا توجد طلبات"
            description="لم يتم العثور على طلبات مطابقة."
          />
        )}
      </div>

      <MasterModal
        isOpen={Boolean(details)}
        title="تفاصيل طلب شراء الكتاب"
        onClose={() => setDetails(null)}
      >
        {details && (
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
            {[
              ["رقم الطلب", details.referenceNumber],
              ["الحالة", details.statusLabel],
              ["الطالب", details.studentName],
              ["رقم الطالب", details.studentPhone],
              ["الصف", details.gradeLabel],
              ["الكتاب", details.bookTitle],
              [
                "سعر الكتاب",
                details.bookPrice !== null ? formatPrice(details.bookPrice) : "غير محدد",
              ],
              ["المبلغ المحوّل", formatPrice(details.amount)],
              ["وسيلة الدفع", details.paymentMethodName],
              ["رقم عملية التحويل", details.transactionId],
              ["رقم الهاتف المحوّل منه", details.senderPhone || "غير مسجل (طلب قديم)"],
              ["تاريخ الطلب", formatDateTime(details.createdAt)],
              ["ملكية فعّالة من هذا الطلب؟", details.activeFromRequest ? "نعم" : "لا"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-white/[0.03] px-4 py-3">
                <dt className="text-xs font-extrabold text-white/40">{label}</dt>
                <dd className="mt-1 font-bold text-white">{value || "غير محدد"}</dd>
              </div>
            ))}
          </dl>
        )}
        {details?.activeFromRequest && (
          <button type="button" className={`${dangerButtonClass} mt-4`} onClick={() => {
            setConfirmError('');
            setConfirmTarget({ kind: 'revoke', row: details });
            setDetails(null);
          }}>إلغاء ملكية الكتاب</button>
        )}
      </MasterModal>

      <MasterConfirmModal
        isOpen={Boolean(confirmTarget)}
        isDanger={confirmTarget ? confirmTarget.kind !== "approve" : false}
        isLoading={isBusy}
        title={confirmTitle}
        message={<>{confirmMessage}{isBusy && bulkProgress && <span role="status" className="mt-2 block">حُذف {bulkProgress.removed} من {bulkProgress.total}.</span>}{confirmError && <span role="alert" className="mt-2 block text-red-300">{confirmError}</span>}</>}
        confirmLabel="تأكيد"
        onConfirm={confirmAction}
        onCancel={() => { if (!isBusy) { setConfirmTarget(null); setConfirmError(''); } }}
      />
    </div>
  );
}
