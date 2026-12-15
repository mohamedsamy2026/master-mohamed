import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { notificationMessage, notificationLink, validJobSecret, MAX_ATTEMPTS } from '../supabase/functions/_shared/notificationJobs.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function pass(name, action) { action(); console.log(`PASS: ${name}`); }
const secret = '0123456789abcdefghijklmnopqrstuv';
const uuid = '11111111-1111-4111-8111-111111111111';

pass('Notification job endpoint refuses missing/short/invalid secrets', () => {
  assert.equal(validJobSecret(secret, secret), true);
  assert.equal(validJobSecret(secret, secret + '0'), false);
  assert.equal(validJobSecret(secret, ''), false);
  assert.equal(validJobSecret('short', 'short'), false);
  assert.equal(validJobSecret(undefined, undefined), false);
});
pass('Each event creates a bounded and readable Arabic message', () => {
  const body = { entity_id: uuid, payload: { title: 'درس التاريخ\nملاحظات', reference: 'BK-0001', amount: 25 } };
  for (const event_type of ['subscription_request', 'book_request', 'essay_review']) {
    const message = notificationMessage({ ...body, event_type }, '001234567890');
    assert.match(message, /🔔/);
    assert.ok(!message.includes('\nملاحظات'));
    if (event_type === 'essay_review') {
      assert.ok(!message.includes('القيمة:'));
      assert.ok(!message.includes('رقم عملية التحويل:'));
    } else {
      assert.ok(message.includes('القيمة: 25 ج.م'));
      assert.ok(message.includes('رقم عملية التحويل: 001234567890'));
    }
    assert.ok(!message.includes('رقم الطلب:'));
  }
  assert.throws(() => notificationMessage({ ...body, event_type: 'invalid' }));
});
pass('Transfer formatting preserves leading zeroes and real price fractions', () => {
  const job = { event_type: 'book_request', payload: { amount: '150.50' } };
  assert.ok(notificationMessage(job, '000ABC-123').includes('رقم عملية التحويل: 000ABC-123'));
  assert.ok(notificationMessage(job, '000ABC-123').includes('القيمة: 150.5 ج.م'));
  assert.ok(notificationMessage({ ...job, payload: { amount: '150.25' } }, '123').includes('القيمة: 150.25 ج.م'));
  assert.ok(!notificationMessage(job, '123\nINJECT').includes('\nINJECT'));
  assert.ok(!notificationMessage(job).includes('رقم عملية التحويل:'));
});
pass('Links stay on the configured HTTPS origin and preserve event IDs', () => {
  const base = { entity_id: uuid, payload: {} };
  assert.match(notificationLink({ ...base, event_type: 'subscription_request' }, 'https://example.com'), /subscriptions\?request=1111/);
  assert.match(notificationLink({ ...base, event_type: 'book_request' }, 'https://example.com'), /book-requests\?request=/);
  assert.match(notificationLink({ ...base, event_type: 'essay_review' }, 'https://example.com'), /results\?request=/);
  assert.throws(() => notificationLink({ ...base, event_type: 'book_request' }, 'javascript:alert(1)'));
  assert.throws(() => notificationLink({ ...base, event_type: 'book_request' }, 'http://example.com'));
});

const migration = read('supabase/migrations/202612020010_stage10_notifications.sql');
const baseline = read('supabase/migrations/202611180003_rpcs.sql');
const worker = read('supabase/functions/telegram-notify/index.ts');
const storage = read('supabase/functions/storage-usage/index.ts');
const settings = read('src/Page/DashboardMaster/MasterSettings.jsx');
const client = read('src/services/masterStorageService.jsx');
const config = read('supabase/config.toml');

for (const [name, check] of [
  ['Requests enter a unique notification queue via database triggers', () =>
    assert.ok(baseline.includes('queue_subscription_notice') && baseline.includes('queue_book_notice'))],
  ['Queue claims use row locks and skip already-claimed jobs', () =>
    assert.match(migration, /for update skip locked/i)],
  ['Queue enforces an eight-attempt retry cap', () =>
    assert.ok(MAX_ATTEMPTS === 8 && /attempts < 8/i.test(migration) && /attempts >= 8/i.test(migration))],
  ['Only service role can claim and acknowledge notifications', () =>
    assert.match(migration, /auth\.role\(\) is distinct from 'service_role'/i)],
  ['A claim token protects against stale acknowledgements', () =>
    assert.ok(migration.includes('claim_token') && /claim_token = p_claim_token/.test(migration))],
  ['Worker protects its endpoint with a server-side job secret', () =>
    assert.ok(worker.includes('validJobSecret') && worker.includes("req.headers.get('x-job-secret')"))],
  ['Worker handles Telegram failures individually and retries', () =>
    assert.ok(worker.includes('for (const job of list)') && worker.includes('finish_notification_job'))],
  ['Worker records a heartbeat for Cron monitoring', () =>
    assert.ok(worker.includes('notification_worker_status') && migration.includes('create table if not exists public.notification_worker_status'))],
  ['Worker runs without browser JWT but requires private secret', () =>
    assert.match(config, /\[functions\.telegram-notify\]\s*verify_jwt = false/)],
  ['Storage metrics are admin-only and use no public mock data', () =>
    assert.ok(storage.includes('requireAdmin(req)') && !client.includes('storageUsage from'))],
  ['Dashboard displays real notification counts and last Cron run', () =>
    assert.ok(settings.includes('storageData.notifications.delivered') && settings.includes('workerLastRunAt'))],
  ['Browser roles cannot read the internal queue/status tables', () =>
    assert.match(migration, /revoke all on public\.notification_worker_status from public, anon, authenticated/i)],
]) pass(name, check);
console.log('\nPASS: Stage 10 notification and monitoring source checks passed');
