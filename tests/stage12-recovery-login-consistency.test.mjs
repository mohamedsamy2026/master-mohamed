import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getNewPasswordError, MIN_NEW_PASSWORD_LENGTH } from '../src/utils/passwordPolicy.js';
import { updateRecoveredPasswordAndVerify } from '../src/services/passwordRecoveryService.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const account = { id: 'student-123', email: 'correct-account@example.test' };

function fakeAuth({ updateError = null, loginError = null, loginUser = account } = {}) {
  const events = [];
  return {
    events,
    getUser: async () => ({ data: { user: account }, error: null }),
    updateUser: async data => {
      events.push(['updateUser', data]);
      return { data: { user: account }, error: updateError };
    },
    signInWithPassword: async data => {
      events.push(['signInWithPassword', data]);
      return { data: { user: loginUser, session: { access_token: 'opaque' } }, error: loginError };
    },
  };
}

test('one simple minimum applies to signup, profile and recovery (not existing user logins)', () => {
  assert.equal(MIN_NEW_PASSWORD_LENGTH, 8);
  assert.match(getNewPasswordError('1234567'), /8/);
  assert.equal(getNewPasswordError('12345678'), '');
  assert.match(read('src/Components/Signup.jsx'), /getNewPasswordError\(formData\.password\)/);
  assert.match(read('src/Page/DashboardStudent/DashboardProfile.jsx'), /getNewPasswordError\(passwords\.next\)/);
  assert.match(read('src/Page/PasswordRecovery.jsx'), /getNewPasswordError\(next\)/);
  const login = read('src/Components/Login.jsx');
  assert.match(login, /signIn\(formData\.identifier\.trim\(\), formData\.password\)/);
  assert.doesNotMatch(login, /password\.length < [0-9]+/);
});

test('recovery only reports verified login when new password genuinely authenticates', async () => {
  const auth = fakeAuth();
  const result = await updateRecoveredPasswordAndVerify(auth, 'testPassword12');
  assert.deepEqual(result, { email: account.email, userId: account.id });
  assert.deepEqual(auth.events.map(event => event[0]), ['updateUser', 'signInWithPassword']);
  assert.deepEqual(auth.events[1][1], { email: account.email, password: 'testPassword12' });
});

test('recovery update errors are not reported as successful and never attempt login', async () => {
  const auth = fakeAuth({ updateError: Object.assign(new Error('weak password'), { code: 'weak_password' }) });
  await assert.rejects(updateRecoveredPasswordAndVerify(auth, '12345678'), /weak password/);
  assert.deepEqual(auth.events.map(event => event[0]), ['updateUser']);
});

test('post-update login failure is distinct from password-update error', async () => {
  const auth = fakeAuth({ loginError: Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials' }) });
  await assert.rejects(updateRecoveredPasswordAndVerify(auth, 'testPassword12'), error => error.code === 'post_reset_verification_failed' && /التحقق/.test(error.message));
});

test('different account after verification is rejected', async () => {
  const auth = fakeAuth({ loginUser: { id: 'student-456', email: 'someone-else@example.test' } });
  await assert.rejects(updateRecoveredPasswordAndVerify(auth, 'testPassword12'), error => error.code === 'post_reset_verification_failed');
});

test('recovery page delays form until verification, ties recovery marker to same user, and displays email', () => {
  const src = read('src/Page/PasswordRecovery.jsx');
  assert.match(src, /'checking'/);
  assert.match(src, /setStage\('reset'\)/);
  assert.match(src, /sessionStorage\.getItem\('alghazi:recovery-user'\) === session\.user\.id/);
  assert.match(src, /updateRecoveredPasswordAndVerify\(auth, next\)/);
  assert.match(src, /signOut\(\{ scope: 'local' \}\)/);
  assert.match(src, /recoveryEmail/);
  assert.match(read('src/context/AuthContext.jsx'), /'alghazi:recovery-user'/);
});
