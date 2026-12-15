import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  getCachedQuery,
  invalidateQueryPrefixes,
  clearQueryCache,
} from '../src/lib/queryCache.js';

const src = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('cache deduplicates concurrent requests and reuses fresh data', async () => {
  clearQueryCache();
  let calls = 0;
  const load = async () => { calls++; return [{ id: 1 }]; };
  const [first, second] = await Promise.all([
    getCachedQuery('student:results:a', load, 1000),
    getCachedQuery('student:results:a', load, 1000),
  ]);
  assert.strictEqual(first, second);
  assert.strictEqual(await getCachedQuery('student:results:a', load, 1000), first);
  assert.equal(calls, 1);
});

test('private keys isolate students and account clearing forces a refetch', async () => {
  clearQueryCache();
  let calls = 0;
  const load = async (id) => { calls++; return { id }; };
  assert.deepEqual(await getCachedQuery('student:enrollments:a', () => load('a'), 1000), {id:'a'});
  assert.deepEqual(await getCachedQuery('student:enrollments:b', () => load('b'), 1000), {id:'b'});
  assert.equal(calls, 2);
  clearQueryCache();
  await getCachedQuery('student:enrollments:a', () => load('a'), 1000);
  assert.equal(calls, 3);
});

test('invalidation triggers fresh data without modifying unrelated categories', async () => {
  clearQueryCache();
  let courses = 0;
  let results = 0;
  const getCourses = () => getCachedQuery('courses:published', async () => ++courses, 1000);
  const getResults = () => getCachedQuery('student:results:s1', async () => ++results, 1000);
  assert.equal(await getCourses(), 1);
  assert.equal(await getResults(), 1);
  invalidateQueryPrefixes('student:results:');
  assert.equal(await getResults(), 2);
  assert.equal(await getCourses(), 1);
});

test('failed requests are not cached and can be retried', async () => {
  clearQueryCache();
  let n = 0;
  const loader = async () => {
    if (++n === 1) throw new Error('offline');
    return 'ok';
  };
  await assert.rejects(() => getCachedQuery('courses:published', loader, 1000), /offline/);
  assert.equal(await getCachedQuery('courses:published', loader, 1000), 'ok');
  assert.equal(n, 2);
});

test('expired cache entries are refreshed', async () => {
  clearQueryCache();
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await getCachedQuery('books:grade:g1', load, 2), 1);
  await new Promise((resolve) => setTimeout(resolve, 6));
  assert.equal(await getCachedQuery('books:grade:g1', load, 2), 2);
});

test('an invalidated pending request cannot repopulate the cache', async () => {
  clearQueryCache();
  let resolveOld;
  const old = getCachedQuery('student:results:s1', () => new Promise((resolve) => {
    resolveOld = resolve;
  }), 1000);
  // Loader is queued on a microtask.
  await Promise.resolve();
  invalidateQueryPrefixes('student:results:');
  const latest = getCachedQuery('student:results:s1', async () => 'fresh', 1000);
  resolveOld('stale');
  assert.equal(await old, 'stale');
  assert.equal(await latest, 'fresh');
  assert.equal(await getCachedQuery('student:results:s1', async () => 'unexpected', 1000), 'fresh');
});

test('result-history page uses batch lookups and does not mutate a cached array', () => {
  const page = src('Page/DashboardStudent/DashboardResults.jsx');
  assert.match(page, /getExamsByIds\(uniqueExamIds\)/);
  assert.match(page, /const sortedResults = \[\.\.\.results\]\.sort\(/);
  assert.doesNotMatch(page, /uniqueExamIds\.map\(\(examId\) => getExamById/);
  assert.doesNotMatch(page, /uniqueCourseIds\.map\(\(courseId\) => getCourseById/);
});

test('auth and mutations explicitly invalidate private caches', () => {
  assert.match(src('context/AuthContext.jsx'), /clearQueryCache\(\)/);
  assert.match(src('services/authService.jsx'), /clearQueryCache\(\)/);
  const cases = [
    ['services/courseService.jsx', 'courses:'],
    ['services/enrollmentService.jsx', 'student:enrollments:'],
    ['services/examService.jsx', 'exams:published:'],
    ['services/resultService.jsx', 'student:results:'],
    ['services/bookPurchaseService.jsx', 'student:owned-books:'],
    ['services/masterSubscriptionsService.jsx', 'student:enrollments:'],
    ['services/masterBookRequestsService.jsx', 'student:owned-books:'],
  ];
  for (const [file, key] of cases) {
    assert.ok(src(file).includes(`"${key}"`), `${file} must invalidate ${key}`);
  }
});
