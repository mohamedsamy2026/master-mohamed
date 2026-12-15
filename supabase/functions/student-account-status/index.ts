import { requireAdmin } from '../_shared/auth.ts';
import { browserHandler, corsResponse, preflight } from '../_shared/cors.ts';
import { edgeGate, logFailure } from '../_shared/edgeSafety.mjs';
import { readLimitedJsonObject, RequestBodyError } from '../_shared/limitedJson.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(browserHandler(async (req) => {
  const options = preflight(req);
  if (options) return options;
  if (req.method !== 'POST') return corsResponse({ error: 'طريقة الطلب غير مدعومة.' }, 405);
  try {
    const { db, user } = await requireAdmin(req);
    const gate = await edgeGate(db, user.id, 'student-account-status');
    if (gate.status !== 200) return corsResponse({ error: 'تعذّر تنفيذ تغيير حالة الحساب الآن.' }, gate.status);

    const { studentId, suspended } = await readLimitedJsonObject(req, 2048);
    if (typeof studentId !== 'string' || !uuid.test(studentId) || typeof suspended !== 'boolean') {
      return corsResponse({ error: 'بيانات الطالب غير صالحة.' }, 400);
    }
    const profile = await db.from('profiles').select('role,suspended_until').eq('id', studentId).maybeSingle();
    if (profile.error) throw profile.error;
    if (profile.data?.role !== 'student') return corsResponse({ error: 'لا يمكن تغيير حالة هذا الحساب.' }, 404);

    const activeBan = Date.parse(profile.data.suspended_until ?? '') > Date.now();
    if (activeBan === suspended) return corsResponse({ suspended });
    const result = await db.auth.admin.updateUserById(studentId, { ban_duration: suspended ? '876000h' : 'none' });
    if (result.error) throw result.error;
    return corsResponse({ suspended });
  } catch (error) {
    if (error instanceof RequestBodyError) return corsResponse({ error: 'بيانات الطلب غير صالحة.' }, error.status);
    const message = error instanceof Error ? error.message : '';
    if (message === 'Unauthenticated') return corsResponse({ error: 'يُرجى تسجيل الدخول.' }, 401);
    if (message === 'Forbidden') return corsResponse({ error: 'لا تملك صلاحية إدارة الحسابات.' }, 403);
    logFailure('student_account_status', error);
    return corsResponse({ error: 'تعذّر تأكيد تغيير حالة الحساب. حدّث الصفحة ثم حاول مرة أخرى.' }, 503);
  }
}));
