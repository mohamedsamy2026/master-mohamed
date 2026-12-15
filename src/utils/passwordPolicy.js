// One simple rule for new passwords across sign-up, change and recovery.
// Supabase may enforce additional project-wide safeguards; report those honestly.
export const MIN_NEW_PASSWORD_LENGTH = 8;
export function getNewPasswordError(password) {
  if (typeof password !== 'string' || !password) return 'اكتب كلمة المرور.';
  if (password.length < MIN_NEW_PASSWORD_LENGTH) {
    return `كلمة المرور لازم تكون ${MIN_NEW_PASSWORD_LENGTH} أحرف على الأقل.`;
  }
  return '';
}
