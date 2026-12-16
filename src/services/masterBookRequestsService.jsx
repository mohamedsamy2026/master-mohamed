import { invalidateQueryPrefixes } from "../lib/queryCache";
import { isBackendConfigured } from "../lib/supabaseClient";
import { runAdminBulkCleanup } from "./adminBulkCleanup";
import { callOptionalAdminRpc, adminRpcPageResult, getAdminCachedRead } from "../lib/adminRpc";
import { adminOptions } from "./adminOptionsService";
import {
  approveBookPurchaseRequest,
  deleteAllBookPurchaseRequests,
  deleteBookPurchaseRequest,
  getBookPurchaseRequestById,
  getBookPurchaseRequests,
  rejectBookPurchaseRequest,
} from "./bookPurchaseService";
import { hasBookPurchase } from "./bookPurchasesService";
import { getBooks, getBookById } from "./bookService";
import { getStudents, getStudentById } from "./studentService";
import { getAllPaymentMethods, getAnyPaymentMethodById } from "./paymentMethodService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { matchesSearch, paginate } from "../utils/paginate";
import {
  REQUEST_STATUS_LABELS,
  UNKNOWN_LABEL as UNKNOWN,
  getLabel,
} from "../constants/statusLabels";

async function loadLookups() {
  const [students, books, methods] = await Promise.all([
    getStudents({ complete: true }),
    getBooks(),
    getAllPaymentMethods(),
  ]);

  return {
    studentsById: new Map(students.map((item) => [String(item.id), item])),
    booksById: new Map(books.map((item) => [String(item.id), item])),
    methodsById: new Map(methods.map((item) => [String(item.id), item])),
  };
}

function buildRow(request, { studentsById, booksById, methodsById }) {
  const student = studentsById.get(String(request.studentId));
  const book = booksById.get(String(request.bookId));

  return {
    id: request.id,
    referenceNumber: request.referenceNumber,
    studentId: request.studentId,
    studentName: student?.name ?? UNKNOWN,
    studentPhone: student?.phone ?? "",
    gradeId: student?.grade ?? "",
    gradeLabel: getGradeLabel(student?.grade),
    bookId: request.bookId,
    bookTitle: book?.title ?? request.bookTitle ?? "كتاب محذوف",
    transactionId: request.transactionId,
    senderPhone: request.senderPhone ?? null,
    amount: request.amount,
    paymentMethodName: methodsById.get(String(request.paymentMethodId))?.name ?? UNKNOWN,
    createdAt: request.createdAt,
    reviewedAt: request.reviewedAt ?? null,
    status: request.status,
    statusLabel: getLabel(REQUEST_STATUS_LABELS, request.status),
  };
}

async function __getMasterBookRequestsSummary() {
  const serverSummary = await callOptionalAdminRpc("admin_book_requests_summary");
  if (serverSummary) return serverSummary;
  const requests = await getBookPurchaseRequests();

  return {
    total: requests.length,
    pending: requests.filter((item) => item.status === "pending").length,
    approved: requests.filter((item) => item.status === "approved").length,
  };
}

// البحث: اسم الطالب، رقم الطلب، رقم التحويل فقط
async function __getMasterBookRequestsPage({
  search = "",
  grade = "all",
  bookId = "all",
  status = "all",
  page = 1,
  pageSize = 15,
} = {}) {
  const server = await callOptionalAdminRpc("admin_book_requests_page", {
      p_search: search, p_grade: String(grade), p_book_id: String(bookId),
      p_status: status, p_page: Number(page), p_size: Number(pageSize),
    });
  if (server) {
    const [grades, books] = await Promise.all([getGrades(), adminOptions("books", "title")]);
    const rows = (server.rows || []).map((row) => ({
      ...row, gradeLabel: getGradeLabel(row.gradeId),
      statusLabel: getLabel(REQUEST_STATUS_LABELS, row.status),
    }));
    return adminRpcPageResult(server, rows, {
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
      books,
    });
  }
  const [requests, lookups, grades] = await Promise.all([
    getBookPurchaseRequests(),
    loadLookups(),
    getGrades(),
  ]);

  const rows = requests
    .map((request) => buildRow(request, lookups))
    .filter((row) =>
      matchesSearch([row.studentName, row.referenceNumber, row.transactionId], search),
    )
    .filter((row) => grade === "all" || String(row.gradeId) === String(grade))
    .filter((row) => bookId === "all" || String(row.bookId) === String(bookId))
    .filter((row) => status === "all" || row.status === status)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    ...paginate(rows, page, pageSize),
    filterOptions: {
      grades: grades.map((item) => ({ id: item.id, label: item.label })),
      books: [...lookups.booksById.values()].map((book) => ({ id: book.id, label: book.title })),
    },
  };
}

