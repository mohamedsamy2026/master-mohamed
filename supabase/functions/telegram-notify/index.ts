import { adminClient, json } from '../_shared/auth.ts';
import { deliverPendingChats } from '../_shared/telegram.ts';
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
Deno.serve(async (req) => {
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
  const { data: jobs, error: claimError } = await db.rpc('claim_notification_jobs', { p_limit: 10 });
  if (claimError) {
    console.error('notification claim failed', claimError.code || 'unknown');
    return json({ error: 'Notification queue unavailable; check Stage 10 migration' }, 503);
  }

  let sent = 0;
  let retried = 0;
  let failedUpdates = 0;
  const list = (jobs || []) as NotificationJob[];

  for (const job of list) {
    let delivered = false;
    let failure = 'Telegram delivery failed';
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: notificationMessage(job),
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
  try {
    chatDelivery = await deliverPendingChats();
  } catch {
    chatDelivery = { error: 'Chat delivery unavailable' };
  }

  const { error: heartbeatError } = await db.from('notification_worker_status').upsert({
    worker_key: 'telegram', last_run_at: new Date().toISOString(),
    last_sent_count: sent, last_retry_count: retried,
    last_ack_error_count: failedUpdates,
  });
  if (heartbeatError) console.error('notification heartbeat failed', heartbeatError.code || 'unknown');

  return json({ processed: list.length, sent, retried, failedUpdates, chatDelivery });
});
