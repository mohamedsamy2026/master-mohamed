import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  isAuthorizedTelegramActor,
  resolveTelegramStudent,
  selectTelegramImage,
  deterministicTelegramMessageId,
  validTelegramImageBytes,
  TELEGRAM_SELECTION_TTL_MS,
} from '../supabase/functions/_shared/telegramReply.mjs';

const test = (name, action) => {
  action();
  console.log(`PASS: ${name}`);
};
const studentA = '11111111-1111-4111-8111-111111111111';
const studentB = '22222222-2222-4222-8222-222222222222';

const actor = (id, chat) => isAuthorizedTelegramActor(id, chat, '1001', '-3001');
test('Bot only accepts the configured Telegram admin user and chat', () => {
  assert.equal(actor('1001', '-3001'), true);
  assert.equal(actor('1002', '-3001'), false);
  assert.equal(actor('1001', '-3002'), false);
});
test('Reply-to selects only a student mapped to the configured admin chat', () => {
  const input = { replyToId: 500, replyMapping: { uid: studentA, chatId: '-3001' }, authorizedChatId: '-3001', selected: { uid: studentB } };
  assert.equal(resolveTelegramStudent(input), studentA);
  assert.equal(resolveTelegramStudent({ ...input, replyMapping: null }), null);
  assert.equal(resolveTelegramStudent({ ...input, replyMapping: { uid: studentA, chatId: '-3002' } }), null);
});
test('Inline selection works only before 30-minute expiry', () => {
  const now = Date.now();
  const input = { replyToId: null, replyMapping: null, selected: { uid: studentB, updatedAt: new Date(now - 1000).toISOString() }, authorizedChatId: '-3001', now };
  assert.equal(resolveTelegramStudent(input), studentB);
  assert.equal(resolveTelegramStudent({ ...input, selected: { uid: studentB, updatedAt: new Date(now - TELEGRAM_SELECTION_TTL_MS - 1).toISOString() } }), null);
  assert.equal(resolveTelegramStudent({ ...input, selected: { uid: studentB, updatedAt: new Date(now + 60_000).toISOString() } }), null);
});
test('Telegram photo selection avoids >500KB assets', () => {
  assert.equal(selectTelegramImage({ photo: [{ file_id: 'small', file_size: 20000 }, { file_id: 'large', file_size: 510000 }, { file_id: 'best', file_size: 450000 }] }).fileId, 'best');
  assert.match(selectTelegramImage({ photo: [{ file_id: 'bad', file_size: 510000 }] }).error, /500/);
  assert.equal(selectTelegramImage({ document: { file_id: 'doc', file_size: 2000, mime_type: 'image/webp' } }).extension, 'webp');
  assert.ok(selectTelegramImage({ document: { file_id: 'doc', file_size: 2000, mime_type: 'application/pdf' } }).error);
});
test('Image content signature and size validated', () => {
  assert.equal(validTelegramImageBytes(Uint8Array.from([0xff, 0xd8, 0xff]), 'image/jpeg'), true);
  assert.equal(validTelegramImageBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), 'image/jpeg'), false);
  assert.equal(validTelegramImageBytes(new Uint8Array(500001), 'image/jpeg'), false);
});

const firstId = await deterministicTelegramMessageId(1234567);
const againId = await deterministicTelegramMessageId(1234567);
const nextId = await deterministicTelegramMessageId(1234568);
assert.equal(firstId, againId);
assert.notEqual(firstId, nextId);
assert.match(firstId, /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
console.log('PASS: Replayed update creates the same UUID (idempotent student chat)');

const root = new URL('../', import.meta.url);
const source = readFileSync(new URL('supabase/functions/telegram-webhook/index.ts', root), 'utf8');
const firebase = readFileSync(new URL('supabase/functions/_shared/firebase.ts', root), 'utf8');
const config = readFileSync(new URL('supabase/config.toml', root), 'utf8');
const sync = readFileSync(new URL('src/Components/Chat/useStudentChat.js', root), 'utf8');
const setup = readFileSync(new URL('scripts/stage9-telegram-webhook.mjs', root), 'utf8');
for (const [name, pattern, text] of [
  ['Webhook requires Telegram secret header', /X-Telegram-Bot-Api-Secret-Token/, source],
  ['Webhook checks server-side Supabase student role', /\.eq\('role', 'student'\)/, source],
  ['Replies use create-only Firestore messages', /createDoc\(messagePath/, source],
  ['Reply duplicate handling checks prior messages', /getDoc\(messagePath\)/, source],
  ['Telegram photo and WebP image storage is validated', /validTelegramImageBytes/, source],
  ['Commands support manual selection cancellation', /command === '\/cancel'/, source],
  ['Firebase provides create-only documents', /export async function createDoc/, firebase],
  ['Telegram webhook has function-scoped JWT bypass', /\[functions\.telegram-webhook\]\s*verify_jwt = false/, config],
  ['Student chat refreshes messages after Telegram reply', /setTimeout\(\(\) => void refresh\(\), delay\)[\s\S]*?await getMessages\(after,/, sync],
  ['Webhook registration enables callback and message updates', /allowed_updates: \['message', 'callback_query'\]/, setup],
]) {
  assert.match(text, pattern, name);
  console.log(`PASS: ${name}`);
}
console.log('\nPASS: All Stage 9 Telegram source checks passed');
