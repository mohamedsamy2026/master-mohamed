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

export function notificationMessage(job, transactionId, senderPhone) {
  const event = String(job?.event_type || '');
  const label = LABELS[event];
  if (!label) throw new Error('Unsupported notification type');
  const title = String(job.payload?.title || '').replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, 160);
  const transfer = String(transactionId ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 256);
  const amount = Number(job.payload?.amount);
  const parts = [`🔔 ${label}`];
  if (title) parts.push(`المحتوى: ${title}`);
  if (event !== 'essay_review') {
    const phone = String(senderPhone ?? '');
    parts.push(`الرقم المحوّل منه: ${/^01[0125][0-9]{8}$/.test(phone) ? phone : 'غير مسجل'}`);
    if (transfer) parts.push(`رقم عملية التحويل: ${transfer}`);
  }
  if (event !== 'essay_review' && job.payload?.amount != null && Number.isFinite(amount) && amount >= 0) {
    parts.push(`القيمة: ${amount} ج.م`);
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
  return validServiceSecret(expected, incoming, 32);
}

export function validServiceSecret(expected, incoming, minimum) {
  if (typeof expected !== 'string' || expected.length < minimum || expected.length > 1024 ||
      typeof incoming !== 'string' || incoming.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected.charCodeAt(index) ^ incoming.charCodeAt(index);
  }
  return difference === 0;
}
