import { json, adminClient } from '../_shared/auth.ts';
import { createDoc, delDoc, deleteBytes, getDoc, putDoc, uploadBytes, safeUid } from '../_shared/firebase.ts';
import { telegram } from '../_shared/telegram.ts';
import {
  deterministicTelegramMessageId,
  isAuthorizedTelegramActor,
  resolveTelegramStudent,
  selectTelegramImage,
  validTelegramImageBytes,
  MAX_TELEGRAM_IMAGE_BYTES,
} from '../_shared/telegramReply.mjs';

const MAX_UPDATE_LENGTH = 80000;

async function notifyAdmin(chatId: string, text: string) {
  await telegram('sendMessage', { chat_id: chatId, text });
}

async function downloadTelegramImage(fileId: string, mime: string) {
  const file = await telegram('getFile', { file_id: fileId });
  if (!file?.file_path || (file.file_size && Number(file.file_size) > MAX_TELEGRAM_IMAGE_BYTES)) {
    throw new Error('Telegram image exceeds allowed size');
  }
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('Telegram bot is not configured');
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
  if (!response.ok || Number(response.headers.get('Content-Length') || 0) > MAX_TELEGRAM_IMAGE_BYTES) {
    throw new Error('Telegram image download failed or is too large');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!validTelegramImageBytes(bytes, mime)) throw new Error('Unsupported or oversized Telegram image');
  return bytes;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET');
  if (!secret || secret.length < 16) return json({ error: 'Telegram webhook not configured' }, 503);
  if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
    return json({ error: 'Forbidden' }, 403);
  }

  const adminId = Deno.env.get('TELEGRAM_ADMIN_USER_ID');
  const authorizedChat = Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
  if (!adminId || !authorizedChat) return json({ error: 'Telegram admin not configured' }, 503);

  let update: Record<string, any>;
  try {
    const raw = await req.text();
    if (raw.length > MAX_UPDATE_LENGTH) return json({ error: 'Update too large' }, 413);
    update = JSON.parse(raw);
    if (!update || typeof update !== 'object' || Array.isArray(update)) return json({ error: 'Invalid update' }, 400);
  } catch {
    return json({ error: 'Invalid update' }, 400);
  }

  try {
    const callback = update.callback_query;
    if (callback) {
      if (!isAuthorizedTelegramActor(callback.from?.id, callback.message?.chat?.id, adminId, authorizedChat)) {
        return json({ ok: true, ignored: true });
      }
      const match = /^chat:([0-9a-f-]{36})$/i.exec(String(callback.data || ''));
      if (!match) return json({ ok: true, ignored: true });
      const uid = safeUid(match[1]);
      const mapped = await getDoc(`telegram_map/${callback.message?.message_id}`);
      if (!mapped || String(mapped.uid) !== uid || String(mapped.chatId) !== String(authorizedChat)) {
        await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'الرسالة قديمة أو تم حذف المحادثة.' });
        return json({ ok: true, ignored: true });
      }
      const { data: student, error } = await adminClient().from('profiles')
        .select('id').eq('id', uid).eq('role', 'student').maybeSingle();
      if (error) throw error;
      if (!student || !(await getDoc(`chats/${uid}`))) {
        await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'حساب الطالب أو المحادثة لم تعد موجودة.' });
        return json({ ok: true });
      }
      await putDoc(`telegram_selected/${adminId}`, { uid, updatedAt: new Date().toISOString() });
      await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'تم اختيار الطالب. أرسل رسالتك أو صورتك خلال 30 دقيقة.' });
      return json({ ok: true });
    }

    const message = update.message;
    if (!message || !isAuthorizedTelegramActor(message.from?.id, message.chat?.id, adminId, authorizedChat)) {
      return json({ ok: true, ignored: true });
    }

    const command = typeof message.text === 'string' ? message.text.trim().split(/\s/)[0].toLowerCase() : '';
    if (command === '/start' || command === '/help') {
      await notifyAdmin(authorizedChat, 'للرد على طالب: استخدم Reply على رسالته، أو اضغط «الرد على الطالب» ثم أرسل نصًا أو صورة. استخدم /cancel لإلغاء اختيار الطالب.');
      return json({ ok: true });
    }
    if (command === '/cancel') {
      await delDoc(`telegram_selected/${adminId}`).catch(() => {});
      await notifyAdmin(authorizedChat, 'تم إلغاء اختيار الطالب.');
      return json({ ok: true });
    }
    if (command.startsWith('/')) return json({ ok: true, ignored: 'command' });

    const updateId = Number(update.update_id);
    const id = await deterministicTelegramMessageId(updateId);
    if (await getDoc(`telegram_processed/${updateId}`)) return json({ ok: true, duplicate: true });

    const replyToId = message.reply_to_message?.message_id ?? null;
    const replyMapping = replyToId == null ? null : await getDoc(`telegram_map/${replyToId}`);
    const selected = replyToId == null ? await getDoc(`telegram_selected/${adminId}`) : null;
    const candidate = resolveTelegramStudent({ replyToId, replyMapping, selected, authorizedChatId: authorizedChat });
    if (!candidate) {
      await notifyAdmin(authorizedChat, 'لم يتم تحديد طالب. استخدم Reply على رسالة الطالب، أو زر «الرد على الطالب» أولًا.');
      return json({ ok: true, noRecipient: true });
    }
    const uid = safeUid(candidate);
    const { data: student, error: studentError } = await adminClient().from('profiles')
      .select('id').eq('id', uid).eq('role', 'student').maybeSingle();
    if (studentError) throw studentError;
    if (!student || !(await getDoc(`chats/${uid}`))) {
      await notifyAdmin(authorizedChat, 'الطالب أو المحادثة غير موجودين. انتظر رسالة جديدة من الطالب.');
      return json({ ok: true, noRecipient: true });
    }

    const chosenImage = selectTelegramImage(message);
    if (chosenImage?.error) {
      await notifyAdmin(authorizedChat, chosenImage.error);
      return json({ ok: true, unsupportedImage: true });
    }
    const text = String(message.caption || message.text || '').trim();
    if (text.length > 4000) {
      await notifyAdmin(authorizedChat, 'النص طويل جدًا. الحد الأقصى 4000 حرف.');
      return json({ ok: true, tooLong: true });
    }
    if (!chosenImage && !text) return json({ ok: true, ignored: 'unsupported media' });

    const messagePath = `chats/${uid}/messages/${id}`;
    // Deterministic message IDs make Telegram retries idempotent even if the acknowledgement fails.
    if (await getDoc(messagePath)) {
      await putDoc(`telegram_processed/${updateId}`, { uid, messageId: id, processedAt: new Date().toISOString() }).catch(() => {});
      return json({ ok: true, duplicate: true });
    }

    let storagePath: string | null = null;
    if (chosenImage) {
      const bytes = await downloadTelegramImage(chosenImage.fileId, chosenImage.mime);
      storagePath = `chats/${uid}/${id}.${chosenImage.extension}`;
      await uploadBytes(storagePath, bytes, chosenImage.mime);
    }

    const now = new Date().toISOString();
    try {
      const created = await createDoc(messagePath, {
        senderRole: 'master', type: chosenImage ? 'image' : 'text', text,
        createdAt: now, storagePath, telegramUpdateId: updateId,
      });
      if (!created) {
        // Another invocation saved the same message already.
        await putDoc(`telegram_processed/${updateId}`, { uid, messageId: id, processedAt: now }).catch(() => {});
        return json({ ok: true, duplicate: true });
      }
    } catch (error) {
      // A retry with this same update ID is safe; do not leave an orphan image on a failed save.
      // If Firestore saved the document but the response timed out, preserve its image.
      const persisted = await getDoc(messagePath).catch(() => null);
      if (storagePath && !persisted) await deleteBytes(storagePath).catch(() => {});
      throw error;
    }

    await putDoc(`telegram_processed/${updateId}`, { uid, messageId: id, processedAt: now }).catch((error) => {
      console.error('Could not mark processed Telegram update', String(error));
    });
    // A failed Telegram acknowledgement must never roll back a saved student message.
    await notifyAdmin(authorizedChat, '✅ تم إرسال الرد للطالب.').catch((error) => {
      console.error('Telegram reply acknowledgement failed', String(error));
    });
    return json({ ok: true });
  } catch (error) {
    console.error('telegram-webhook failed', String(error));
    return json({ error: 'Could not process Telegram update' }, 500);
  }
});
