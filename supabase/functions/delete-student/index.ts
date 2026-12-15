import {requireAdmin} from '../_shared/auth.ts';
import { browserHandler,corsResponse as json, preflight} from '../_shared/cors.ts';
import {clearChat, removeStudentChatMetadata} from '../_shared/firebase.ts';
import {cleanupStudentTelegramPhase} from '../_shared/telegram.ts';
import {readLimitedJsonObject, RequestBodyError} from '../_shared/limitedJson.mjs';
import {edgeGate, logFailure} from '../_shared/edgeSafety.mjs';
type Db = Awaited<ReturnType<typeof requireAdmin>>['db'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const nextPhase = { media: 'telegram', telegram: 'legacy', legacy: 'processed', processed: 'auth' } as const;

async function authUserIsMissing(db: Db, id: string) {
  const { data, error } = await db.auth.admin.getUserById(id);
  if (error?.code === 'user_not_found') return true;
  if (error || !data?.user) throw error ?? Error('auth lookup not confirmed');
  return false;
}

async function runStep(db: Db, batchId: string | null, studentId: string | null) {
  const { data, error } = await db.rpc('claim_student_cleanup', { p_batch: batchId, p_student: studentId });
  if (error) throw error;
  const job = data?.[0];
  if (!job) return;
  const id = job.student_id as string;
  const update = async (changes: Record<string, unknown>) => {
    const { error, data } = await db.from('student_cleanup_items')
      .update({ ...changes, claim_token: null, lease_until: null })
      .eq('student_id', id).eq('claim_token', job.claim_token).select('student_id').maybeSingle();
    if (error || !data) throw Error('cleanup claim not confirmed');
  };
  try {
    const profile = await db.from('profiles').select('role').eq('id', id).maybeSingle();
    if (profile.error) throw profile.error;
    if (profile.data && profile.data.role !== 'student') {
      await update({ failure: 'role_changed' });
      return 'failed';
    }
    if (!profile.data && job.phase !== 'auth') {
      await update({ failure: 'profile_missing' });
      return 'failed';
    }
    switch (job.phase) {
      case 'media': {
        const removed = await clearChat(id, 3);
        await update({ phase: removed ? 'media' : nextPhase.media });
        return true;
      }
      case 'telegram':
      case 'legacy':
      case 'processed': {
        const phase = job.phase as 'telegram' | 'legacy' | 'processed';
        const result = await cleanupStudentTelegramPhase(id, phase);
        await update({ phase: result.done ? nextPhase[phase] : phase,
          telegram_warnings: job.telegram_warnings + result.failedRemote });
        return true;
      }
      case 'auth': {
        if (!profile.data && !await authUserIsMissing(db, id)) {
          await update({ failure: 'profile_missing' });
          return 'failed';
        }
        if (await clearChat(id, 1)) {
          await update({ phase: 'media' });
          return true;
        }
        await removeStudentChatMetadata(id);
        const purge = await db.from('notification_outbox').delete().contains('payload', { student_id: id });
        if (purge.error) throw purge.error;
        if (profile.data) {
          try {
            const result = await db.auth.admin.deleteUser(id);
            if (result.error && result.error.code !== 'user_not_found') throw result.error;
          } catch (error) {
            // The Auth write may have succeeded before the response was lost.
            if (!await authUserIsMissing(db, id)) throw error;
          }
        }
        await update({ done_at: new Date().toISOString() });
        return true;
      }
      default: throw Error('invalid cleanup phase');
    }
  } catch (error) {
    logFailure('student_cleanup_step', error);
    await update({ failure: job.phase });
    return 'failed';
  }
}

async function runSteps(db: Db, batchId: string | null, studentId: string | null) {
  const deadline = performance.now() + 15_000;
  let progressed = false;
  for (let step = 0; step < 5 && performance.now() < deadline; step++) {
    const outcome = await runStep(db, batchId, studentId);
    if (!outcome) break;
    progressed = true;
    if (outcome === 'failed') break;
  }
  return progressed;
}

Deno.serve(browserHandler(async req => {
  const options = preflight(req); if (options) return options;
  if(req.method!=='POST') return json({ error: 'Method not allowed' }, 405);
  let auth;
  try { auth = await requireAdmin(req); }
  catch { return json({ error: 'Forbidden' }, 403); }
  const { db, user } = auth;
  try {
    const body = await readLimitedJsonObject(req, 2048);
    // Older pages treated every 2xx as a completed deletion. They must update
    // before calling the resumable endpoint, which may return a pending step.
    if (body.operation == null) return json({error:'حدّث الصفحة لاستخدام الحذف القابل للاستكمال.'},409);
    const operation = body.operation;
    const gate = await edgeGate(db, user.id, 'student-cleanup');
    if (gate.status !== 200) return json({ error: 'انتظر قليلًا ثم أعد المحاولة.' }, gate.status);
    if (operation === 'single') {
      const id = typeof body.studentId === 'string' ? body.studentId.toLowerCase() : '';
      if (!uuid.test(id) || id === user.id) return json({ error: 'Invalid student' }, 400);
      const current = await db.from('student_cleanup_items').select('done_at,failure,telegram_warnings').eq('student_id',id).maybeSingle();
      if (current.error) throw current.error;
      if (!current.data) {
        const profile = await db.from('profiles').select('role').eq('id',id).maybeSingle();
        if (profile.error) throw profile.error;
        if (profile.data?.role !== 'student') return json({ error: 'الطالب غير موجود.' },404);
        const insert = await db.from('student_cleanup_items').upsert({ student_id:id },{ onConflict:'student_id', ignoreDuplicates:true });
        if (insert.error) throw insert.error;
      } else if (body.retry === true && current.data.failure) {
        const retry = await db.from('student_cleanup_items').update({ failure:null }).eq('student_id',id).is('claim_token',null).is('done_at',null);
        if (retry.error) throw retry.error;
      }
      const progressed = await runSteps(db, null, id);
      const item = await db.from('student_cleanup_items').select('done_at,failure,telegram_warnings').eq('student_id',id).single();
      if (item.error) throw item.error;
      return json({ done: Boolean(item.data.done_at), failure:item.data.failure, telegramWarnings:item.data.telegram_warnings, progressed });
    }

    if (!['active','start','step','retry','items'].includes(operation)) return json({ error: 'Invalid operation' },400);
    let batchId = body.batchId;
    if (operation === 'active') {
      const current = await db.from('student_cleanup_batches').select('id')
        .order('created_at',{ascending:false}).order('id').limit(1).maybeSingle();
      if (current.error) throw current.error;
      if (!current.data) return json({ batch: null });
      batchId = current.data.id;
    }
    if (operation === 'start') {
      const batch = await db.rpc('start_student_cleanup_batch');
      if (batch.error) throw batch.error;
      batchId = batch.data;
    }
    if (typeof batchId !== 'string' || !uuid.test(batchId)) return json({ error:'Invalid batch' },400);
    if (operation === 'items') {
      const page = Number(body.page);
      if (!Number.isInteger(page) || page < 1 || page > 100000 || !['done','failed'].includes(body.state)) {
        return json({error:'Invalid item page'},400);
      }
      const base = db.from('student_cleanup_items').select('student_id,failure,telegram_warnings', {count:'exact'}).eq('batch_id',batchId);
      const range = body.state==='done' ? base.not('done_at','is',null) : base.not('failure','is',null);
      const items = await range.order('student_id').range((page-1)*20,page*20-1);
      if (items.error || items.count == null) throw Error('cleanup items unavailable');
      return json({ items:items.data, page, pageCount:Math.ceil(items.count/20) });
    }
    if (operation === 'retry') {
      const retry = await db.from('student_cleanup_items').update({failure:null})
        .eq('batch_id',batchId).is('claim_token',null).is('done_at',null).not('failure','is',null);
      if (retry.error) throw retry.error;
    }
    const progressed = operation === 'step' ? await runSteps(db, batchId, null) : undefined;
    const status = await db.rpc('student_cleanup_status',{p_batch:batchId});
    if (status.error) throw status.error;
    return json({batch:status.data, progressed});
  } catch (error) {
    if (error instanceof RequestBodyError) return json({error:error.message},error.status);
    logFailure('student_cleanup',error);
    return json({error:'تعذّر متابعة الحذف. يمكن استكمال العناصر المتبقية.'},503);
  }
}));
