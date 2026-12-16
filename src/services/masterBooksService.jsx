import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {
  getAdminBookDriveFile,
  createBook,
  deleteAllBooks,
  deleteBook,
  getBookById,
  getBooks,
  isBookAvailable,
  updateBook,
} from "./bookService";
import { BOOK_DELIVERY_LABELS, driveBookDestination, parseDriveBookLink } from '../utils/bookDelivery';
import { getBookPurchases } from "./bookPurchasesService";
import { deleteBookPurchaseRequestsByBookId, getBookPurchaseRequests } from "./bookPurchaseService";
import { getGrades } from "./gradeService";
import { getGradeLabel } from "../utils/gradeUtils";
import { matchesSearch, paginate } from "../utils/paginate";
import { BOOK_AVAILABILITY_LABELS, getLabel } from "../constants/statusLabels";

function requireText(value, message) {
  const text = String(value ?? "").trim();

  if (!text) throw new Error(message);

  return text;
}

async function gradeOptions() {
  const grades = await getGrades();

  return grades.map((grade) => ({ id: grade.id, label: grade.label, stage: grade.stage }));
}

function buildRow(book, purchases, requests) {
  const state = isBookAvailable(book) ? "available" : "unavailable";

  return {
    id: book.id,
    title: book.title,
    description: book.description ?? "",
    gradeId: book.grade,
    gradeLabel: getGradeLabel(book.grade),
    category: book.category ?? "",
    price: book.price,
    image: book.image,
    availability: state,
    availabilityLabel: getLabel(BOOK_AVAILABILITY_LABELS, state),
    deliveryType: book.deliveryType ?? 'paper',
    buyersCount: purchases.filter((item) => String(item.bookId) === String(book.id)).length,
    requestsCount: requests.filter((item) => String(item.bookId) === String(book.id)).length,
  };
}

export async function getMasterBooksSummary() {
  const books = await getBooks();

  return {
    total: books.length,
    available: books.filter((book) => isBookAvailable(book)).length,
    unavailable: books.filter((book) => !isBookAvailable(book)).length,
  };
}

// البحث باسم الكتاب أو رقمه
export async function getMasterBooksPage({
  search = "",
  grade = "all",
  availability = "all",
  page = 1,
  pageSize = 9,
} = {}) {
  if(isBackendConfigured){
    const [data,options]=await Promise.all([
      unwrap(requireSupabase().rpc('admin_books_page',{
        p_search:search,p_grade:String(grade),p_availability:availability,p_page:Number(page),p_size:Number(pageSize)
      })),gradeOptions()
    ]);
    return {rows:(data.rows||[]).map((originalRow)=>{
      const row = { ...originalRow };
      delete row.created_at;
      return {
      ...row,gradeLabel:getGradeLabel(row.gradeId),
      availabilityLabel:getLabel(BOOK_AVAILABILITY_LABELS,row.availability)
    };
    }),pagination:{page:data.page,pageSize:data.pageSize,pageCount:data.pageCount,total:data.total},gradeOptions:options};
  }
  const [books, purchases, requests, options] = await Promise.all([
    getBooks(),
    getBookPurchases(),
    getBookPurchaseRequests(),
    gradeOptions(),
  ]);

  const rows = books
    .map((book) => buildRow(book, purchases, requests))
    .filter((row) => matchesSearch([row.title, row.id], search))
    .filter((row) => grade === "all" || String(row.gradeId) === String(grade))
    .filter((row) => availability === "all" || row.availability === availability);

  return { ...paginate(rows, page, pageSize), gradeOptions: options };
}

export async function getMasterBookPreview(bookId) {
  if (isBackendConfigured) {
    const db = requireSupabase();
    const [book, owned, requests] = await Promise.all([
      getBookById(bookId),
      db.from('book_purchases').select('id', { count: 'exact', head: true }).eq('historical_book_id', bookId).is('revoked_at', null),
      db.from('book_purchase_requests').select('id', { count: 'exact', head: true }).eq('book_id', bookId),
    ]);
    if (!book) throw Error('الكتاب غير موجود.');
    if (owned.error || requests.error) throw owned.error ?? requests.error;
    return { ...buildRow(book, [], []), buyersCount: owned.count, requestsCount: requests.count };
  }
  const [book, purchases, requests] = await Promise.all([
    getBookById(bookId),
    getBookPurchases(),
    getBookPurchaseRequests(),
  ]);

  if (!book) throw new Error("الكتاب غير موجود.");

  return buildRow(book, purchases, requests);
}

