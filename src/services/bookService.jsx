import { requireSupabase, unwrap, isBackendConfigured } from "../lib/supabaseClient";
import { v4 as uuidv4 } from "uuid";
import {deleteImage} from "./mediaService";

import books from "../data/books";

// availability: "available" (الافتراضي) أو "unavailable"
export function isBookAvailable(book) {
  return book.availability !== "unavailable";
}

export async function getBooks() {
  if(isBackendConfigured)return (await unwrap(requireSupabase().from("books").select("*").order("created_at",{ascending:false}))).map(toBook);
  return books.map((book) => ({ ...book }));
}

export async function getBookById(bookId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("books").select("*").eq("id",bookId));return rows.length?toBook(rows[0]):null;}
  const book = books.find((item) => String(item.id) === String(bookId));

  return book ? { ...book } : null;
}

export async function getBooksByStudentGrade(grade) {
  if(isBackendConfigured)return (await unwrap(requireSupabase().from("books").select("*").eq("grade_id",grade))).map(toBook);
  return books.filter((book) => String(book.grade) === String(grade));
}

// خدمات لوحة المستر
export async function createBook(data) {
  if(isBackendConfigured){const row={title:data.title,description:data.description||"",grade_id:data.grade||null,category:data.category||null,price:Number(data.price||0),image_url:data.imageUrl||data.image||null,image_public_id:data.imagePublicId||null,availability:data.availability||"available"};return toBook(await unwrap(requireSupabase().from("books").insert(row).select().single()));}

  const book = {
    id: `BOOK-${Math.floor(1000 + Math.random() * 9000)}-${uuidv4().slice(0, 4)}`,
    availability: "available",
    ...data,
  };

  books.push(book);

  return { ...book };
}

export async function updateBook(bookId, patch) {
  if(isBackendConfigured){const old=await getBookById(bookId);const m={title:"title",description:"description",grade:"grade_id",category:"category",price:"price",image:"image_url",imageUrl:"image_url",imagePublicId:"image_public_id",availability:"availability"};const row=Object.fromEntries(Object.entries(patch).filter(([k])=>m[k]).map(([k,v])=>[m[k],v]));const saved=toBook(await unwrap(requireSupabase().from("books").update(row).eq("id",bookId).select().single()));if(old?.imagePublicId&&saved.imagePublicId!==old.imagePublicId){try{await deleteImage(old.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة الكتاب القديمة بعد حفظ التعديل.',error?.message);}}return saved;}

  const book = books.find((item) => String(item.id) === String(bookId));

  if (!book) throw new Error("الكتاب غير موجود.");

  Object.assign(book, patch); // عايز سؤال فيه

  return { ...book }; // عايز سؤال فيه
}

export async function deleteBook(bookId) {
  if(isBackendConfigured){const old=await getBookById(bookId);const done=(await unwrap(requireSupabase().from("books").delete().eq("id",bookId).select("id"))).length>0;if(done&&old?.imagePublicId){try{await deleteImage(old.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة الكتاب المحذوف.',error?.message);}}return done;}

  const index = books.findIndex((item) => String(item.id) === String(bookId));

  if (index === -1) return false; // عايز سؤال فيه

  books.splice(index, 1);

  return true;
}

export async function deleteAllBooks() {
  if(isBackendConfigured){const old=await getBooks();const rows=await unwrap(requireSupabase().from("books").delete().not("id","is",null).select("id"));for(const b of old)if(b.imagePublicId){try{await deleteImage(b.imagePublicId);}catch(error){console.warn('تعذّر تنظيف صورة كتاب محذوف.',error?.message);}}return rows.map(r=>r.id);}

  const ids = books.map((book) => book.id);

  books.splice(0, books.length);

  return ids;
}

function toBook(b){return {...b,grade:b.grade_id,image:b.image_url,imagePublicId:b.image_public_id};}
