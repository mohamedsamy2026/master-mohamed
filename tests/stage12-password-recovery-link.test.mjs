import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPasswordRecoveryLinkError, withoutPasswordRecoveryLinkError } from '../src/utils/passwordRecoveryLink.js';

const denied = 'http://localhost:5173/reset-password?mode=recover#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
test('invalid and expired Supabase email links show an actionable Arabic warning', () => {
  assert.match(getPasswordRecoveryLinkError(denied), /انتهت صلاحيته/);
  assert.match(getPasswordRecoveryLinkError('https://example.test/reset-password?error_code=otp_expired'), /اطلب رابطًا جديدًا/);
  assert.match(getPasswordRecoveryLinkError('http://localhost:5173/reset-password#error=access_denied'), /تعذّر التحقق/);
});
test('expired link error is removed from address bar without revealing OTP details', () => {
  assert.equal(withoutPasswordRecoveryLinkError(denied), '/reset-password');
  assert.equal(withoutPasswordRecoveryLinkError('https://example.test/reset-password?mode=recover&error_code=otp_expired'), '/reset-password');
});
test('successful Supabase recovery token URLs are not stripped', () => {
  const success = 'http://localhost:5173/reset-password?mode=recover#access_token=example&refresh_token=example&type=recovery';
  assert.equal(getPasswordRecoveryLinkError(success), '');
  assert.equal(withoutPasswordRecoveryLinkError(success), '/reset-password?mode=recover#access_token=example&refresh_token=example&type=recovery');
});
test('password recovery UI shows Supabase link error and requires verified recovery event', () => {
  const src = readFileSync(new URL('../src/Page/PasswordRecovery.jsx', import.meta.url), 'utf8');
  assert.match(src, /getPasswordRecoveryLinkError\(window\.location\.href\)/);
  assert.match(src, /sessionStorage\.removeItem\('alghazi:recovery-time'\)/);
  assert.match(src, /event === 'PASSWORD_RECOVERY' && session\?\.user/);
  assert.match(src, /role="alert"/);
});
