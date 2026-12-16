import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import { requireSupabase, unwrap, isBackendConfigured } from "../lib/supabaseClient";
import { deleteImage } from "./mediaService";

// availability: "available" (الافتراضي) أو "unavailable"
export function isBookAvailable(book) {
  return book.availability !== "unavailable";
}

export async function getBooks() {
  return getCachedQuery("books:catalog", async () => {
    const rows = await readComplete(count => requireSupabase().from("books")
      .select("*", count ? { count: "exact" } : {}).order("created_at", { ascending: false }).order("id"));
    return rows.map(toBook);
  }, 30_000);
}

export async function getBookById(bookId) {
  const rows = await unwrap(requireSupabase().from("books").select("*").eq("id", bookId));
  return rows.length ? toBook(rows[0]) : null;
}

export async function getBooksByStudentGrade(grade) {
  if (grade === undefined || grade === null) return [];
  return getCachedQuery(`books:grade:${grade}`, async () => {
    const rows = await unwrap(requireSupabase().from("books").select("*").eq("grade_id", grade));
    return rows.map(toBook);
  }, 30_000);
}

// خدمات لوحة المستر
async function __createBook(data) {
  const row = { title: data.title, description: data.description || '', grade_id: data.grade || null,
    category: data.category || null, price: Number(data.price || 0), image_url: data.imageUrl || data.image || null,
    image_public_id: data.imagePublicId || null, availability: data.availability || 'available',
    delivery_type: data.deliveryType || 'paper' };
  return saveBookDelivery(null, row, data.driveUrl);
}

async function __updateBook(bookId, patch) {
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

async function __deleteBook(bookId) {
  const old = await getBookById(bookId);
  const rows = await unwrap(requireSupabase().from("books").delete().eq("id", bookId).select("id"));
  if (rows.length && old?.imagePublicId) {
    try { await deleteImage(old.imagePublicId); }
    catch (error) { console.warn('تعذّر تنظيف صورة الكتاب المحذوف.', error?.message); }
  }
  return rows.length > 0;
}

async function __deleteAllBooks() {
  const old = await getBooks();
  const rows = await unwrap(requireSupabase().from("books").delete().not("id", "is", null).select("id"));
  for (const book of old) {
    if (!book.imagePublicId) continue;
    try { await deleteImage(book.imagePublicId); }
    catch (error) { console.warn('تعذّر تنظيف صورة كتاب محذوف.', error?.message); }
  }
  return rows.map(row => row.id);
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
