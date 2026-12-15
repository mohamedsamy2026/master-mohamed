export function canReceivePayment(method) {
  return Boolean(method?.id && method.isActive === true && String(method.accountNumber ?? "").trim());
}

export function bookCheckoutStatus({ book, owned, pending, paymentMethod }) {
  if (pending) return "pending";
  if (owned) return "owned";
  if (book?.availability !== "available") return "unavailable";
  if (!canReceivePayment(paymentMethod)) return "no-method";
  return "ready";
}

// RLS also enforces ownership. A pending subscription belongs to the course,
// regardless of the selected plan. A recovery lookup must match the transfer
// even if an admin has already processed it.
export async function readPaymentRequest(client, { studentId, courseId, bookId, id, transactionId }) {
  if (!studentId || Boolean(courseId) === Boolean(bookId)) throw new Error("بيانات الطلب غير مكتملة.");
  let query = client.from(courseId ? "subscription_requests" : "book_purchase_requests")
    .select(courseId ? "id,reference_number,status,amount,plan_key" : "id,reference_number,status,amount")
    .eq("student_id", studentId)
    .eq(courseId ? "course_id" : "book_id", courseId || bookId);
  if (id) query = query.eq("id", id);
  else if (transactionId) query = query.eq("transaction_id", transactionId);
  else query = query.eq("status", "pending");
  query = query.limit(1);
  if (typeof query.abortSignal === "function") query = query.abortSignal(AbortSignal.timeout(12_000));
  const { data, error } = await query;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("تعذّر التحقق من الطلب.");
  const row = data[0];
  if (!row) return null;
  if (!row.id) throw new Error("تعذّر التحقق من الطلب.");
  return {
    id: row.id, referenceNumber: row.reference_number, status: row.status,
    amount: row.amount, planId: row.plan_key,
  };
}

// Only a successful read with no matching row permits a manual retry. A failed
// read is not proof of absence, and a returned UUID always means a committed write.
export async function checkPayment(read, saved = null) {
  try {
    const receipt = await read(saved?.id);
    if (receipt?.id && (!saved || receipt.id === saved.id)) return { state: "saved", receipt };
    if (!saved) return { state: receipt === null ? "missing" : "uncertain" };
  } catch {
    if (!saved) return { state: "uncertain" };
  }
  return { state: "saved", receipt: saved };
}

export async function submitPayment({ create, read, onSaved = () => {} }) {
  let saved;
  try {
    saved = await create();
  } catch (error) {
    // A duplicate can be the first write whose response never reached us.
    const duplicate = error?.code === "23505" || error?.message === "transaction id already used";
    const rejected = [400, 401, 403, 404, 422].includes(Number(error?.status)) ||
      /^(22|23|42|P0)/.test(error?.code || "") || error?.code === "PGRST202";
    if (rejected && !duplicate) throw error;
    if (duplicate) {
      const result = await checkPayment(read);
      if (result.state === "missing") throw error;
      return result;
    }
  }
  if (!saved?.id) {
    const result = await checkPayment(read);
    // The write may still be committing during the first read.
    return result.state === "missing" ? { state: "uncertain" } : result;
  }
  onSaved(saved);
  if (saved.referenceNumber) return { state: "saved", receipt: saved };
  return checkPayment(read, saved);
}
