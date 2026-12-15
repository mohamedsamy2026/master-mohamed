import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePaymentSenderPhone, isPaymentSenderPhone } from '../src/utils/paymentSenderPhone.js';
import { notificationMessage } from '../supabase/functions/_shared/notificationJobs.mjs';
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
test('valid Egyptian phones and Arabic digits retain zero', () => {
  for (const p of ['01012345678','01112345678','01212345678','01512345678','٠١٠١٢٣٤٥٦٧٨','۰۱۰۱۲۳۴۵۶۷۸']) assert.ok(isPaymentSenderPhone(p));
  assert.equal(normalizePaymentSenderPhone('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  for (const p of ['',null,'01312345678','0101234567','010123456789','0101234567x','+201012345678','01012345678\nextra']) assert.equal(isPaymentSenderPhone(p),false);
});
test('notification amounts and phone, preserving reference zeros', () => {
  for (const event_type of ['subscription_request','book_request']) {
    const job = {event_type,payload:{amount:'100.00',reference:'BK-123',title:'test'}};
    const message = notificationMessage(job,'00123','01012345678');
    assert.match(message,/الرقم المحوّل منه: 01012345678/);
    assert.match(message,/رقم عملية التحويل: 00123/);
    assert.match(message,/القيمة: 100 ج.م/);
    assert.ok(!message.includes('BK-123'));
    assert.match(notificationMessage({...job,payload:{amount:'100.50'}},'1'),/100.5 ج.م/);
    assert.match(notificationMessage(job,'1'),/غير مسجل/);
  }
  assert.doesNotMatch(notificationMessage({event_type:'essay_review',payload:{amount:100}},'1','01012345678'),/01012345678|القيمة|رقم عملية التحويل/);
});
test('both payment routes, services and admin details connect the new field', () => {
  for (const [page,svc,master,admin,rpc] of [['Subscription','subscriptionService','masterSubscriptionsService','MasterSubscriptions','subscription'],['BookPurchase','bookPurchaseService','masterBookRequestsService','MasterBookRequests','book']]) {
    assert.match(read(`src/Page/${page}.jsx`),/senderPhone: normalizedSenderPhone/);
    assert.match(read(`src/services/${svc}.jsx`),new RegExp(`create_${rpc}_request_with_sender_phone`));
    assert.match(read(`src/services/${svc}.jsx`),/p_sender_phone:normalizedSenderPhone/);
    assert.match(read(`src/services/${master}.jsx`),/senderPhone: request.senderPhone/);
    assert.match(read(`src/Page/DashboardMaster/${admin}.jsx`),/details.senderPhone/);
  }
  const sql = read('supabase/migrations/202612150001_stage12_4_sender_phone.sql');
  assert.match(sql,/student_id = auth.uid\(\)/);
  assert.match(sql,/grant execute .* to authenticated/);
  const worker = read('supabase/functions/telegram-notify/index.ts');
  assert.match(worker,/status,transaction_id,sender_phone/);
  assert.match(worker,/acquire_notification_worker/);
  assert.match(worker,/release_notification_worker/);
});
