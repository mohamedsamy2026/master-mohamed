import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { studentFromProfile } from "../src/utils/studentProfile.js";

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

test("student profile is mapped without changing the source row", () => {
  const source = { id: "s1", grade_id: "g1", guardian_phone: "010" };
  const result = studentFromProfile(source);
  assert.deepEqual(result, { id: "s1", gradeId: "g1", grade: "g1", guardianPhone: "010" });
  assert.deepEqual(source, { id: "s1", grade_id: "g1", guardian_phone: "010" });
  assert.equal(studentFromProfile(null), null);
});

test("student collections distinguish loading, error and genuine empty states", () => {
  const components = ["DashboardCourses", "DashboardHome", "DashboardExams", "DashboardResults", "DashboardBooks"];
  for (const component of components) {
    const source = read(`Page/DashboardStudent/${component}.jsx`);
    assert.match(source, /PageLoadState/, `${component} must have a progress and error UI`);
    assert.match(source, /setIsLoading\(true\)/, `${component} starts in loading`);
    assert.match(source, /setIsLoading\(false\)/, `${component} ends loading`);
    assert.match(source, /loadError/, `${component} must not treat a failure as no data`);
    assert.match(source, /onRetry/, `${component} must offer a retry`);
  }
});

test("public data sections and critical detail views no longer return a blank screen during loading", () => {
  const views = [
    "Components/Courses.jsx", "Components/Books/BooksSection.jsx", "Page/Books.jsx",
    "Components/CourseDetails.jsx", "Components/ExamResult.jsx",
    "Page/Subscription.jsx", "Page/DashboardStudent/LessonPage.jsx", "Page/DashboardStudent/ExamInterface.jsx",
  ];
  for (const view of views) {
    const source = read(view);
    assert.match(source, /PageLoadState/, `${view}: missing pending/error component`);
  }
});

test("the shared load UI contains distinct progress and retry feedback", () => {
  const source = read("Components/Shared/PageLoadState.jsx");
  assert.match(source, /aria-busy/);
  assert.match(source, /role=\{error \? "alert" : "status"\}/);
  assert.match(source, /إعادة المحاولة/);
  assert.match(source, /جاري تحميل البيانات/);
});
