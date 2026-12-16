import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLimitedJsonObject, RequestBodyError } from '../supabase/functions/_shared/limitedJson.mjs';

test('public phone login rejects oversized payload even when Content-Length is omitted', async () => {
  const request = new Request('https://example.test/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '01000000000', password: 'x'.repeat(5000) }),
  });
  await assert.rejects(readLimitedJsonObject(request, 2048), (error) => error instanceof RequestBodyError && error.status === 413);
});

test('public phone login accepts valid small JSON and rejects nonobjects/malformed bodies', async () => {
  const valid = new Request('https://example.test/login', { method: 'POST', body: JSON.stringify({ phone: '01000000000', password: 'validpassword' }) });
  assert.equal((await readLimitedJsonObject(valid)).phone, '01000000000');
  for (const body of ['[1,2]', '{broken', 'null', '']) {
    const request = new Request('https://example.test/login', { method: 'POST', body });
    await assert.rejects(readLimitedJsonObject(request), (error) => error instanceof RequestBodyError && error.status === 400);
  }
});

test('phone login fails closed when rate limit database reads or writes fail', () => {
  const code = readFileSync(new URL('../supabase/functions/resolve-login/index.ts', import.meta.url), 'utf8');
  assert.match(code, /readLimitedJsonObject\(req, 2048\)/);
  assert.match(code, /rpc\('reserve_phone_login'/);
  assert.match(code, /if\(limitError\|\|typeof allowed!=='boolean'\)return response\(/);
  assert.match(code, /if\(!allowed\)return response\(/);
});

test('hosting security headers are additive and SPA rewrites remain intact', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);
  const headers = Object.fromEntries(config.headers.flatMap(route => route.headers.map(header => [header.key, header.value])));
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Content-Security-Policy'], /base-uri 'self'; object-src 'none'; frame-ancestors 'none'/);
  assert.match(headers['Content-Security-Policy'], /script-src 'self'; frame-src https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com https:\/\/drive\.google\.com; form-action 'self'/);
  assert.match(headers['Content-Security-Policy-Report-Only'], /frame-src.+youtube.+drive\.google\.com/);
});

test('public Firebase rules deny direct access and chat checks server-side user identity', () => {
  const firestore = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  const storage = readFileSync(new URL('../firebase/storage.rules', import.meta.url), 'utf8');
  assert.match(firestore, /allow read, write: if false/);
  assert.match(storage, /allow read, write: if false/);
  const chat = readFileSync(new URL('../supabase/functions/chat-api/index.ts', import.meta.url), 'utf8');
  assert.match(chat, /db\.auth\.getUser\(bearer\)/);
  assert.match(chat, /const uid = safeUid\(user\.id\)/);
  assert.match(chat, /edgeGate\(db, uid, operation\)/);
});
