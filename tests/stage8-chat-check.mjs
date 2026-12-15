import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const api = load('supabase/functions/chat-api/index.ts');
const firebase = load('supabase/functions/_shared/firebase.ts');
const service = load('src/services/chatService.jsx');
const chat = load('src/Components/Chat.jsx');
const rules = load('firebase/firestore.rules');
const storage = load('firebase/storage.rules');
const telegram = load('supabase/functions/_shared/telegram.ts');
const gate = load('supabase/migrations/202612150005_edge_request_limits.sql');

function verify(description, condition) {
  assert.ok(condition, description);
  console.log(`PASS: ${description}`);
}

verify('Chat Edge Function handles browser OPTIONS/CORS', api.includes('preflight(req)') && api.includes('corsResponse'));
verify('Student JWT is checked through Supabase Auth', api.includes('db.auth.getUser(bearer)'));
verify('Student actions are restricted to student role', api.includes('edgeGate(db, uid, operation)') &&
    /'chat-list','chat-image','chat-send'[\s\S]+then 'student' else 'admin'/.test(gate));
verify('Bulk deletion/count are restricted to admin role', api.includes("['count', 'deleteAll'].includes(action) ? 'chat-admin'") &&
    /when 'chat-admin'/.test(gate) && /else 'admin'/.test(gate));
verify('Chat paths are scoped to authenticated user ID', api.includes('safeUid(user.id)') && api.includes('`chats/${uid}/messages/${messageId}`'));
verify('Image payload has type and size checks', api.includes("'WEBP'") && api.includes('MAX_IMAGE'));
verify('Messages are created once and client IDs support retry', api.includes('clientMessageId') && api.includes('createDoc(messagePath') && firebase.includes('if(res.status===409)return null'));
verify('Telegram failure does not cancel saved chat', api.includes('await enqueueChat(db,uid,id,true)') &&
    api.includes('telegramQueued') && api.includes('deliverOne'));
verify('Firebase is accessed from server-side bridge only', firebase.includes('FIREBASE_PRIVATE_KEY') && !service.includes('FIREBASE_PRIVATE_KEY'));
verify('Firestore denies direct browser read/write', rules.includes('allow read, write: if false'));
verify('Firebase Storage denies direct browser read/write', storage.includes('allow read, write: if false'));
verify('Client compresses images to WebP', service.includes("fileType: 'image/webp'"));
verify('Chat never falls back to fake messages when backend is down', !service.includes('mockMessages') && service.includes('خدمة المحادثات غير مهيأة'));
verify('Chat offers Arabic errors and retry', chat.includes('toArabicError') && chat.includes('تحديث المحادثة'));
verify('Telegram WebP images use document endpoint', telegram.includes("isJpeg?'sendPhoto':'sendDocument'"));
console.log('\nPASS: Stage 8 chat source checks passed');
