import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildExamDateTime, parseExamDateTime, examDateTimePreview } from '../src/utils/examDateTime.js';

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (file) => readFileSync(path.join(projectRoot, file), 'utf8');

test('exam date picker accepts genuine four-digit year and 24-hour time', () => {
  const value = '2026-12-14T18:05';
  assert.equal(buildExamDateTime({ day: '14', month: '12', year: '2026', time: '18:05' }), value);
  assert.deepEqual(parseExamDateTime(value), { day: '14', month: '12', year: '2026', time: '18:05' });
  assert.notEqual(examDateTimePreview(value), '');
});

test('exam picker prevents appended-year error, invalid calendar dates and malformed times', () => {
  const base = { day: '14', month: '12', year: '2026', time: '18:05' };
  for (const year of ['202655', '202666', '20', '9999']) {
    assert.equal(buildExamDateTime({ ...base, year }), '', `year ${year}`);
  }
  assert.equal(buildExamDateTime({ ...base, month: '2', day: '31' }), '');
  assert.equal(buildExamDateTime({ ...base, year: '2026', month: '2', day: '29' }), '');
  assert.equal(buildExamDateTime({ ...base, year: '2028', month: '2', day: '29' }), '2028-02-29T18:05');
  assert.equal(buildExamDateTime({ ...base, time: '25:05' }), '');
  assert.equal(examDateTimePreview('202655-12-14T18:05'), '');
});

test('exam form uses bounded calendar selectors, not free year input', () => {
  const form = read('src/Page/DashboardMaster/MasterExamForm.jsx');
  const field = read('src/Components/DashboardMaster/Shared/MasterExamDateTimeField.jsx');
  assert.match(form, /<MasterExamDateTimeField/);
  assert.doesNotMatch(form, /type="datetime-local"/);
  assert.match(field, /aria-label=\{`\$\{label\} - السنة`\}/);
  assert.match(field, /type="time"/);
  assert.doesNotMatch(field, /Invalid Date/);
});

test('new exams publish by default, while existing exam state is preserved', () => {
  const service = read('src/services/masterExamsService.jsx');
  const newExam = service.match(/if \(!examId\) \{[\s\S]*?published: (true|false),/);
  assert.ok(newExam);
  assert.equal(newExam[1], 'true');
  assert.match(service, /published: exam\.published !== false/);
});
