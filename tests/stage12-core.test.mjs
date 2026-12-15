import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalizeTelegramUrl, whatsappLink } from '../src/utils/contactLinks.js';
import { getGoogleDriveFolderId, normalizeGoogleDriveUrl, getYouTubeVideoId } from '../src/utils/lessonMediaUrls.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root,rel),'utf8');

test('Telegram usernames and full links normalize without duplicate @', () => {
  assert.equal(normalizeTelegramUrl('@mohamed1_2_3_4'),'https://t.me/mohamed1_2_3_4');
  assert.equal(normalizeTelegramUrl('mohamed1_2_3_4'),'https://t.me/mohamed1_2_3_4');
  assert.equal(normalizeTelegramUrl('https://t.me/mohamed1_2_3_4'),'https://t.me/mohamed1_2_3_4');
  assert.throws(()=>normalizeTelegramUrl('https://t.me/@mohamed1_2_3_4/extra'));
  assert.throws(()=>normalizeTelegramUrl('https://example.org/mohamed1_2_3_4'));
});

test('WhatsApp number uses only a validated Egyptian format', () => {
  assert.equal(whatsappLink('01115083459'),'https://wa.me/201115083459');
  assert.equal(whatsappLink('bad-number'),null);
});

test('Google Drive validates file and folder URLs and rejects YouTube in materials', () => {
  const folder='https://drive.google.com/drive/folders/1AbCdEfGhIJKlmNoP';
  assert.equal(getGoogleDriveFolderId(folder),'1AbCdEfGhIJKlmNoP');
  assert.equal(normalizeGoogleDriveUrl(folder),folder);
  assert.equal(normalizeGoogleDriveUrl('https://drive.google.com/file/d/1AbCdEfGhIJKlmNoP/view'),'https://drive.google.com/file/d/1AbCdEfGhIJKlmNoP/view');
  assert.throws(()=>normalizeGoogleDriveUrl('https://youtube.com/watch?v=dQw4w9WgXcQ'));
  assert.equal(getYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),'dQw4w9WgXcQ');
});

test('admin grading filters out auto-graded question marks before RPC and prioritizes essay questions', () => {
  const src=read('src/services/masterResultsService.jsx');
  assert.match(src,/questionRows\.sort\(\(left, right\) => Number\(right\.isEssay\)/);
  assert.match(src,/essayIds\.has\(String\(id\)\)/);
  assert.match(src,/updateResult\(resultId,\s*\{/);
});

test('admin lesson save surfaces error inside open modal and keeps form values', () => {
  const src=read('src/Page/DashboardMaster/MasterCourseContent.jsx');
  assert.match(src,/<MasterNotice type="error" onClose=\{\(\) => \{ setModalError/);
  assert.match(src,/else setModalError/);
});

test('password recovery requires a genuine Supabase recovery event, not only query mode', () => {
  const src=read('src/Page/PasswordRecovery.jsx');
  assert.match(src,/event === 'PASSWORD_RECOVERY'/);
  assert.match(src,/sessionStorage\.getItem\('alghazi:recovery-time'\)/);
  assert.match(src,/resetPasswordForEmail\(/);
});

test('student can change password, and master email request is separate from profile saving', () => {
  assert.match(read('src/Page/DashboardStudent/DashboardProfile.jsx'),/تغيير كلمة المرور/);
  const src=read('src/services/masterProfileService.jsx');
  assert.match(src,/export async function requestMasterEmailChange/);
  assert.doesNotMatch(src.match(/export async function updateMasterProfile[\s\S]*?(?=export async function requestMasterEmailChange)/)?.[0]||'',/auth\.updateUser/);
});

test('new request markers are based on last viewed time and do not approve requests', () => {
  const src=read('src/services/masterUnreadService.js');
  const sql=read('supabase/migrations/202612150003_admin_read_efficiency.sql').split('create function public.admin_lesson_access_summary')[0];
  assert.match(src,/rpc\("admin_unread_counts"/);
  assert.match(sql,/admin_seen_/);
  assert.match(sql,/statement_timestamp\(\)/);
  assert.match(sql,/status = 'pending' and created_at >/);
  assert.doesNotMatch(sql,/update public\.(subscription_requests|book_purchase_requests)\b/);
  assert.doesNotMatch(src,/approveSubscriptionRequest|approveBookPurchaseRequest/);
});

test('public contact links use stored values and do not hardcode stale WhatsApp hrefs', () => {
  for(const file of ['src/Components/Footer.jsx','src/Page/DashboardStudent/DashboardSupport.jsx']){
    const src=read(file);
    assert.match(src,/usePublicContacts/);
    assert.doesNotMatch(src,/href="https:\/\/wa\.me\//);
    assert.doesNotMatch(src,/href="https:\/\/t\.me\/mohamed25721"/);
  }
});

test('master hero offers responsive homepage link and technical support photo exists', () => {
  assert.match(read('src/Components/DashboardMaster/MasterTopbar.jsx'),/<Link to="\/" className="mt-4 inline-flex/);
  assert.match(read('src/Page/DashboardStudent/DashboardSupport.jsx'),/image=\{TechnicalSupportPhoto\}/);
});

test('book purchase shows load feedback, signed-in students never see subscription flash', () => {
  assert.match(read('src/Page/BookPurchase.jsx'),/PageLoadState loading label="جاري تحميل بيانات شراء الكتاب/);
  assert.match(read('src/Components/CourseDetails.jsx'),/!accessReady/);
});

test('chat telegram message uses student display name rather than raw UID', () => {
  const src=read('supabase/functions/_shared/chatDelivery.ts');
  assert.match(src,/profile\.data\.name/);
  assert.doesNotMatch(src,/ID: \$\{uid\}/);
});
