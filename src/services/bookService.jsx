import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import { requireSupabase, unwrap, isBackendConfigured } from "../lib/supabaseClient";
import { v4 as uuidv4 } from "uuid";
import {deleteImage} from "./mediaService";

import books from "../data/books";

// availability: "available" (الافتراضي) أو "unavailable"
export function isBookAvailable(book) {
  return book.availability !== "unavailable";
}

export async function getBooks() {
  if (isBackendConfigured) return getCachedQuery("books:catalog", async () => {
    const rows = await readComplete(count => requireSupabase().from("books")
      .select("*", count ? { count: "exact" } : {}).order("created_at", { ascending: false }).order("id"));
    return rows.map(toBook);
  }, 30_000);
  return books.map((book) => ({ ...book }));
}

export async function getBookById(bookId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("books").select("*").eq("id",bookId));return rows.length?toBook(rows[0]):null;}
  const book = books.find((item) => String(item.id) === String(bookId));

  return book ? { ...book } : null;
}

export async function getBooksByStudentGrade(grade) {
  if (grade === undefined || grade === null) return [];
  return getCachedQuery(`books:grade:${grade}`, async () => {
    if(isBackendConfigured)return (await unwrap(requireSupabase().from("books").select("*").eq("grade_id",grade))).map(toBook);
    return books.filter((book) => String(book.grade) === String(grade));
  }, 30_000);
}

// خدمات لوحة المستر
async function __createBook(data) {
  if (isBackendConfigured) {
    const row = { title: data.title, description: data.description || '', grade_id: data.grade || null,
      category: data.category || null, price: Number(data.price || 0), image_url: data.imageUrl || data.image || null,
      image_public_id: data.imagePublicId || null, availability: data.availability || 'available',
      delivery_type: data.deliveryType || 'paper' };
    return saveBookDelivery(null, row, data.driveUrl);
  }

  const book = {
    id: `BOOK-${Math.floor(1000 + Math.random() * 9000)}-${uuidv4().slice(0, 4)}`,
    availability: "available",
    ...data,
  };

  books.push(book);

  return { ...book };
}

async function __updateBook(bookId, patch) {
  if (isBackendConfigured) {
    const old = await getBookById(bookId);
    const fields = { title: 'title', description: 'description', grade: 'grade_id', category: 'category', price: 'price',
      image: 'image_url', imageUrl: 'image_url', imagePublicId: 'image_public_id', availability: 'availability', deliveryType: 'delivery_type' };
    const row = Object.fromEntries(Object.entries(patch).filter(([name]) => fields[name]).map(([name, value]) => [fields[name], value]));
    const saved = Object.hasOwn(row, 'delivery_type') || Object.hasOwn(patch, 'driveUrl')
      ? await saveBookDelivery(bookId, row, patch.driveUrl)
      : toBook(await unwrap(requireSupabase().from('books').update(row).eq('id', bookId).select().single()));
    if (old?.imagePublicId && saved.imagePublicId !== old.imagePublicId) {
      try { await deleteImage(old.imagePublicId); }
      catch (error) { console.warn('تعذّر تنظيف صورة الكتاب القديمة بعد حفظ التعديل.', error?.message); }
    }
    return saved;
  }

  const book = books.find((item) => String(item.id) === String(bookId));

  if (!book) throw new Error("الكتاب غير موجود.");

  Object.assign(book, patch); // عايز سؤال فيه

  return { ...book }; // عايز سؤال فيه
}

async function __deleteBook(bookId) {
  if(isBackendConfigured){const old=await getBookById(bookId);const done=(await unwrap(requireSupabase().from("books").delete().eq("id",bookId).select("id"))).length>0;if(done&&old?.imagePublicId){try{await deleteImage(old.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة الكتاب المحذوف.',error?.message);}}return done;}

  const index = books.findIndex((item) => String(item.id) === String(bookId));

  if (index === -1) return false; // عايز سؤال فيه

  books.splice(index, 1);

  return true;
}

async function __deleteAllBooks() {
  if(isBackendConfigured){const old=await getBooks();const rows=await unwrap(requireSupabase().from("books").delete().not("id","is",null).select("id"));for(const b of old)if(b.imagePublicId){try{await deleteImage(b.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة كتاب محذوف.',error?.message);}}return rows.map(r=>r.id);}

  const ids = books.map((book) => book.id);

  books.splice(0, books.length);

  return ids;
}


// Invalidate catalogue for all grades following successful admin changes.
export async function createBook(...args) {
  const result = await __createBook(...args);
  invalidateQueryPrefixes(["books:", "master:dashboard:", "master:list:"]);
  return result;
}
export async function updateBook(...args) {
  const result = await __updateBook(...args);
  invalidateQueryPrefixes(["books:", "master:dashboard:", "master:list:"]);
  return result;
}
export async function deleteBook(...args) {
  const result = await __deleteBook(...args);
  invalidateQueryPrefixes(["books:", "master:dashboard:", "master:list:"]);
  return result;
}
export async function deleteAllBooks(...args) {
  const result = await __deleteAllBooks(...args);
  invalidateQueryPrefixes(["books:", "master:dashboard:", "master:list:"]);
  return result;
}

async function saveBookDelivery(id, row, driveUrl) {
  const book = await unwrap(requireSupabase().rpc('save_book_delivery', { p_book_id: id, p_data: row, p_drive_url: driveUrl || null }));
  return toBook(book);
}

export function getAdminBookDriveFile(bookId) {
  return isBackendConfigured ? unwrap(requireSupabase().rpc('admin_book_drive_file', { p_book_id: bookId })) : null;
}

function toBook(b){return {...b,grade:b.grade_id,image:b.image_url,imagePublicId:b.image_public_id,deliveryType:b.delivery_type ?? 'paper'};}
