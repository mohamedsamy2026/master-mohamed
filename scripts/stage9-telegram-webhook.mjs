import process from 'node:process';

const projectRef = 'liuyljkdqvzsopmrepat';
const webhookUrl = `https://${projectRef}.supabase.co/functions/v1/telegram-webhook`;
const mode = process.argv[2] || 'status';

async function secretPrompt(label) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('استخدم Terminal تفاعلي، أو اضبط قيم البيئة محليًا قبل تشغيل السكربت.');
  }
  process.stdout.write(label);
  let output = '';
  process.stdin.setRawMode(true);
  process.stdin.resume();
  try {
    return await new Promise((resolve, reject) => {
      function receive(chunk) {
        for (const ch of String(chunk)) {
          if (ch === '\r' || ch === '\n') {
            process.stdin.off('data', receive);
            process.stdout.write('\n');
            resolve(output);
            return;
          }
          if (ch === '\u0003') {
            process.stdin.off('data', receive);
            reject(new Error('تم إلغاء الإدخال.'));
            return;
          }
          if (ch === '\b' || ch === '\u007f') output = output.slice(0, -1);
          else if (ch >= ' ' && ch !== '\u007f') output += ch;
        }
      }
      process.stdin.on('data', receive);
    });
  } finally {
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }
}

async function telegramRequest(token, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw new Error(`Telegram ${method}: ${payload.description || response.status}`);
  return payload.result;
}

let privateToken = '';
let privateSecret = '';
try {
  if (!['set', 'status'].includes(mode)) throw new Error('استخدم set للتسجيل أو status للتحقق.');
  const botToken = process.env.TELEGRAM_BOT_TOKEN || await secretPrompt('Telegram bot token (مخفي): ');
  privateToken = botToken;
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) throw new Error('توكن Telegram غير صحيح.');

  if (mode === 'set') {
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || await secretPrompt('Webhook secret (مخفي، نفس القيمة في Supabase): ');
    privateSecret = webhookSecret;
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(webhookSecret)) {
      throw new Error('سر Webhook يجب أن يتكون من 16–256 حرفًا إنجليزيًا أو رقمًا أو _ أو -.');
    }
    await telegramRequest(botToken, 'setWebhook', {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: false,
      max_connections: 1,
    });
    console.log('PASS: تم تسجيل Webhook في Telegram.');
  }

  const info = await telegramRequest(botToken, 'getWebhookInfo', {});
  const matches = info.url === webhookUrl;
  console.log(`${matches ? 'PASS' : 'FAIL'}: عنوان Webhook ${matches ? 'صحيح' : 'غير مطابق'}`);
  console.log(`Pending updates: ${info.pending_update_count ?? 'unknown'}`);
  if (info.last_error_message) console.log(`Last Telegram delivery error: ${info.last_error_message}`);
  if (!matches) process.exitCode = 1;
} catch (error) {
  // Never print bot token, webhook secret or complete request URLs.
  const message = error instanceof Error ? error.message : 'Telegram setup failed';
  const hidden = [privateToken, privateSecret].filter(Boolean).reduce((text, secret) => text.split(secret).join('[redacted]'), message);
  console.error('FAIL:', hidden.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]'));
  process.exitCode = 1;
}
