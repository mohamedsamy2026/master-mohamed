import { requireAdmin } from '../_shared/auth.ts';
import { serviceToken } from '../_shared/firebase.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const unavailable = (provider: string, error: string) => ({
  provider, usedBytes: null, limitBytes: null, remainingBytes: null, error,
});
const numberOrNull = (value: unknown) => value == null || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0
  ? null : Number(value);
const withRemaining = (provider: string, used: number | null, limit: number | null, extra = {}) => ({
  provider, usedBytes: used, limitBytes: limit,
  remainingBytes: used != null && limit != null ? Math.max(0, limit - used) : null,
  ...extra,
});

async function cloudinary() {
  const cloud = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const key = Deno.env.get('CLOUDINARY_API_KEY');
  const secret = Deno.env.get('CLOUDINARY_API_SECRET');
  if (!cloud || !key || !secret) return unavailable('cloudinary', 'مفاتيح Cloudinary غير مُعدّة.');
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/usage`, {
    headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error(`Cloudinary ${res.status}`);
  const data = await res.json();
  return withRemaining('cloudinary', numberOrNull(data.storage?.usage), numberOrNull(data.storage?.limit), {
    creditsUsed: numberOrNull(data.credits?.usage), creditsLimit: numberOrNull(data.credits?.limit),
    note: 'الحد والمقياس حسب استجابة خطة Cloudinary؛ اراجع لوحة Cloudinary للأرقام الرسمية.',
  });
}

async function googleDrive() {
  const id = Deno.env.get('GOOGLE_CLIENT_ID');
  const secret = Deno.env.get('GOOGLE_CLIENT_SECRET');
  const refresh = Deno.env.get('GOOGLE_REFRESH_TOKEN');
  if (!id || !secret || !refresh) return unavailable('drive', 'مفاتيح Google Drive غير مُعدّة.');
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(12000),
  });
  if (!tokenResponse.ok) throw Error(`Google OAuth ${tokenResponse.status}`);
  const accessToken = (await tokenResponse.json()).access_token;
  if (!accessToken) throw Error('Google OAuth missing access token');
  const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error(`Google Drive ${res.status}`);
  const quota = (await res.json()).storageQuota || {};
  return withRemaining('drive', numberOrNull(quota.usage), numberOrNull(quota.limit), {
    note: 'الاستخدام خاص بحساب Google بالكامل، وليس ملفات المنصة فقط.',
  });
}

async function firebaseStorage() {
  const project = Deno.env.get('FIREBASE_PROJECT_ID');
  const bucket = Deno.env.get('FIREBASE_STORAGE_BUCKET');
  if (!project || !bucket || !Deno.env.get('FIREBASE_CLIENT_EMAIL') || !Deno.env.get('FIREBASE_PRIVATE_KEY')) {
    return unavailable('firebase', 'مفاتيح Firebase غير مُعدّة.');
  }
  const token = await serviceToken();
  const interval = {
    'interval.startTime': new Date(Date.now() - 3 * 86400000).toISOString(),
    'interval.endTime': new Date().toISOString(),
  };
  const filter = `metric.type="storage.googleapis.com/storage/v2/total_bytes" AND resource.type="gcs_bucket" AND resource.labels.bucket_name="${bucket.replace(/["\\]/g, '')}"`;
  const params = new URLSearchParams({ filter, ...interval, view: 'FULL', pageSize: '100' });
  const response = await fetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project)}/timeSeries?${params}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) return unavailable('firebase', `Cloud Monitoring غير متاح (${response.status}). فعّل Monitoring API وصلاحية Viewer.`);
  const data = await response.json();
  let used = 0;
  let found = false;
  for (const series of data.timeSeries || []) {
    const value = numberOrNull(series.points?.[0]?.value?.int64Value ?? series.points?.[0]?.value?.doubleValue);
    if (value != null) { used += value; found = true; }
  }
  if (!found) return unavailable('firebase', 'لا توجد بيانات مساحة Firebase Storage حاليًا؛ القياسات قد تتأخر.');
  return withRemaining('firebase', used, null, {
    note: 'Firebase Storage فقط؛ لا تشمل Firestore أو فواتير Firebase، والحد يختلف حسب الخطة.',
  });
}

