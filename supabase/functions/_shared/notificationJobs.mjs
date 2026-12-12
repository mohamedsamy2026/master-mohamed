export const MAX_ATTEMPTS = 8;

const LABELS = {
  subscription_request: 'طلب اشتراك جديد',
  book_request: 'طلب كتاب جديد',
  essay_review: 'امتحان يحتاج تصحيحًا',
};

const PATHS = {
  subscription_request: '/dashboard-master/subscriptions',
  book_request: '/dashboard-master/book-requests',
  essay_review: '/dashboard-master/results',
};

export function notificationMessage(job) {
  const event = String(job?.event_type || '');
  const label = LABELS[event];
  if (!label) throw new Error('Unsupported notification type');
  const title = String(job.payload?.title || '').replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, 160);
  const reference = String(job.payload?.reference || '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 50);
  const amount = Number(job.payload?.amount);
  const parts = [`🔔 ${label}`];
  if (title) parts.push(`المحتوى: ${title}`);
  if (reference) parts.push(`رقم الطلب: ${reference}`);
  if (event !== 'essay_review' && job.payload?.amount != null && Number.isFinite(amount) && amount >= 0) {
    parts.push(`القيمة: ${amount.toFixed(2)} ج.م`);
  }
  return parts.join('\n');
}

export function notificationLink(job, siteUrl) {
  const event = String(job?.event_type || '');
  const path = PATHS[event];
  if (!path) throw new Error('Unsupported notification type');
  const site = new URL(siteUrl);
  if (site.protocol !== 'https:' && !(site.hostname === 'localhost' && site.protocol === 'http:')) {
    throw new Error('PUBLIC_SITE_URL must be HTTPS');
  }
  const url = new URL(path, site);
  if (typeof job.entity_id === 'string' && /^[a-f0-9-]{36}$/i.test(job.entity_id)) {
    url.searchParams.set('request', job.entity_id);
  }
  return url.href;
}

export function validJobSecret(expected, incoming) {
  return typeof expected === 'string' && expected.length >= 32 &&
    typeof incoming === 'string' && incoming.length === expected.length &&
    // No secret values are written to logs or returned to callers.
    expected === incoming;
}
