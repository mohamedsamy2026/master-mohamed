import assert from "node:assert/strict";
import test from "node:test";
import { examAnswerLimitError } from "../src/utils/examAnswerLimits.js";
import { studentContactEditError, studentNameError } from "../src/utils/studentContactValidation.js";

test("essay length counts Unicode code points and keeps the original answer", () => {
  const accepted = { essay: "😀".repeat(4000) };
  const rejected = { essay: accepted.essay + "س" };
  assert.equal(examAnswerLimitError(accepted), "");
  assert.match(examAnswerLimitError(rejected), /4000/);
  assert.equal([...rejected.essay].length, 4001);
});

test("draft size limits use UTF-8 bytes across all essays", () => {
  const draft = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [i, "س".repeat(4000)]));
  assert.match(examAnswerLimitError(draft), /حجم المسودة/);
  delete draft[0];
  assert.equal(examAnswerLimitError(draft), "");
});

test("student contact validation accepts valid Arabic names and protects existing untouched fields", () => {
  assert.equal(studentNameError("محمد أحمد"), "");
  assert.match(studentNameError("اسم١٢٣"), /اسم/);
  const previous = { name: "Legacy 12", phone: "old value", guardianPhone: null };
  assert.equal(studentContactEditError(previous, previous), "");
  assert.match(studentContactEditError({ ...previous, guardianPhone: "not a phone" }, previous), /ولي الأمر/);
  assert.match(studentContactEditError({ name: "محمد أحمد", phone: "01012345678", guardianPhone: "01012345678" }), /مختلفًا/);
  assert.equal(studentContactEditError({ name: "محمد أحمد", phone: "+201012345678", guardianPhone: null }), "");
});
