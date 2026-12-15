import { requireAdmin } from '../_shared/auth.ts';
import { browserHandler, corsResponse as respond, preflight } from '../_shared/cors.ts';
import { serviceToken } from '../_shared/firebase.ts';
import { edgeGate, logFailure } from '../_shared/edgeSafety.mjs';

const unavailable = (provider: string, error: string) => ({
  provider, usedBytes: null, limitBytes: null, remainingBytes: null, error,
});
const numberOrNull = (value: unknown) => (typeof value !== 'number' && typeof value !== 'string') ||
  String(value).trim() === '' || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value);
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
  if (data.nextPageToken) return unavailable('firebase', 'لم تكتمل قياسات Firebase Storage.');
  const values = Array.isArray(data.timeSeries) ? data.timeSeries.map((series: any) =>
    numberOrNull(series.points?.[0]?.value?.int64Value ?? series.points?.[0]?.value?.doubleValue)) : [];
  if (!values.length || values.some((value:unknown)=>value==null)) return unavailable('firebase', 'لا توجد قياسات كاملة لمساحة Firebase Storage حاليًا.');
  const used = values.reduce((sum:number,value:number)=>sum+value,0);
  return withRemaining('firebase', used, null, {
    note: 'Firebase Storage فقط؛ لا تشمل Firestore أو فواتير Firebase، والحد يختلف حسب الخطة.',
  });
}

async function notificationStats(db: any) {
  const {data,error} = await db.rpc('notification_monitor');
  if (error || !data) throw Error('notification status unavailable');
  return data;
}

async function firestoreReads() {
  const project = Deno.env.get('FIREBASE_PROJECT_ID');
  const unavailableReads = { firestoreReads: null, firestoreError: 'قراءات مستندات Firestore غير متاحة من Cloud Monitoring.' };
  if (!project) return unavailableReads;
  const end = new Date();
  end.setUTCHours(0,0,0,0);
  const start = new Date(end.getTime() - 86400000);
  const params = new URLSearchParams({
    filter: 'metric.type="firestore.googleapis.com/document/read_count" AND resource.type="firestore_instance" AND resource.labels.database_id="(default)"',
    'interval.startTime': start.toISOString(), 'interval.endTime': end.toISOString(),
    'aggregation.alignmentPeriod': '86400s', 'aggregation.perSeriesAligner': 'ALIGN_SUM',
    view:'FULL', pageSize:'100',
  });
  try {
    const response = await fetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project)}/timeSeries?${params}`, {
      headers: { Authorization: `Bearer ${await serviceToken()}` }, signal:AbortSignal.timeout(10000),
    });
    if (!response.ok) return unavailableReads;
    const data = await response.json();
    if (data.nextPageToken || !Array.isArray(data.timeSeries)) return unavailableReads;
    const points = data.timeSeries.flatMap((series: any) => series.points ?? [])
      .filter((point: any) => Date.parse(point.interval?.endTime) === end.getTime())
      .map((point: any) => numberOrNull(point.value?.int64Value));
    if (!points.length || points.some((value: unknown) => value == null)) return unavailableReads;
    return { firestoreReads: points.reduce((sum: number,value: number) => sum+value,0),
      firestoreIntervalStart: start.toISOString(), firestoreIntervalEnd: end.toISOString() };
  } catch { return unavailableReads; }
}

Deno.serve(browserHandler(async (req) => {
  const options = preflight(req);
  if (options) return options;
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  let db;
  try {
    const auth = await requireAdmin(req);
    db = auth.db;
    const gate = await edgeGate(db,auth.user.id,'storage-usage');
    if (gate.status !== 200) return respond({error:'محاولات كثيرة لجلب القياسات.'},gate.status);
  }
  catch { return respond({ error: 'Forbidden' }, 403); }

  // Notification status is always fresh; storage metrics can be cached for 1 hour.
  const notifications = await notificationStats(db).catch(() => null);
  const { data: cache, error: cacheError } = await db.from('storage_usage_cache')
    .select('payload,checked_at').eq('cache_key', 'master').maybeSingle();
  if (cacheError) return respond({ error: 'Storage cache unavailable' }, 503);
  if (cache && Array.isArray(cache.payload?.providers) && cache.payload.version===2 &&
      Date.now() - new Date(cache.checked_at).getTime() <
        (cache.payload.providers.some((row: any)=>row.error||row.firestoreError) ? 300000 : 3600000)) {
    return respond({ providers: cache.payload.providers, updatedAt: cache.checked_at,
      cached: true, notifications });
  }

  const [database, cloud, drive, firebase, reads] = await Promise.allSettled([
    db.rpc('database_bytes'), cloudinary(), googleDrive(), firebaseStorage(), firestoreReads(),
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
    { ...(firebase.status === 'fulfilled' ? firebase.value : unavailable('firebase', 'تعذّر الاتصال بـ Firebase Monitoring.')),
      ...(reads.status === 'fulfilled' ? reads.value : { firestoreReads:null,firestoreError:'تعذّر قياس قراءات Firestore.' }) },
  ];
  const updatedAt = new Date().toISOString();
  const { error: upsertError } = await db.from('storage_usage_cache')
    .upsert({ cache_key: 'master', payload: { providers, version: 2 }, checked_at: updatedAt });
  if (upsertError) logFailure('storage_cache_update',upsertError);
  return respond({ providers, updatedAt, cached: false, notifications });
}));
