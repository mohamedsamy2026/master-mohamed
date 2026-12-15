export const BOOK_DELIVERY_LABELS = { paper: 'ورقي — دليفري', digital: 'إلكتروني — تحميل', both: 'ورقي وإلكتروني' };
export const PERSONAL_BOOK_NOTICE = 'هذا الكتاب للاستخدام الشخصي فقط، ويُمنع مشاركته أو إعادة نشره دون إذن.';

const filePattern = /^[A-Za-z0-9_-]{10,200}$/;
const keyPattern = /^[A-Za-z0-9_-]{1,200}$/;

export function parseDriveBookLink(value) {
  const source = String(value ?? '').trim();
  if (!source || source.length > 2048 || !source.startsWith('https://drive.google.com/') || /[\s#]/.test(source)) return null;
  const url = new URL(source);
  const fileId = /^\/file\/d\/([A-Za-z0-9_-]{10,200})(?:\/(?:view|preview|edit))?\/?$/.exec(url.pathname)?.[1] ??
    (url.pathname === '/uc' && url.searchParams.get('export') === 'download' ? url.searchParams.get('id') : null);
  const resourceKey = url.searchParams.get('resourcekey');
  if (!filePattern.test(fileId ?? '') || (resourceKey !== null && !keyPattern.test(resourceKey))) return null;
  return { fileId, resourceKey };
}

export function driveBookDestination({ fileId, resourceKey }, openOnDrive = false) {
  if (!filePattern.test(fileId ?? '') || (resourceKey != null && !keyPattern.test(resourceKey))) throw Error('بيانات ملف الكتاب غير صالحة.');
  const url = new URL(openOnDrive ? `https://drive.google.com/file/d/${fileId}/view` : 'https://drive.google.com/uc');
  if (!openOnDrive) {
    url.searchParams.set('export', 'download');
    url.searchParams.set('id', fileId);
  }
  if (resourceKey) url.searchParams.set('resourcekey', resourceKey);
  return url.href;
}
