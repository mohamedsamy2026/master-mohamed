import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getStudentExamAction } from '../src/utils/studentExamPresentation.js';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('a student who has not submitted sees begin exam only', () => {
  assert.deepEqual(getStudentExamAction('exam-1', []), {to:'/dashboard-student/exams/exam-1',label:'بدء الاختبار',status:''});
});
test('submitted exam routes directly to result with completed label', () => {
  assert.deepEqual(getStudentExamAction('exam-1', [{examId:'exam-1',status:'graded'}]), {to:'/exam-result/exam-1',label:'عرض النتيجة',status:'تم أداء الاختبار'});
});
test('submitted essays waiting for teacher show correction status', () => {
  assert.deepEqual(getStudentExamAction('exam-1', [{examId:'exam-1',status:'needs_review'}]), {to:'/exam-result/exam-1',label:'عرض النتيجة',status:'قيد التصحيح'});
});
test('a failed results lookup does not invite a student to retake exam', () => {
  assert.equal(getStudentExamAction('exam-1', null).label, 'الذهاب للاختبارات');
});
test('lesson fetches the authenticated student results and uses student action instead of static begin link', () => {
  const src = read('src/Page/DashboardStudent/LessonPage.jsx');
  assert.match(src, /const studentId = profile\?\.id/);
  assert.match(src, /isBackendConfigured \? studentId : getCurrentStudent\(/);
  assert.match(src, /getStudentExamStates\(currentStudentId, rows\.map\(exam => exam\.id\)\)/);
  assert.match(src, /getStudentExamAction\(relatedExam\?\.id, studentExamResults\)/);
  assert.match(src, /to=\{relatedExamAction\.to\}/);
  assert.match(src, /\{relatedExamAction\.label\}/);
  assert.doesNotMatch(src, /to=\{`\/dashboard-student\/exams\/\$\{relatedExam\.id\}`\}/);
});
test('public page section loading remains unchanged and clears the fixed navbar', () => {
  for (const file of ['src/Components/Courses.jsx','src/Components/Books/BooksSection.jsx']) {
    const src = read(file);
    assert.match(src, /className="pt-32 pb-20 lg:pt-36"/);
    assert.match(src, /PageLoadState loading=/);
  }
});
test('master email request is named clearly, without claiming it was tested on the client account', () => {
  const src = read('src/Page/DashboardMaster/MasterSettings.jsx');
  assert.match(src, /SectionCard title="طلب تغيير البريد الإلكتروني"/);
  assert.match(src, /"طلب تغيير البريد الإلكتروني"/);
});
test('chat notification keeps student display name and ID only for internal routing', () => {
  const src=read('supabase/functions/_shared/chatDelivery.ts');
  assert.match(src, /String\(profile\.data\.name \|\| ''\)\.trim\(\)\.slice\(0, 70\) \|\| 'طالب'/);
  assert.match(src, /رسالة من الطالب: \$\{name\}/);
  assert.doesNotMatch(src, /ID: \$\{uid\}/);
});
