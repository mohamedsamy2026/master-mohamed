// Supabase sends failed one-time recovery links back in the URL fragment
// (sometimes in the query string). Treat these as errors, not as recovery grants.
const RECOVERY_URL_ERROR_KEYS = ['error', 'error_code', 'error_description'];

function parseUrl(url) {
  try { return new URL(url); } catch { return null; }
}

export function getPasswordRecoveryLinkError(url) {
  const parsed = parseUrl(url);
  if (!parsed) return '';
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  const code = (fragment.get('error_code') || parsed.searchParams.get('error_code') || '').toLowerCase();
  const error = (fragment.get('error') || parsed.searchParams.get('error') || '').toLowerCase();
  const description = (fragment.get('error_description') || parsed.searchParams.get('error_description') || '').toLowerCase();
  if (!code && !error && !description) return '';
  if (code === 'otp_expired' || code === 'otp_disabled' || description.includes('invalid or has expired')) {
    return 'رابط استعادة كلمة المرور غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا وافتح أحدث رسالة تصلك.';
  }
  if (error === 'access_denied' || code === 'access_denied') {
    return 'تعذّر التحقق من رابط استعادة كلمة المرور. اطلب رابطًا جديدًا وحاول مرة أخرى.';
  }
  return 'تعذّر فتح رابط استعادة كلمة المرور. اطلب رابطًا جديدًا وحاول مرة أخرى.';
}

export function withoutPasswordRecoveryLinkError(url) {
  const parsed = parseUrl(url);
  if (!parsed) return '/reset-password';
  // Don't strip successful recovery tokens; Supabase must process those itself.
  if (!getPasswordRecoveryLinkError(url)) return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  for (const name of RECOVERY_URL_ERROR_KEYS) parsed.searchParams.delete(name);
  parsed.hash = '';
  if (parsed.searchParams.get('mode') === 'recover') parsed.searchParams.delete('mode');
  return `${parsed.pathname}${parsed.search}`;
}
