import test from "node:test";
import assert from "node:assert/strict";
import {
  bookCheckoutStatus, canReceivePayment, checkPayment, readPaymentRequest, submitPayment,
} from "../src/utils/paymentRequests.js";

const method = { id: "wallet", accountNumber: "test-wallet", isActive: true };
const book = { id: "book", availability: "available" };
const row = {
  id: "req-1", reference_number: "ref-1", student_id: "student", course_id: "course",
  plan_key: "term", amount: 120, status: "pending", transaction_id: "txn-1",
};
const target = { studentId: "student", courseId: "course" };

function fakeClient(tables) {
  return {
    from(table) {
      const filters = [];
      return {
        select() { return this; },
        eq(key, value) { filters.push([key, value]); return this; },
        async limit(n) {
          const rows = tables[table].filter((item) => filters.every(([key, value]) => item[key] === value));
          return { data: rows.slice(0, n) };
        },
      };
    },
  };
}

test("a pending order blocks both plans for this student and course only", async () => {
  const client = fakeClient({ subscription_requests: [
    { ...row, student_id: "other", id: "other" },
    { ...row, course_id: "other", id: "another" },
    { ...row, status: "rejected", id: "rejected" },
    row,
  ] });
  for (const planId of ["monthly", "term"]) {
    const pending = await readPaymentRequest(client, { ...target, planId });
    assert.equal(pending.id, row.id);
    assert.equal(pending.planId, "term");
    assert.equal(pending.amount, row.amount);
    assert.equal(pending.referenceNumber, row.reference_number);
  }
  assert.equal(await readPaymentRequest(client, { ...target, courseId: "new" }), null);
});

test("book checkout requires availability, no previous purchase and a usable payment method", () => {
  const valid = { book, owned: false, paymentMethod: method };
  assert.equal(bookCheckoutStatus(valid), "ready");
  assert.equal(bookCheckoutStatus({ ...valid, owned: true }), "owned");
  for (const unavailable of [null, {}, { availability: "unavailable" }]) {
    assert.equal(bookCheckoutStatus({ ...valid, book: unavailable }), "unavailable");
  }
  for (const paymentMethod of [null, { ...method, isActive: false }, { ...method, accountNumber: " " }]) {
    assert.equal(canReceivePayment(paymentMethod), false);
    assert.equal(bookCheckoutStatus({ ...valid, paymentMethod }), "no-method");
  }
  assert.equal(bookCheckoutStatus({ ...valid, pending: row, paymentMethod: null }), "pending");
});

test("a read error cannot be interpreted as a missing order", async () => {
  const unavailable = { from() { throw new Error("network"); } };
  await assert.rejects(readPaymentRequest(unavailable, target), /network/);
  assert.deepEqual(await checkPayment(() => readPaymentRequest(unavailable, target)), { state: "uncertain" });
  await assert.rejects(readPaymentRequest(unavailable, { bookId: "book" }), /غير مكتملة/);
});

test("the committed id is acknowledged before the receipt is read, including on read failure", async () => {
  const calls = [];
  const result = await submitPayment({
    create: async () => { calls.push("write"); return { id: row.id }; },
    onSaved: (saved) => calls.push("saved-" + saved.id),
    read: async (id) => { calls.push("read-" + id); throw new Error("network"); },
  });
  assert.deepEqual(calls, ["write", "saved-req-1", "read-req-1"]);
  assert.deepEqual(result, { state: "saved", receipt: { id: row.id } });
  assert.deepEqual(await checkPayment(async () => null, result.receipt), result);
  const client = fakeClient({ subscription_requests: [row] });
  const verified = await checkPayment((id) => readPaymentRequest(client, { ...target, id }), result.receipt);
  assert.equal(verified.receipt.referenceNumber, row.reference_number);
  assert.equal(calls.filter((call) => call === "write").length, 1);
});

test("lost write response recovers only the same transfer, account and item even after review", async () => {
  const client = fakeClient({ book_purchase_requests: [
    { ...row, book_id: "different", id: "another-book" },
    { ...row, book_id: "book", student_id: "other", id: "another-owner" },
    { ...row, book_id: "book", transaction_id: "txn-2", id: "another-txn" },
    { ...row, book_id: "book", status: "approved" },
  ] });
  const query = { studentId: "student", bookId: "book", transactionId: "txn-1" };
  let writes = 0;
  const outcome = await submitPayment({
    create: async () => { writes++; throw new TypeError("lost response"); },
    read: () => readPaymentRequest(client, query),
  });
  assert.equal(writes, 1);
  assert.equal(outcome.receipt.id, row.id);
  assert.equal(outcome.receipt.status, "approved");
  assert.equal(await readPaymentRequest(client, { ...query, transactionId: "other" }), null);
});

test("an uncertain save never repeats the write and waits for a separate check", async () => {
  let writes = 0;
  const outcome = await submitPayment({
    create: async () => { writes++; throw new TypeError("offline"); },
    read: async () => null,
  });
  assert.equal(outcome.state, "uncertain");
  assert.equal((await checkPayment(async () => { throw new Error("offline"); })).state, "uncertain");
  assert.equal((await checkPayment(async () => null)).state, "missing");
  assert.equal((await checkPayment(async () => ({ id: row.id }))).state, "saved");
  assert.equal(writes, 1);
});

test("a temporary gateway failure stays uncertain", async () => {
  const outcome = await submitPayment({
    create: async () => { throw { code: "PGRST003", status: 504 }; },
    read: async () => null,
  });
  assert.deepEqual(outcome, { state: "uncertain" });
});

test("a duplicate reconciles only when the same order exists, definitive rejections stay errors", async () => {
  const duplicate = Object.assign(new Error("duplicate"), { code: "23505" });
  const create = async () => { throw duplicate; };
  const recovered = await submitPayment({ create, read: async () => ({ id: row.id }) });
  assert.equal(recovered.receipt.id, row.id);
  await assert.rejects(submitPayment({ create, read: async () => null }), /duplicate/);
  await assert.rejects(submitPayment({
    create: async () => { throw Object.assign(new Error("invalid book"), { code: "P0001" }); },
    read: () => assert.fail("a definitive rejection should not be reported as saved"),
  }), /invalid book/);
});