export async function getMasterBookRequestDetails(requestId) {
  const request = await getBookPurchaseRequestById(requestId);
  if (!request) throw new Error("الطلب غير موجود.");
  const [student, book, method, activeFromRequest] = await Promise.all([
    getStudentById(request.studentId),
    request.bookId ? getBookById(request.bookId) : null,
    request.paymentMethodId ? getAnyPaymentMethodById(request.paymentMethodId) : null,
    request.status === 'approved' ? hasBookPurchase(request.studentId, request.bookId, request.id) : false,
  ]);
  const lookups = {
    studentsById: new Map([[String(request.studentId), student]]),
    booksById: new Map([[String(request.bookId), book]]),
    methodsById: new Map([[String(request.paymentMethodId), method]]),
  };

  return {
    ...buildRow(request, lookups),
    bookPrice: book?.price ?? null,
    activeFromRequest,
  };
}

// القبول بيسجل الكتاب كمشترى للطالب (سجل ملكية منفصل عن الطلب)
async function __approveMasterBookRequest(requestId) {
  await approveBookPurchaseRequest(requestId);

  return { ok: true };
}

async function __rejectMasterBookRequest(requestId) {
  await rejectBookPurchaseRequest(requestId);

  return { ok: true };
}

// حذف الطلب (حتى المقبول) ما بيلغيش حق الطالب في الكتاب
async function __deleteMasterBookRequest(requestId) {
  if (!(await deleteBookPurchaseRequest(requestId))) throw new Error("الطلب غير موجود.");

  return { ok: true };
}

async function __deleteAllMasterBookRequests(onProgress) {
  if (isBackendConfigured) return { deletedRequests: (await runAdminBulkCleanup("books", onProgress)).removed };
  return { deletedRequests: await deleteAllBookPurchaseRequests() };
}


// Refresh student-facing cached projections after admin RPCs.
export async function approveMasterBookRequest(...args) {
  const result = await __approveMasterBookRequest(...args);
  invalidateQueryPrefixes(["student:book-requests:", "student:owned-books:", "student:book-history:"]);
  return result;
}
export async function rejectMasterBookRequest(...args) {
  const result = await __rejectMasterBookRequest(...args);
  invalidateQueryPrefixes(["student:book-requests:", "student:owned-books:", "student:book-history:"]);
  return result;
}
export async function deleteMasterBookRequest(...args) {
  const result = await __deleteMasterBookRequest(...args);
  invalidateQueryPrefixes(["student:book-requests:", "student:owned-books:", "student:book-history:"]);
  return result;
}
export async function deleteAllMasterBookRequests(...args) {
  const result = await __deleteAllMasterBookRequests(...args);
  invalidateQueryPrefixes(["student:book-requests:", "student:owned-books:", "student:book-history:"]);
  return result;
}


// Cache by authenticated admin and exact filter set; invalidated on writes.
export function getMasterBookRequestsSummary() {
  return getAdminCachedRead("getMasterBookRequestsSummary", () => __getMasterBookRequestsSummary());
}
export function getMasterBookRequestsPage(filters = {}) {
  return getAdminCachedRead(`getMasterBookRequestsPage:${JSON.stringify(filters)}`, () => __getMasterBookRequestsPage(filters));
}
