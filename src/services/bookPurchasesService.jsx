import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { v4 as uuidv4 } from "uuid";

import bookPurchases from "../data/bookPurchases";

// سجل ملكية الكتب: منفصل عن طلبات الشراء، فحذف الطلب ما بيلغيش حق الطالب في الكتاب.

export async function getBookPurchases() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("book_purchases").select("*").is('revoked_at',null))).map(camelize);}

  return bookPurchases.map((purchase) => ({ ...purchase }));
}

/** Preserve purchase evidence when an original book is deleted. */
async function __getBookPurchaseHistoryByStudentId(studentId) {
  if (isBackendConfigured) {
    const rows = await readComplete(count => requireSupabase().from('book_purchases')
      .select('id,book_id,historical_book_id,book_title,purchased_at,delivery_type,grant_source,ownership_version', count ? { count: 'exact' } : {})
      .eq('student_id', studentId).is('revoked_at', null).order('purchased_at', { ascending: false }).order('id'));
    return rows.map(r=>({id:r.id,bookId:r.historical_book_id,title:r.book_title,purchasedAt:r.purchased_at,
      deliveryType:r.delivery_type,grantSource:r.grant_source,currentBookId:r.book_id,ownershipVersion:r.ownership_version}));
  }
  return bookPurchases.filter(p=>String(p.studentId)===String(studentId))
    .map(p=>({id:p.id,bookId:p.bookId,title:p.bookTitle||'كتاب تم شراؤه',purchasedAt:p.purchasedAt}));
}

async function __getPurchasedBookIdsByStudentId(studentId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("book_purchases").select("historical_book_id").eq("student_id",studentId).is('revoked_at',null))).map(r=>r.historical_book_id);}

  return bookPurchases
    .filter((purchase) => String(purchase.studentId) === String(studentId))
    .map((purchase) => String(purchase.bookId));
}

export async function hasBookPurchase(studentId, bookId, requestId = null) {
  if (!studentId || !bookId) return false;
  if (isBackendConfigured) {
    const query = requireSupabase().from('book_purchases').select('id').eq('student_id', studentId)
      .eq('historical_book_id', bookId).is('revoked_at', null);
    if (requestId) query.eq('request_id', requestId);
    return (await unwrap(query.limit(1))).length > 0;
  }

  return bookPurchases.some(
    (purchase) =>
      String(purchase.studentId) === String(studentId) &&
      String(purchase.bookId) === String(bookId) && (!requestId || purchase.requestId === requestId),
  );
}

export const getOwnedBookFile = bookId => unwrap(requireSupabase().rpc('owned_book_download', { p_book_id: bookId }));

async function __createBookPurchase({ studentId, bookId, requestId = null }) {
  if(isBackendConfigured){throw Error("ملكية الكتب تُنشأ فقط عن طريق قبول الطلب على السيرفر");}

  const existing = bookPurchases.find(
    (purchase) =>
      String(purchase.studentId) === String(studentId) &&
      String(purchase.bookId) === String(bookId),
  );

  if (existing) return { ...existing };

  const purchase = {
    id: `book-purchase-record-${uuidv4().slice(0, 8)}`,
    studentId,
    bookId,
    requestId,
    purchasedAt: new Date().toISOString(),
  };

  bookPurchases.push(purchase);

  return { ...purchase };
}

async function __deleteBookPurchasesByStudentId(studentId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("book_purchases").delete().eq("student_id",studentId).select("id"))).length;}

  let count = 0;

  for (let index = bookPurchases.length - 1; index >= 0; index -= 1) {
    if (String(bookPurchases[index].studentId) === String(studentId)) {
      bookPurchases.splice(index, 1);
      count += 1;
    }
  }

  return count;
}

async function __deleteBookPurchasesByBookId(bookId) {
  if(isBackendConfigured){throw Error("لا يمكن حذف ملكية الطالب عند حذف الكتاب؛ سجل الملكية محفوظ حسب القرار المعتمد");}

  let count = 0;

  for (let index = bookPurchases.length - 1; index >= 0; index -= 1) {
    if (String(bookPurchases[index].bookId) === String(bookId)) {
      bookPurchases.splice(index, 1);
      count += 1;
    }
  }

  return count;
}


// Keep ownership/history for deleted books; cache only the read projection.
export async function getBookPurchaseHistoryByStudentId(studentId) {
  if (!studentId) return [];
  return getCachedQuery(`student:book-history:${studentId}`, () => __getBookPurchaseHistoryByStudentId(studentId), 8000);
}
export async function getPurchasedBookIdsByStudentId(studentId) {
  if (!studentId) return [];
  return getCachedQuery(`student:owned-books:${studentId}`, () => __getPurchasedBookIdsByStudentId(studentId), 8000);
}
export async function createBookPurchase(...args) {
  const result = await __createBookPurchase(...args);
  invalidateQueryPrefixes(["student:owned-books:", "student:book-history:"]);
  return result;
}
export async function deleteBookPurchasesByStudentId(...args) {
  const result = await __deleteBookPurchasesByStudentId(...args);
  invalidateQueryPrefixes(["student:owned-books:", "student:book-history:"]);
  return result;
}
export async function deleteBookPurchasesByBookId(...args) {
  const result = await __deleteBookPurchasesByBookId(...args);
  invalidateQueryPrefixes(["student:owned-books:", "student:book-history:"]);
  return result;
}
