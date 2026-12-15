import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCachedQuery, getCachedQuerySnapshot, invalidateQueryPrefixes, clearQueryCache } from '../src/lib/queryCache.js';

const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

test('admin dashboard shows the existing snapshot on return without another request', async () => {
  clearQueryCache();
  let calls = 0;
  const key = 'master:dashboard:admin-a';
  const load = async () => ({ students: ++calls });
  assert.equal(getCachedQuerySnapshot(key), undefined);
  await getCachedQuery(key, load, 45000);
  assert.deepEqual(getCachedQuerySnapshot(key), { students: 1 });
  assert.deepEqual(await getCachedQuery(key, load, 45000), { students: 1 });
  assert.equal(calls, 1);
});

test('expired admin dashboard snapshot stays visible while fetching updated data', async () => {
  clearQueryCache();
  const key = 'master:dashboard:admin-a';
  await getCachedQuery(key, async () => 'old', 1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  let resolveNew;
  const pending = getCachedQuery(key, () => new Promise((resolve) => { resolveNew = resolve; }), 45000);
  await Promise.resolve();
  assert.equal(getCachedQuerySnapshot(key), 'old');
  resolveNew('new');
  assert.equal(await pending, 'new');
  assert.equal(getCachedQuerySnapshot(key), 'new');
});

test('admin cache does not leak on account changes, manual invalidation or pending invalidation', async () => {
  clearQueryCache();
  await getCachedQuery('master:dashboard:a', async () => 'a', 45000);
  await getCachedQuery('master:dashboard:b', async () => 'b', 45000);
  assert.equal(getCachedQuerySnapshot('master:dashboard:b'), 'b');
  invalidateQueryPrefixes('master:dashboard:');
  assert.equal(getCachedQuerySnapshot('master:dashboard:a'), undefined);
  assert.equal(getCachedQuerySnapshot('master:dashboard:b'), undefined);
  let complete;
  const pending = getCachedQuery('master:dashboard:a', () => new Promise((resolve) => { complete = resolve; }), 45000);
  await Promise.resolve();
  clearQueryCache();
  complete('old');
  await pending;
  assert.equal(getCachedQuerySnapshot('master:dashboard:a'), undefined);
});

test('admin home is keyed by account, includes a refresh control and invalidates on relevant writes', () => {
  const page = src('Page/DashboardMaster/MasterHome.jsx');
  const service = src('services/masterDashboardService.jsx');
  assert.match(page, /getCachedMasterDashboardSummary\(adminId\)/);
  assert.match(page, /result\.adminId === adminId/);
  assert.match(page, /invalidateMasterDashboardSummary\(\)/);
  assert.match(service, /master:dashboard:/);
  for (const file of ['studentService', 'courseService', 'examService', 'resultService', 'subscriptionService', 'bookPurchaseService', 'enrollmentService']) {
    assert.match(src(`services/${file}.jsx`), /master:dashboard:/, `${file} must invalidate dashboard`);
  }
});