export async function getMasterBookForm(bookId = null) {
  const options = await gradeOptions();

  if (!bookId) {
    return {
      gradeOptions: options,
      form: {
        title: "",
        description: "",
        grade: options[0]?.id ?? "",
        price: "",
        image: "",
        availability: "available",
        deliveryType: 'paper',
        driveUrl: '',
      },
    };
  }

  const book = await getBookById(bookId);

  if (!book) throw new Error("الكتاب غير موجود.");

  return {
    gradeOptions: options,
    form: {
      title: book.title,
      description: book.description ?? "",
      grade: book.grade,
      price: String(book.price ?? ""),
      image: book.image ?? "",
      imagePublicId: book.imagePublicId ?? null,
      availability: isBookAvailable(book) ? "available" : "unavailable",
      deliveryType: book.deliveryType || 'paper',
      driveUrl: book.deliveryType && book.deliveryType !== 'paper' ? (await getAdminBookDriveFile(bookId)) ?? '' : '',
    },
  };
}

export async function saveMasterBook(bookId, form) {
  const title = requireText(form.title, "اسم الكتاب مطلوب.");
  const gradeId = requireText(form.grade, "الصف الدراسي مطلوب.");
  const price = Number(form.price);
  const deliveryType = form.deliveryType ?? 'paper';
  if (!Object.hasOwn(BOOK_DELIVERY_LABELS, deliveryType)) throw Error('اختر نوع كتاب صالحًا.');
  const driveFile = deliveryType === 'paper' ? null : parseDriveBookLink(form.driveUrl);
  if (deliveryType !== 'paper' && !driveFile) throw Error('أدخل رابط ملف Google Drive صالحًا.');

  if (form.price === "" || !Number.isFinite(price) || price < 0 || price > 1000000)
    throw new Error("سعر الكتاب غير صحيح.");

  const grades = await gradeOptions();
  const stage = grades.find((item) => item.id === gradeId)?.stage ?? "";

  const data = {
    title,
    grade: gradeId,
    category: stage,
    description: String(form.description ?? "").trim(),
    price,
    image: form.image || "",
    imagePublicId: form.imagePublicId || null,
    availability: form.availability === "unavailable" ? "unavailable" : "available",
    deliveryType,
    driveUrl: driveFile ? driveBookDestination(driveFile, true) : '',
  };

  if (bookId) {
    const book = await updateBook(bookId, data);

    return { id: book.id };
  }

  const book = await createBook(data);

  return { id: book.id };
}

// الكتاب غير المتاح: مفيش طلب جديد، لكن اللي اشتراه قبل كده يفضل عنده
export async function setMasterBookAvailability(bookId, availability) {
  await updateBook(bookId, {
    availability: availability === "unavailable" ? "unavailable" : "available",
  });

  return { ok: true };
}

export async function getMasterBookDeleteSummary(bookId) {
  if (isBackendConfigured) {
    const summary = await unwrap(requireSupabase().rpc("admin_delete_summary", { p_kind: "book", p_id: bookId }));
    if (!summary?.title) throw new Error("العنصر غير موجود.");
    return summary;
  }
  const [book, purchases, requests] = await Promise.all([
    getBookById(bookId),
    getBookPurchases(),
    getBookPurchaseRequests(),
  ]);

  if (!book) throw new Error("الكتاب غير موجود.");

  return {
    title: book.title,
    buyersCount: purchases.filter((item) => String(item.bookId) === String(bookId)).length,
    requestsCount: requests.filter((item) => String(item.bookId) === String(bookId)).length,
  };
}

export async function getMasterBooksDeleteAllSummary() {
  if (isBackendConfigured) {
    const summary = await unwrap(requireSupabase().rpc("admin_delete_summary", { p_kind: "book", p_id: null }));
    return summary;
  }
  const [books, purchases, requests] = await Promise.all([
    getBooks(),
    getBookPurchases(),
    getBookPurchaseRequests(),
  ]);

  return {
    booksCount: books.length,
    buyersCount: purchases.length,
    requestsCount: requests.length,
  };
}

// ملاحظة Supabase: الحذف المتسلسل هيبقى CASCADE أو RPC واحدة، والصفحات متتغيرش.
export async function deleteMasterBook(bookId) {
  const book = await getBookById(bookId);

  if (!book) throw new Error("الكتاب غير موجود.");

  if(!isBackendConfigured)await deleteBookPurchaseRequestsByBookId(bookId);
  await deleteBook(bookId);

  return { title: book.title };
}

export async function deleteAllMasterBooks() {
  const ids = await deleteAllBooks();

  if(!isBackendConfigured)for (const id of ids)await deleteBookPurchaseRequestsByBookId(id);

  return { deletedBooks: ids.length };
}
