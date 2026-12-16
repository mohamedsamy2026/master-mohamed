import { delDoc, getDoc, listDocs, safeUid } from './firebase.ts';
import { saveTelegramReplyMapping, sendChatToMaster, TelegramDeliveryError } from './telegram.ts';
import { retryChatJob } from './chatDeliveryPolicy.mjs';
import { logFailure } from './edgeSafety.mjs';
import { adminClient } from './auth.ts';

type Db = ReturnType<typeof adminClient>;

export async function enqueueChat(db: Db, student: string, message: string, delayed = false) {
  const { error } = await db.from('chat_delivery_queue').upsert({
    student_id: student, message_id: message,
    ...(delayed ? {due_at:new Date(Date.now()+30000).toISOString()} : {}),
  }, { onConflict: 'student_id,message_id', ignoreDuplicates: true });
  if (error) throw error;
}

export async function readySavedChat(db: Db, student: string, message: string) {
  const start = await db.from('chat_delivery_queue').update({due_at:new Date().toISOString()})
    .eq('student_id',student).eq('message_id',message).eq('phase','send').eq('attempts',0)
    .is('claim_token',null).select('phase').maybeSingle();
  if (start.error) throw start.error;
  if (start.data) return start.data.phase;
  const saved = await db.from('chat_delivery_queue').select('phase').eq('student_id',student).eq('message_id',message).maybeSingle();
  if (saved.error) throw saved.error;
  return saved.data?.phase ?? null;
}

export async function deliverOne(db: Db, student?: string, message?: string, bytes?: Uint8Array) {
  const result = await db.rpc('claim_chat_delivery', { p_student: student ?? null, p_message: message ?? null });
  if (result.error) throw result.error;
  const job = result.data?.[0];
  if (!job) return 'empty';
  const owned = (query: any) => query.eq('student_id', job.student_id)
    .eq('message_id', job.message_id).eq('claim_token', job.claim_token);
  async function update(patch: Record<string, unknown>) {
    const { data, error } = await owned(db.from('chat_delivery_queue').update(patch)).select('message_id').maybeSingle();
    if (error || !data) throw Error('chat delivery claim lost');
  }
  async function remove() {
    const { error } = await owned(db.from('chat_delivery_queue').delete());
    if (error) throw error;
  }
  const uid = safeUid(job.student_id);
  let remote = { remote_message_id: job.remote_message_id, remote_chat_id: job.remote_chat_id };
  let attempts = job.attempts;
  let phase = job.phase;
  let sending = false;
  let sendingCaption = false;
  let captionPending = job.caption_pending === true;
  let captionId = job.caption_message_id;
  try {
    if (job.caption_in_flight) {
      await update({ phase:'uncertain',claim_token:null,claimed_at:null });
      return 'uncertain';
    }
    if (phase === 'send') {
      const [stored, profile] = await Promise.all([
        getDoc(`chats/${uid}/messages/${job.message_id}`),
        db.from('profiles').select('name,role').eq('id', uid).maybeSingle(),
      ]);
      if (profile.error) throw profile.error;
      if (!stored && Date.now()-Date.parse(job.created_at)<90_000) throw Error('chat write still pending');
      if (!stored || profile.data?.role !== 'student') { await remove(); return 'discarded'; }
      const name = String(profile.data.name || '').trim().slice(0, 70) || 'طالب';
      sending = true;
      const sent = await sendChatToMaster(uid, `رسالة من الطالب: ${name}\n${String(stored.text || '')}`,
        stored.storagePath, bytes);
      remote = { remote_message_id:sent.remote_message_id,remote_chat_id:sent.remote_chat_id };
      captionPending = sent.captionPending;
      // Persist the provider receipt before writing any Firestore reply maps.
      await update({ ...remote, caption_pending:captionPending, phase: 'map', attempts: 1 });
      phase = 'map';
      attempts = 1;
    }
    await saveTelegramReplyMapping(uid, remote.remote_message_id, remote.remote_chat_id);
    if (captionPending) {
      const stored = await getDoc(`chats/${uid}/messages/${job.message_id}`);
      if (!stored) { await remove(); return 'discarded'; }
      await update({caption_in_flight:true});
      sendingCaption = true;
      const sent = await sendChatToMaster(uid, String(stored.text || ''));
      captionId = sent.remote_message_id;
      await update({caption_pending:false,caption_in_flight:false,caption_message_id:captionId});
      sendingCaption = false;
    }
    if (captionId) await saveTelegramReplyMapping(uid,captionId,remote.remote_chat_id);
    await update({ phase: 'delivered', claim_token: null, claimed_at: null });
    return 'delivered';
  } catch (error) {
    const outcome = !sendingCaption && (phase === 'map' || !sending) ? 'retry'
      : error instanceof TelegramDeliveryError ? error.outcome : 'uncertain';
    const retry = retryChatJob(attempts, outcome, error instanceof TelegramDeliveryError ? error.retryAfter : 0);
    await update({ ...retry, caption_in_flight:false, claim_token: null, claimed_at: null });
    return retry.phase || 'retry';
  }
}

export async function deliverPendingChats(db: Db, budgetMs = 18_000) {
  const deadline = performance.now() + budgetMs;
  const outcomes: Record<string, number> = {};
  // Drain legacy Firestore jobs without creating a second row on a lost ack.
  // Remove the old record before allowing a worker to finish the SQL row.
  const legacy = await listDocs('telegram_pending', 8).catch(error => {
    logFailure('chat_legacy_queue_read', error);
    outcomes.legacyErrors = 1;
    return { items: [] };
  });
  for (const item of legacy.items) {
    if (performance.now() >= deadline) break;
    try {
      const uid = safeUid(String(item.uid));
      if (await getDoc(`chats/${uid}/messages/${item.id}`)) {
        const { error } = await db.from('chat_delivery_queue').upsert({
          student_id: uid, message_id: item.id, due_at: 'infinity',
        }, { onConflict: 'student_id,message_id', ignoreDuplicates: true });
        if (error) throw error;
        // Release before removing the legacy row, but mark old jobs uncertain:
        // no prior Telegram receipt was persisted for these jobs.
        const { error: release } = await db.from('chat_delivery_queue').update({ phase: 'uncertain', due_at: new Date().toISOString() })
          .eq('student_id', uid).eq('message_id', item.id).eq('due_at', 'infinity');
        if (release) throw release;
      }
      await delDoc(`telegram_pending/${item.id}`);
    } catch (error) {
      outcomes.legacyErrors = (outcomes.legacyErrors ?? 0) + 1;
      logFailure('chat_legacy_queue_import', error);
    }
  }
  for (let index = 0; index < 4 && performance.now() < deadline; index++) {
    const state = await deliverOne(db);
    if (state === 'empty') break;
    outcomes[state] = (outcomes[state] ?? 0) + 1;
  }
  return outcomes;
}