async function notificationStats(db: any) {
  const table = () => db.from('notification_outbox').select('id', { count: 'exact', head: true });
  const current = new Date().toISOString();
  const [pending, failed, delivered, overdue] = await Promise.all([
    table().is('delivered_at', null).is('failed_at', null),
    table().not('failed_at', 'is', null),
    table().not('delivered_at', 'is', null),
    table().is('delivered_at', null).is('failed_at', null).lt('next_attempt_at', current),
  ]);
  for (const entry of [pending, failed, delivered, overdue]) if (entry.error) throw entry.error;
  const { data: worker, error: workerError } = await db.from('notification_worker_status')
    .select('last_run_at,last_sent_count,last_retry_count,last_ack_error_count')
    .eq('worker_key', 'telegram').maybeSingle();
  if (workerError) throw workerError;
  return { pending: pending.count ?? 0, failed: failed.count ?? 0,
    delivered: delivered.count ?? 0, dueNow: overdue.count ?? 0,
    workerLastRunAt: worker?.last_run_at ?? null,
    workerLastSent: worker?.last_sent_count ?? 0,
    workerLastRetries: worker?.last_retry_count ?? 0,
    workerLastAckErrors: worker?.last_ack_error_count ?? 0 };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  let db;
  try { ({ db } = await requireAdmin(req)); }
  catch { return respond({ error: 'Forbidden' }, 403); }

  // Notification status is always fresh; storage metrics can be cached for 1 hour.
  const notifications = await notificationStats(db).catch(() => null);
  const { data: cache, error: cacheError } = await db.from('storage_usage_cache')
    .select('payload,checked_at').eq('cache_key', 'master').maybeSingle();
  if (cacheError) return respond({ error: 'Storage cache unavailable' }, 503);
  if (cache && Array.isArray(cache.payload?.providers) &&
      Date.now() - new Date(cache.checked_at).getTime() < 3600000) {
    return respond({ providers: cache.payload.providers, updatedAt: cache.checked_at,
      cached: true, notifications });
  }

  const [database, cloud, drive, firebase] = await Promise.allSettled([
    db.rpc('database_bytes'), cloudinary(), googleDrive(), firebaseStorage(),
  ]);
  const dbBytes = database.status === 'fulfilled' && !database.value.error
    ? numberOrNull(database.value.data) : null;
  const configuredLimit = numberOrNull(Deno.env.get('SUPABASE_DATABASE_LIMIT_BYTES'));
  const providers = [
    dbBytes == null ? unavailable('supabase', 'تعذّر قراءة حجم قاعدة البيانات.') :
      withRemaining('supabase', dbBytes, configuredLimit, {
        note: 'الحد غير معروف ما لم يُضبط SUPABASE_DATABASE_LIMIT_BYTES حسب خطة Supabase الحالية.',
      }),
    cloud.status === 'fulfilled' ? cloud.value : unavailable('cloudinary', 'تعذّر الاتصال بـ Cloudinary.'),
    drive.status === 'fulfilled' ? drive.value : unavailable('drive', 'تعذّر الاتصال بـ Google Drive.'),
    firebase.status === 'fulfilled' ? firebase.value : unavailable('firebase', 'تعذّر الاتصال بـ Firebase Monitoring.'),
  ];
  const updatedAt = new Date().toISOString();
  const { error: upsertError } = await db.from('storage_usage_cache')
    .upsert({ cache_key: 'master', payload: { providers }, checked_at: updatedAt });
  if (upsertError) console.error('storage cache update failed', upsertError.code || 'unknown');
  return respond({ providers, updatedAt, cached: false, notifications });
});
