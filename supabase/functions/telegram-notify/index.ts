import { adminClient, json } from '../_shared/auth.ts';
import { deliverPendingChats } from '../_shared/chatDelivery.ts';
import { sweepCatalogMedia } from '../_shared/catalogMedia.ts';
import { logFailure } from '../_shared/edgeSafety.mjs';
import { notificationLink, notificationMessage, validJobSecret } from '../_shared/notificationJobs.mjs';

type NotificationJob = {
  id: string;
  claim_token: string;
  entity_id: string;
  event_type: string;
  payload: Record<string, unknown>;
};

// Server-to-server only. Called periodically by Supabase Cron (not by a browser).
// Never expose NOTIFICATION_JOB_SECRET or TELEGRAM_BOT_TOKEN in frontend code.
Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const configuredSecret = Deno.env.get('NOTIFICATION_JOB_SECRET');
  if (!validJobSecret(configuredSecret, req.headers.get('x-job-secret'))) {
    return json({ error: 'Forbidden' }, 403);
  }

  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const chatId = Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
  const siteUrl = Deno.env.get('PUBLIC_SITE_URL');
  if (!token || !chatId || !siteUrl) {
    return json({ error: 'Telegram notifications are not configured' }, 503);
  }

  const db = adminClient();
  const { data: lease, error: leaseError } = await db.rpc('acquire_notification_worker');
  if (leaseError) {
    console.error('notification worker lease failed', leaseError.code || 'unknown');
    return json({ error: 'Notification worker lease unavailable' }, 503);
  }
  if (!lease) return json({ skipped: true, reason: 'worker_busy' });

  try {
    const { data: jobs, error: claimError } = await db.rpc('claim_notification_jobs', { p_limit: 10 });
    if (claimError) {
      console.error('notification claim failed', claimError.code || 'unknown');
      return json({ error: 'Notification queue unavailable; check Stage 10 migration' }, 503);
    }

    let sent = 0;
    let retried = 0;
    let failedUpdates = 0;
    let skipped = 0;
    const list = (jobs || []) as NotificationJob[];

    for (const job of list) {
      let delivered = false;
      let failure = 'Telegram delivery failed';
      try {
        // Recheck immediately before sending, not just when claiming the batch.
        const source = job.event_type === 'subscription_request'
          ? { table: 'subscription_requests', status: 'pending', fields: 'status,transaction_id,sender_phone' }
          : job.event_type === 'book_request'
          ? { table: 'book_purchase_requests', status: 'pending', fields: 'status,transaction_id,sender_phone' }
          : job.event_type === 'essay_review'
          ? { table: 'exam_attempts', status: 'needs_review', fields: 'status' }
          : null;
        if (!source) throw new Error('Unsupported notification type');
        const { data: entity, error: statusError } = await db.from(source.table)
          .select(source.fields).eq('id', job.entity_id).maybeSingle();
        if (statusError) throw new Error('Notification status check failed');
        if (!entity || entity.status !== source.status) {
          const { data: discarded, error: discardError } = await db.from('notification_outbox')
            .delete().eq('id', job.id).eq('claim_token', job.claim_token)
            .is('delivered_at', null).is('failed_at', null).select('id').maybeSingle();
          if (discardError) throw new Error('Obsolete notification discard failed');
          if (discarded) skipped++;
          else failedUpdates++;
          continue;
        }
        // Read the transfer identifier from the source row already fetched above.
        // Do not persist it in the outbox or include it in logs.
        const transactionId = 'transaction_id' in entity ? entity.transaction_id : undefined;
        const senderPhone = 'sender_phone' in entity ? entity.sender_phone : undefined;
        const message = notificationMessage(job, transactionId, senderPhone);
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: message,
            reply_markup: { inline_keyboard: [[{ text: 'فتح في لوحة المستر', url: notificationLink(job, siteUrl) }]] },
          }),
          signal: AbortSignal.timeout(12000),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) {
          failure = `Telegram HTTP ${response.status}`;
        } else {
          delivered = true;
        }
      } catch (error) {
        // Avoid logging raw errors that might contain URLs with the bot token.
        failure = error instanceof TypeError ? 'Network request failed' : 'Notification send failed';
      }

      const { data: acknowledged, error: finishError } = await db.rpc('finish_notification_job', {
        p_job_id: job.id,
        p_claim_token: job.claim_token,
        p_delivered: delivered,
        p_error: delivered ? null : failure,
      });
      if (finishError || acknowledged !== true) {
        failedUpdates++;
        console.error('notification acknowledgement failed', finishError?.code || 'lease mismatch');
      } else if (delivered) {
        sent++;
      } else {
        retried++;
      }
    }

    // Student chat delivery has a separate Firebase queue. Its failure must not
    // roll back payment notifications or saved student messages.
    let chatDelivery: unknown;
    let chatError = false;
    try {
      const delivery = await deliverPendingChats(db);
      chatDelivery = delivery;
      chatError = (delivery.legacyErrors ?? 0) > 0;
    } catch (error) {
      chatError = true;
      logFailure('chat_delivery_worker',error);
      chatDelivery = { error: 'Chat delivery unavailable' };
    }

    const { error: heartbeatError } = await db.from('notification_worker_status').upsert({
      worker_key: 'telegram', last_run_at: new Date().toISOString(),
      last_sent_count: sent, last_retry_count: retried,
      last_ack_error_count: failedUpdates,
      chat_last_checked_at: new Date().toISOString(),chat_last_error:chatError,
    });
    if (heartbeatError) console.error('notification heartbeat failed', heartbeatError.code || 'unknown');

    // One eligible image per run. Provider errors are isolated from notifications.
    const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil: (task: Promise<unknown>)=>void } }).EdgeRuntime;
    if (runtime) runtime.waitUntil(sweepCatalogMedia(db).catch(error=>logFailure('catalog_media_sweep',error)));
    return json({ processed: list.length, sent, retried, skipped, failedUpdates, chatDelivery });
  } finally {
    try {
      const { error: releaseError } = await db.rpc('release_notification_worker', { p_token: lease });
      if (releaseError) console.error('notification worker release failed', releaseError.code || 'unknown');
    } catch {
      console.error('notification worker release failed');
    }
  }
});
