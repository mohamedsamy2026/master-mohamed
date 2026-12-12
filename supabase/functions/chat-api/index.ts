import { adminClient } from '../_shared/auth.ts';
import { corsResponse, preflight } from '../_shared/cors.ts';
import {
  createDoc,
  delDoc,
  deleteBytes,
  getDoc,
  putDoc,
  listDocs,
  recentMessages,
  clearChat,
  uploadBytes,
  readBytes,
  decodeBase64,
  encodeBase64,
  safeUid,
} from '../_shared/firebase.ts';
import { sendChatToMaster, cleanupStudentTelegram } from '../_shared/telegram.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 1000000;
const MAX_TEXT = 4000;
const MAX_IMAGE = 500000;

function publicMessage(message: Record<string, unknown>) {
  return {
    id: message.id,
    senderRole: message.senderRole,
    type: message.type,
    text: message.text || '',
    createdAt: message.createdAt,
    hasImage: Boolean(message.storagePath),
  };
}

Deno.serve(async (req) => {
  const preflightResponse = preflight(req);
  if (preflightResponse) return preflightResponse;
  if (req.method !== 'POST') return corsResponse({ error: 'طريقة الطلب غير مدعومة.' }, 405);

  try {
    const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!bearer) return corsResponse({ error: 'يُرجى تسجيل الدخول أولًا.' }, 401);

    const db = adminClient();
    const { data: { user }, error: authError } = await db.auth.getUser(bearer);
    if (authError || !user) return corsResponse({ error: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى.' }, 401);

    const uid = safeUid(user.id);
    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('role')
      .eq('id', uid)
      .maybeSingle();
    if (profileError || !profile || !['student', 'admin'].includes(profile.role)) {
      return corsResponse({ error: 'ليست لديك صلاحية لاستخدام المحادثات.' }, 403);
    }

    const raw = await req.text();
    if (raw.length > MAX_BODY) return corsResponse({ error: 'الصورة أو الرسالة كبيرة جدًا.' }, 413);
    let input: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
      input = parsed;
    } catch {
      return corsResponse({ error: 'بيانات الطلب غير صحيحة.' }, 400);
    }

    const action = String(input.action || '');
    if (['list', 'image', 'send'].includes(action) && profile.role !== 'student') {
      return corsResponse({ error: 'هذه المحادثة مخصصة للطلاب فقط.' }, 403);
    }
    if (['count', 'deleteAll'].includes(action) && profile.role !== 'admin') {
      return corsResponse({ error: 'هذا الإجراء متاح للمستر فقط.' }, 403);
    }

    if (action === 'list') {
      const messages = await recentMessages(uid, 50);
      return corsResponse({ messages: messages.map(publicMessage) });
    }

    if (action === 'image') {
      const messageId = String(input.messageId || '');
      if (!uuidPattern.test(messageId)) return corsResponse({ error: 'الصورة المطلوبة غير صحيحة.' }, 400);
      const message = await getDoc(`chats/${uid}/messages/${messageId}`);
      const path = `chats/${uid}/${messageId}`;
      if (!message || message.type !== 'image' ||
          ![`${path}.webp`, `${path}.jpg`].includes(String(message.storagePath))) {
        return corsResponse({ error: 'الصورة غير موجودة.' }, 404);
      }
      const bytes = await readBytes(String(message.storagePath));
      if (bytes.length > MAX_IMAGE) return corsResponse({ error: 'حجم الصورة غير مسموح.' }, 413);
      const mediaType = String(message.storagePath).endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
      return corsResponse({ imageUrl: `data:${mediaType};base64,${encodeBase64(bytes)}` });
    }

    if (action === 'send') {
      const type = input.type === 'image' ? 'image' : 'text';
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (text.length > MAX_TEXT || (type === 'text' && text.length === 0)) {
        return corsResponse({ error: 'اكتب رسالة لا تتجاوز 4000 حرف.' }, 400);
      }
      const suppliedId = String(input.clientMessageId || '');
      if (suppliedId && !uuidPattern.test(suppliedId)) {
        return corsResponse({ error: 'معرّف الرسالة غير صالح.' }, 400);
      }
      const id = suppliedId || crypto.randomUUID();
      const messagePath = `chats/${uid}/messages/${id}`;

      // A retry of a successfully saved message must not create another copy.
      const existing = await getDoc(messagePath);
      if (existing) return corsResponse({ message: publicMessage(existing), alreadySaved: true });

      // Basic per-student throttling. For stricter quotas use atomic counters at launch.
      const chatState = await getDoc(`chats/${uid}`);
      const lastSentAt = new Date(String(chatState?.updatedAt || '')).getTime();
      if (Number.isFinite(lastSentAt) && Date.now() - lastSentAt < 2000) {
        return corsResponse({ error: 'أرسلت رسالة للتو. انتظر ثانيتين قبل الإرسال مرة أخرى.' }, 429);
      }

      let bytes: Uint8Array | null = null;
      let storagePath: string | null = null;
      if (type === 'image') {
        if (typeof input.image !== 'string' || input.image.length > 700000) {
          return corsResponse({ error: 'الصورة كبيرة جدًا. اختر صورة أصغر.' }, 413);
        }
        try { bytes = decodeBase64(input.image); }
        catch { return corsResponse({ error: 'تعذّر قراءة الصورة.' }, 400); }
        if (bytes.length < 1 || bytes.length > MAX_IMAGE ||
            String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' ||
            String.fromCharCode(...bytes.slice(8, 12)) !== 'WEBP') {
          return corsResponse({ error: 'يجب إرسال صورة WebP بحجم لا يزيد عن 500 كيلوبايت.' }, 400);
        }
        storagePath = `chats/${uid}/${id}.webp`;
      }

      const now = new Date().toISOString();
      // The parent document is used for discovering chats when the teacher deletes all.
      await putDoc(`chats/${uid}`, { uid, updatedAt: now });
      if (bytes && storagePath) await uploadBytes(storagePath, bytes, 'image/webp');

      let created;
      try {
        created = await createDoc(messagePath, {
          senderRole: 'student',
          type,
          text,
          createdAt: now,
          storagePath,
        });
      } catch (error) {
        if (storagePath) await deleteBytes(storagePath).catch(() => {});
        throw error;
      }
      if (!created) {
        const saved = await getDoc(messagePath);
        return corsResponse({ message: saved ? publicMessage(saved) : { id, type, text, senderRole: 'student', createdAt: now }, alreadySaved: true });
      }

      // Chat storage is independent of Telegram availability. Telegram delivery is phase 9.
      let telegramDelivered = false;
      let telegramQueued = false;
      const telegramText = `رسالة من الطالب\nID: ${uid}\n${text}`;
      try {
        await sendChatToMaster(uid, telegramText, storagePath);
        telegramDelivered = true;
      } catch (error) {
        console.error('chat notification failed', String(error));
        try {
          await putDoc(`telegram_pending/${id}`, { uid, text: telegramText, storagePath, createdAt: now });
          telegramQueued = true;
        } catch (queueError) {
          console.error('chat notification queue failed', String(queueError));
        }
      }
      return corsResponse({
        message: { ...publicMessage({ ...created, id }), imageUrl: bytes ? `data:image/webp;base64,${input.image}` : null },
        telegramDelivered,
        telegramQueued,
      });
    }

    if (action === 'count') {
      let total = 0;
      let pageToken = '';
      do {
        const page = await listDocs('chats', 100, pageToken);
        for (const chat of page.items) {
          let token = '';
          do {
            const messages = await listDocs(`chats/${chat.id}/messages`, 100, token);
            total += messages.items.length;
            token = messages.nextPageToken;
          } while (token);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      return corsResponse({ count: total });
    }

    if (action === 'deleteAll') {
      let deletedMessages = 0;
      for (;;) {
        const page = await listDocs('chats', 100);
        if (!page.items.length) break;
        for (const chat of page.items) {
          deletedMessages += await clearChat(chat.id);
          await cleanupStudentTelegram(chat.id);
        }
        if (page.items.length < 100) break;
      }
      for (const collection of ['telegram_map', 'telegram_selected', 'telegram_pending']) {
        for (;;) {
          const page = await listDocs(collection, 100);
          if (!page.items.length) break;
          for (const item of page.items) await delDoc(`${collection}/${item.id}`);
          if (page.items.length < 100) break;
        }
      }
      return corsResponse({ deletedMessages });
    }

    return corsResponse({ error: 'عملية غير معروفة.' }, 400);
  } catch (error) {
    console.error('chat-api failed', String(error));
    return corsResponse({ error: 'تعذّر تنفيذ العملية. تأكد من إعداد Firebase وحاول مجددًا.' }, 500);
  }
});
